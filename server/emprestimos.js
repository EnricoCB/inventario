// Empréstimos de equipamento: para quem (AD ou cadastro à mão), o quê (itens, quantidades e tombos),
// até quando, e o que voltou (bom, com defeito, perdido). As unidades emprestadas saem de "em uso" e
// voltam para "em uso" ou "com defeito" na devolução; o total do item continua contando o que está fora.
import { db, getSetting, setSetting } from './db.js';
import { stmts, itemRow, recordMovement, UNDO_MS } from './model.js';
import { ehBalcao, pode } from './permissoes.js';
import { adConfig, adConfigurado, adSuspensoMotivo, buscarADComAviso, explicarErroAd, mudancaTravada, salvarAdConfig, testarAD } from './ad.js';
import { acharPatrimonio, anotarPatrimonio, chaveTombo, listaTombos, normalizeName, parsePatrimonios, problemaPatrimonio, rotuloPatrimonio } from './normalize.js';
import { kitsDoEmprestimo } from './kits.js';

export const TIPOS_PESSOA = ['estudante', 'professor', 'funcionario', 'outro'];
/** Quem pode ser responsável por um(a) estudante: professor(a) ou servidor(a) (tipo funcionário). */
export const TIPOS_RESPONSAVEL = ['professor', 'funcionario'];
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
  devolveLinha: db.prepare(
    `UPDATE emprestimo_itens SET ok = ok + @ok, defeito = defeito + @defeito, perdido = perdido + @perdido,
       tombos_devolvidos = @devolvidos, tombos_defeito = @tDefeito, tombos_perdidos = @tPerdidos WHERE id = @id`
  ),
  /** linhas do item ainda com algo fora (empréstimos não cancelados), com quem levou */
  foraDoItem: db.prepare(
    `SELECT ei.*, e.pessoa_nome FROM emprestimo_itens ei JOIN emprestimos e ON e.id = ei.emprestimo_id
     WHERE ei.item_id = ? AND e.cancelado = 0 AND ei.qtd - ei.ok - ei.defeito - ei.perdido > 0 ORDER BY ei.id`
  ),
  setPatrimonios: db.prepare('UPDATE items SET patrimonios = ?, updated_at = ? WHERE id = ?'),
  setKit: db.prepare('UPDATE emprestimos SET kit_nome = ?, kit_ids = ? WHERE id = ?'),
  fechar: db.prepare('UPDATE emprestimos SET fechado_em = ? WHERE id = ?'),
  cancelar: db.prepare('UPDATE emprestimos SET cancelado = 1, fechado_em = ? WHERE id = ?'),
  responsavel: db.prepare(
    'UPDATE emprestimos SET resp_id = @id, resp_nome = @nome, resp_email = @email, resp_setor = @setor, resp_login = @login, resp_tipo = @tipo WHERE id = @empId'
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
  pessoasPorId: db.prepare('SELECT * FROM pessoas ORDER BY id'),
  updPessoaLogin: db.prepare(
    `UPDATE pessoas SET login = @login, nome = @nome, email = @email, tipo = @tipo, setor = @setor, matricula = @matricula,
       telefone = @telefone, fonte = @fonte, atualizado_em = @now WHERE id = @id`
  ),
  delPessoa: db.prepare('DELETE FROM pessoas WHERE id = ?'),
  empsDaPessoa: db.prepare('SELECT * FROM emprestimos WHERE pessoa_id = ? ORDER BY saiu_em DESC, id DESC'),
  nEmpsDaPessoa: db.prepare('SELECT COUNT(*) AS n FROM emprestimos WHERE pessoa_id = ? AND cancelado = 0'),
  ultimaDevolucao: db.prepare("SELECT MAX(ts) AS ts FROM emprestimo_eventos WHERE emprestimo_id = ? AND tipo = 'devolucao'"),
  /** por empréstimo (não cancelado) das pessoas pedidas: pendente, ocorrências e quando voltou */
  pendPorPessoa: db.prepare(
    `SELECT e.pessoa_id AS pid, e.id, e.prazo, e.saiu_em, e.fechado_em,
       SUM(ei.qtd - ei.ok - ei.defeito - ei.perdido) AS pendente,
       SUM(ei.defeito + ei.perdido) AS ocorr,
       (SELECT MAX(v.ts) FROM emprestimo_eventos v WHERE v.emprestimo_id = e.id AND v.tipo = 'devolucao') AS dev_ts
     FROM emprestimos e JOIN emprestimo_itens ei ON ei.emprestimo_id = e.id
     WHERE e.cancelado = 0 AND e.pessoa_id IN (SELECT value FROM json_each(?))
     GROUP BY e.id`
  ),
};

const pend = (l) => l.qtd - l.ok - l.defeito - l.perdido;

/**
 * Tombos da linha que ainda estão fora: os que saíram e não constam em tombos_devolvidos. Linha toda
 * devolvida (inclusive as antigas, de antes do controle por tombo) ou empréstimo cancelado: nenhum.
 * Devolução parcial antiga, sem dizer qual tombo voltou: todos continuam fora (não dá para saber).
 */
export function tombosForaDaLinha(l, cancelado = false) {
  if (cancelado || pend(l) <= 0) return [];
  const voltaram = new Set(listaTombos(l.tombos_devolvidos).map(chaveTombo));
  return listaTombos(l.tombos).filter((t) => !voltaram.has(chaveTombo(t)));
}

/** Chave do bem: a da linha de patrimônio que ele identifica (tombo ou nº de série), senão a do texto. */
const chaveDoBem = (rows, t) => {
  const p = acharPatrimonio(rows, t);
  return chaveTombo(p ? rotuloPatrimonio(p) || t : t);
};

/** Tombos do item que estão emprestados agora: chave → { tombo, emprestimoId, pessoa }. */
export function tombosForaDoItem(itemId, rows = parsePatrimonios(stmts.itemById.get(itemId)?.patrimonios)) {
  const out = new Map();
  for (const l of q.foraDoItem.all(itemId)) {
    for (const t of tombosForaDaLinha(l)) {
      const k = chaveDoBem(rows, t);
      if (k && !out.has(k)) out.set(k, { tombo: t, emprestimoId: l.emprestimo_id, pessoa: l.pessoa_nome });
    }
  }
  return out;
}

