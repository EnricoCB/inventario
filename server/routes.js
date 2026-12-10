import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { Router } from 'express';
import { db, getSetting, setSetting, FOTOS_DIR } from './db.js';
import {
  hashPassword,
  verifyPassword,
  verifyAgainstNothing,
  createSession,
  destroySession,
  sessionForToken,
  readSessionToken,
  hashToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  conferirLimite,
  registrarFalha,
  zerarFalhas,
  reservarTentativa,
  liberarTentativa,
  chavesDeSenha,
  LimiteError,
  ipDe,
  ehLocal,
} from './auth.js';
import { stmts, itemRow, levRow, MOVEMENT_SELECT, openLevantamento, recordMovement, saveUndo, undoStmts, UNDO_MS } from './model.js';
import { normalizeName, cleanPatrimonios, mergePatrimonios, patrimonioLines } from './normalize.js';
import { UNITS, CONSERVACAO_VALUES, conservacaoLabel } from './vocab.js';
import {
  andamento,
  startLevantamento,
  closeLevantamento,
  closedPlanilhaBuffer,
  defaultTitulo,
  LevError,
} from './levantamento.js';
import { collectPlanilha, planilhaBuffer, downloadName, XLSX_MIME, conferenciaBuffer } from './export.js';
import { registrarRotasEmprestimos } from './emprestimos.js';
import { registrarRotasKits } from './kits.js';
import { registrarRotasBackup } from './backup.js';
import { registrarRotasBens } from './bens.js';
import {
  PERFIL_IDS,
  PERFIL_PADRAO,
  SemPermissaoError,
  ehMutacao,
  exige,
  matrizPublica,
  perfilLabel,
  pode,
  qualquerPerfil,
  restringirBalcao,
  usuarioPublico,
} from './permissoes.js';

export const api = Router();

// ---------- helpers ----------

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Envolve um handler (síncrono ou async): erros HTTP viram JSON {error, ...extra}.
 * Falha fechada: uma mutação de quem está logado que não passou por exige(...) (ou qualquerPerfil) é
 * recusada — uma rota nova sem permissão declarada não fica aberta para todos os perfis.
 */
const h = (fn) => async (req, res, next) => {
  try {
    if (req.user && ehMutacao(req) && !req.permissaoConferida) {
      throw new HttpError(403, 'Esta ação não tem permissão definida no servidor.', { code: 'sem_permissao' });
    }
    await fn(req, res, next);
  } catch (err) {
    if (err instanceof LimiteError) res.setHeader('Retry-After', String(err.retryAfter));
    if (err instanceof HttpError || err instanceof LevError || err instanceof LimiteError || err instanceof SemPermissaoError) {
      return res.status(err.status).json({ error: err.message, ...err.extra });
    }
    next(err);
  }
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

/** Quantidade: inteiro ≥ 0 ('' / null / ausente → 0). */
function parseCount(v, label) {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isInteger(n) || n < 0 || n > 1e9) {
    throw new HttpError(400, `${label}: informe um número inteiro maior ou igual a zero`, { code: 'quantidade_invalida' });
  }
  return n;
}

/** Conservação: undefined = não veio; '' = não informado. Aceita o valor ou o rótulo ("Bom"). */
function parseConservacao(v) {
  if (v === undefined) return undefined;
  const s = normalizeName(v ?? '');
  if (!CONSERVACAO_VALUES.includes(s)) {
    throw new HttpError(400, 'Conservação inválida (use novo, bom, regular, ruim ou vazio)', { code: 'conservacao_invalida' });
  }
  return s;
}

function parseText(v, label, max) {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new HttpError(400, `${label} muito longo (máx. ${max} caracteres)`);
  return s;
}

/** Observação (item ou registro). */
const NOTE_MAX = 2000;
const parseNote = (v) => parseText(v, 'Observação', NOTE_MAX);

/**
 * Patrimônios: uma linha por bem. Teto abaixo do limite de uma célula do Excel (32.767 caracteres),
 * conferido também depois de anexar as linhas de um registro.
 */
const PATRIMONIOS_MAX = 30000;
function checkPatrimonios(text) {
  if (text.length > PATRIMONIOS_MAX) {
    throw new HttpError(
      400,
      `Patrimônios: o texto passaria de ${PATRIMONIOS_MAX.toLocaleString('pt-BR')} caracteres (limite da planilha). ` +
        'Divida o item (ex.: por local ou modelo) ou encurte as observações dos tombos.',
      { code: 'patrimonios_longo' }
    );
  }
  return text;
}
const parsePatrimoniosText = (v) => checkPatrimonios(cleanPatrimonios(v));

const parseBool = (v) => (v === true || v === 1 || v === '1' || v === 'true' || v === 'on' ? 1 : 0);

const parseId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : -1;
};

function getItemOr404(id) {
  const item = stmts.itemById.get(parseId(id));
  if (!item) throw new HttpError(404, 'Item não encontrado');
  return item;
}

/** Outro item com o mesmo nome normalizado → 409 'duplicado'. */
function assertNoDuplicate(name, exceptId = null) {
  const key = normalizeName(name);
  const dup = stmts.itemNames.all().find((r) => r.id !== exceptId && normalizeName(r.name) === key);
  if (dup) {
    throw new HttpError(409, `Já existe um item chamado "${dup.name}"`, {
      code: 'duplicado',
      item: itemRow(stmts.itemById.get(dup.id)),
    });
  }
}

const MIN_PASSWORD = 6;
function parseNewPassword(v) {
  const password = String(v ?? '');
  if (password.length < MIN_PASSWORD) {
    throw new HttpError(400, `Senha deve ter pelo menos ${MIN_PASSWORD} caracteres`, { code: 'senha_curta' });
  }
  return password;
}
function parseUserName(v) {
  const name = String(v ?? '').trim();
  if (!name) throw new HttpError(400, 'Informe o nome');
  if (name.length > 60) throw new HttpError(400, 'Nome muito longo');
  return name;
}

const MEMBER_SELECT = `SELECT id, name, created_at AS createdAt, criado_por AS criadoPor,
            senha_redefinida_por AS senhaRedefinidaPor, senha_redefinida_em AS senhaRedefinidaEm,
            role, ativo, desativado_por AS desativadoPor, desativado_em AS desativadoEm
     FROM users`;
/** Linha de users → membro da API (sem hash de senha). */
const memberRow = (r) => r && { ...r, role: PERFIL_IDS.includes(r.role) ? r.role : PERFIL_PADRAO, ativo: !!r.ativo };

