// Empréstimos de equipamento: para quem (AD ou cadastro à mão), o quê (itens, quantidades e tombos),
// até quando, e o que voltou (bom, com defeito, perdido). As unidades emprestadas saem de "em uso" e
// voltam para "em uso" ou "com defeito" na devolução; o total do item continua contando o que está fora.
import { db } from './db.js';
import { stmts, itemRow, recordMovement, UNDO_MS } from './model.js';
import { pode } from './permissoes.js';
import { adConfig, adConfigurado, adPulado, buscarADComAviso, explicarErroAd, mudancaTravada, salvarAdConfig, testarAD } from './ad.js';
import { normalizeName } from './normalize.js';

export const TIPOS_PESSOA = ['estudante', 'professor', 'funcionario', 'outro'];
const TIPO_LABEL = { estudante: 'Estudante', professor: 'Professor(a)', funcionario: 'Funcionário(a)', outro: 'Outro' };

const DIA = 24 * 60 * 60 * 1000;
const fimDoDia = (ms) => {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

const q = {
  emp: db.prepare('SELECT * FROM emprestimos WHERE id = ?'),
  all: db.prepare('SELECT * FROM emprestimos ORDER BY saiu_em DESC, id DESC'),
  linhas: db.prepare(
    `SELECT ei.*, i.name AS item_nome, i.category AS item_categoria, i.unit AS item_unidade, i.foto_ts AS item_foto_ts
     FROM emprestimo_itens ei JOIN items i ON i.id = ei.item_id WHERE ei.emprestimo_id = ? ORDER BY ei.id`
  ),
  todasLinhas: db.prepare(
    `SELECT ei.*, i.name AS item_nome, i.category AS item_categoria, i.unit AS item_unidade, i.foto_ts AS item_foto_ts
     FROM emprestimo_itens ei JOIN items i ON i.id = ei.item_id ORDER BY ei.id`
  ),
  linha: db.prepare('SELECT * FROM emprestimo_itens WHERE id = ? AND emprestimo_id = ?'),
  eventos: db.prepare('SELECT * FROM emprestimo_eventos WHERE emprestimo_id = ? ORDER BY ts, id'),
  insEmp: db.prepare(
    `INSERT INTO emprestimos (pessoa_id, pessoa_nome, pessoa_tipo, pessoa_setor, pessoa_email, pessoa_login,
       pessoa_matricula, pessoa_telefone, finalidade, saiu_em, prazo, criado_por)
     VALUES (@pessoaId, @nome, @tipo, @setor, @email, @login, @matricula, @telefone, @finalidade, @saiuEm, @prazo, @criadoPor)`
  ),
  insLinha: db.prepare(
    'INSERT INTO emprestimo_itens (emprestimo_id, item_id, qtd, tombos) VALUES (?, ?, ?, ?)'
  ),
  insEvento: db.prepare('INSERT INTO emprestimo_eventos (emprestimo_id, tipo, detalhe, who, ts) VALUES (?, ?, ?, ?, ?)'),
  devolveLinha: db.prepare('UPDATE emprestimo_itens SET ok = ok + ?, defeito = defeito + ?, perdido = perdido + ? WHERE id = ?'),
  fechar: db.prepare('UPDATE emprestimos SET fechado_em = ? WHERE id = ?'),
  cancelar: db.prepare('UPDATE emprestimos SET cancelado = 1, fechado_em = ? WHERE id = ?'),
  responsavel: db.prepare(
    'UPDATE emprestimos SET resp_id = @id, resp_nome = @nome, resp_email = @email, resp_setor = @setor, resp_login = @login WHERE id = @empId'
  ),
  renovar: db.prepare('UPDATE emprestimos SET prazo = ?, renovacoes = renovacoes + 1 WHERE id = ?'),
  itemQty: db.prepare('UPDATE items SET qty = qty + @uso, qty_defeito = qty_defeito + @defeito, updated_at = @now WHERE id = @id'),
  pessoaById: db.prepare('SELECT * FROM pessoas WHERE id = ?'),
  pessoaByLogin: db.prepare("SELECT * FROM pessoas WHERE login = ? COLLATE NOCASE AND login <> ''"),
  insPessoa: db.prepare(
    `INSERT INTO pessoas (login, nome, email, tipo, setor, matricula, telefone, fonte, atualizado_em)
     VALUES (@login, @nome, @email, @tipo, @setor, @matricula, @telefone, @fonte, @now)`
  ),
  updPessoa: db.prepare(
    `UPDATE pessoas SET nome = @nome, email = @email, tipo = @tipo, setor = @setor, matricula = @matricula,
       telefone = @telefone, fonte = @fonte, atualizado_em = @now WHERE id = @id`
  ),
  pessoas: db.prepare('SELECT * FROM pessoas ORDER BY atualizado_em DESC'),
};

const pend = (l) => l.qtd - l.ok - l.defeito - l.perdido;

/** Estado calculado na hora (prazo × relógio). */
export function estadoDe(e, linhas, now = Date.now()) {
  if (e.cancelado) return 'cancelado';
  const pendente = linhas.reduce((n, l) => n + pend(l), 0);
  if (pendente === 0) return linhas.some((l) => l.defeito > 0 || l.perdido > 0) ? 'devolvido_ocorrencia' : 'devolvido';
  if (e.prazo < now) return 'atrasado';
  if (e.prazo <= fimDoDia(now)) return 'vence_hoje';
  return 'em_dia';
}

const linhaRow = (l) => ({
  id: l.id,
  itemId: l.item_id,
  item: l.item_nome,
  categoria: l.item_categoria,
  unidade: l.item_unidade,
  fotoTs: l.item_foto_ts ?? null,
  qtd: l.qtd,
  tombos: l.tombos,
  ok: l.ok,
  defeito: l.defeito,
  perdido: l.perdido,
  pendente: pend(l),
});

function empRow(e, linhas, eventos) {
  const now = Date.now();
  const estado = estadoDe(e, linhas, now);
  const ativo = estado === 'em_dia' || estado === 'vence_hoje' || estado === 'atrasado';
  return {
    id: e.id,
    pessoa: {
      id: e.pessoa_id,
      nome: e.pessoa_nome,
      tipo: e.pessoa_tipo,
      setor: e.pessoa_setor,
      email: e.pessoa_email,
      login: e.pessoa_login,
      matricula: e.pessoa_matricula,
      telefone: e.pessoa_telefone,
    },
    responsavel: e.resp_nome
      ? { id: e.resp_id ?? null, nome: e.resp_nome, email: e.resp_email, setor: e.resp_setor, login: e.resp_login }
      : null,
    finalidade: e.finalidade,
    saiuEm: e.saiu_em,
    prazo: e.prazo,
    criadoPor: e.criado_por,
    fechadoEm: e.fechado_em ?? null,
    cancelado: !!e.cancelado,
    renovacoes: e.renovacoes,
    estado,
    ativo,
    parcial: ativo && linhas.some((l) => l.ok + l.defeito + l.perdido > 0),
    diasAtraso: estado === 'atrasado' ? Math.max(1, Math.floor((fimDoDia(now) - fimDoDia(e.prazo)) / DIA)) : 0,
    diasRestantes: ativo && estado !== 'atrasado' ? Math.round((fimDoDia(e.prazo) - fimDoDia(now)) / DIA) : 0,
    pendente: linhas.reduce((n, l) => n + pend(l), 0),
    itens: linhas.map(linhaRow),
    ...(eventos
      ? { eventos: eventos.map((v) => ({ id: v.id, tipo: v.tipo, detalhe: v.detalhe, who: v.who, ts: v.ts })) }
      : {}),
  };
}

const pessoaRow = (p) =>
  p && {
    id: p.id,
    login: p.login ?? '',
    nome: p.nome,
    email: p.email,
    tipo: p.tipo,
    setor: p.setor,
    matricula: p.matricula,
    telefone: p.telefone,
    fonte: p.fonte,
  };

export function detalhe(id) {
  const e = q.emp.get(id);
  return e ? empRow(e, q.linhas.all(id), q.eventos.all(id)) : null;
}

/** Todos os empréstimos (com itens), para a lista; filtra no JS (volume de escola: poucos milhares). */
export function listar() {
  const porEmp = new Map();
  for (const l of q.todasLinhas.all()) {
    if (!porEmp.has(l.emprestimo_id)) porEmp.set(l.emprestimo_id, []);
    porEmp.get(l.emprestimo_id).push(l);
  }
  return q.all.all().map((e) => empRow(e, porEmp.get(e.id) ?? []));
}

/** Itens com algo emprestado agora → [{emprestimoId, pessoa, qtd, prazo, estado}] (para o detalhe do item). */
export function comQuemEsta(itemId) {
  return listar()
    .filter((e) => e.ativo)
    .flatMap((e) =>
      e.itens
        .filter((l) => l.itemId === itemId && l.pendente > 0)
        .map((l) => ({ emprestimoId: e.id, pessoa: e.pessoa.nome, tipo: e.pessoa.tipo, qtd: l.pendente, tombos: l.tombos, prazo: e.prazo, estado: e.estado }))
    );
}

const fmtData = (ms) => new Date(ms).toLocaleDateString('pt-BR');

// ---------------------------------------------------------------- rotas

export function registrarRotasEmprestimos(api, { h, HttpError, parseText, parseNote, exige }) {
  const parseQtd = (v, label) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, `${label}: número inteiro ≥ 0`, { code: 'quantidade_invalida' });
    return n;
  };
  const parsePrazo = (v, saiuEm) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, 'Informe o prazo de devolução', { code: 'prazo_invalido' });
    const prazo = fimDoDia(n);
    if (prazo < fimDoDia(saiuEm)) throw new HttpError(400, 'O prazo não pode ser antes de hoje', { code: 'prazo_invalido' });
    if (prazo > saiuEm + 3 * 365 * DIA) throw new HttpError(400, 'Prazo longo demais (máx. 3 anos)', { code: 'prazo_invalido' });
    return prazo;
  };
  const getEmp = (id) => {
    const e = q.emp.get(Number.parseInt(id, 10));
    if (!e) throw new HttpError(404, 'Empréstimo não encontrado');
    return e;
  };

  /** Pessoa do payload: {id} (já cadastrada) ou os dados (do AD ou digitados) → upsert. */
  function resolverPessoa(p, now) {
    if (!p || typeof p !== 'object') throw new HttpError(400, 'Escolha para quem é o empréstimo', { code: 'sem_pessoa' });
    if (p.id && !p.nome) {
      const ex = q.pessoaById.get(Number(p.id));
      if (!ex) throw new HttpError(404, 'Pessoa não encontrada');
      return ex;
    }
    const dados = {
      login: parseText(p.login, 'Login', 80) || null,
      nome: parseText(p.nome, 'Nome', 120),
      email: parseText(p.email, 'E-mail', 160),
      tipo: TIPOS_PESSOA.includes(p.tipo) ? p.tipo : 'outro',
      setor: parseText(p.setor, 'Turma/setor', 120),
      matricula: parseText(p.matricula, 'Matrícula', 60),
      telefone: parseText(p.telefone, 'Telefone', 40),
      fonte: p.fonte === 'ad' ? 'ad' : 'manual',
      now,
    };
    if (!dados.nome) throw new HttpError(400, 'Informe o nome da pessoa', { code: 'sem_nome' });
    const ex = (dados.login && q.pessoaByLogin.get(dados.login)) || (p.id ? q.pessoaById.get(Number(p.id)) : null);
    if (ex) {
      q.updPessoa.run({ ...dados, id: ex.id });
      return q.pessoaById.get(ex.id);
    }
    const info = q.insPessoa.run(dados);
    return q.pessoaById.get(info.lastInsertRowid);
  }

  /** Professor(a) responsável (opcional; só para estudante). Vazio → null. */
  function resolverResponsavel(r, pessoa, now) {
    if (r == null || r === '' || (typeof r === 'object' && !r.id && !String(r.nome ?? '').trim())) return null;
    if (pessoa.tipo !== 'estudante') {
      throw new HttpError(400, 'Professor(a) responsável só se aplica a estudante', { code: 'responsavel_invalido' });
    }
    const resp = resolverPessoa({ ...r, tipo: r.tipo ?? 'professor' }, now);
    if (resp.id === pessoa.id) throw new HttpError(400, 'O responsável não pode ser o próprio estudante', { code: 'responsavel_invalido' });
    if (resp.tipo !== 'professor') {
      throw new HttpError(400, `${resp.nome} não está como professor(a)`, { code: 'responsavel_invalido' });
    }
    return resp;
  }
  const respParams = (resp) => ({
    id: resp?.id ?? null,
    nome: resp?.nome ?? '',
    email: resp?.email ?? '',
    setor: resp?.setor ?? '',
    login: resp?.login ?? '',
  });

  // ---------- pessoas ----------

  /** Busca no AD (se configurado) + pessoas já usadas antes. O AD fora do ar não impede o resto. */
  api.get(
    '/pessoas',
    h(async (req, res) => {
      const termo = String(req.query.q ?? '').trim().slice(0, 80);
      const key = normalizeName(termo);
      const locais = q.pessoas
        .all()
        .filter((p) => !key || normalizeName(`${p.nome} ${p.login ?? ''} ${p.email} ${p.matricula} ${p.setor}`).includes(key))
        .slice(0, 20)
        .map(pessoaRow);
      let ad = [];
      let aviso = null;
      const configurado = adConfigurado();
      if (configurado && termo.length >= 2) {
        // AD fora do ar ou senha recusada: o disjuntor responde na hora (só as pessoas daqui + aviso)
        ({ resultados: ad, aviso } = await buscarADComAviso(termo, req.query.tipo ? 40 : 20));
      }
      // junta: quem veio do AD e já existe aqui fica com o id local
      const porLogin = new Map(locais.filter((p) => p.login).map((p) => [p.login.toLowerCase(), p]));
      const resultados = [
        ...ad.map((p) => {
          const loc = porLogin.get(p.login.toLowerCase()) ?? pessoaRow(q.pessoaByLogin.get(p.login));
          return { ...p, id: loc?.id ?? null };
        }),
        ...locais.filter((p) => !p.login || !ad.some((a) => a.login.toLowerCase() === p.login.toLowerCase())),
      ];
      const tipo = TIPOS_PESSOA.includes(req.query.tipo) ? req.query.tipo : null;
      res.json({ resultados: tipo ? resultados.filter((p) => p.tipo === tipo) : resultados, adConfigurado: configurado, aviso });
    })
  );

  // ---------- configuração do AD ----------

  // suspenso: aviso quando as buscas estão pulando o AD (sem resposta ou senha recusada), senão null
  api.get('/ad/config', (_req, res) => res.json({ ...adConfig(), suspenso: adPulado() }));
  api.put(
    '/ad/config',
    exige('ad.configurar'),
    h((req, res) => {
      const b = req.body ?? {};
      if (b.url && !/^ldaps?:\/\/[^\s]+$/i.test(String(b.url).trim())) {
        throw new HttpError(400, 'Endereço deve começar com ldap:// ou ldaps://', { code: 'url_invalida' });
      }
      const travado = mudancaTravada(b);
      if (travado) throw new HttpError(400, travado, { code: 'ad_travado' });
      const { senhaApagada } = salvarAdConfig(b, req.user.name);
      res.json({ ...adConfig(), suspenso: adPulado(), senhaApagada });
    })
  );
  api.post(
    '/ad/testar',
    exige('ad.configurar'),
    h(async (req, res) => {
      if (!adConfigurado()) throw new HttpError(400, 'Preencha o endereço e a base de busca primeiro', { code: 'ad_nao_configurado' });
      try {
        res.json(await testarAD(String(req.body?.amostra ?? 'a').slice(0, 40) || 'a'));
      } catch (err) {
        res.status(502).json({ ok: false, error: explicarErroAd(err) });
      }
    })
  );

  // ---------- empréstimos ----------

  api.get('/emprestimos', (_req, res) => res.json(listar()));

  api.get(
    '/emprestimos/:id',
    h((req, res) => {
      const e = getEmp(req.params.id);
      res.json(detalhe(e.id));
    })
  );

  api.get(
    '/items/:id/emprestimos',
    h((req, res) => res.json(comQuemEsta(Number.parseInt(req.params.id, 10))))
  );

  /** { pessoa, itens: [{itemId, qtd, tombos}], prazo (ms), finalidade } */
  api.post(
    '/emprestimos',
    exige('emprestimo.criar'),
    h((req, res) => {
      const b = req.body ?? {};
      const now = Date.now();
      const prazo = parsePrazo(b.prazo, now);
      const finalidade = parseNote(b.finalidade);
      const linhas = Array.isArray(b.itens) ? b.itens : [];
      if (!linhas.length) throw new HttpError(400, 'Escolha ao menos um item', { code: 'sem_itens' });
      if (linhas.length > 50) throw new HttpError(400, 'Itens demais num empréstimo');
      const id = db.transaction(() => {
        const pessoa = resolverPessoa(b.pessoa, now);
        const info = q.insEmp.run({
          pessoaId: pessoa.id,
          nome: pessoa.nome,
          tipo: pessoa.tipo,
          setor: pessoa.setor,
          email: pessoa.email,
          login: pessoa.login ?? '',
          matricula: pessoa.matricula,
          telefone: pessoa.telefone,
          finalidade,
          saiuEm: now,
          prazo,
          criadoPor: req.user.name,
        });
        const empId = info.lastInsertRowid;
        const resp = resolverResponsavel(b.responsavel, pessoa, now);
        if (resp) q.responsavel.run({ ...respParams(resp), empId });
        const partes = [];
        // o mesmo item pode vir em mais de uma linha (ex.: uma por tombo): o item é relido a cada
        // linha e já reflete a baixa das anteriores, então basta comparar com o que sobrou
        const pedido = new Map(); // itemId → { antes: item como estava antes deste empréstimo, qtd }
        for (const l of linhas) {
          const itemId = Number.parseInt(l?.itemId, 10);
          const it = stmts.itemById.get(itemId);
          if (!it) throw new HttpError(404, 'Item não encontrado');
          const qtd = parseQtd(l.qtd, it.name);
          if (qtd < 1) throw new HttpError(400, `${it.name}: quantidade deve ser pelo menos 1`, { code: 'quantidade_invalida' });
          const ja = pedido.get(itemId) ?? { antes: itemRow(it), qtd: 0 };
          if (it.qty < qtd) {
            const saldo = ja.antes.qty;
            throw new HttpError(
              409,
              ja.qtd
                ? `${it.name}: ${ja.qtd + qtd} ${it.unit} pedidas neste empréstimo, só há ${saldo} em condições de uso`
                : `${it.name}: só há ${saldo} ${it.unit} em condições de uso`,
              // o item como está de fato (a transação é desfeita), para a tela se atualizar
              { code: 'sem_saldo', item: ja.antes }
            );
          }
          pedido.set(itemId, { antes: ja.antes, qtd: ja.qtd + qtd });
          const tombos = parseText(l.tombos, 'Tombos', 2000);
          q.insLinha.run(empId, itemId, qtd, tombos);
          q.itemQty.run({ id: itemId, uso: -qtd, defeito: 0, now });
          recordMovement({
            itemId, kind: 'emprestimo', delta: -qtd,
            note: `Empréstimo #${empId} → ${pessoa.nome}${tombos ? ` (${tombos.replace(/\n/g, ', ')})` : ''}`,
            who: req.user.name, ts: now,
          });
          partes.push(`${qtd} ${it.unit} ${it.name}`);
        }
        q.insEvento.run(
          empId, 'saida',
          `${partes.join(' · ')} · prazo ${fmtData(prazo)}${resp ? ` · responsável: ${resp.nome}` : ''}`,
          req.user.name, now
        );
        return empId;
      })();
      res.status(201).json(detalhe(id));
    })
  );

  /** { linhas: [{id, ok, defeito, perdido}], observacao } — devolução total ou parcial */
  api.post(
    '/emprestimos/:id/devolver',
    exige('emprestimo.devolver'),
    h((req, res) => {
      const b = req.body ?? {};
      const obs = parseNote(b.observacao);
      const now = Date.now();
      const out = db.transaction(() => {
        const e = getEmp(req.params.id);
        if (e.cancelado) throw new HttpError(409, 'Empréstimo cancelado', { code: 'cancelado' });
        const linhas = Array.isArray(b.linhas) ? b.linhas : [];
        const partes = [];
        let algo = 0;
        for (const r of linhas) {
          const l = q.linha.get(Number(r?.id), e.id);
          if (!l) throw new HttpError(404, 'Linha do empréstimo não encontrada');
          const ok = parseQtd(r.ok ?? 0, 'Bons');
          const def = parseQtd(r.defeito ?? 0, 'Com defeito');
          const perd = parseQtd(r.perdido ?? 0, 'Perdidos');
          if (ok + def + perd === 0) continue;
          const it = stmts.itemById.get(l.item_id);
          if (ok + def + perd > pend(l)) {
            throw new HttpError(400, `${it.name}: só faltam ${pend(l)} para devolver`, { code: 'devolucao_maior' });
          }
          q.devolveLinha.run(ok, def, perd, l.id);
          if (ok || def) {
            q.itemQty.run({ id: l.item_id, uso: ok, defeito: def, now });
            recordMovement({
              itemId: l.item_id, kind: 'devolucao', delta: ok, dDefeito: def,
              note: `Devolução #${e.id} · ${e.pessoa_nome}${obs ? ` · ${obs}` : ''}`, who: req.user.name, ts: now,
            });
          }
          if (perd) {
            recordMovement({
              itemId: l.item_id, kind: 'perda', delta: 0,
              note: `Não devolvido/perdido: ${perd} ${it.unit} · empréstimo #${e.id} · ${e.pessoa_nome}${obs ? ` · ${obs}` : ''}`,
              who: req.user.name, ts: now,
            });
          }
          algo += ok + def + perd;
          partes.push(
            [`${it.name}:`, ok && `${ok} ok`, def && `${def} com defeito`, perd && `${perd} perdido(s)`].filter(Boolean).join(' ')
          );
        }
        if (!algo) throw new HttpError(400, 'Informe o que voltou', { code: 'devolucao_vazia' });
        q.insEvento.run(e.id, 'devolucao', [partes.join(' · '), obs].filter(Boolean).join(' — '), req.user.name, now);
        const restante = q.linhas.all(e.id).reduce((n, l) => n + pend(l), 0);
        if (restante === 0) q.fechar.run(now, e.id);
        return detalhe(e.id);
      })();
      res.json(out);
    })
  );

  /** { prazo } */
  api.post(
    '/emprestimos/:id/renovar',
    exige('emprestimo.renovar'),
    h((req, res) => {
      const now = Date.now();
      const out = db.transaction(() => {
        const e = getEmp(req.params.id);
        const d = detalhe(e.id);
        if (!d.ativo) throw new HttpError(409, 'Só dá para renovar um empréstimo em aberto', { code: 'fechado' });
        const prazo = parsePrazo(req.body?.prazo, now);
        q.renovar.run(prazo, e.id);
        q.insEvento.run(e.id, 'renovacao', `Prazo ${fmtData(e.prazo)} → ${fmtData(prazo)}`, req.user.name, now);
        return detalhe(e.id);
      })();
      res.json(out);
    })
  );

  /** Vincular, trocar ou tirar o(a) professor(a) responsável: { responsavel: {...} | null } */
  api.put(
    '/emprestimos/:id/responsavel',
    exige('emprestimo.responsavel'),
    h((req, res) => {
      const now = Date.now();
      const out = db.transaction(() => {
        const e = getEmp(req.params.id);
        if (e.cancelado) throw new HttpError(409, 'Empréstimo cancelado', { code: 'cancelado' });
        const aluno = q.pessoaById.get(e.pessoa_id) ?? { id: e.pessoa_id, tipo: e.pessoa_tipo };
        const resp = resolverResponsavel(req.body?.responsavel, { ...aluno, tipo: e.pessoa_tipo }, now);
        if ((resp?.id ?? null) === (e.resp_id ?? null) && (resp?.nome ?? '') === e.resp_nome) return detalhe(e.id);
        q.responsavel.run({ ...respParams(resp), empId: e.id });
        const det = resp
          ? e.resp_nome ? `${e.resp_nome} → ${resp.nome}` : resp.nome
          : `${e.resp_nome} removido(a)`;
        q.insEvento.run(e.id, 'responsavel', det, req.user.name, now);
        return detalhe(e.id);
      })();
      res.json(out);
    })
  );

  /**
   * Quem não pode cancelar (bolsista) ainda pode DESFAZER o empréstimo que acabou de registrar: o
   * próprio, em até 10 minutos (o "Desfazer" do aviso usa esta rota).
   */
  const desfazendoProprio = (req) => {
    if (!pode(req.user, 'desfazer')) return false;
    const e = q.emp.get(Number.parseInt(req.params.id, 10));
    return !!e && e.criado_por === req.user.name && Date.now() - e.saiu_em <= UNDO_MS;
  };

  /** Registrado por engano: devolve tudo ao estoque. Só sem devolução registrada. */
  api.post(
    '/emprestimos/:id/cancelar',
    exige('emprestimo.cancelar', { ou: desfazendoProprio }),
    h((req, res) => {
      const now = Date.now();
      const motivo = parseNote(req.body?.motivo);
      const out = db.transaction(() => {
        const e = getEmp(req.params.id);
        if (e.cancelado) throw new HttpError(409, 'Já cancelado', { code: 'cancelado' });
        const linhas = q.linhas.all(e.id);
        if (linhas.some((l) => l.ok + l.defeito + l.perdido > 0)) {
          throw new HttpError(409, 'Já houve devolução neste empréstimo: registre a devolução do resto', { code: 'tem_devolucao' });
        }
        for (const l of linhas) {
          q.itemQty.run({ id: l.item_id, uso: l.qtd, defeito: 0, now });
          recordMovement({
            itemId: l.item_id, kind: 'devolucao', delta: l.qtd,
            note: `Empréstimo #${e.id} cancelado${motivo ? ` · ${motivo}` : ''}`, who: req.user.name, ts: now,
          });
        }
        q.cancelar.run(now, e.id);
        q.insEvento.run(e.id, 'cancelamento', motivo, req.user.name, now);
        return detalhe(e.id);
      })();
      res.json(out);
    })
  );

  /** Anotação ou registro de cobrança: { tipo: 'nota' | 'cobranca', detalhe } */
  api.post(
    '/emprestimos/:id/eventos',
    exige('emprestimo.anotar'),
    h((req, res) => {
      const e = getEmp(req.params.id);
      const tipo = req.body?.tipo === 'cobranca' ? 'cobranca' : 'nota';
      const det = parseNote(req.body?.detalhe);
      if (tipo === 'nota' && !det) throw new HttpError(400, 'Escreva a anotação');
      q.insEvento.run(e.id, tipo, det, req.user.name, Date.now());
      res.json(detalhe(e.id));
    })
  );
}

export { TIPO_LABEL };