/** Estado calculado na hora (prazo × relógio). */
export function estadoDe(e, linhas, now = Date.now()) {
  if (e.cancelado) return 'cancelado';
  const pendente = linhas.reduce((n, l) => n + pend(l), 0);
  if (pendente === 0) return linhas.some((l) => l.defeito > 0 || l.perdido > 0) ? 'devolvido_ocorrencia' : 'devolvido';
  if (e.prazo < now) return 'atrasado';
  if (e.prazo <= fimDoDia(now)) return 'vence_hoje';
  return 'em_dia';
}

const linhaRow = (l, cancelado) => ({
  id: l.id,
  itemId: l.item_id,
  item: l.item_nome,
  categoria: l.item_categoria,
  unidade: l.item_unidade,
  fotoTs: l.item_foto_ts ?? null,
  qtd: l.qtd,
  tombos: l.tombos,
  /** tombos que já voltaram (bons, com defeito ou perdidos) — "5110, 5111" */
  tombosDevolvidos: l.tombos_devolvidos ?? '',
  /** tombos que ainda estão com a pessoa */
  tombosFora: tombosForaDaLinha(l, cancelado),
  /** dos devolvidos, os que voltaram com defeito / os perdidos (só os identificados) */
  tombosDefeito: l.tombos_defeito ?? '',
  tombosPerdidos: l.tombos_perdidos ?? '',
  ok: l.ok,
  defeito: l.defeito,
  perdido: l.perdido,
  pendente: pend(l),
});

const idsDeKit = (s) => {
  try {
    const v = JSON.parse(s || '[]');
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x) && x > 0) : [];
  } catch {
    return [];
  }
};

/**
 * Tombos de uma ocorrência (perda ou defeito) da linha: os identificados na devolução (tombos_perdidos /
 * tombos_defeito). Sem essa informação (linhas antigas, ou devolução que não disse qual bem foi qual),
 * só dá para afirmar quando a linha INTEIRA terminou nesse estado; senão, nenhum tombo é citado.
 */
function tombosDaOcorrencia(l, estado) {
  const ident = listaTombos(estado === 'perdido' ? l.tombos_perdidos : l.tombos_defeito);
  if (ident.length) return ident.join(', ');
  return l[estado] === l.qtd ? listaTombos(l.tombos).join(', ') : '';
}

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
      ? {
          id: e.resp_id ?? null,
          nome: e.resp_nome,
          email: e.resp_email,
          setor: e.resp_setor,
          login: e.resp_login,
          tipo: e.resp_tipo === 'funcionario' ? 'funcionario' : 'professor',
        }
      : null,
    finalidade: e.finalidade,
    /** kit(s) de onde saiu ("Notebook completo"); '' = montado item a item */
    kitNome: e.kit_nome ?? '',
    /** ids desses kits ([] nos empréstimos de antes desta coluna) */
    kitIds: idsDeKit(e.kit_ids),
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
    itens: linhas.map((l) => linhaRow(l, !!e.cancelado)),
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

// ---------------------------------------------------------------- pessoas: sem duplicar

/** Matrícula comparável: só letras e números, sem zeros à esquerda ("02024.015" = "2024015"). */
export const chaveMatricula = (s) => normalizeName(s).replace(/[^a-z0-9]/g, '').replace(/^0+/, '');
export const chaveEmail = (s) => String(s ?? '').trim().toLowerCase();
const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const palavras = (nome) => normalizeName(nome).split(' ').filter((w) => w && !PALAVRAS_VAZIAS.has(w));
const primeiroNome = (nome) => palavras(nome)[0] ?? '';
const mesmoLogin = (a, b) => !a || !b || a.toLowerCase() === b.toLowerCase();

/**
 * A pessoa já cadastrada que corresponde a estes dados, na ordem: login; matrícula (normalizada);
 * e-mail (normalizado); nome normalizado + mesmo tipo + mesma turma/setor. Matrícula e e-mail só valem
 * com o mesmo primeiro nome (um número digitado errado não junta duas pessoas), e um cadastro com OUTRO
 * login do AD nunca é reaproveitado. Mais de um candidato (duplicados antigos): o de menor id.
 */
export function acharPessoaExistente(d, cadastradas = q.pessoasPorId.all()) {
  if (d.login) {
    const ex = q.pessoaByLogin.get(d.login);
    if (ex) return { pessoa: ex, motivo: 'login' };
  }
  const todos = cadastradas.filter((p) => mesmoLogin(d.login, p.login));
  const pn = primeiroNome(d.nome);
  const mat = chaveMatricula(d.matricula);
  if (mat) {
    const ex = todos.find((p) => chaveMatricula(p.matricula) === mat && (!pn || primeiroNome(p.nome) === pn));
    if (ex) return { pessoa: ex, motivo: 'matricula' };
  }
  const em = chaveEmail(d.email);
  if (em) {
    const ex = todos.find((p) => chaveEmail(p.email) === em && (!pn || primeiroNome(p.nome) === pn));
    if (ex) return { pessoa: ex, motivo: 'email' };
  }
  const nome = normalizeName(d.nome);
  if (!nome) return null;
  const setor = normalizeName(d.setor);
  const ex = todos.find((p) => normalizeName(p.nome) === nome && p.tipo === d.tipo && normalizeName(p.setor) === setor);
  return ex ? { pessoa: ex, motivo: 'nome' } : null;
}

export const MOTIVO_PARECIDA = {
  login: 'mesmo login',
  matricula: 'mesma matrícula',
  email: 'mesmo e-mail',
  nome: 'mesmo nome, tipo e turma/setor',
  nomeIgual: 'mesmo nome',
  parecido: 'nome parecido',
};