const userStmts = {
  userByName: db.prepare('SELECT * FROM users WHERE name = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  insertUser: db.prepare('INSERT INTO users (name, password_hash, created_at, criado_por, role) VALUES (?, ?, ?, ?, ?)'),
  countUsers: db.prepare('SELECT COUNT(*) AS n FROM users'),
  listUsers: db.prepare(`${MEMBER_SELECT} ORDER BY name COLLATE NOCASE`),
  memberById: db.prepare(`${MEMBER_SELECT} WHERE id = ?`),
  setRole: db.prepare('UPDATE users SET role = ? WHERE id = ?'),
  desativar: db.prepare('UPDATE users SET ativo = 0, desativado_por = ?, desativado_em = ? WHERE id = ?'),
  reativar: db.prepare("UPDATE users SET ativo = 1, desativado_por = '', desativado_em = NULL WHERE id = ?"),
  adminsAtivos: db.prepare("SELECT COUNT(*) AS n FROM users WHERE ativo = 1 AND role = 'admin'"),
  setPassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
  marcarRedefinida: db.prepare('UPDATE users SET senha_redefinida_por = ?, senha_redefinida_em = ? WHERE id = ?'),
  avisoVisto: db.prepare('UPDATE users SET senha_aviso_visto_em = ? WHERE id = ?'),
  deleteSessionsOf: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?'),
};

function sendXlsx(res, buf, filename) {
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
}

// ---------- auth ----------

/**
 * Confere uma senha com limite de tentativas (por IP e por nome; ver auth.js). Errada → registra a
 * falha e devolve false, ou lança LimiteError (429) se a falha bloqueou. Certa → zera as falhas.
 * `user` null (nome inexistente) confere contra um hash falso, para levar o mesmo tempo.
 */
async function conferirSenha(req, nome, user, senha) {
  const chaves = chavesDeSenha(req, normalizeName(nome));
  // reserva ANTES do scrypt (assíncrono): pedidos simultâneos contam como tentativas desde já, e uma
  // rajada não tem todas as senhas conferidas antes de a primeira falha ser registrada
  reservarTentativa(chaves);
  let ok;
  try {
    ok = user ? await verifyPassword(senha, user.password_hash) : await verifyAgainstNothing(senha);
  } finally {
    liberarTentativa(chaves);
  }
  if (ok) {
    // o IP não é zerado: quem divide a rede (NAT) com quem chuta não "limpa" as falhas do outro
    zerarFalhas(chaves.filter((k) => !k.startsWith('ip:')));
    return true;
  }
  const espera = registrarFalha(chaves);
  if (espera > 0) throw new LimiteError(espera);
  return false;
}

// Primeiro acesso de outro aparelho (sem nenhum usuário): exige o código de 6 dígitos mostrado no
// console do servidor. Da própria máquina (localhost) não precisa. Gerado uma vez por partida.
let codigoPrimeiroAcesso = null;
/** Código para o console na partida; null se já há usuários. */
export function codigoDePrimeiroAcesso() {
  if (userStmts.countUsers.get().n > 0) return null;
  codigoPrimeiroAcesso ??= String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  return codigoPrimeiroAcesso;
}
const codigoConfere = (v) => {
  const esperado = codigoDePrimeiroAcesso();
  const dado = String(v ?? '').replace(/\D/g, '');
  if (!esperado || dado.length !== esperado.length) return false;
  return crypto.timingSafeEqual(Buffer.from(dado), Buffer.from(esperado));
};

api.get('/auth/me', (req, res) => {
  const token = readSessionToken(req);
  const s = sessionForToken(token);
  if (s?.renovar != null) setSessionCookie(res, token, s.renovar);
  // user traz o perfil, as ações permitidas e, das proibidas, o motivo pronto (o front só esconde/explica)
  const user = s ? usuarioPublico(s) : null;
  const hasUsers = userStmts.countUsers.get().n > 0;
  // sem usuários: a tela de primeiro acesso pede o código quando o aparelho não é o próprio servidor
  res.json({ user, hasUsers, ...matrizPublica(), ...(hasUsers ? {} : { precisaCodigo: !ehLocal(req) }) });
});

/** Só no primeiro acesso (nenhum usuário). Depois, contas novas são criadas em POST /users. */
api.post(
  '/auth/register',
  h(async (req, res) => {
    const name = parseUserName(req.body?.name);
    const password = parseNewPassword(req.body?.password);
    if (userStmts.countUsers.get().n > 0) {
      throw new HttpError(403, 'Peça a alguém da equipe para criar seu acesso em Membros da equipe.', {
        code: 'cadastro_fechado',
      });
    }
    if (!ehLocal(req)) {
      const chaves = [`codigo:${ipDe(req)}`];
      conferirLimite(chaves);
      if (!codigoConfere(req.body?.codigo)) {
        const espera = registrarFalha(chaves);
        if (espera > 0) throw new LimiteError(espera);
        throw new HttpError(
          403,
          'Código de configuração incorreto. Ele aparece na janela do servidor (onde o app foi iniciado) e no registro data/logs/servidor-AAAA-MM.log.',
          { code: 'codigo_invalido' }
        );
      }
      zerarFalhas(chaves);
    }
    const hash = await hashPassword(password);
    const id = db.transaction(() => {
      if (userStmts.countUsers.get().n > 0) {
        throw new HttpError(403, 'Peça a alguém da equipe para criar seu acesso em Membros da equipe.', {
          code: 'cadastro_fechado',
        });
      }
      // a primeira conta do sistema é a de administrador
      return userStmts.insertUser.run(name, hash, Date.now(), '', 'admin').lastInsertRowid;
    })();
    codigoPrimeiroAcesso = null;
    setSessionCookie(res, createSession(id));
    res.json({ user: usuarioPublico({ id, name, role: 'admin' }), ...matrizPublica() });
  })
);

api.post(
  '/auth/login',
  h(async (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 120);
    const password = String(req.body?.password ?? '').slice(0, 1000);
    const user = userStmts.userByName.get(name) ?? null;
    if (!(await conferirSenha(req, name, user, password))) {
      throw new HttpError(401, 'Nome ou senha incorretos');
    }
    // só depois da senha certa (senão o aviso revelaria que o nome existe)
    if (!user.ativo) {
      throw new HttpError(403, 'Acesso desativado. Fale com o administrador.', { code: 'acesso_desativado' });
    }
    const token = createSession(user.id);
    setSessionCookie(res, token);
    // senha redefinida por outra pessoa desde o último aviso: avisa uma vez, neste login
    let avisoSenha = null;
    if (user.senha_redefinida_em && !(user.senha_aviso_visto_em >= user.senha_redefinida_em)) {
      avisoSenha = { por: user.senha_redefinida_por, em: user.senha_redefinida_em };
      userStmts.avisoVisto.run(Date.now(), user.id);
    }
    res.json({ user: usuarioPublico(user), avisoSenha, ...matrizPublica() });
  })
);

