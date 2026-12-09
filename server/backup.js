// Backup automático do banco (e, com BACKUP_DIR, também das fotos e planilhas guardadas).
//
// - 1 min depois de iniciar e depois a cada 24 h, com o app rodando: cópia consistente do banco
//   (db.backup do SQLite, que respeita o WAL) em DATA_DIR/backups/estoque-AAAA-MM-DD.db. O arquivo é
//   gravado num .tmp e só então renomeado, então um backup interrompido nunca substitui um bom.
// - Ficam os 14 backups diários mais recentes e, de cada um dos últimos 12 meses, o primeiro backup do
//   mês; os demais são apagados.
// - BACKUP_DIR (opcional; ex.: \\servidor\backup\estoque ou D:\backup-estoque): copia lá também o .db do
//   dia (mesma regra de 14 + 12) e, de forma incremental, as pastas fotos/ e levantamentos/.
// - Falha de backup não derruba o app: vai para o log e aparece na tela (menu do usuário → Backup).
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { db, DATA_DIR, FOTOS_DIR, getSetting, setSetting, consolidarWal } from './db.js';
import { BACKUPS_DIR } from './paths.js';

export const DIARIOS = 14;
export const MENSAIS = 12;
const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;
/** primeiro backup depois de iniciar (padrão 1 min; BACKUP_ATRASO_MS só para testes) */
const ATRASO_INICIAL = Math.max(0, Number(process.env.BACKUP_ATRASO_MS) || 60 * 1000);
const INTERVALO = DIA;
/** sem backup bom há mais que isso: aviso na tela */
const ATRASADO_APOS = 2 * DIA;

const LEV_DIR = path.join(DATA_DIR, 'levantamentos');
const pastaExtra = () => (process.env.BACKUP_DIR || '').trim() || null;

const pad = (n) => String(n).padStart(2, '0');
const diaDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const NOME_RE = /^estoque-(\d{4})-(\d{2})-(\d{2})\.db$/;
export const nomeDoBackup = (d = new Date()) => `estoque-${diaDe(d)}.db`;

/**
 * Quais backups ficam e quais saem: os 14 dias mais recentes + o primeiro backup de cada um dos 12
 * meses mais recentes. Só olha arquivos estoque-AAAA-MM-DD.db (os antes-do-seed e antes-v1 ficam).
 */
export function planoDeRetencao(nomes, diarios = DIARIOS, mensais = MENSAIS) {
  const validos = [...new Set(nomes.filter((n) => NOME_RE.test(n)))].sort().reverse(); // mais novo primeiro
  const manter = new Set(validos.slice(0, diarios));
  const primeiroDoMes = new Map(); // AAAA-MM → nome do primeiro backup do mês
  for (const n of [...validos].reverse()) {
    const mes = n.slice(8, 15);
    if (!primeiroDoMes.has(mes)) primeiroDoMes.set(mes, n);
  }
  [...primeiroDoMes.keys()]
    .sort()
    .reverse()
    .slice(0, mensais)
    .forEach((m) => manter.add(primeiroDoMes.get(m)));
  return { manter: validos.filter((n) => manter.has(n)), apagar: validos.filter((n) => !manter.has(n)) };
}

async function aplicarRetencao(pasta) {
  const nomes = await fs.promises.readdir(pasta).catch(() => []);
  const { apagar } = planoDeRetencao(nomes);
  for (const n of apagar) await fs.promises.rm(path.join(pasta, n), { force: true }).catch(() => {});
  return apagar;
}

/** Mensagem compreensível para erros de arquivo/pasta (disco cheio, permissão, pasta de rede fora). */
export function explicarErroArquivo(err, pasta) {
  const code = err?.code;
  if (code === 'ENOSPC') return `Disco cheio em ${pasta}`;
  if (code === 'EACCES' || code === 'EPERM') return `Sem permissão para gravar em ${pasta}`;
  if (code === 'ENOENT') return `Pasta não encontrada: ${pasta} (a pasta de rede está acessível?)`;
  if (code === 'EEXIST' || code === 'ENOTDIR') return `${pasta} existe, mas não é uma pasta (há um arquivo com esse nome?)`;
  if (code === 'EBUSY') return `Arquivo em uso em ${pasta} (antivírus ou outro programa?). Tento de novo no próximo backup`;
  if (code === 'EROFS') return `A pasta ${pasta} é somente leitura`;
  if (/SQLITE_FULL/.test(String(err?.code ?? err?.message))) return `Disco cheio em ${pasta}`;
  return `${err?.message ?? err}`;
}