/**
 * Candidatas parecidas com o que está sendo digitado no cadastro à mão: a que o servidor vai
 * reaproveitar sozinho (automatica) e as de nome parecido (cada palavra digitada começa uma palavra do
 * nome cadastrado), para a pessoa escolher "usar este".
 */
export function pessoasParecidas(d, { excluir = null, limite = 5 } = {}) {
  const auto = acharPessoaExistente(d);
  const out = [];
  const vistos = new Set();
  const add = (p, motivo) => {
    if (!p || vistos.has(p.id) || p.id === excluir) return;
    vistos.add(p.id);
    out.push({ p, motivo });
  };
  if (auto) add(auto.pessoa, auto.motivo);
  const todos = q.pessoasPorId.all();
  const mat = chaveMatricula(d.matricula);
  const em = chaveEmail(d.email);
  for (const p of todos) {
    if (mat && chaveMatricula(p.matricula) === mat) add(p, 'matricula');
    if (em && chaveEmail(p.email) === em) add(p, 'email');
  }
  const nome = normalizeName(d.nome);
  const digitadas = palavras(d.nome);
  if (nome.length >= 3 && digitadas.length) {
    const iguais = [];
    const parecidas = [];
    for (const p of todos) {
      if (normalizeName(p.nome) === nome) iguais.push(p);
      else {
        const dele = palavras(p.nome);
        if (digitadas.every((w) => dele.some((x) => x.startsWith(w)))) parecidas.push(p);
      }
    }
    for (const p of iguais) add(p, 'nomeIgual');
    // mais recentes primeiro entre as parecidas
    for (const p of parecidas.sort((a, b) => b.atualizado_em - a.atualizado_em)) add(p, 'parecido');
  }
  const cont = contarPendencias(out.map((x) => x.p.id));
  return {
    automatica: auto && auto.pessoa.id !== excluir ? { ...pessoaRow(auto.pessoa), motivo: MOTIVO_PARECIDA[auto.motivo] } : null,
    parecidas: out.slice(0, limite).map(({ p, motivo }) => ({
      ...pessoaRow(p),
      motivo: MOTIVO_PARECIDA[motivo],
      automatica: !!auto && auto.pessoa.id === p.id,
      total: q.nEmpsDaPessoa.get(p.id).n,
      pendencias: cont.get(p.id),
    })),
  };
}

// ---------------------------------------------------------------- pendências e histórico

const ANO = 365 * DIA;
/** Regra quando quem vai levar tem empréstimo atrasado: 'avisar' (padrão) ou 'bloquear'. */
export const MODOS_PENDENCIA = ['avisar', 'bloquear'];
export const regraPendencia = () => {
  const m = getSetting('emp_pendencia_modo', 'avisar');
  return MODOS_PENDENCIA.includes(m) ? m : 'avisar';
};
export const regrasEmprestimo = () => ({
  modo: regraPendencia(),
  alteradoPor: getSetting('emp_regras_por', ''),
  alteradoEm: Number(getSetting('emp_regras_em', '')) || null,
});

/** Contagem por pessoa (selo da busca): { atrasados, abertos, ocorrencias (perda/defeito em 12 meses) }. */
export function contarPendencias(ids, now = Date.now()) {
  const out = new Map(ids.map((id) => [id, { atrasados: 0, abertos: 0, ocorrencias: 0 }]));
  if (!ids.length) return out;
  for (const r of q.pendPorPessoa.all(JSON.stringify(ids))) {
    const c = out.get(r.pid);
    if (!c) continue;
    if (r.pendente > 0) {
      if (r.prazo < now) c.atrasados += 1;
      else c.abertos += 1;
    }
    if (r.ocorr > 0 && (r.dev_ts ?? r.fechado_em ?? r.saiu_em) >= now - ANO) c.ocorrencias += 1;
  }
  return out;
}

/** Empréstimo em aberto, só com o que ainda está com a pessoa. */
const pendDe = (e) => ({
  id: e.id,
  saiuEm: e.saiuEm,
  prazo: e.prazo,
  estado: e.estado,
  diasAtraso: e.diasAtraso,
  diasRestantes: e.diasRestantes,
  itens: e.itens
    .filter((l) => l.pendente > 0)
    .map((l) => ({ itemId: l.itemId, item: l.item, unidade: l.unidade, qtd: l.pendente, tombos: l.tombosFora.join(', ') })),
});

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
/** "1 Notebook Lenovo ThinkPad E14 (tombo 5110) — #1, venceu há 3 dias" */
export const descreverAtraso = (p) =>
  `${p.itens.map((l) => `${l.qtd} ${l.item}${l.tombos ? ` (tombo ${l.tombos.replace(/\n/g, ', ')})` : ''}`).join(', ')} — #${p.id}, venceu há ${plural(p.diasAtraso, 'dia', 'dias')}`;

/** Atrasados da pessoa agora (para a regra do POST). */
function atrasadosDe(pessoaId) {
  return q.empsDaPessoa
    .all(pessoaId)
    .filter((e) => !e.cancelado)
    .map((e) => empRow(e, q.linhas.all(e.id)))
    .filter((e) => e.estado === 'atrasado')
    .map(pendDe);
}

/**
 * Tudo da pessoa: resumo (total, em aberto, atrasos já tidos, perdas), pendências (atrasados, em aberto,
 * perdas/defeitos dos últimos 12 meses), empréstimos (mais novos primeiro), professores responsáveis
 * dos últimos empréstimos e possíveis cadastros duplicados.
 */