api.post('/auth/logout', (req, res) => {
  destroySession(readSessionToken(req));
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- daqui para baixo, só autenticado ----------

api.use(requireAuth);
api.use(restringirBalcao);

// ---------- usuários ----------

/** Lista da equipe: qualquer perfil vê (só o administrador muda). Sem hash de senha. */
api.get('/users', (_req, res) => {
  res.json(userStmts.listUsers.all().map(memberRow));
});

/** Perfil do corpo: ausente → padrão (técnico); fora da lista → 400. */
function parseRole(v, fallback = PERFIL_PADRAO) {
  if (v === undefined || v === null || v === '') return fallback;
  if (!PERFIL_IDS.includes(v)) throw new HttpError(400, 'Perfil inválido (administrador, técnico, bolsista, só consulta ou balcão)', { code: 'perfil_invalido' });
  return v;
}

function assertNomeLivre(name) {
  const ex = userStmts.userByName.get(name);
  if (!ex) return;
  throw new HttpError(
    409,
    ex.ativo ? 'Já existe um usuário com esse nome' : `${ex.name} já existe e está desativado: reative o acesso em vez de criar outro.`,
    { code: 'usuario_existe', desativado: !ex.ativo }
  );
}

/** Cria membro (com o perfil escolhido) sem abrir sessão nem trocar o cookie de quem criou. Guarda quem criou. */
api.post(
  '/users',
  exige('membros.gerenciar'),
  h(async (req, res) => {
    const name = parseUserName(req.body?.name);
    const password = parseNewPassword(req.body?.password);
    const role = parseRole(req.body?.role);
    assertNomeLivre(name);
    const hash = await hashPassword(password);
    const now = Date.now();
    const id = db.transaction(() => {
      assertNomeLivre(name);
      return userStmts.insertUser.run(name, hash, now, req.user.name, role).lastInsertRowid;
    })();
    console.log(`Membro ${name} criado por ${req.user.name} (perfil ${perfilLabel(role)})`);
    res.status(201).json(memberRow(userStmts.memberById.get(id)));
  })
);

/**
 * Muda o perfil e/ou desativa/reativa um membro: { role?, ativo? }. Só administrador.
 * Ninguém muda o próprio perfil nem se desativa; nunca fica zero administrador ativo. Desativar apaga
 * as sessões da pessoa na hora (ela cai em todos os aparelhos); o nome continua no histórico.
 */
api.patch(
  '/users/:id',
  exige('membros.gerenciar'),
  h((req, res) => {
    const b = req.body ?? {};
    if (b.ativo !== undefined && typeof b.ativo !== 'boolean') {
      throw new HttpError(400, 'ativo: use true ou false', { code: 'ativo_invalido' });
    }
    const out = db.transaction(() => {
      const target = userStmts.userById.get(parseId(req.params.id));
      if (!target) throw new HttpError(404, 'Usuário não encontrado');
      const role = parseRole(b.role, target.role);
      const ativo = b.ativo === undefined ? !!target.ativo : b.ativo;
      const mudaRole = role !== target.role;
      const mudaAtivo = ativo !== !!target.ativo;
      if (!mudaRole && !mudaAtivo) return { member: memberRow(userStmts.memberById.get(target.id)), mudou: [] };
      if (target.id === req.user.id) {
        throw new HttpError(
          400,
          mudaAtivo ? 'Você não pode desativar a sua própria conta.' : 'Você não pode mudar o seu próprio perfil. Peça a outro administrador.',
          { code: 'proprio_usuario' }
        );
      }
      // o alvo deixa de ser administrador ativo? então precisa sobrar outro
      const eraAdminAtivo = target.role === 'admin' && !!target.ativo;
      const seguraAdminAtivo = role === 'admin' && ativo;
      if (eraAdminAtivo && !seguraAdminAtivo && userStmts.adminsAtivos.get().n <= 1) {
        throw new HttpError(409, 'É preciso ter pelo menos um administrador ativo. Promova outra pessoa antes.', {
          code: 'ultimo_admin',
        });
      }
      const mudou = [];
      if (mudaRole) {
        userStmts.setRole.run(role, target.id);
        mudou.push(`perfil ${perfilLabel(target.role)} → ${perfilLabel(role)}`);
      }
      if (mudaAtivo) {
        if (ativo) {
          userStmts.reativar.run(target.id);
          mudou.push('acesso reativado');
        } else {
          userStmts.desativar.run(req.user.name, Date.now(), target.id);
          userStmts.deleteSessionsOf.run(target.id);
          mudou.push('acesso desativado');
        }
      }
      return { member: memberRow(userStmts.memberById.get(target.id)), mudou, nome: target.name };
    })();
    if (out.mudou.length) console.log(`Membro ${out.nome}: ${out.mudou.join(', ')} por ${req.user.name}`);
    res.json(out.member);
  })
);

/**
 * Redefine a senha de OUTRO membro: exige a senha de quem está redefinindo (minhaSenha), grava quem
 * e quando (a pessoa é avisada no próximo login) e encerra as sessões dela.
 */
api.patch(
  '/users/:id/password',
  exige('membros.gerenciar'),
  h(async (req, res) => {
    const target = userStmts.userById.get(parseId(req.params.id));
    if (!target) throw new HttpError(404, 'Usuário não encontrado');
    if (target.id === req.user.id) {
      throw new HttpError(400, 'Para a sua própria senha, use "Trocar minha senha"', { code: 'use_me_password' });
    }
    const password = parseNewPassword(req.body?.password);
    const me = userStmts.userById.get(req.user.id);
    const minha = String(req.body?.minhaSenha ?? '');
    if (!minha) throw new HttpError(400, 'Digite a sua senha para confirmar', { code: 'confirmar_senha' });
    // 400 (e não 401) para o front não tratar como sessão expirada
    if (!(await conferirSenha(req, me.name, me, minha))) {
      throw new HttpError(400, 'Sua senha não confere', { code: 'senha_incorreta' });
    }
    const hash = await hashPassword(password);
    const now = Date.now();
    db.transaction(() => {
      userStmts.setPassword.run(hash, target.id);
      userStmts.marcarRedefinida.run(req.user.name, now, target.id);
      userStmts.deleteSessionsOf.run(target.id);
    })();
    console.log(`Senha de ${target.name} redefinida por ${req.user.name} em ${new Date(now).toLocaleString('pt-BR')}`);
    res.json({ ok: true, senhaRedefinidaPor: req.user.name, senhaRedefinidaEm: now });
  })
);

/** Troca a própria senha (exige a atual). Mantém esta sessão e encerra as outras. */
api.patch(
  '/me/password',
  qualquerPerfil,
  h(async (req, res) => {
    const me = userStmts.userById.get(req.user.id);
    if (!(await conferirSenha(req, me.name, me, String(req.body?.current ?? '')))) {
      // 400 (e não 401) para o front não tratar como sessão expirada
      throw new HttpError(400, 'Senha atual incorreta', { code: 'senha_incorreta' });
    }
    const password = parseNewPassword(req.body?.password);
    const hash = await hashPassword(password);
    db.transaction(() => {
      userStmts.setPassword.run(hash, me.id);
      userStmts.deleteOtherSessions.run(me.id, hashToken(readSessionToken(req) ?? ''));
    })();
    res.json({ ok: true });
  })
);

// ---------- configurações ----------

api.get('/settings', (_req, res) => {
  res.json({ orgName: getSetting('org_name', 'SERTI') });
});

api.put(
  '/settings',
  exige('setor.renomear'),
  h((req, res) => {
    if (req.body?.orgName !== undefined) {
      const orgName = parseText(req.body.orgName, 'Nome do setor', 80);
      if (!orgName) throw new HttpError(400, 'Informe o nome do setor');
      setSetting('org_name', orgName);
    }
    res.json({ orgName: getSetting('org_name', 'SERTI') });
  })
);

// ---------- items ----------

api.get('/items', (_req, res) => {
  res.json(stmts.allItems.all().map(itemRow));
});

api.post(
  '/items',
  exige('estoque.registrar'),
  h((req, res) => {
    const b = req.body ?? {};
    const name = parseText(b.name, 'Nome', 200);
    if (!name) throw new HttpError(400, 'Informe o nome do item');
    const item = {
      name,
      category: parseText(b.category, 'Categoria', 80) || 'Outros',
      qty: parseCount(b.qty, 'Em condições de uso'),
      qtyDefeito: parseCount(b.qtyDefeito, 'Com defeito'),
      qtyDescarte: parseCount(b.qtyDescarte, 'Para descarte'),
      min: parseMin(b.min),
      unit: UNITS.includes(b.unit) ? b.unit : 'un',
      note: parseNote(b.note),
      conservacao: parseConservacao(b.conservacao) ?? '',
      location: parseText(b.location, 'Local', 120),
      patrimonios: parsePatrimoniosText(b.patrimonios),
      reporFlag: parseBool(b.reporFlag),
      createdBy: req.user.name,
      now: Date.now(),
    };
    const created = db.transaction(() => {
      assertNoDuplicate(name);
      const lev = openLevantamento();
      const info = stmts.insertItem.run(item);
      recordMovement({
        itemId: info.lastInsertRowid,
        kind: lev ? 'levantamento' : 'cadastro',
        delta: item.qty,
        dDefeito: item.qtyDefeito,
        dDescarte: item.qtyDescarte,
        location: item.location,
        levId: lev?.id ?? null,
        // a observação digitada no registro vai também para o movimento (aba "Registros do levantamento")
        note: item.note || 'Cadastro inicial',
        who: req.user.name,
        ts: item.now,
      });
      return stmts.itemById.get(info.lastInsertRowid);
    })();
    res.status(201).json(itemRow(created));
  })
);

const dash = (v) => (v === '' || v == null ? '—' : String(v));
const short = (s) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t ? `"${t.length > 40 ? `${t.slice(0, 39)}…` : t}"` : '—';
};

/**
 * Campos do PATCH e como comparar o valor "de partida" que o cliente viu (b.expect) com o do banco.
 * Se outra pessoa mudou um campo que está sendo salvo (ex.: o /registrar anexou tombos enquanto o
 * drawer editava os patrimônios), o PATCH volta 409 'alterado' em vez de apagar o que ela gravou.
 */
const PATCH_FIELDS = {
  name: { label: 'Nome', cur: (ex) => ex.name, norm: (v) => String(v ?? '').trim() },
  category: { label: 'Categoria', cur: (ex) => ex.category, norm: (v) => String(v ?? '').trim() },
  min: { label: 'Estoque mínimo', cur: (ex) => ex.min, norm: (v) => parseMin(v) },
  unit: { label: 'Unidade', cur: (ex) => ex.unit, norm: (v) => String(v ?? '') },
  note: { label: 'Observação', cur: (ex) => ex.note, norm: (v) => String(v ?? '').trim() },
  conservacao: { label: 'Conservação', cur: (ex) => ex.conservacao, norm: (v) => normalizeName(v ?? '') },
  location: { label: 'Local', cur: (ex) => ex.location, norm: (v) => String(v ?? '').trim() },
  patrimonios: { label: 'Patrimônios', cur: (ex) => ex.patrimonios, norm: (v) => cleanPatrimonios(v) },
  reporFlag: { label: 'Precisa de reposição', cur: (ex) => ex.repor_flag, norm: (v) => parseBool(v) },
};

function assertNotChangedMeanwhile(ex, b) {
  const expect = b.expect && typeof b.expect === 'object' ? b.expect : null;
  if (!expect) return;
  const campos = Object.keys(PATCH_FIELDS).filter(
    (k) => k in b && k in expect && PATCH_FIELDS[k].norm(expect[k]) !== PATCH_FIELDS[k].norm(PATCH_FIELDS[k].cur(ex))
  );
  if (campos.length) {
    const labels = campos.map((k) => PATCH_FIELDS[k].label).join(', ');
    throw new HttpError(409, `Outra pessoa alterou ${labels} deste item enquanto você editava. Confira e salve de novo.`, {
      code: 'alterado',
      campos,
      item: itemRow(ex),
    });
  }
}

/**
 * Edição cadastral. Grava kind='edicao' com a diferença legível; nada mudou → não grava.
 * Local, conservação e observação: quem pode 'estoque.localObs' (bolsista também). Nome, categoria,
 * mínimo, unidade, patrimônios e reposição: só quem pode 'estoque.cadastro' (confere o que MUDA).
 */
api.patch(
  '/items/:id',
  exige('estoque.localObs'),
  h((req, res) => {
    const b = req.body ?? {};
    const result = db.transaction(() => {
      const ex = getItemOr404(req.params.id);
      assertNotChangedMeanwhile(ex, b);
      const next = {
        id: ex.id,
        name: 'name' in b ? parseText(b.name, 'Nome', 200) : ex.name,
        category: 'category' in b ? parseText(b.category, 'Categoria', 80) || ex.category : ex.category,
        min: 'min' in b ? parseMin(b.min) : ex.min,
        unit: UNITS.includes(b.unit) ? b.unit : ex.unit,
        note: 'note' in b ? parseNote(b.note) : ex.note,
        conservacao: parseConservacao(b.conservacao) ?? ex.conservacao,
        location: 'location' in b ? parseText(b.location, 'Local', 120) : ex.location,
        patrimonios: 'patrimonios' in b ? parsePatrimoniosText(b.patrimonios) : ex.patrimonios,
        reporFlag: 'reporFlag' in b ? parseBool(b.reporFlag) : ex.repor_flag,
        now: Date.now(),
      };
      if (!next.name) throw new HttpError(400, 'Informe o nome do item');
      if (
        !pode(req.user, 'estoque.cadastro') &&
        (next.name !== ex.name ||
          next.category !== ex.category ||
          next.min !== ex.min ||
          next.unit !== ex.unit ||
          next.patrimonios !== ex.patrimonios ||
          next.reporFlag !== ex.repor_flag)
      ) {
        throw new SemPermissaoError(req.user, 'estoque.cadastro');
      }
      if (normalizeName(next.name) !== normalizeName(ex.name)) assertNoDuplicate(next.name, ex.id);

      const diff = [];
      if (next.name !== ex.name) diff.push(`Nome: ${ex.name} → ${next.name}`);
      if (next.category !== ex.category) diff.push(`Categoria: ${ex.category} → ${next.category}`);
      if (next.unit !== ex.unit) diff.push(`Unidade: ${ex.unit} → ${next.unit}`);
      if (next.min !== ex.min) diff.push(`Mínimo: ${dash(ex.min)} → ${dash(next.min)}`);
      if (next.location !== ex.location) diff.push(`Local: ${dash(ex.location)} → ${dash(next.location)}`);
      if (next.conservacao !== ex.conservacao) {
        diff.push(`Conservação: ${dash(conservacaoLabel(ex.conservacao))} → ${dash(conservacaoLabel(next.conservacao))}`);
      }
      if (next.reporFlag !== ex.repor_flag) diff.push(`Precisa de reposição: ${ex.repor_flag ? 'sim' : 'não'} → ${next.reporFlag ? 'sim' : 'não'}`);
      if (next.note !== ex.note) diff.push(`Observação: ${short(ex.note)} → ${short(next.note)}`);
      if (next.patrimonios !== ex.patrimonios) {
        const a = patrimonioLines(ex.patrimonios).length;
        const z = patrimonioLines(next.patrimonios).length;
        diff.push(a === z ? `Patrimônios alterados (${z} ${z === 1 ? 'linha' : 'linhas'})` : `Patrimônios: ${a} → ${z} ${z === 1 ? 'linha' : 'linhas'}`);
      }
      if (!diff.length) return { item: ex, movement: null };

      stmts.updateItem.run(next);
      const movement = recordMovement({
        itemId: ex.id,
        kind: 'edicao',
        note: diff.join(' · '),
        who: req.user.name,
        ts: next.now,
      });
      return { item: stmts.itemById.get(ex.id), movement };
    })();
    res.json(itemRow(result.item));
  })
);

/** +/− do dia a dia (inalterado): kind='mov', limitado a zero. */
api.post(
  '/items/:id/adjust',
  exige('estoque.ajustar'),
  h((req, res) => {
    const delta = parseIntOr(req.body?.delta, NaN);
    if (!Number.isFinite(delta)) throw new HttpError(400, 'Ajuste inválido');
    const note = parseNote(req.body?.note);

    const body = db.transaction(() => {
      const item = getItemOr404(req.params.id);
      const next = Math.max(0, item.qty + delta);
      const real = next - item.qty; // clamped at zero, like the prototype
      let movement = null;
      if (real !== 0) {
        const now = Date.now();
        stmts.adjustQty.run({ id: item.id, qty: next, now });
        movement = recordMovement({ itemId: item.id, kind: 'mov', delta: real, note, who: req.user.name, ts: now });
        saveUndo(movement.id, item);
      }
      return { item: itemRow(stmts.itemById.get(item.id)), realDelta: real, movement };
    })();
    res.json(body);
  })
);

/** Registrar material encontrado: SOMA nas três quantidades. */
api.post(
  '/items/:id/registrar',
  exige('estoque.registrar'),
  h((req, res) => {
    const b = req.body ?? {};
    const uso = parseCount(b.uso, 'Em condições de uso');
    const defeito = parseCount(b.defeito, 'Com defeito');
    const descarte = parseCount(b.descarte, 'Para descarte');
    const location = parseText(b.location, 'Local', 120);
    const conservacao = parseConservacao(b.conservacao === '' || b.conservacao === null ? undefined : b.conservacao);
    const patrimonios = parsePatrimoniosText(b.patrimonios);
    const note = parseNote(b.note);
    if (uso + defeito + descarte === 0 && !patrimonios) {
      throw new HttpError(400, 'Informe ao menos uma quantidade (ou os patrimônios)', { code: 'registro_vazio' });
    }

    const out = db.transaction(() => {
      const it = getItemOr404(req.params.id);
      const lev = openLevantamento();
      const now = Date.now();
      db.prepare(
        `UPDATE items SET qty = qty + @uso, qty_defeito = qty_defeito + @defeito, qty_descarte = qty_descarte + @descarte,
                          location = @location, conservacao = @conservacao, patrimonios = @patrimonios, updated_at = @now
         WHERE id = @id`
      ).run({
        id: it.id,
        uso,
        defeito,
        descarte,
        location: it.location || location,
        conservacao: conservacao ?? it.conservacao,
        patrimonios: patrimonios ? checkPatrimonios(mergePatrimonios(it.patrimonios, patrimonios)) : it.patrimonios,
        now,
      });
      const movement = recordMovement({
        itemId: it.id,
        kind: lev ? 'levantamento' : 'mov',
        delta: uso,
        dDefeito: defeito,
        dDescarte: descarte,
        location: location || it.location,
        levId: lev?.id ?? null,
        note,
        who: req.user.name,
        ts: now,
      });
      saveUndo(movement.id, it);
      return { item: itemRow(stmts.itemById.get(it.id)), movement };
    })();
    res.json(out);
  })
);

/**
 * Define as três quantidades em valores ABSOLUTOS (ex.: 2 mouses quebraram).
 * b.base = o que o cliente viu ao abrir ({uso, defeito, descarte, conservacao}): se o item mudou
 * desde então (outro registro, +/−, o zerar do levantamento), volta 409 'alterado' em vez de
 * sobrescrever o que outra pessoa gravou.
 */
api.post(
  '/items/:id/estado',
  exige('estoque.situacao'),
  h((req, res) => {
    const b = req.body ?? {};
    const conservacao = parseConservacao(b.conservacao);
    const note = parseNote(b.note);
    const out = db.transaction(() => {
      const it = getItemOr404(req.params.id);
      const base = b.base && typeof b.base === 'object' ? b.base : null;
      if (base) {
        const touchesQty = b.uso !== undefined || b.defeito !== undefined || b.descarte !== undefined;
        const cur = { uso: it.qty, defeito: it.qty_defeito, descarte: it.qty_descarte };
        const qtyMoved = touchesQty && Object.keys(cur).some((k) => base[k] !== undefined && Number(base[k]) !== cur[k]);
        const consMoved =
          conservacao !== undefined && base.conservacao !== undefined && normalizeName(base.conservacao ?? '') !== it.conservacao;
        if (qtyMoved || consMoved) {
          throw new HttpError(409, 'Outra pessoa alterou este item enquanto você editava. Confira os valores e salve de novo.', {
            code: 'alterado',
            item: itemRow(it),
          });
        }
      }
      const uso = b.uso === undefined ? it.qty : parseCount(b.uso, 'Em condições de uso');
      const defeito = b.defeito === undefined ? it.qty_defeito : parseCount(b.defeito, 'Com defeito');
      const descarte = b.descarte === undefined ? it.qty_descarte : parseCount(b.descarte, 'Para descarte');
      const d = { uso: uso - it.qty, defeito: defeito - it.qty_defeito, descarte: descarte - it.qty_descarte };
      const consChanged = conservacao !== undefined && conservacao !== it.conservacao;
      if (!d.uso && !d.defeito && !d.descarte && !consChanged) return { item: itemRow(it), movement: null };

      const now = Date.now();
      stmts.setQuantities.run({ id: it.id, qty: uso, qtyDefeito: defeito, qtyDescarte: descarte, now });
      const parts = [];
      if (consChanged) {
        db.prepare('UPDATE items SET conservacao = ? WHERE id = ?').run(conservacao, it.id);
        parts.push(`Conservação: ${dash(conservacaoLabel(it.conservacao))} → ${dash(conservacaoLabel(conservacao))}`);
      }
      if (note) parts.unshift(note);
      const movement = recordMovement({
        itemId: it.id,
        kind: 'estado',
        delta: d.uso,
        dDefeito: d.defeito,
        dDescarte: d.descarte,
        location: it.location,
        note: parts.join(' · '),
        who: req.user.name,
        ts: now,
      });
      saveUndo(movement.id, it);
      return { item: itemRow(stmts.itemById.get(it.id)), movement };
    })();
    res.json(out);
  })
);

/**
 * Ações em lote: { ids: [...], acao, valor }
 *   local     → valor = novo local          categoria → valor = nova categoria
 *   repor     → valor = true/false          descarte  → valor = 'defeito' (defeito → descarte) | 'tudo'
 * Cada item ganha seu movimento (com retrato para o Desfazer). Itens sem mudança são pulados.
 */
const LOTE_ACOES = ['local', 'categoria', 'repor', 'descarte'];
api.post(
  '/items/lote',
  exige('estoque.lote'),
  h((req, res) => {
    const b = req.body ?? {};
    const acao = String(b.acao ?? '');
    if (!LOTE_ACOES.includes(acao)) throw new HttpError(400, 'Ação inválida', { code: 'acao_invalida' });
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map((x) => Number.parseInt(x, 10)).filter((n) => n > 0))] : [];
    if (!ids.length) throw new HttpError(400, 'Selecione ao menos um item', { code: 'sem_itens' });
    if (ids.length > 2000) throw new HttpError(400, 'Itens demais de uma vez');
    let valor;
    if (acao === 'local') valor = parseText(b.valor, 'Local', 120);
    if (acao === 'categoria') {
      valor = parseText(b.valor, 'Categoria', 80);
      if (!valor) throw new HttpError(400, 'Escolha a categoria');
    }
    if (acao === 'repor') valor = parseBool(b.valor);
    if (acao === 'descarte') valor = b.valor === 'tudo' ? 'tudo' : 'defeito';

    const out = db.transaction(() => {
      const now = Date.now();
      const changed = [];
      for (const id of ids) {
        const it = stmts.itemById.get(id);
        if (!it) continue;
        let movement = null;
        if (acao === 'descarte') {
          const move = it.qty_defeito + (valor === 'tudo' ? it.qty : 0);
          if (!move) continue;
          const qty = valor === 'tudo' ? 0 : it.qty;
          stmts.setQuantities.run({ id, qty, qtyDefeito: 0, qtyDescarte: it.qty_descarte + move, now });
          movement = recordMovement({
            itemId: id, kind: 'estado', delta: qty - it.qty, dDefeito: -it.qty_defeito, dDescarte: move,
            location: it.location, note: valor === 'tudo' ? 'Lote: tudo para descarte' : 'Lote: defeito para descarte',
            who: req.user.name, ts: now,
          });
        } else {
          const col = { local: 'location', categoria: 'category', repor: 'repor_flag' }[acao];
          if (it[col] === valor) continue;
          db.prepare(`UPDATE items SET ${col} = ?, updated_at = ? WHERE id = ?`).run(valor, now, id);
          const label = { local: 'Local', categoria: 'Categoria', repor: 'Precisa de reposição' }[acao];
          const fmt = (v) => (acao === 'repor' ? (v ? 'sim' : 'não') : dash(v));
          movement = recordMovement({
            itemId: id, kind: 'edicao', note: `Lote · ${label}: ${fmt(it[col])} → ${fmt(valor)}`, who: req.user.name, ts: now,
          });
        }
        saveUndo(movement.id, it);
        changed.push(itemRow(stmts.itemById.get(id)));
      }
      return changed;
    })();
    res.json({ items: out, alterados: out.length });
  })
);

