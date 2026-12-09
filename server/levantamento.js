// Levantamento — modelo "recontar do zero": ao iniciar, as quantidades vão para zero
// (movimento kind='zerar', o valor anterior fica no histórico) e cada registro soma de novo.
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from './db.js';
import { stmts, levRow, openLevantamento, recordMovement, MOVEMENT_SELECT, ITEM_SELECT } from './model.js';
import { itemTotal, itemFisico } from './normalize.js';
import { compareCategory } from './vocab.js';
import { collectPlanilha, planilhaBuffer, localDate, snapshotToJson, snapshotFromJson } from './export.js';

export const LEV_DIR = path.join(DATA_DIR, 'levantamentos');

export class LevError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const defaultTitulo = (d = new Date()) => `Levantamento de materiais — ${MESES[d.getMonth()]}/${d.getFullYear()}`;

const SEM_LOCAL = '(sem local)';

/** Soma nos baldes; `emprestado` só existe nas posições do estoque (registros não emprestam). */
const sumInto = (acc, uso, defeito, descarte, emprestado = 0) => {
  acc.uso += uso;
  acc.defeito += defeito;
  acc.descarte += descarte;
  if ('emprestado' in acc) acc.emprestado += emprestado;
  acc.total += uso + defeito + descarte + emprestado;
};
/** Posição do item: em uso, defeito, descarte e emprestado (fora, mas é da SERTI); total = itemTotal. */
const sumItem = (acc, it) => sumInto(acc, it.qty, it.qty_defeito, it.qty_descarte, it.qty_emprestado ?? 0);
const zeroPos = () => ({ uso: 0, defeito: 0, descarte: 0, emprestado: 0, total: 0 });

function groupBy(rows, keyOf, init) {
  const map = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    if (!map.has(k)) map.set(k, { ...init(k), _tipos: new Set() });
    const g = map.get(k);
    g._tipos.add(r.itemId);
    g.registros += 1;
    sumInto(g, r.delta, r.dDefeito, r.dDescarte);
  }
  return [...map.values()].map(({ _tipos, ...g }) => ({ ...g, tipos: _tipos.size }));
}

const zero = () => ({ registros: 0, uso: 0, defeito: 0, descarte: 0, total: 0 });

/** Registros (kind='levantamento') de um levantamento, mais recentes primeiro. */
const registrosStmt = db.prepare(
  `${MOVEMENT_SELECT} WHERE m.lev_id = ? AND m.kind = 'levantamento' ORDER BY m.ts DESC, m.id DESC`
);
/**
 * Itens zerados ao abrir. antes = o total na abertura: o que foi zerado (em uso + defeito + descarte)
 * + o que estava emprestado (d_emprestado), a mesma base do "contado" (itemTotal).
 */
const zeradosStmt = db.prepare(
  `SELECT m.item_id AS itemId, -(m.delta + m.d_defeito + m.d_descarte) + m.d_emprestado AS antes,
          m.d_emprestado AS emprestadoAntes
   FROM movements m WHERE m.lev_id = ? AND m.kind = 'zerar'`
);

/** Zerado ao abrir e, fisicamente, ainda nada (em uso + defeito + descarte = 0; o emprestado não conta). */
const naoEncontrado = (it) => !!it && itemFisico(it) === 0;