const tamanhoDe = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return 0;
  }
};
const fmtMb = (b) => `${(b / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;

/** Copia arquivos novos ou alterados de `de` para `para` (não apaga nada lá). Devolve quantos copiou. */
async function copiarIncremental(de, para) {
  let nomes = [];
  try {
    nomes = await fs.promises.readdir(de);
  } catch {
    return 0; // pasta ainda não existe (nenhuma foto/planilha)
  }
  await fs.promises.mkdir(para, { recursive: true });
  let copiados = 0;
  for (const n of nomes) {
    if (n.endsWith('.tmp')) continue;
    const src = path.join(de, n);
    const dst = path.join(para, n);
    const s = await fs.promises.stat(src).catch(() => null);
    if (!s?.isFile()) continue;
    const d = await fs.promises.stat(dst).catch(() => null);
    if (d && d.size === s.size && d.mtimeMs >= s.mtimeMs) continue;
    await fs.promises.copyFile(src, dst);
    copiados += 1;
  }
  return copiados;
}

// ---------- estado (guardado em settings, para sobreviver a reinícios) ----------

const lerJson = (k) => {
  try {
    const v = getSetting(k, '');
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
};
const gravarJson = (k, v) => setSetting(k, v == null ? '' : JSON.stringify(v));

let emAndamento = null;
let proximo = null;
let iniciadoEm = Date.now();
let timers = [];

/**
 * Faz o backup agora (se já há um em andamento, espera o mesmo). Nunca lança: o resultado (e o erro,
 * se houver) fica no status. `motivo` vai para o log ("automático", "pedido por Ana").
 */
export function fazerBackup(motivo = 'automático') {
  emAndamento ??= executar(motivo).finally(() => {
    emAndamento = null;
  });
  return emAndamento;
}

async function executar(motivo) {
  const t0 = Date.now();
  const nome = nomeDoBackup(new Date(t0));
  const final = path.join(BACKUPS_DIR, nome);
  const tmp = `${final}.tmp`;
  try {
    await fs.promises.mkdir(BACKUPS_DIR, { recursive: true });
    // sobras de um backup interrompido (app parado no meio)
    for (const n of await fs.promises.readdir(BACKUPS_DIR)) {
      if (n.endsWith('.tmp')) await fs.promises.rm(path.join(BACKUPS_DIR, n), { force: true }).catch(() => {});
    }
    consolidarWal();
    await db.backup(tmp);
    // o backup vira um arquivo único (sem -wal) e é conferido antes de substituir o do dia
    const b = new Database(tmp);
    try {
      b.pragma('journal_mode = DELETE');
      const ok = b.pragma('quick_check', { simple: true });
      if (ok !== 'ok') throw new Error(`a cópia não passou na verificação do SQLite (${ok})`);
    } finally {
      b.close();
    }
    await fs.promises.rm(final, { force: true });
    await fs.promises.rename(tmp, final);
    const tamanho = tamanhoDe(final);
    const ultimo = { em: Date.now(), arquivo: nome, tamanho, ms: Date.now() - t0, motivo };
    gravarJson('backup_ultimo', ultimo);
    gravarJson('backup_erro', null);
    const apagados = await aplicarRetencao(BACKUPS_DIR);
    console.log(
      `Backup (${motivo}): ${final} (${fmtMb(tamanho)}, ${((Date.now() - t0) / 1000).toLocaleString('pt-BR')} s)` +
        (apagados.length ? ` · antigos apagados: ${apagados.join(', ')}` : '')
    );
    await copiarParaExtra(final, nome);
    return { ok: true };
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    const mensagem = explicarErroArquivo(err, BACKUPS_DIR);
    gravarJson('backup_erro', { em: Date.now(), mensagem });
    console.error(`Backup (${motivo}) FALHOU: ${mensagem}`);
    return { ok: false, erro: mensagem };
  }
}

/** Cópia para BACKUP_DIR: o .db do dia (com a mesma retenção) e fotos/ e levantamentos/ incrementais. */
async function copiarParaExtra(arquivo, nome) {
  const pasta = pastaExtra();
  if (!pasta) {
    gravarJson('backup_extra', null);
    return;
  }
  const t0 = Date.now();
  try {
    await fs.promises.mkdir(pasta, { recursive: true });
    const tmp = path.join(pasta, `${nome}.tmp`);
    await fs.promises.copyFile(arquivo, tmp);
    await fs.promises.rm(path.join(pasta, nome), { force: true });
    await fs.promises.rename(tmp, path.join(pasta, nome));
    await aplicarRetencao(pasta);
    const fotos = await copiarIncremental(FOTOS_DIR, path.join(pasta, 'fotos'));
    const planilhas = await copiarIncremental(LEV_DIR, path.join(pasta, 'levantamentos'));
    gravarJson('backup_extra', { em: Date.now(), ok: true, fotos, planilhas });
    console.log(
      `Backup copiado para ${pasta} (${fotos} ${fotos === 1 ? 'foto nova' : 'fotos novas'}, ` +
        `${planilhas} ${planilhas === 1 ? 'planilha nova' : 'planilhas novas'}, ${((Date.now() - t0) / 1000).toLocaleString('pt-BR')} s)`
    );
  } catch (err) {
    const mensagem = explicarErroArquivo(err, pasta);
    gravarJson('backup_extra', { em: Date.now(), ok: false, erro: mensagem });
    console.error(`Backup: a cópia para ${pasta} FALHOU: ${mensagem}`);
  }
}

/** Situação para a tela (menu do usuário → Backup). */
export function statusBackup() {
  const ultimo = lerJson('backup_ultimo');
  const erroSalvo = lerJson('backup_erro');
  const erro = erroSalvo && (!ultimo || erroSalvo.em >= ultimo.em) ? erroSalvo : null;
  const extraPasta = pastaExtra();
  const extraSalvo = lerJson('backup_extra');
  const extra = extraPasta && extraSalvo ? extraSalvo : null;
  let arquivos = [];
  try {
    const nomes = fs.readdirSync(BACKUPS_DIR).filter((n) => NOME_RE.test(n));
    const { manter } = planoDeRetencao(nomes);
    const diarios = new Set(manter.slice(0, DIARIOS));
    arquivos = manter.map((n) => ({
      nome: n,
      tamanho: tamanhoDe(path.join(BACKUPS_DIR, n)),
      tipo: diarios.has(n) ? 'diario' : 'mensal',
    }));
  } catch {
    /* pasta ainda não existe */
  }
  const agora = Date.now();
  let aviso = null;
  if (erro) aviso = `O último backup falhou: ${erro.mensagem}`;
  else if (extra && !extra.ok) aviso = `O backup foi feito aqui, mas a cópia para ${extraPasta} falhou: ${extra.erro}`;
  else if (ultimo && agora - ultimo.em > ATRASADO_APOS) {
    const dias = Math.floor((agora - ultimo.em) / DIA);
    aviso = `O último backup foi há ${dias} dias. O app ficou parado? Faça um agora.`;
  } else if (!ultimo && agora - iniciadoEm > ATRASO_INICIAL + 5 * 60 * 1000) aviso = 'Nenhum backup feito ainda.';
  return {
    ultimo,
    erro,
    extra: extraPasta ? { pasta: extraPasta, ...(extra ?? {}) } : null,
    pasta: BACKUPS_DIR,
    dataDir: DATA_DIR,
    proximo,
    emAndamento: !!emAndamento,
    arquivos,
    diarios: DIARIOS,
    mensais: MENSAIS,
    aviso,
  };
}

/** Agenda o primeiro backup (1 min) e os seguintes (a cada 24 h) e consolida o WAL a cada hora. */
export function agendarBackups() {
  pararBackups();
  iniciadoEm = Date.now();
  proximo = iniciadoEm + ATRASO_INICIAL;
  const rodar = () => {
    proximo = Date.now() + INTERVALO;
    fazerBackup('automático');
  };
  const primeiro = setTimeout(() => {
    rodar();
    const diario = setInterval(rodar, INTERVALO);
    diario.unref();
    timers.push(diario);
  }, ATRASO_INICIAL);
  primeiro.unref();
  const wal = setInterval(consolidarWal, HORA);
  wal.unref();
  timers.push(primeiro, wal);
}

/** Para os agendamentos e espera (até 10 s) um backup em andamento terminar. */
export async function pararBackups() {
  for (const t of timers) clearTimeout(t);
  timers = [];
  proximo = null;
  if (emAndamento) {
    await Promise.race([emAndamento, new Promise((r) => setTimeout(r, 10_000).unref())]);
  }
}

// ---------- rotas ----------

/**
 * Quem pode ver e fazer backup. Hoje: qualquer membro logado. A etapa de perfis troca estas funções
 * (ex.: só administrador faz backup) sem mexer nas rotas.
 */
export const permissoesBackup = {
  ver: (_req) => true,
  fazer: (_req) => true,
};

export function registrarRotasBackup(api, { h, HttpError }) {
  api.get(
    '/backup/status',
    h((req, res) => {
      if (!permissoesBackup.ver(req)) throw new HttpError(403, 'Sem permissão para ver o backup', { code: 'sem_permissao' });
      res.json(statusBackup());
    })
  );
  api.post(
    '/backup',
    h(async (req, res) => {
      if (!permissoesBackup.fazer(req)) throw new HttpError(403, 'Sem permissão para fazer backup', { code: 'sem_permissao' });
      const r = await fazerBackup(`pedido por ${req.user.name}`);
      if (!r.ok) throw new HttpError(500, `O backup falhou: ${r.erro}`, { code: 'backup_falhou', status: statusBackup() });
      res.json(statusBackup());
    })
  );
}