/**
 * Desfaz a última mudança do item, se foi feita por quem pede e há menos de 10 minutos:
 * - item recém-cadastrado (o primeiro movimento é o último): apaga o item (e a foto);
 * - registro, +/−, alterar situação, lote: devolve os campos como estavam e apaga o movimento.
 * Se outra pessoa mexeu no item depois, recusa (409) em vez de desfazer por cima.
 */
api.post(
  '/items/:id/desfazer',
  exige('desfazer'),
  h((req, res) => {
    const out = db.transaction(() => {
      const it = getItemOr404(req.params.id);
      const last = undoStmts.lastMove.get(it.id);
      if (!last) throw new HttpError(409, 'Nada para desfazer neste item', { code: 'nada_para_desfazer' });
      if (last.who !== req.user.name) {
        throw new HttpError(409, `Não dá para desfazer: ${last.who} mexeu neste item depois`, { code: 'alterado' });
      }
      if (Date.now() - last.ts > UNDO_MS) {
        throw new HttpError(409, 'Passou o tempo para desfazer (10 min). Use "Alterar situação".', { code: 'expirado' });
      }
      const first = undoStmts.firstMoveId.get(it.id).id === last.id;
      if (first && (last.kind === 'cadastro' || last.kind === 'levantamento')) {
        undoStmts.deleteItem.run(it.id); // movimentos vão junto (ON DELETE CASCADE)
        return { item: null, deletedId: it.id, fotoTs: it.foto_ts };
      }
      const snap = undoStmts.snap.get(last.id);
      if (!snap) throw new HttpError(409, 'Esta mudança não pode ser desfeita', { code: 'nao_desfazivel' });
      undoStmts.restore.run({ ...JSON.parse(snap.item_json), id: it.id, now: Date.now() });
      undoStmts.deleteMove.run(last.id);
      return { item: itemRow(stmts.itemById.get(it.id)), deletedId: null, movementId: last.id };
    })();
    if (out.deletedId != null && out.fotoTs != null) {
      for (const tam of ['grande', 'mini']) fs.rmSync(fotoFile(out.deletedId, tam), { force: true });
    }
    res.json({ item: out.item, deletedId: out.deletedId, movementId: out.movementId ?? null });
  })
);

