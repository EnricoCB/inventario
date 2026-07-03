import { Router } from 'express';
import { db } from './db.js';
import {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  userForToken,
  readSessionToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
} from './auth.js';

export const api = Router();

// ---------- helpers ----------

const itemRow = (r) =>
  r && {
    id: r.id,
    name: r.name,
    category: r.category,
    qty: r.qty,
    min: r.min,
    unit: r.unit,
    note: r.note,
    updatedAt: r.updated_at,
  };

const stmts = {
  itemById: db.prepare('SELECT * FROM items WHERE id = ?'),
  allItems: db.prepare('SELECT * FROM items'),
  insertItem: db.prepare(
    `INSERT INTO items (name, category, qty, min, unit, note, updated_at, created_at)
     VALUES (@name, @category, @qty, @min, @unit, @note, @now, @now)`
  ),
  updateItem: db.prepare(
    `UPDATE items SET name = @name, category = @category, min = @min, unit = @unit, note = @note WHERE id = @id`
  ),
  adjustQty: db.prepare('UPDATE items SET qty = @qty, updated_at = @now WHERE id = @id'),
  insertMovement: db.prepare(
    `INSERT INTO movements (item_id, delta, note, who, ts) VALUES (@itemId, @delta, @note, @who, @ts)`
  ),
  userByName: db.prepare('SELECT * FROM users WHERE name = ?'),
  insertUser: db.prepare('INSERT INTO users (name, password_hash, created_at) VALUES (?, ?, ?)'),
  countUsers: db.prepare('SELECT COUNT(*) AS n FROM users'),
};

const parseIntOr = (v, fallback) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

/** min: '' | null | number-ish → null or non-negative int */
const parseMin = (v) => {
  if (v === '' || v == null) return null;
  return Math.max(0, parseIntOr(v, 0));
};

const UNITS = ['un', 'm', 'cx', 'pct'];

// ---------- auth ----------

api.get('/auth/me', (req, res) => {
  const user = userForToken(readSessionToken(req));
  const hasUsers = stmts.countUsers.get().n > 0;
  res.json({ user, hasUsers });
});

api.post('/auth/register', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!name) return res.status(400).json({ error: 'Informe o nome' });
  if (name.length > 60) return res.status(400).json({ error: 'Nome muito longo' });
  if (password.length < 4) return res.status(400).json({ error: 'Senha deve ter pelo menos 4 caracteres' });
  if (stmts.userByName.get(name)) return res.status(409).json({ error: 'Já existe um usuário com esse nome' });
  const info = stmts.insertUser.run(name, hashPassword(password), Date.now());
  const token = createSession(info.lastInsertRowid);
  setSessionCookie(res, token);
  res.json({ user: { id: info.lastInsertRowid, name } });
});

api.post('/auth/login', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const password = String(req.body?.password ?? '');
  const user = stmts.userByName.get(name);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Nome ou senha incorretos' });
  }
  const token = createSession(user.id);
  setSessionCookie(res, token);
  res.json({ user: { id: user.id, name: user.name } });
});

api.post('/auth/logout', (req, res) => {
  destroySession(readSessionToken(req));
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- items ----------

api.use(requireAuth);

api.get('/items', (_req, res) => {
  res.json(stmts.allItems.all().map(itemRow));
});

api.post('/items', (req, res) => {
  const b = req.body ?? {};
  const name = String(b.name ?? '').trim();
  if (!name) return res.status(400).json({ error: 'Informe o nome do item' });
  const qty = Math.max(0, parseIntOr(b.qty, 0));
  const item = {
    name,
    category: String(b.category ?? '').trim() || 'Outros',
    qty,
    min: parseMin(b.min),
    unit: UNITS.includes(b.unit) ? b.unit : 'un',
    note: String(b.note ?? ''),
    now: Date.now(),
  };
  const created = db.transaction(() => {
    const info = stmts.insertItem.run(item);
    stmts.insertMovement.run({
      itemId: info.lastInsertRowid,
      delta: qty,
      note: 'Cadastro inicial',
      who: req.user.name,
      ts: item.now,
    });
    return stmts.itemById.get(info.lastInsertRowid);
  })();
  res.status(201).json(itemRow(created));
});

api.patch('/items/:id', (req, res) => {
  const existing = stmts.itemById.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Item não encontrado' });
  const b = req.body ?? {};
  const name = String(b.name ?? existing.name).trim();
  if (!name) return res.status(400).json({ error: 'Informe o nome do item' });
  stmts.updateItem.run({
    id: existing.id,
    name,
    category: String(b.category ?? existing.category).trim() || existing.category,
    min: 'min' in b ? parseMin(b.min) : existing.min,
    unit: UNITS.includes(b.unit) ? b.unit : existing.unit,
    note: 'note' in b ? String(b.note ?? '') : existing.note,
  });
  res.json(itemRow(stmts.itemById.get(existing.id)));
});

api.post('/items/:id/adjust', (req, res) => {
  const delta = parseIntOr(req.body?.delta, NaN);
  if (!Number.isFinite(delta)) return res.status(400).json({ error: 'Ajuste inválido' });
  const note = String(req.body?.note ?? '');

  const result = db.transaction(() => {
    const item = stmts.itemById.get(req.params.id);
    if (!item) return { status: 404, body: { error: 'Item não encontrado' } };
    const next = Math.max(0, item.qty + delta);
    const real = next - item.qty; // clamped at zero, like the prototype
    if (real !== 0) {
      const now = Date.now();
      stmts.adjustQty.run({ id: item.id, qty: next, now });
      stmts.insertMovement.run({ itemId: item.id, delta: real, note, who: req.user.name, ts: now });
    }
    return { status: 200, body: { item: itemRow(stmts.itemById.get(item.id)), realDelta: real } };
  })();

  res.status(result.status).json(result.body);
});

// ---------- movements ----------

api.get('/movements', (req, res) => {
  const itemId = req.query.itemId ? parseIntOr(req.query.itemId, -1) : null;
  const clauses = [];
  const params = {};
  if (itemId != null) {
    clauses.push('m.item_id = @itemId');
    params.itemId = itemId;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT m.id, m.item_id AS itemId, m.delta, m.note, m.who, m.ts,
              i.name AS item, i.category, i.unit
       FROM movements m JOIN items i ON i.id = m.item_id
       ${where}
       ORDER BY m.ts DESC, m.id DESC`
    )
    .all(params);
  res.json(rows);
});