export function historicoPessoa(id, user) {
  const p = q.pessoaById.get(id);
  if (!p) return null;
  const now = Date.now();
  const emps = q.empsDaPessoa.all(id).map((e) => empRow(e, q.linhas.all(e.id)));
  const validos = emps.filter((e) => !e.cancelado);
  const ocorrencias = [];
  let perdas = 0;
  let defeitos = 0;
  for (const e of validos) {
    const brutas = q.linhas.all(e.id).filter((l) => l.defeito > 0 || l.perdido > 0);
    if (!brutas.length) continue;
    const em = q.ultimaDevolucao.get(e.id)?.ts ?? e.fechadoEm ?? e.saiuEm;
    for (const l of brutas) {
      perdas += l.perdido;
      defeitos += l.defeito;
      if (em < now - ANO) continue;
      // só os tombos daquele estado: o bem que voltou bom não aparece como perdido
      const base = { emprestimoId: e.id, itemId: l.item_id, item: l.item_nome, unidade: l.item_unidade, em };
      if (l.perdido > 0) ocorrencias.push({ ...base, tombos: tombosDaOcorrencia(l, 'perdido'), tipo: 'perda', qtd: l.perdido });
      if (l.defeito > 0) ocorrencias.push({ ...base, tombos: tombosDaOcorrencia(l, 'defeito'), tipo: 'defeito', qtd: l.defeito });
    }
  }
  ocorrencias.sort((a, b) => b.em - a.em);
  const resp = new Map();
  for (const e of validos) {
    if (!e.responsavel) continue;
    const k = e.responsavel.id ?? normalizeName(e.responsavel.nome);
    const r = resp.get(k) ?? { ...e.responsavel, vezes: 0, ultimoEm: 0 };
    r.vezes += 1;
    r.ultimoEm = Math.max(r.ultimoEm, e.saiuEm);
    resp.set(k, r);
  }
  // possíveis duplicados: mesmo nome, matrícula ou e-mail (para "Juntar com…")
  const dup = [];
  const nome = normalizeName(p.nome);
  const mat = chaveMatricula(p.matricula);
  const em = chaveEmail(p.email);
  for (const o of q.pessoasPorId.all()) {
    if (o.id === p.id || !mesmoLogin(p.login, o.login)) continue;
    const motivo =
      mat && chaveMatricula(o.matricula) === mat ? 'matricula' :
      em && chaveEmail(o.email) === em ? 'email' :
      normalizeName(o.nome) === nome ? 'nomeIgual' : null;
    if (motivo) dup.push({ ...pessoaRow(o), motivo: MOTIVO_PARECIDA[motivo], total: q.nEmpsDaPessoa.get(o.id).n });
  }
  return {
    pessoa: { ...pessoaRow(p), atualizadoEm: p.atualizado_em },
    resumo: {
      total: validos.length,
      emAberto: validos.filter((e) => e.ativo).length,
      atrasados: validos.filter((e) => e.estado === 'atrasado').length,
      // atrasos já tidos: os atrasados de agora + os devolvidos depois do prazo
      atrasos: validos.filter((e) => e.estado === 'atrasado' || (e.fechadoEm != null && e.fechadoEm > e.prazo)).length,
      perdas,
      defeitos,
      ultimoEm: validos[0]?.saiuEm ?? null,
    },
    pendencias: {
      atrasados: validos.filter((e) => e.estado === 'atrasado').map(pendDe),
      abertos: validos.filter((e) => e.ativo && e.estado !== 'atrasado').map(pendDe),
      ocorrencias,
    },
    emprestimos: emps,
    responsaveis: [...resp.values()].sort((a, b) => b.ultimoEm - a.ultimoEm).slice(0, 3),
    possiveisDuplicados: dup.slice(0, 5),
    regra: { modo: regraPendencia(), podeLiberar: pode(user, 'emprestimo.liberarPendencia') },
  };
}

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
        // só os tombos que ainda estão com a pessoa (os que já voltaram saem da lista)
        .map((l) => ({ emprestimoId: e.id, pessoa: e.pessoa.nome, tipo: e.pessoa.tipo, qtd: l.pendente, tombos: l.tombosFora.join(', '), prazo: e.prazo, estado: e.estado }))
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
  /**
   * Tombos pedidos numa linha do empréstimo → texto gravado ("5110, 5111"). Recusa: tombo que não está
   * nos patrimônios do item (quando ele tem patrimônios), o mesmo tombo duas vezes no pedido, mais tombos
   * do que a quantidade e tombo que já está emprestado (o mesmo bem não sai para duas pessoas). Tombo
   * lido pelo nº de série é gravado pelo tombo da linha de patrimônio.
   */
  function conferirTombos(it, texto, qtd, ja) {
    const pedidos = listaTombos(texto);
    if (!pedidos.length) return '';
    const rows = parsePatrimonios(it.patrimonios);
    const temPatrimonio = rows.some((r) => rotuloPatrimonio(r));
    const out = [];
    for (const t of pedidos) {
      let rotulo = t;
      if (temPatrimonio) {
        const p = acharPatrimonio(rows, t);
        if (!p || !rotuloPatrimonio(p)) {
          throw new HttpError(400, `Tombo ${t} não está nos patrimônios de ${it.name}`, { code: 'tombo_inexistente', tombo: t });
        }
        rotulo = rotuloPatrimonio(p);
        // o bem anotado como perdido não sai de novo (a tela trava o chip; isto vale para qualquer cliente)
        if (problemaPatrimonio(p.obs) === 'perdido') {
          throw new HttpError(
            409,
            `Tombo ${rotulo} está anotado como perdido no patrimônio (${p.obs}). Corrija a observação do patrimônio se ele foi encontrado.`,
            { code: 'tombo_perdido', tombo: rotulo, obs: p.obs, itemId: it.id }
          );
        }
      }
      const k = chaveDoBem(rows, rotulo);
      if (ja.tombos.has(k)) throw new HttpError(400, `Tombo ${rotulo} aparece duas vezes neste empréstimo`, { code: 'tombo_repetido', tombo: rotulo });
      ja.tombos.add(k);
      out.push(rotulo);
    }
    if (out.length > qtd) {
      throw new HttpError(400, `${it.name}: ${out.length} tombos para ${qtd} ${it.unit} — ajuste a quantidade ou os tombos`, {
        code: 'tombos_demais',
      });
    }
    const fora = tombosForaDoItem(it.id, rows);
    for (const t of out) {
      const f = fora.get(chaveDoBem(rows, t));
      if (f) {
        throw new HttpError(409, `Tombo ${t} já está emprestado (#${f.emprestimoId}, ${f.pessoa})`, {
          code: 'tombo_emprestado',
          tombo: t,
          emprestimoId: f.emprestimoId,
          pessoa: f.pessoa,
          itemId: it.id,
        });
      }
    }
    return out.join(', ');
  }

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
      nome: parseText(p.nome, 'Nome', 120).replace(/\s+/g, ' '),
      email: parseText(p.email, 'E-mail', 160),
      tipo: TIPOS_PESSOA.includes(p.tipo) ? p.tipo : 'outro',
      setor: parseText(p.setor, 'Turma/setor', 120),
      matricula: parseText(p.matricula, 'Matrícula', 60),
      telefone: parseText(p.telefone, 'Telefone', 40),
      fonte: p.fonte === 'ad' ? 'ad' : 'manual',
      now,
    };
    if (!dados.nome) throw new HttpError(400, 'Informe o nome da pessoa', { code: 'sem_nome' });
    // quem já está cadastrado é reaproveitado (sem pessoa duplicada a cada cadastro à mão): login, o id
    // escolhido na busca, matrícula, e-mail ou nome + tipo + turma/setor (veja acharPessoaExistente)
    let ex = dados.login ? q.pessoaByLogin.get(dados.login) : null;
    if (!ex && p.id) {
      const porId = q.pessoaById.get(Number(p.id));
      if (porId && mesmoLogin(dados.login, porId.login)) ex = porId;
    }
    if (!ex) ex = acharPessoaExistente(dados)?.pessoa ?? null;
    if (ex) {
      q.updPessoaLogin.run({ ...juntarDados(ex, dados), id: ex.id, now });
      return q.pessoaById.get(ex.id);
    }
    const info = q.insPessoa.run(dados);
    return q.pessoaById.get(info.lastInsertRowid);
  }

  /**
   * Dados novos sobre um cadastro existente. Do AD: o AD manda (o que veio preenchido substitui) e o
   * cadastro passa a ser do AD (ganha o login). Digitado à mão: atualiza o que veio preenchido, mas não
   * mexe em cadastro do AD além de completar o que estiver vazio (ex.: telefone).
   */
  function juntarDados(ex, d) {
    const campos = ['nome', 'email', 'setor', 'matricula', 'telefone'];
    const out = { login: ex.login || d.login || null, tipo: ex.tipo, fonte: ex.fonte };
    // só caixa/acento/espaço diferente ("aluno  teste" × "Aluno Teste"): fica como estava
    const novo = (k) => (d[k] && normalizeName(d[k]) !== normalizeName(ex[k]) ? d[k] : ex[k] || d[k] || '');
    if (d.fonte === 'ad' || ex.fonte !== 'ad') {
      for (const k of campos) out[k] = novo(k);
      out.tipo = d.tipo;
      if (d.fonte === 'ad') {
        out.fonte = 'ad';
        out.login = d.login || ex.login || null;
      }
    } else {
      for (const k of campos) out[k] = ex[k] || d[k] || '';
    }
    return out;
  }

  /** Responsável — professor(a) ou servidor(a) — (opcional; só para estudante). Vazio → null. */
  function resolverResponsavel(r, pessoa, now) {
    if (r == null || r === '' || (typeof r === 'object' && !r.id && !String(r.nome ?? '').trim())) return null;
    if (pessoa.tipo !== 'estudante') {
      throw new HttpError(400, 'Responsável só se aplica a estudante', { code: 'responsavel_invalido' });
    }
    // o tipo vai como veio (sem tipo: professor(a)); um tipo errado é recusado abaixo e a transação desfaz
    const resp = resolverPessoa({ ...r, tipo: r.tipo ?? 'professor' }, now);
    if (resp.id === pessoa.id) throw new HttpError(400, 'O responsável não pode ser o próprio estudante', { code: 'responsavel_invalido' });
    if (!TIPOS_RESPONSAVEL.includes(resp.tipo)) {
      throw new HttpError(400, `${resp.nome} não está como professor(a) nem servidor(a)`, { code: 'responsavel_invalido' });
    }
    return resp;
  }
  const respParams = (resp) => ({
    id: resp?.id ?? null,
    nome: resp?.nome ?? '',
    email: resp?.email ?? '',
    setor: resp?.setor ?? '',
    login: resp?.login ?? '',
    tipo: resp?.tipo ?? '',
  });

  // ---------- pessoas ----------

  /** Busca no AD (se configurado) + pessoas já usadas antes. O AD fora do ar não impede o resto. */
  api.get(
    '/pessoas',
    h(async (req, res) => {
      const termo = String(req.query.q ?? '').trim().slice(0, 80);
      const key = normalizeName(termo);
      // balcão (autoatendimento): sem lista de "usadas recentemente" e sem selo de atraso de ninguém
      const balcao = ehBalcao(req.user);
      if (balcao && termo.length < 2) return res.json({ resultados: [], adConfigurado: adConfigurado(), aviso: null });
      // ?tipo=professor ou ?tipo=professor,funcionario (vários separados por vírgula)
      const tipos = String(req.query.tipo ?? '').split(',').filter((t) => TIPOS_PESSOA.includes(t));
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
        ({ resultados: ad, aviso } = await buscarADComAviso(termo, tipos.length ? 40 : 20));
      }
      // junta: quem veio do AD e já existe aqui fica com o id local (pelo login ou, se foi cadastrado à
      // mão antes, pela matrícula/e-mail — o mesmo critério do salvar, então não vira duas pessoas)
      const porLogin = new Map(locais.filter((p) => p.login).map((p) => [p.login.toLowerCase(), p]));
      const cadastradas = ad.length ? q.pessoasPorId.all() : [];
      const doAd = ad.map((p) => {
        const loc = porLogin.get(p.login.toLowerCase()) ?? acharPessoaExistente(p, cadastradas)?.pessoa;
        return { ...p, id: loc?.id ?? null };
      });
      const idsDoAd = new Set(doAd.map((p) => p.id).filter(Boolean));
      const resultados = [
        ...doAd,
        ...locais.filter((p) => !idsDoAd.has(p.id) && (!p.login || !ad.some((a) => a.login.toLowerCase() === p.login.toLowerCase()))),
      ];
      const lista = tipos.length ? resultados.filter((p) => tipos.includes(p.tipo)) : resultados;
      // selo discreto na busca ("1 atrasado"): contagem por pessoa já cadastrada
      const cont = contarPendencias(lista.map((p) => p.id).filter(Boolean));
      res.json({
        resultados: lista.map((p) => ({ ...p, pendencias: p.id && !balcao ? cont.get(p.id) : null })),
        adConfigurado: configurado,
        aviso,
      });
    })
  );

  // ---------- configuração do AD ----------

  // suspenso: por que as buscas estão pulando o AD (causa técnica e hora, para quem configura), senão null
  api.get('/ad/config', (_req, res) => res.json({ ...adConfig(), suspenso: adSuspensoMotivo() }));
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
      res.json({ ...adConfig(), suspenso: adSuspensoMotivo(), senhaApagada });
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

  /** Candidatas parecidas com o cadastro à mão em digitação (nome, tipo, setor, matrícula, e-mail). */
  api.get(
    '/pessoas/parecidas',
    h((req, res) => {
      const t = (k, max) => String(req.query[k] ?? '').trim().slice(0, max);
      const d = {
        nome: t('nome', 120),
        tipo: TIPOS_PESSOA.includes(req.query.tipo) ? req.query.tipo : 'outro',
        setor: t('setor', 120),
        matricula: t('matricula', 60),
        email: t('email', 160),
        login: null,
      };
      if (!d.nome && !d.matricula && !d.email) return res.json({ automatica: null, parecidas: [] });
      const r = pessoasParecidas(d);
      // balcão: sem quantos empréstimos nem atrasos de outras pessoas
      if (ehBalcao(req.user)) r.parecidas = r.parecidas.map((p) => ({ ...p, total: 0, pendencias: null }));
      res.json(r);
    })
  );

  api.get(
    '/pessoas/:id/historico',
    h((req, res) => {
      const hist = historicoPessoa(Number.parseInt(req.params.id, 10), req.user);
      if (!hist) throw new HttpError(404, 'Pessoa não encontrada', { code: 'pessoa_nao_encontrada' });
      res.json(hist);
    })
  );

  /**
   * Juntar cadastros duplicados: { destinoId }. Os empréstimos (e as vezes em que foi professor(a)
   * responsável) passam de :id para destinoId, em transação, com um evento em cada empréstimo; o
   * destino completa o que tiver vazio com os dados da origem e a origem deixa de existir. O retrato
   * da pessoa gravado em cada empréstimo (nome, turma, e-mail na data) não muda.
   */
  api.post(
    '/pessoas/:id/juntar',
    exige('pessoas.juntar'),
    h((req, res) => {
      const origemId = Number.parseInt(req.params.id, 10);
      const destinoId = Number.parseInt(req.body?.destinoId, 10);
      const now = Date.now();
      const out = db.transaction(() => {
        const a = q.pessoaById.get(origemId);
        const b = q.pessoaById.get(destinoId);
        if (!a || !b) throw new HttpError(404, 'Pessoa não encontrada', { code: 'pessoa_nao_encontrada' });
        if (a.id === b.id) throw new HttpError(400, 'Escolha outro cadastro para juntar', { code: 'mesma_pessoa' });
        if (!mesmoLogin(a.login, b.login)) {
          throw new HttpError(409, `São duas contas diferentes do Active Directory (${a.login} e ${b.login}): não dá para juntar`, {
            code: 'logins_diferentes',
          });
        }
        const emps = db.prepare('SELECT id FROM emprestimos WHERE pessoa_id = ?').all(a.id).map((r) => r.id);
        const comoResp = db.prepare('SELECT id FROM emprestimos WHERE resp_id = ?').all(a.id).map((r) => r.id);
        db.prepare('UPDATE emprestimos SET pessoa_id = ? WHERE pessoa_id = ?').run(b.id, a.id);
        db.prepare('UPDATE emprestimos SET resp_id = ? WHERE resp_id = ?').run(b.id, a.id);
        const det = `Cadastro juntado: "${a.nome}"${a.setor ? ` (${a.setor})` : ''} #${a.id} → "${b.nome}"${b.setor ? ` (${b.setor})` : ''} #${b.id}`;
        for (const id of new Set([...emps, ...comoResp])) q.insEvento.run(id, 'pessoa', det, req.user.name, now);
        // o destino fica com os dados dele e completa o que estiver vazio com os da origem
        const dados = { login: b.login || a.login || null, nome: b.nome, tipo: b.tipo, fonte: b.login || !a.login ? b.fonte : 'ad' };
        for (const k of ['email', 'setor', 'matricula', 'telefone']) dados[k] = b[k] || a[k] || '';
        q.delPessoa.run(a.id); // antes de passar o login (índice único)
        q.updPessoaLogin.run({ ...dados, id: b.id, now });
        console.log(
          `Pessoas: cadastro "${a.nome}" #${a.id} juntado com "${b.nome}" #${b.id} por ${req.user.name} ` +
            `(${emps.length} empréstimo(s)${comoResp.length ? `, ${comoResp.length} como responsável` : ''})`
        );
        return { movidos: emps.length, comoResponsavel: comoResp.length };
      })();
      res.json({ ...out, historico: historicoPessoa(destinoId, req.user) });
    })
  );

  // ---------- regras de empréstimo ----------

  api.get('/emprestimos/regras', (_req, res) => res.json(regrasEmprestimo()));
  /** { modo: 'avisar' | 'bloquear' } — só administrador */
  api.put(
    '/emprestimos/regras',
    exige('emprestimo.regras'),
    h((req, res) => {
      const modo = req.body?.modo;
      if (!MODOS_PENDENCIA.includes(modo)) throw new HttpError(400, 'Regra inválida (avisar ou bloquear)', { code: 'regra_invalida' });
      const antes = regraPendencia();
      setSetting('emp_pendencia_modo', modo);
      setSetting('emp_regras_por', req.user.name);
      setSetting('emp_regras_em', String(Date.now()));
      if (antes !== modo) console.log(`Regras de empréstimo: pendência "${antes}" → "${modo}" por ${req.user.name}`);
      res.json(regrasEmprestimo());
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

  /** { pessoa, itens: [{itemId, qtd, tombos}], prazo (ms), finalidade, kits?: [id] (kits usados para montar a lista) } */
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
        // quem tem empréstimo atrasado: 409 com os detalhes, a menos que quem empresta confirme
        // ("Emprestar mesmo assim"); com a regra 'bloquear', só um administrador libera (com motivo)
        const atrasados = atrasadosDe(pessoa.id);
        let pendencia = null;
        if (atrasados.length) {
          const modo = regraPendencia();
          const podeLiberar = pode(req.user, 'emprestimo.liberarPendencia');
          const extra = { pessoa: pessoaRow(pessoa), atrasados, modo, podeLiberar };
          const resumo = atrasados.map(descreverAtraso).join('; ');
          // balcão (autoatendimento): ninguém ali pode confirmar o aviso nem liberar; sem os detalhes do atraso
          if (!pode(req.user, 'emprestimo.confirmarPendencia')) {
            throw new HttpError(
              403,
              `${pessoa.nome} tem empréstimo atrasado e não pode pegar outro por aqui. Procure a equipe do setor para devolver ou regularizar.`,
              { code: 'pendencia_balcao' }
            );
          }
          if (b.confirmarPendencia !== true) {
            throw new HttpError(409, `${pessoa.nome} tem empréstimo atrasado: ${resumo}`, { code: 'pessoa_com_pendencia', ...extra });
          }
          if (modo === 'bloquear' && !podeLiberar) {
            throw new HttpError(
              403,
              `Regra do setor: quem tem empréstimo atrasado só leva outro com liberação de um administrador (${pessoa.nome}: ${resumo}).`,
              { code: 'pendencia_bloqueada', ...extra }
            );
          }
          const justificativa = parseNote(b.justificativa);
          if (modo === 'bloquear' && !justificativa) {
            throw new HttpError(400, 'Para liberar, escreva o motivo', { code: 'justificativa_obrigatoria', ...extra });
          }
          pendencia =
            `${modo === 'bloquear' ? 'Liberado por administrador' : 'Aviso confirmado'}: ${resumo}` +
            (justificativa ? ` — motivo: ${justificativa}` : '');
        }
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
          const ja = pedido.get(itemId) ?? { antes: itemRow(it), qtd: 0, tombos: new Set() };
          // tombos primeiro: "4521 já está com fulano" diz mais do que "não há unidade em uso"
          const tombos = conferirTombos(it, parseText(l.tombos, 'Tombos', 2000), qtd, ja);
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
          pedido.set(itemId, { ...ja, qtd: ja.qtd + qtd });
          q.insLinha.run(empId, itemId, qtd, tombos);
          q.itemQty.run({ id: itemId, uso: -qtd, defeito: 0, now });
          recordMovement({
            itemId, kind: 'emprestimo', delta: -qtd,
            note: `Empréstimo #${empId} → ${pessoa.nome}${tombos ? ` (${tombos.replace(/\n/g, ', ')})` : ''}`,
            who: req.user.name, ts: now,
          });
          partes.push(`${qtd} ${it.unit} ${it.name}`);
        }
        // veio de um kit: o nome fica no empréstimo (detalhe e termo) e o evento diz se faltou algo dele
        const kit = kitsDoEmprestimo(b.kits, new Map([...pedido].map(([itemId, p]) => [itemId, p.qtd])));
        if (kit.nome) q.setKit.run(kit.nome, JSON.stringify(kit.ids), empId);
        q.insEvento.run(
          empId, 'saida',
          `${partes.join(' · ')} · prazo ${fmtData(prazo)}${resp ? ` · responsável: ${resp.nome}` : ''}${kit.detalhe ? ` · ${kit.detalhe}` : ''}`,
          req.user.name, now
        );
        if (pendencia) q.insEvento.run(empId, 'pendencia', pendencia, req.user.name, now);
        return empId;
      })();
      res.status(201).json(detalhe(id));
    })
  );

  const ESTADOS_DEV = ['ok', 'defeito', 'perdido'];
  const DEV_LABEL = { ok: 'bom', defeito: 'com defeito', perdido: 'perdido' };
  const ddmm = (ms) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  /** "4522" / "4522, 4523" → " (tombo 4522)" / " (tombos 4522, 4523)" */
  const entreTombos = (lista) => (lista.length ? ` (${lista.length === 1 ? 'tombo' : 'tombos'} ${lista.join(', ')})` : '');

  /**
   * Quais tombos voltaram nesta devolução da linha `l`, e em que estado: { tombo, estado|null }[].
   * Os informados (r.tombos = { ok: [], defeito: [], perdido: [] }) precisam estar com a pessoa nesta
   * linha, sem repetir, e não podem passar da quantidade daquele estado. Se a linha fecha agora, os
   * tombos que sobraram voltaram também. O estado deles só é deduzido quando a conta fecha: um estado só
   * sobrou e há unidades sem tombo para todos eles; ou a linha inteira terminou num estado só. Sobrar mais
   * tombos do que unidades (devolução parcial antiga, por quantidade, sem dizer qual bem voltou) deixa o
   * estado null: o tombo sai da lista de "fora", mas nenhum bem é anotado como perdido ou com defeito.
   */
  function tombosDaDevolucao(l, r, n, itNome) {
    const fora = tombosForaDaLinha(l);
    const porChave = new Map(fora.map((t) => [chaveTombo(t), t]));
    const vistos = new Set();
    const out = [];
    const pedido = r?.tombos && typeof r.tombos === 'object' ? r.tombos : {};
    for (const estado of ESTADOS_DEV) {
      const lista = Array.isArray(pedido[estado]) ? pedido[estado].map((t) => String(t ?? '').trim()).filter(Boolean) : listaTombos(pedido[estado]);
      if (lista.length > n[estado]) {
        throw new HttpError(400, `${itNome}: ${lista.length} tombos marcados como "${DEV_LABEL[estado]}" para ${n[estado]}`, { code: 'tombos_demais' });
      }
      for (const t of lista) {
        const k = chaveTombo(t);
        const orig = porChave.get(k);
        if (!orig) {
          const jaVoltou = listaTombos(l.tombos_devolvidos).some((x) => chaveTombo(x) === k);
          throw new HttpError(400, jaVoltou ? `Tombo ${t} já foi devolvido` : `Tombo ${t} não está neste empréstimo (${itNome})`, {
            code: 'tombo_invalido',
            tombo: t,
          });
        }
        if (vistos.has(k)) throw new HttpError(400, `Tombo ${t} marcado duas vezes`, { code: 'tombo_repetido', tombo: t });
        vistos.add(k);
        out.push({ tombo: orig, estado });
      }
    }
    const total = n.ok + n.defeito + n.perdido;
    if (total === pend(l)) {
      const sobra = fora.filter((t) => !vistos.has(chaveTombo(t)));
      if (sobra.length) {
        // unidades desta devolução que ainda não têm tombo, por estado
        const semTombo = Object.fromEntries(ESTADOS_DEV.map((e) => [e, n[e] - out.filter((x) => x.estado === e).length]));
        const resto = ESTADOS_DEV.filter((e) => semTombo[e] > 0);
        // devoluções anteriores sem dizer o tombo: qualquer um dos que "sobraram" pode ter voltado nelas
        const antesSemTombo = l.ok + l.defeito + l.perdido - listaTombos(l.tombos_devolvidos).length;
        let estado = null;
        if (resto.length === 1 && antesSemTombo <= 0 && sobra.length <= semTombo[resto[0]]) estado = resto[0];
        else {
          // a linha toda (esta devolução + as anteriores) num estado só: todo bem dela ficou nesse estado
          const fim = ESTADOS_DEV.filter((e) => l[e] + n[e] > 0);
          if (fim.length === 1) estado = fim[0];
        }
        for (const t of sobra) out.push({ tombo: t, estado });
      }
    }
    return out;
  }

  /**
   * { linhas: [{id, ok, defeito, perdido, tombos?: {ok: [], defeito: [], perdido: []}}], observacao } —
   * devolução total ou parcial, por quantidade e (quando a linha tem tombos) por tombo.
   */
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
          const voltaram = tombosDaDevolucao(l, r, { ok, defeito: def, perdido: perd }, it.name);
          const tombosDe = (estado) => voltaram.filter((x) => x.estado === estado).map((x) => x.tombo);
          const junta = (antes, novos) => [...listaTombos(antes), ...novos].join(', ');
          q.devolveLinha.run({
            ok,
            defeito: def,
            perdido: perd,
            devolvidos: junta(l.tombos_devolvidos, voltaram.map((x) => x.tombo)),
            tDefeito: junta(l.tombos_defeito, tombosDe('defeito')),
            tPerdidos: junta(l.tombos_perdidos, tombosDe('perdido')),
            id: l.id,
          });
          // tombos que voltaram sem dar para saber qual foi qual: citados à parte, sem atribuir estado
          const semEstado = tombosDe(null);
          const notaSemEstado = semEstado.length
            ? ` · ${semEstado.length === 1 ? `tombo ${semEstado[0]} sem estado identificado` : `tombos ${semEstado.join(', ')} sem identificar qual voltou como`}`
            : '';
          // o patrimônio do item passa a dizer o que aconteceu com o bem (o setor de patrimônio precisa do tombo)
          let pats = it.patrimonios;
          const anotados = [];
          for (const x of voltaram) {
            if (x.estado !== 'defeito' && x.estado !== 'perdido') continue;
            const nota =
              x.estado === 'defeito'
                ? `defeito na devolução #${e.id} em ${ddmm(now)}${obs ? `: ${obs.slice(0, 80)}` : ''}`
                : `perdido no empréstimo #${e.id} em ${ddmm(now)}`;
            const novo = anotarPatrimonio(pats, x.tombo, nota);
            if (novo != null) {
              pats = novo;
              anotados.push(`${x.tombo}: ${x.estado === 'defeito' ? 'defeito' : 'perdido'}`);
            }
          }
          if (pats !== it.patrimonios) q.setPatrimonios.run(pats, now, it.id);
          const notaPat = anotados.length ? ` · patrimônio ${anotados.join(', ')}` : '';
          if (ok || def) {
            q.itemQty.run({ id: l.item_id, uso: ok, defeito: def, now });
            recordMovement({
              itemId: l.item_id, kind: 'devolucao', delta: ok, dDefeito: def,
              note: `Devolução #${e.id} · ${e.pessoa_nome}${entreTombos([...tombosDe('ok'), ...tombosDe('defeito')])}${notaSemEstado}${obs ? ` · ${obs}` : ''}${perd ? '' : notaPat}`,
              who: req.user.name, ts: now,
            });
          }
          if (perd) {
            recordMovement({
              itemId: l.item_id, kind: 'perda', delta: 0,
              note: `Não devolvido/perdido: ${perd} ${it.unit}${entreTombos(tombosDe('perdido'))} · empréstimo #${e.id} · ${e.pessoa_nome}${notaSemEstado}${obs ? ` · ${obs}` : ''}${notaPat}`,
              who: req.user.name, ts: now,
            });
          }
          algo += ok + def + perd;
          partes.push(
            [
              `${it.name}:`,
              ok && `${ok} ok${entreTombos(tombosDe('ok'))}`,
              def && `${def} com defeito${entreTombos(tombosDe('defeito'))}`,
              perd && `${perd} perdido(s)${entreTombos(tombosDe('perdido'))}`,
            ]
              .filter(Boolean)
              .join(' ') + notaSemEstado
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