// ---------- movements ----------
// Nada de baixar o histórico inteiro: a lista vem por período, por item ou por levantamento, com
// limite (padrão 500, teto 5000) e paginação por cursor. Os números de Relatórios vêm do /resumo.

export const MOV_LIMITE = 500;
export const MOV_TETO = 5000;

/** Data em ms (inteiro ≥ 0) ou 400. */
function parseTs(v, label) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new HttpError(400, `${label}: informe a data em milissegundos`, { code: 'filtro_invalido' });
  return n;
}

/**
 * Filtros comuns: itemId, levId, kind, desde (ts ≥), ate (ts ≤) e antes ("ts:id", o último da página
 * anterior: devolve os mais antigos que ele, na mesma ordem ts DESC, id DESC).
 */
function filtrosMovimentos(q, { comCursor = true } = {}) {
  const clauses = [];
  const params = {};
  if (q.itemId) {
    clauses.push('m.item_id = @itemId');
    params.itemId = parseIntOr(q.itemId, -1);
  }
  if (q.levId) {
    clauses.push('m.lev_id = @levId');
    params.levId = parseIntOr(q.levId, -1);
  }
  if (q.kind) {
    clauses.push('m.kind = @kind');
    params.kind = String(q.kind);
  }
  if (q.desde !== undefined && q.desde !== '') {
    clauses.push('m.ts >= @desde');
    params.desde = parseTs(q.desde, 'desde');
  }
  if (q.ate !== undefined && q.ate !== '') {
    clauses.push('m.ts <= @ate');
    params.ate = parseTs(q.ate, 'ate');
  }
  if (comCursor && q.antes) {
    const m = /^(\d+):(\d+)$/.exec(String(q.antes));
    if (!m) throw new HttpError(400, 'antes: use "ts:id" do último registro', { code: 'filtro_invalido' });
    clauses.push('(m.ts < @antesTs OR (m.ts = @antesTs AND m.id < @antesId))');
    params.antesTs = Number(m[1]);
    params.antesId = Number(m[2]);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

api.get(
  '/movements',
  h((req, res) => {
    const { where, params } = filtrosMovimentos(req.query);
    // de um levantamento (ex.: os 'zerar' para "não encontrados"), o padrão é o teto: a lista é limitada
    // pelo número de itens
    let limit = req.query.levId ? MOV_TETO : MOV_LIMITE;
    if (req.query.limit !== undefined && req.query.limit !== '') {
      const n = Number(req.query.limit);
      if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'limit: informe um número inteiro positivo', { code: 'filtro_invalido' });
      limit = Math.min(n, MOV_TETO);
    }
    params.limit = limit;
    res.json(db.prepare(`${MOVEMENT_SELECT} ${where} ORDER BY m.ts DESC, m.id DESC LIMIT @limit`).all(params));
  })
);

/**
 * Números de Relatórios no período (desde/ate), calculados aqui para não baixar as movimentações:
 * entradas e saídas do dia a dia (kind 'mov' pelo sinal; 'cadastro' fora de levantamento é entrada;
 * a quantidade soma os três baldes), saídas por categoria, itens mais movimentados (só 'mov'), quantas
 * linhas a lista tem (os 'zerar' de um levantamento viram uma linha) e os 'zerar' de cada levantamento.
 */
api.get(
  '/movements/resumo',
  h((req, res) => {
    const { where, params } = filtrosMovimentos({ desde: req.query.desde, ate: req.query.ate }, { comCursor: false });
    const cte = `WITH mv AS (
      SELECT m.id, m.item_id, m.kind, m.lev_id, m.ts, (m.delta + m.d_defeito + m.d_descarte) AS s,
             i.name AS item, i.category
      FROM movements m JOIN items i ON i.id = m.item_id ${where})`;
    const ENTRADA = "((kind = 'mov' AND s > 0) OR (kind = 'cadastro' AND lev_id IS NULL AND s > 0))";
    const SAIDA = "(kind = 'mov' AND s < 0)";
    const t = db
      .prepare(
        `${cte} SELECT
           COALESCE(SUM(CASE WHEN ${ENTRADA} THEN s END), 0) AS entradas,
           COUNT(CASE WHEN ${ENTRADA} THEN 1 END) AS nEntradas,
           COALESCE(SUM(CASE WHEN ${SAIDA} THEN -s END), 0) AS saidas,
           COUNT(CASE WHEN ${SAIDA} THEN 1 END) AS nSaidas,
           COUNT(CASE WHEN kind <> 'zerar' THEN 1 END) AS naoZerar
         FROM mv`
      )
      .get(params);
    const porCategoria = db
      .prepare(
        `${cte} SELECT category AS nome, SUM(-s) AS qtd FROM mv WHERE ${SAIDA}
         GROUP BY category ORDER BY qtd DESC, MAX(ts) DESC, MAX(id) DESC`
      )
      .all(params);
    const maisMovimentados = db
      .prepare(
        `${cte} SELECT item_id AS id, item AS nome,
           SUM(CASE WHEN s > 0 THEN s ELSE 0 END) AS entradas, SUM(CASE WHEN s < 0 THEN -s ELSE 0 END) AS saidas
         FROM mv WHERE kind = 'mov' AND s <> 0 GROUP BY item_id`
      )
      .all(params)
      .sort((a, b) => b.entradas + b.saidas - (a.entradas + a.saidas) || a.nome.localeCompare(b.nome, 'pt-BR'))
      .slice(0, 6);
    const zerados = db
      .prepare(`${cte} SELECT lev_id AS levId, COUNT(*) AS itens, SUM(s) AS soma FROM mv WHERE kind = 'zerar' GROUP BY lev_id`)
      .all(params);
    res.json({
      entradas: t.entradas,
      nEntradas: t.nEntradas,
      saidas: t.saidas,
      nSaidas: t.nSaidas,
      porCategoria,
      maisMovimentados,
      registros: t.naoZerar + zerados.length,
      zerados,
    });
  })
);

/** Locais já usados (itens e registros), para as sugestões do campo Local. */
api.get('/locais', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT DISTINCT TRIM(location) AS l FROM items WHERE TRIM(location) <> ''
       UNION SELECT DISTINCT TRIM(location) FROM movements WHERE TRIM(location) <> ''`
    )
    .all();
  res.json(rows.map((r) => r.l));
});

// ---------- levantamentos ----------

api.get('/levantamentos', (_req, res) => {
  res.json(stmts.allLevs.all().map(levRow));
});

api.get('/levantamentos/atual', (_req, res) => {
  const lev = openLevantamento();
  res.json({ levantamento: levRow(lev) ?? null, andamento: lev ? andamento(lev.id) : null });
});

api.post(
  '/levantamentos',
  exige('levantamento.gerenciar'),
  h((req, res) => {
    const titulo = parseText(req.body?.titulo, 'Título', 120) || defaultTitulo();
    res.status(201).json(startLevantamento(titulo, req.user.name));
  })
);

function getLevOr404(id) {
  const lev = stmts.levById.get(parseId(id));
  if (!lev) throw new HttpError(404, 'Levantamento não encontrado');
  return lev;
}

api.get(
  '/levantamentos/:id',
  h((req, res) => {
    const lev = getLevOr404(req.params.id);
    res.json({ levantamento: levRow(lev), andamento: andamento(lev.id) });
  })
);

api.post(
  '/levantamentos/:id/encerrar',
  exige('levantamento.gerenciar'),
  h(async (req, res) => {
    const lev = getLevOr404(req.params.id);
    res.json(await closeLevantamento(lev.id, req.user.name));
  })
);

/**
 * Aberto: gera ao vivo. Encerrado: serve a planilha congelada; se o arquivo não existe, refaz a
 * partir do retrato guardado no encerramento (nunca dos dados atuais, que já mudaram).
 */
api.get(
  '/levantamentos/:id/planilha.xlsx',
  h(async (req, res) => {
    const lev = getLevOr404(req.params.id);
    const ts = lev.closed_at ?? Date.now();
    const filename = downloadName('levantamento', ts);
    if (lev.closed_at != null) return sendXlsx(res, await closedPlanilhaBuffer(lev, req.user.name), filename);
    const buf = await planilhaBuffer(collectPlanilha({ levId: lev.id, emitidoPor: req.user.name }));
    sendXlsx(res, buf, filename);
  })
);

// ---------- foto do item ----------
// O celular reduz a foto antes de enviar (JPEG ~1600px e miniatura ~320px), então o servidor
// só confere que é um JPEG e grava. Corpo binário (image/jpeg), fora do parser JSON.

const fotoFile = (id, tam) => path.join(FOTOS_DIR, `${id}${tam === 'mini' ? '-mini' : ''}.jpg`);
const isJpeg = (buf) => Buffer.isBuffer(buf) && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
const setFotoTs = db.prepare('UPDATE items SET foto_ts = ?, updated_at = ? WHERE id = ?');

/** PUT /items/:id/foto?tam=mini|grande — envie a mini primeiro; a grande publica a foto (foto_ts). */
api.put(
  '/items/:id/foto',
  exige('estoque.foto'),
  express.raw({ type: ['image/jpeg', 'application/octet-stream'], limit: '6mb' }),
  h((req, res) => {
    const item = getItemOr404(req.params.id);
    const tam = req.query.tam === 'mini' ? 'mini' : 'grande';
    if (!isJpeg(req.body)) throw new HttpError(400, 'Envie uma imagem JPEG', { code: 'foto_invalida' });
    const file = fotoFile(item.id, tam);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, req.body);
    fs.renameSync(tmp, file);
    if (tam === 'mini') return res.json({ ok: true });

    const now = Date.now();
    const body = db.transaction(() => {
      const had = stmts.itemById.get(item.id).foto_ts != null;
      setFotoTs.run(now, now, item.id);
      const movement = recordMovement({
        itemId: item.id, kind: 'edicao', note: had ? 'Foto: trocada' : 'Foto: adicionada', who: req.user.name, ts: now,
      });
      return { item: itemRow(stmts.itemById.get(item.id)), movement };
    })();
    res.json(body);
  })
);

/** GET /items/:id/foto?tam=mini — a URL leva ?v=<fotoTs>, então pode ficar em cache. */
api.get(
  '/items/:id/foto',
  h((req, res) => {
    const item = getItemOr404(req.params.id);
    const tam = req.query.tam === 'mini' ? 'mini' : 'grande';
    let file = fotoFile(item.id, tam);
    if (item.foto_ts == null) throw new HttpError(404, 'Item sem foto');
    if (!fs.existsSync(file)) file = fotoFile(item.id, tam === 'mini' ? 'grande' : 'mini');
    if (!fs.existsSync(file)) throw new HttpError(404, 'Foto não encontrada');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.type('jpeg').sendFile(file);
  })
);

api.delete(
  '/items/:id/foto',
  exige('estoque.foto'),
  h((req, res) => {
    const item = getItemOr404(req.params.id);
    if (item.foto_ts == null) return res.json({ item: itemRow(item), movement: null });
    const now = Date.now();
    const body = db.transaction(() => {
      setFotoTs.run(null, now, item.id);
      const movement = recordMovement({ itemId: item.id, kind: 'edicao', note: 'Foto: removida', who: req.user.name, ts: now });
      return { item: itemRow(stmts.itemById.get(item.id)), movement };
    })();
    for (const tam of ['grande', 'mini']) fs.rmSync(fotoFile(item.id, tam), { force: true });
    res.json(body);
  })
);

// ---------- rede (endereço que vai nos QR das etiquetas) ----------
// Quem imprime na máquina do servidor abre o app em localhost, mas o QR precisa do IP da rede.
api.get('/rede', (req, res) => {
  const port = req.socket.localPort;
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
    }
  }
  // redes privadas (192.168, 10., 172.16–31) primeiro
  const priv = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  ips.sort((a, b) => Number(priv(b)) - Number(priv(a)));
  res.json({ enderecos: ips.map((ip) => `http://${ip}:${port}`) });
});

// ---------- planilha da posição atual ----------

api.get(
  '/export/planilha.xlsx',
  h(async (req, res) => {
    const buf = await planilhaBuffer(collectPlanilha({ emitidoPor: req.user.name }));
    sendXlsx(res, buf, downloadName('estoque'));
  })
);

// ---------- empréstimos e Active Directory ----------

registrarRotasEmprestimos(api, { h, HttpError, parseText, parseNote, exige });

// ---------- kits de empréstimo (atalhos do Novo empréstimo) ----------

registrarRotasKits(api, { h, HttpError, exige });

// ---------- relação de bens (SUAP ou planilha) e conferência patrimonial (Relatórios) ----------

registrarRotasBens(api, { h, HttpError, exige, sendXlsx, conferenciaBuffer, downloadName });

// ---------- backup (menu do usuário → Backup) ----------

registrarRotasBackup(api, { h, HttpError, exige });

// ---------- erros ----------

// eslint-disable-next-line no-unused-vars
api.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(err.status && err.status < 500 ? err.status : 500).json({ error: 'Erro interno no servidor' });
});