/** Andamento: o que já foi registrado no levantamento. */
export function andamento(levId) {
  const regs = registrosStmt.all(levId);
  const unidades = { uso: 0, defeito: 0, descarte: 0, total: 0 };
  for (const r of regs) sumInto(unidades, r.delta, r.dDefeito, r.dDescarte);

  const zerados = zeradosStmt.all(levId);
  let aindaNaoEncontrados = 0;
  for (const z of zerados) {
    if (naoEncontrado(stmts.itemById.get(z.itemId))) aindaNaoEncontrados += 1;
  }

  // posição atual do estoque (registros + correções + entradas/saídas do dia a dia)
  const estoque = { tipos: 0, ...zeroPos() };
  // por categoria = posição atual (bate com os cards e com o resumo do encerramento);
  // `registros` conta quantos registros do levantamento caíram em cada categoria
  const regsPorCat = new Map();
  for (const r of regs) regsPorCat.set(r.category, (regsPorCat.get(r.category) ?? 0) + 1);
  const cat = new Map();
  for (const it of stmts.allItems.all()) {
    if (itemTotal(it) === 0) continue;
    estoque.tipos += 1;
    sumItem(estoque, it);
    if (!cat.has(it.category)) {
      cat.set(it.category, { categoria: it.category, ...zero(), emprestado: 0, registros: regsPorCat.get(it.category) ?? 0, tipos: 0 });
    }
    const g = cat.get(it.category);
    g.tipos += 1;
    sumItem(g, it);
  }

  return {
    registros: regs.length,
    tipos: new Set(regs.map((r) => r.itemId)).size,
    unidades,
    porCategoria: [...cat.values()].sort((a, b) => compareCategory(a.categoria, b.categoria)),
    porLocal: groupBy(regs, (r) => r.location || SEM_LOCAL, (local) => ({ local, ...zero() })).sort((a, b) =>
      a.local.localeCompare(b.local, 'pt-BR')
    ),
    porPessoa: groupBy(regs, (r) => r.who, (who) => ({ who, ...zero() })).sort(
      (a, b) => b.registros - a.registros || a.who.localeCompare(b.who, 'pt-BR')
    ),
    zerados: zerados.length,
    aindaNaoEncontrados,
    estoque,
    ultimos: regs.slice(0, 20),
  };
}

/** Resumo congelado no encerramento (posição do estoque + quem registrou). */
export function buildResumo(levId) {
  const items = stmts.allItems.all();
  const and = andamento(levId);
  // mesma conta da prévia do front (resumoPreview) e da aba Resumo da planilha: tipos com algo,
  // e o total soma em uso + defeito + descarte + emprestado
  const unidades = zeroPos();
  const cat = new Map();
  const loc = new Map();
  let tipos = 0;
  for (const it of items) {
    if (itemTotal(it) === 0) continue;
    tipos += 1;
    sumItem(unidades, it);
    for (const [map, key, field] of [
      [cat, it.category, 'categoria'],
      [loc, it.location || SEM_LOCAL, 'local'],
    ]) {
      if (!map.has(key)) map.set(key, { [field]: key, tipos: 0, ...zeroPos() });
      const g = map.get(key);
      g.tipos += 1;
      sumItem(g, it);
    }
  }
  const naoEncontrados = zeradosStmt
    .all(levId)
    .map((z) => ({ z, it: stmts.itemById.get(z.itemId) }))
    .filter(({ it }) => naoEncontrado(it))
    .map(({ z, it }) => ({ id: it.id, name: it.name, category: it.category, antes: z.antes, emprestadoAntes: z.emprestadoAntes }))
    .sort((a, b) => compareCategory(a.category, b.category) || a.name.localeCompare(b.name, 'pt-BR'));

  return {
    tipos,
    unidades,
    porCategoria: [...cat.values()].sort((a, b) => compareCategory(a.categoria, b.categoria)),
    porLocal: [...loc.values()].sort((a, b) => a.local.localeCompare(b.local, 'pt-BR')),
    porPessoa: and.porPessoa,
    registros: and.registros,
    tiposRegistrados: and.tipos,
    zerados: and.zerados,
    naoEncontrados,
  };
}

/** Abre um levantamento e zera as quantidades dos itens com saldo. */
export const startLevantamento = db.transaction((titulo, who) => {
  const open = openLevantamento();
  if (open) {
    throw new LevError(409, 'Já existe um levantamento em andamento', { code: 'ja_aberto', levantamento: levRow(open) });
  }
  const now = Date.now();
  const levId = db
    .prepare('INSERT INTO levantamentos (titulo, started_at, started_by) VALUES (?, ?, ?)')
    .run(titulo, now, who).lastInsertRowid;
  // só o que está fisicamente aqui é zerado e recontado; o emprestado fica como está (volta na
  // devolução) e é guardado no movimento para o "Antes × contado" comparar a mesma base
  const items = db.prepare(`${ITEM_SELECT} WHERE i.qty + i.qty_defeito + i.qty_descarte > 0 ORDER BY i.id`).all();
  for (const it of items) {
    recordMovement({
      itemId: it.id,
      kind: 'zerar',
      delta: -it.qty,
      dDefeito: -it.qty_defeito,
      dDescarte: -it.qty_descarte,
      dEmprestado: it.qty_emprestado ?? 0,
      location: it.location,
      levId,
      note: 'Zerado para o levantamento',
      who,
      ts: now,
    });
    stmts.setQuantities.run({ id: it.id, qty: 0, qtyDefeito: 0, qtyDescarte: 0, now });
  }
  return { levantamento: levRow(stmts.levById.get(levId)), zerados: items.length };
});

