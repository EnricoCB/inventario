import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
// assíncrono: o cálculo (~40 ms) vai para o threadpool e não trava as outras requisições
const scrypt = promisify(crypto.scrypt);

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 32, SCRYPT_PARAMS);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split(':');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, salt, expected.length, SCRYPT_PARAMS);
  return crypto.timingSafeEqual(actual, expected);
}

/**
 * Hash de uma senha aleatória, para conferir quando o nome não existe: a resposta leva o mesmo
 * tempo de um nome existente com a senha errada (não dá para descobrir os nomes da equipe pelo tempo).
 */
const hashFalso = hashPassword(crypto.randomBytes(18).toString('hex'));
export const verifyAgainstNothing = async (password) => {
  await verifyPassword(password, await hashFalso);
  return false;
};

// ---------- sessões ----------
// Expiram: 30 dias sem uso ou 180 dias desde o login (o que vier primeiro). last_seen é atualizado no
// máximo 1 vez por hora, e o cookie é renovado junto (Max-Age = o que falta para expirar).

const DIA = 24 * 60 * 60 * 1000;
export const SESSAO_INATIVA_MS = 30 * DIA;
export const SESSAO_MAX_MS = 180 * DIA;
const TOQUE_MS = 60 * 60 * 1000;

const sessStmts = {
  insert: db.prepare('INSERT INTO sessions (token, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)'),
  byToken: db.prepare(
    `SELECT s.created_at AS createdAt, COALESCE(s.last_seen, s.created_at) AS lastSeen, u.id, u.name, u.role, u.ativo
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`
  ),
  deleteOfUser: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  touch: db.prepare('UPDATE sessions SET last_seen = ? WHERE token = ?'),
  delete: db.prepare('DELETE FROM sessions WHERE token = ?'),
  prune: db.prepare('DELETE FROM sessions WHERE COALESCE(last_seen, created_at) < ? OR created_at < ?'),
};

/** Apaga as sessões vencidas (na partida e a cada 6 horas). */
export function limparSessoes(now = Date.now()) {
  return sessStmts.prune.run(now - SESSAO_INATIVA_MS, now - SESSAO_MAX_MS).changes;
}
limparSessoes();
setInterval(() => limparSessoes(), 6 * 60 * 60 * 1000).unref();

/** Segundos até a sessão expirar, contando a partir de agora (para o Max-Age do cookie). */
const maxAgeSeg = (createdAt, now) =>
  Math.max(0, Math.floor(Math.min(SESSAO_INATIVA_MS, createdAt + SESSAO_MAX_MS - now) / 1000));

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessStmts.insert.run(token, userId, now, now);
  return token;
}

export function destroySession(token) {
  if (token) sessStmts.delete.run(token);
}

/**
 * Sessão válida → { id, name, role, renovar } (renovar = segundos do cookie novo, quando last_seen foi
 * atualizado agora). Vencida → apaga e devolve null. Membro desativado → apaga as sessões dele e null
 * (a desativação já apaga; isto cobre qualquer sessão que tenha escapado).
 */
export function sessionForToken(token, now = Date.now()) {
  if (!token) return null;
  const s = sessStmts.byToken.get(token);
  if (!s) return null;
  if (!s.ativo) {
    sessStmts.deleteOfUser.run(s.id);
    return null;
  }
  if (now - s.lastSeen > SESSAO_INATIVA_MS || now - s.createdAt > SESSAO_MAX_MS) {
    sessStmts.delete.run(token);
    return null;
  }
  let renovar = null;
  if (now - s.lastSeen >= TOQUE_MS) {
    sessStmts.touch.run(now, token);
    renovar = maxAgeSeg(s.createdAt, now);
  }
  return { id: s.id, name: s.name, role: s.role, renovar };
}

const COOKIE_NAME = 'estoque_session';

export function readSessionToken(req) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === COOKIE_NAME) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function setSessionCookie(res, token, maxAge = Math.floor(SESSAO_INATIVA_MS / 1000)) {
  const attrs = [`${COOKIE_NAME}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Express middleware: attach req.user or reject with 401. Renova o cookie quando a sessão é tocada. */
export function requireAuth(req, res, next) {
  const token = readSessionToken(req);
  const s = sessionForToken(token);
  if (!s) return res.status(401).json({ error: 'Não autenticado' });
  if (s.renovar != null) setSessionCookie(res, token, s.renovar);
  req.user = { id: s.id, name: s.name, role: s.role };
  next();
}

// ---------- limite de tentativas de senha ----------
// Em memória, por IP e por nome (normalizado). 5 falhas seguidas → bloqueio de 1 min, que dobra a cada
// nova falha (2, 4, 8… até 60 min). Acertar zera. Sem falha por 15 min depois do último bloqueio, esquece.

const MAX_FALHAS = 5;
const JANELA_MS = 15 * 60 * 1000;
const BLOQUEIO_BASE_MS = 60 * 1000;
const BLOQUEIO_MAX_MS = 60 * 60 * 1000;
const tentativas = new Map(); // chave → { falhas, ultima, ate }

const vencida = (e, now) => now - Math.max(e.ultima, e.ate) > JANELA_MS;

setInterval(() => {
  const now = Date.now();
  for (const [k, e] of tentativas) if (vencida(e, now)) tentativas.delete(k);
}, 10 * 60 * 1000).unref();

export class LimiteError extends Error {
  constructor(ms) {
    const min = Math.max(1, Math.ceil(ms / 60000));
    super(`Muitas tentativas. Tente de novo em ${min} min.`);
    this.status = 429;
    this.retryAfter = Math.max(1, Math.ceil(ms / 1000));
    this.extra = { code: 'muitas_tentativas', retryAfter: this.retryAfter };
  }
}

/** Lança LimiteError se alguma das chaves está bloqueada agora. */
export function conferirLimite(chaves, now = Date.now()) {
  let espera = 0;
  for (const k of chaves) {
    const e = tentativas.get(k);
    if (e && e.ate > now) espera = Math.max(espera, e.ate - now);
  }
  if (espera > 0) throw new LimiteError(espera);
}

/** Registra uma falha; devolve a espera (ms) se a falha bloqueou alguma chave, senão 0. */
export function registrarFalha(chaves, now = Date.now()) {
  let espera = 0;
  for (const k of chaves) {
    let e = tentativas.get(k);
    if (!e || vencida(e, now)) e = { falhas: 0, ultima: now, ate: 0 };
    e.falhas += 1;
    e.ultima = now;
    if (e.falhas >= MAX_FALHAS) {
      e.ate = now + Math.min(BLOQUEIO_MAX_MS, BLOQUEIO_BASE_MS * 2 ** (e.falhas - MAX_FALHAS));
      espera = Math.max(espera, e.ate - now);
    }
    tentativas.set(k, e);
  }
  return espera;
}

export function zerarFalhas(chaves) {
  for (const k of chaves) tentativas.delete(k);
}

/** Endereço de quem fez a requisição (sem confiar em X-Forwarded-For, que o cliente forja). */
export const ipDe = (req) => String(req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');

/** A requisição veio da própria máquina do servidor? */
export const ehLocal = (req) => {
  const ip = ipDe(req);
  return ip === '::1' || ip.startsWith('127.');
};
