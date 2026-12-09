// Acesso ao banco compartilhado pelas rotas, levantamento e planilha.
import { db } from './db.js';

/** items + unidades emprestadas (soma do que ainda não voltou dos empréstimos não cancelados) */
export const ITEM_SELECT = `
  SELECT i.*, COALESCE((
    SELECT SUM(ei.qtd - ei.ok - ei.defeito - ei.perdido)
    FROM emprestimo_itens ei JOIN emprestimos e ON e.id = ei.emprestimo_id
    WHERE ei.item_id = i.id AND e.cancelado = 0
  ), 0) AS qty_emprestado
  FROM items i`;

/** Linha de items → JSON da API (camelCase). */
export const itemRow = (r) =>
  r && {
    id: r.id,
    name: r.name,
    category: r.category,
    qty: r.qty,
    qtyDefeito: r.qty_defeito,
    qtyDescarte: r.qty_descarte,
    min: r.min,
    unit: r.unit,
    note: r.note,
    conservacao: r.conservacao,
    location: r.location,
    patrimonios: r.patrimonios,
    reporFlag: !!r.repor_flag,
    createdBy: r.created_by,
    /** unidades fora, em empréstimos ainda não devolvidos (saíram de "em uso") */
    qtyEmprestado: r.qty_emprestado ?? 0,
    /** carimbo da foto atual (null = sem foto); entra na URL para o cache do navegador */
    fotoTs: r.foto_ts ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };

/** SELECT de movimentações já no formato da API (join com o item). */
export const MOVEMENT_SELECT = `
  SELECT m.id, m.item_id AS itemId, m.kind, m.delta, m.d_defeito AS dDefeito, m.d_descarte AS dDescarte,
         m.d_emprestado AS dEmprestado, m.location, m.lev_id AS levId, m.note, m.who, m.ts,
         i.name AS item, i.category, i.unit
  FROM movements m JOIN items i ON i.id = m.item_id`;

export const levRow = (r) =>
  r && {
    id: r.id,
    titulo: r.titulo,
    startedAt: r.started_at,
    startedBy: r.started_by,
    closedAt: r.closed_at ?? null,
    closedBy: r.closed_by ?? null,
    aberto: r.closed_at == null,
    resumo: parseJson(r.resumo),
    temArquivo: !!r.arquivo,
  };

function parseJson(s) {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export const stmts = {
  itemById: db.prepare(`${ITEM_SELECT} WHERE i.id = ?`),
  allItems: db.prepare(ITEM_SELECT),
  itemNames: db.prepare('SELECT id, name FROM items'),
  insertItem: db.prepare(
    `INSERT INTO items (name, category, qty, qty_defeito, qty_descarte, min, unit, note, conservacao, location,
                        patrimonios, repor_flag, created_by, updated_at, created_at)
     VALUES (@name, @category, @qty, @qtyDefeito, @qtyDescarte, @min, @unit, @note, @conservacao, @location,
             @patrimonios, @reporFlag, @createdBy, @now, @now)`
  ),
  updateItem: db.prepare(
    `UPDATE items SET name = @name, category = @category, min = @min, unit = @unit, note = @note,
                      conservacao = @conservacao, location = @location, patrimonios = @patrimonios,
                      repor_flag = @reporFlag, updated_at = @now
     WHERE id = @id`
  ),
  setQuantities: db.prepare(
    `UPDATE items SET qty = @qty, qty_defeito = @qtyDefeito, qty_descarte = @qtyDescarte, updated_at = @now
     WHERE id = @id`
  ),
  adjustQty: db.prepare('UPDATE items SET qty = @qty, updated_at = @now WHERE id = @id'),
  insertMovement: db.prepare(
    `INSERT INTO movements (item_id, kind, delta, d_defeito, d_descarte, d_emprestado, location, lev_id, note, who, ts)
     VALUES (@itemId, @kind, @delta, @dDefeito, @dDescarte, @dEmprestado, @location, @levId, @note, @who, @ts)`
  ),
  movementById: db.prepare(`${MOVEMENT_SELECT} WHERE m.id = ?`),
  openLev: db.prepare('SELECT * FROM levantamentos WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1'),
  levById: db.prepare('SELECT * FROM levantamentos WHERE id = ?'),
  allLevs: db.prepare('SELECT * FROM levantamentos ORDER BY started_at DESC, id DESC'),
};

export const openLevantamento = () => stmts.openLev.get() ?? null;

/**
 * Grava uma movimentação e devolve no formato da API.
 * lev_id = levantamento aberto no momento (NULL se nenhum), a menos que venha explícito.
 */
export function recordMovement({ itemId, kind, delta = 0, dDefeito = 0, dDescarte = 0, dEmprestado = 0, location = '', levId, note = '', who, ts }) {
  const info = stmts.insertMovement.run({
    itemId,
    kind,
    delta,
    dDefeito,
    dDescarte,
    dEmprestado,
    location,
    levId: levId === undefined ? openLevantamento()?.id ?? null : levId,
    note,
    who,
    ts,
  });
  return stmts.movementById.get(info.lastInsertRowid);
}

// ---------- desfazer ----------

export const UNDO_MS = 10 * 60 * 1000; // dá para desfazer por 10 minutos
const UNDO_FIELDS = ['qty', 'qty_defeito', 'qty_descarte', 'location', 'conservacao', 'patrimonios', 'category', 'repor_flag'];
const insertSnap = db.prepare('INSERT OR REPLACE INTO undo_snap (movement_id, item_json, created_at) VALUES (?, ?, ?)');
const pruneSnap = db.prepare('DELETE FROM undo_snap WHERE created_at < ?');

/** Guarda o item como estava antes da mudança registrada em `movementId` (chamar na mesma transação). */
export function saveUndo(movementId, itemBefore) {
  const snap = Object.fromEntries(UNDO_FIELDS.map((f) => [f, itemBefore[f]]));
  const now = Date.now();
  insertSnap.run(movementId, JSON.stringify(snap), now);
  pruneSnap.run(now - 24 * 60 * 60 * 1000);
}

export const undoStmts = {
  /** último movimento do item que mexeu nele (troca de foto não conta) */
  lastMove: db.prepare(
    `SELECT * FROM movements WHERE item_id = ? AND NOT (kind = 'edicao' AND note LIKE 'Foto:%')
     ORDER BY id DESC LIMIT 1`
  ),
  firstMoveId: db.prepare('SELECT MIN(id) AS id FROM movements WHERE item_id = ?'),
  snap: db.prepare('SELECT item_json FROM undo_snap WHERE movement_id = ?'),
  restore: db.prepare(
    `UPDATE items SET qty = @qty, qty_defeito = @qty_defeito, qty_descarte = @qty_descarte, location = @location,
                      conservacao = @conservacao, patrimonios = @patrimonios, category = @category,
                      repor_flag = @repor_flag, updated_at = @now
     WHERE id = @id`
  ),
  deleteMove: db.prepare('DELETE FROM movements WHERE id = ?'),
  deleteItem: db.prepare('DELETE FROM items WHERE id = ?'),
};