const closeTx = db.transaction((levId, who) => {
  const lev = stmts.levById.get(levId);
  if (!lev) throw new LevError(404, 'Levantamento não encontrado');
  if (lev.closed_at != null) {
    throw new LevError(409, 'Este levantamento já foi encerrado', { code: 'ja_encerrado', levantamento: levRow(lev) });
  }
  const now = Date.now();
  const resumo = buildResumo(levId);
  db.prepare('UPDATE levantamentos SET closed_at = ?, closed_by = ?, resumo = ? WHERE id = ?').run(
    now,
    who,
    JSON.stringify(resumo),
    levId
  );
  // retrato dos dados no mesmo instante do encerramento; fica guardado no banco (na mesma
  // transação) para a planilha poder ser refeita igual se o .xlsx não for gravado ou sumir
  const data = collectPlanilha({ levId, emitidoPor: who, now });
  db.prepare('INSERT OR REPLACE INTO lev_snapshots (lev_id, data, created_at) VALUES (?, ?, ?)').run(
    levId,
    snapshotToJson(data),
    now
  );
  return { now, data };
});

export const frozenFileName = (levId, ts) => `levantamento-${levId}-${localDate(ts)}.xlsx`;

/** Encerra: grava closed_at/by e resumo, gera e salva a planilha congelada. */
export async function closeLevantamento(levId, who) {
  const { now, data } = closeTx(levId, who);
  let arquivo = null;
  let aviso = null;
  try {
    const buf = await planilhaBuffer(data);
    fs.mkdirSync(LEV_DIR, { recursive: true });
    arquivo = frozenFileName(levId, now);
    fs.writeFileSync(path.join(LEV_DIR, arquivo), buf);
    db.prepare('UPDATE levantamentos SET arquivo = ? WHERE id = ?').run(arquivo, levId);
  } catch (err) {
    console.error('Falha ao salvar a planilha do levantamento', err);
    arquivo = null;
    aviso = 'Levantamento encerrado, mas a planilha não pôde ser salva no servidor; ela será gerada ao baixar.';
  }
  return { levantamento: levRow(stmts.levById.get(levId)), arquivo, aviso };
}

/** Caminho do arquivo congelado, se existir. */
export function frozenFilePath(lev) {
  if (!lev?.arquivo) return null;
  const p = path.join(LEV_DIR, path.basename(lev.arquivo));
  return fs.existsSync(p) ? p : null;
}

const snapshotStmt = db.prepare('SELECT data FROM lev_snapshots WHERE lev_id = ?');

/** Retrato guardado no encerramento (ou null, se não houver). */
export function levSnapshot(levId) {
  const row = snapshotStmt.get(levId);
  if (!row) return null;
  try {
    return snapshotFromJson(row.data);
  } catch (err) {
    console.error('Retrato do levantamento ilegível', err);
    return null;
  }
}

/**
 * Planilha de um levantamento ENCERRADO: o .xlsx congelado; se ele não existir, refaz a partir do
 * retrato do encerramento (e tenta gravar o arquivo de novo). Só sem retrato nenhum usa os dados
 * atuais, com um aviso no Resumo.
 */
export async function closedPlanilhaBuffer(lev, emitidoPor) {
  const frozen = frozenFilePath(lev);
  if (frozen) return fs.readFileSync(frozen);
  const snap = levSnapshot(lev.id);
  if (snap) {
    const buf = await planilhaBuffer(snap);
    try {
      fs.mkdirSync(LEV_DIR, { recursive: true });
      const arquivo = frozenFileName(lev.id, lev.closed_at);
      fs.writeFileSync(path.join(LEV_DIR, arquivo), buf);
      db.prepare('UPDATE levantamentos SET arquivo = ? WHERE id = ?').run(arquivo, lev.id);
    } catch (err) {
      console.error('Falha ao regravar a planilha do levantamento', err);
    }
    return buf;
  }
  return planilhaBuffer({
    ...collectPlanilha({ levId: lev.id, emitidoPor }),
    aviso:
      'Atenção: a planilha salva no encerramento não foi encontrada. Esta foi gerada com os dados ATUAIS do estoque e pode não corresponder ao que foi contado no levantamento.',
  });
}
