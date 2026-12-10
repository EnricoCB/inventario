// Kits de empréstimo: conjuntos que saem juntos ("Notebook completo" = notebook + carregador + mouse).
// No Novo empréstimo, tocar no kit (ou bipar a etiqueta KIT-<id>) põe todos os itens na lista de uma vez.
// O kit é só um atalho: o empréstimo guarda as próprias linhas e o nome do kit (emprestimos.kit_nome),
// então editar ou excluir um kit não muda nenhum empréstimo já feito.
import { db } from './db.js';
import { stmts } from './model.js';
import { normalizeName } from './normalize.js';

export const KIT_NOME_MAX = 60;
export const KIT_DESCRICAO_MAX = 200;
export const KIT_ITENS_MAX = 30;
export const KIT_QTD_MAX = 1000;
/** kits que um empréstimo pode citar (kits: [id, …] no POST /emprestimos) */
export const KITS_POR_EMPRESTIMO = 10;

const q = {
  ativos: db.prepare('SELECT * FROM kits WHERE ativo = 1 ORDER BY nome COLLATE NOCASE, id'),
  porId: db.prepare('SELECT * FROM kits WHERE id = ?'),
  ins: db.prepare(
    `INSERT INTO kits (nome, descricao, itens, criado_por, criado_em, atualizado_por, atualizado_em)
     VALUES (@nome, @descricao, @itens, @who, @now, @who, @now)`
  ),
  upd: db.prepare(
    'UPDATE kits SET nome = @nome, descricao = @descricao, itens = @itens, atualizado_por = @who, atualizado_em = @now WHERE id = @id'
  ),
  excluir: db.prepare('UPDATE kits SET ativo = 0, atualizado_por = ?, atualizado_em = ? WHERE id = ?'),
};

/** JSON gravado → [{itemId, qtd}] (linha estragada é ignorada, não derruba a lista). */
function itensDoKit(texto) {
  let arr;
  try {
    arr = JSON.parse(texto || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .map((x) => ({ itemId: Number.parseInt(x?.itemId, 10), qtd: Number.parseInt(x?.qtd, 10) }))
    .filter((x) => x.itemId > 0 && x.qtd > 0);
}

/** Kit como a API devolve: cada item com o nome e a unidade de agora (item que sumiu: item null). */
export function kitRow(k) {
  return {
    id: k.id,
    nome: k.nome,
    descricao: k.descricao,
    itens: itensDoKit(k.itens).map((x) => {
      const it = stmts.itemById.get(x.itemId);
      return { itemId: x.itemId, qtd: x.qtd, item: it?.name ?? null, unidade: it?.unit ?? 'un' };
    }),
    criadoPor: k.criado_por,
    criadoEm: k.criado_em,
    atualizadoPor: k.atualizado_por,
    atualizadoEm: k.atualizado_em,
    ativo: !!k.ativo,
  };
}

/** Kits em uso (os excluídos não aparecem), por nome — a mesma ordem que a tela usa (pt-BR, acentos no lugar). */
export const listarKits = () => q.ativos.all().map(kitRow).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

/**
 * Kits citados num empréstimo novo → { nome, detalhe, ids } para gravar. Só valem os kits com pelo menos um
 * item entre as linhas do empréstimo (tirou tudo do kit = não veio dele). detalhe vai para o evento
 * "Saiu": "kit Notebook completo (sem Carregador)" quando faltou algo do kit.
 * qtdPorItem: Map itemId → quantidade emprestada.
 */
export function kitsDoEmprestimo(ids, qtdPorItem) {
  if (!Array.isArray(ids)) return { nome: '', detalhe: '', ids: [] };
  const vistos = new Set();
  const nomes = [];
  const partes = [];
  const usados = [];
  for (const raw of ids.slice(0, KITS_POR_EMPRESTIMO)) {
    const id = Number.parseInt(raw, 10);
    if (!(id > 0) || vistos.has(id)) continue;
    vistos.add(id);
    const k = q.porId.get(id);
    if (!k) continue;
    const itens = itensDoKit(k.itens);
    if (!itens.some((x) => qtdPorItem.has(x.itemId))) continue;
    const faltou = itens
      .filter((x) => (qtdPorItem.get(x.itemId) ?? 0) < x.qtd)
      .map((x) => stmts.itemById.get(x.itemId)?.name ?? `item nº ${x.itemId}`);
    nomes.push(k.nome);
    usados.push(k.id);
    partes.push(`kit ${k.nome}${faltou.length ? ` (sem ${faltou.join(', ')})` : ''}`);
  }
  return { nome: nomes.join(' + '), detalhe: partes.join(' · '), ids: usados };
}

// ---------------------------------------------------------------- rotas

export function registrarRotasKits(api, { h, HttpError, exige }) {
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  const getKit = (id) => {
    const k = q.porId.get(Number.parseInt(id, 10));
    if (!k || !k.ativo) throw new HttpError(404, 'Kit não encontrado (foi excluído?)', { code: 'kit_nao_encontrado' });
    return k;
  };

  /**
   * Corpo do POST/PUT → { nome, descricao, itens (JSON) }. Num PUT, o campo que não veio fica como está.
   * Recusa: sem nome, nome longo, nome de outro kit em uso (sem diferenciar maiúsculas, acentos e
   * espaços), sem itens, item que não existe, item repetido, quantidade fora de 1…1000.
   */
  function parseKit(b, atual = null) {
    const nome = b.nome === undefined && atual ? atual.nome : String(b.nome ?? '').trim().replace(/\s+/g, ' ');
    if (!nome) throw new HttpError(400, 'Dê um nome ao kit', { code: 'nome_obrigatorio' });
    if (nome.length > KIT_NOME_MAX) {
      throw new HttpError(400, `Nome do kit muito longo (máx. ${KIT_NOME_MAX} caracteres)`, { code: 'nome_longo' });
    }
    const chave = normalizeName(nome);
    const outro = q.ativos.all().find((k) => k.id !== atual?.id && normalizeName(k.nome) === chave);
    if (outro) throw new HttpError(409, `Já existe um kit chamado "${outro.nome}"`, { code: 'kit_duplicado', kit: kitRow(outro) });

    const descricao = b.descricao === undefined && atual ? atual.descricao : String(b.descricao ?? '').trim();
    if (descricao.length > KIT_DESCRICAO_MAX) {
      throw new HttpError(400, `Descrição muito longa (máx. ${KIT_DESCRICAO_MAX} caracteres)`, { code: 'descricao_longa' });
    }

    if (b.itens === undefined && atual) return { nome, descricao, itens: atual.itens, n: itensDoKit(atual.itens).length };
    const lista = Array.isArray(b.itens) ? b.itens : [];
    if (!lista.length) throw new HttpError(400, 'Escolha ao menos um item para o kit', { code: 'kit_sem_itens' });
    if (lista.length > KIT_ITENS_MAX) throw new HttpError(400, `Itens demais num kit (máx. ${KIT_ITENS_MAX})`, { code: 'itens_demais' });
    const out = [];
    const ja = new Set();
    for (const l of lista) {
      const itemId = Number.parseInt(l?.itemId, 10);
      const it = itemId > 0 ? stmts.itemById.get(itemId) : null;
      if (!it) throw new HttpError(400, `Item nº ${l?.itemId ?? '?'} não existe`, { code: 'item_inexistente', itemId: l?.itemId ?? null });
      if (ja.has(itemId)) throw new HttpError(400, `${it.name} aparece duas vezes no kit`, { code: 'item_repetido', itemId });
      ja.add(itemId);
      const qtd = l.qtd === undefined ? 1 : Number(l.qtd);
      if (!Number.isInteger(qtd) || qtd < 1 || qtd > KIT_QTD_MAX) {
        throw new HttpError(400, `${it.name}: a quantidade no kit deve ser um número inteiro de 1 a ${KIT_QTD_MAX}`, {
          code: 'quantidade_invalida',
          itemId,
        });
      }
      out.push({ itemId, qtd });
    }
    return { nome, descricao, itens: JSON.stringify(out), n: out.length };
  }

  /** índice único (dois aparelhos criando o mesmo nome ao mesmo tempo) → o mesmo 409 do conferido acima */
  const gravar = (fn, nome) => {
    try {
      return fn();
    } catch (err) {
      if (String(err?.code ?? '').startsWith('SQLITE_CONSTRAINT')) {
        throw new HttpError(409, `Já existe um kit chamado "${nome}"`, { code: 'kit_duplicado' });
      }
      throw err;
    }
  };

  // ver é livre (qualquer perfil logado): o Novo empréstimo usa, e as etiquetas podem ser impressas por todos
  api.get('/kits', (_req, res) => res.json(listarKits()));

  /** { nome, descricao?, itens: [{itemId, qtd}] } */
  api.post(
    '/kits',
    exige('kits.gerenciar'),
    h((req, res) => {
      const now = Date.now();
      const kit = db.transaction(() => {
        const d = parseKit(req.body ?? {});
        const info = gravar(() => q.ins.run({ ...d, who: req.user.name, now }), d.nome);
        console.log(`Kits: "${d.nome}" criado por ${req.user.name} (${plural(d.n, 'item', 'itens')})`);
        return kitRow(q.porId.get(info.lastInsertRowid));
      })();
      res.status(201).json(kit);
    })
  );

  api.put(
    '/kits/:id',
    exige('kits.gerenciar'),
    h((req, res) => {
      const now = Date.now();
      const kit = db.transaction(() => {
        const atual = getKit(req.params.id);
        const d = parseKit(req.body ?? {}, atual);
        gravar(() => q.upd.run({ ...d, id: atual.id, who: req.user.name, now }), d.nome);
        console.log(
          `Kits: "${atual.nome}"${d.nome !== atual.nome ? ` → "${d.nome}"` : ''} editado por ${req.user.name} (${plural(d.n, 'item', 'itens')})`
        );
        return kitRow(q.porId.get(atual.id));
      })();
      res.json(kit);
    })
  );

  /** Exclui (desativa): empréstimos feitos com ele continuam com as linhas e o nome do kit. */
  api.delete(
    '/kits/:id',
    exige('kits.gerenciar'),
    h((req, res) => {
      const k = getKit(req.params.id);
      q.excluir.run(req.user.name, Date.now(), k.id);
      console.log(`Kits: "${k.nome}" excluído por ${req.user.name}`);
      res.json({ ok: true, id: k.id });
    })
  );
}
