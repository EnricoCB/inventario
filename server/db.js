import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

export { DATA_DIR };
export const DB_FILE = path.join(DATA_DIR, 'estoque.db');
export const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    qty INTEGER NOT NULL DEFAULT 0,
    min INTEGER,
    unit TEXT NOT NULL DEFAULT 'un',
    note TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    delta INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    who TEXT NOT NULL,
    ts INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_movements_item ON movements(item_id, ts DESC);
  CREATE INDEX IF NOT EXISTS idx_movements_ts ON movements(ts DESC);
`);

// ---------- migrações versionadas (PRAGMA user_version) ----------

const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
const addColumn = (table, col, def) => {
  if (!hasColumn(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Cópia completa do banco antes de migrar (VACUUM INTO não roda dentro de transação). */
function backupBeforeMigration(version) {
  const base = `estoque-antes-v${version}-${stamp()}`;
  let file = path.join(DATA_DIR, `${base}.db`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(DATA_DIR, `${base}-${i}.db`);
  db.prepare('VACUUM INTO ?').run(file);
  console.log(`Backup antes da migração v${version}: ${file}`);
  return file;
}

function migrateV1() {
  const hasItems = db.prepare('SELECT COUNT(*) AS n FROM items').get().n > 0;
  if (hasItems) backupBeforeMigration(1);

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS levantamentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        titulo TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        started_by TEXT NOT NULL,
        closed_at INTEGER,
        closed_by TEXT,
        resumo TEXT,
        arquivo TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_lev ON levantamentos((1)) WHERE closed_at IS NULL;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      INSERT OR IGNORE INTO settings (key, value) VALUES ('org_name', 'SERTI');
    `);

    addColumn('items', 'qty_defeito', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('items', 'qty_descarte', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('items', 'conservacao', "TEXT NOT NULL DEFAULT ''");
    addColumn('items', 'location', "TEXT NOT NULL DEFAULT ''");
    addColumn('items', 'patrimonios', "TEXT NOT NULL DEFAULT ''");
    addColumn('items', 'repor_flag', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('items', 'created_by', "TEXT NOT NULL DEFAULT ''");

    addColumn('movements', 'kind', "TEXT NOT NULL DEFAULT 'mov'");
    addColumn('movements', 'd_defeito', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('movements', 'd_descarte', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('movements', 'location', "TEXT NOT NULL DEFAULT ''");
    addColumn('movements', 'lev_id', 'INTEGER REFERENCES levantamentos(id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_movements_lev ON movements(lev_id, kind)');

    // dados existentes
    db.exec(`
      UPDATE movements SET kind = CASE WHEN note = 'Cadastro inicial' THEN 'cadastro' ELSE 'mov' END;
      UPDATE items SET category = 'Cabos e adaptadores' WHERE category = 'Cabos e conectores';
      UPDATE items SET category = 'Monitores' WHERE category = 'Equipamentos' AND name LIKE 'Monitor%';
      UPDATE items SET created_by = COALESCE(
        (SELECT m.who FROM movements m WHERE m.item_id = items.id AND m.kind = 'cadastro' ORDER BY m.ts, m.id LIMIT 1),
        ''
      ) WHERE created_by = '';
    `);

    db.pragma('user_version = 1');
  })();
  console.log('Banco migrado para a versão 1.');
}

if (db.pragma('user_version', { simple: true }) < 1) migrateV1();

// Retrato da planilha tirado no encerramento de cada levantamento (JSON). Se o .xlsx congelado
// não puder ser gravado ou sumir da pasta, a planilha é refeita a partir daqui, e não dos dados
// atuais. Tabela nova e vazia: CREATE IF NOT EXISTS é idempotente e não mexe em dado existente.
db.exec(`
  CREATE TABLE IF NOT EXISTS lev_snapshots (
    lev_id INTEGER PRIMARY KEY REFERENCES levantamentos(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

// Foto do item (Fase 1.1): só uma coluna nova, aditiva e idempotente — sem backup.
// Os arquivos ficam em DATA_DIR/fotos/<id>.jpg (grande) e <id>-mini.jpg (miniatura da lista).
addColumn('items', 'foto_ts', 'INTEGER');
export const FOTOS_DIR = path.join(DATA_DIR, 'fotos');
fs.mkdirSync(FOTOS_DIR, { recursive: true });

// Levantamento × empréstimos: no movimento 'zerar', quantas unidades estavam EMPRESTADAS na abertura
// (retrato, não é variação: o que está emprestado não é zerado). "Antes" = em uso + defeito + descarte
// zerados + este número, a mesma base do "contado" (total do item, que inclui o emprestado).
// Movimentos antigos ficam com 0, como eram calculados antes — menos os do levantamento ABERTO durante a
// atualização, que são preenchidos mais abaixo (preencherEmprestadoNaAbertura).
const dEmprestadoNovo = !hasColumn('movements', 'd_emprestado');
addColumn('movements', 'd_emprestado', 'INTEGER NOT NULL DEFAULT 0');

// "Desfazer": retrato do item ANTES de cada mudança de quantidade (registro, +/−, alterar situação,
// ações em lote). O desfazer devolve exatamente esses campos e apaga o movimento. Guardado por 1 dia.
db.exec(`
  CREATE TABLE IF NOT EXISTS undo_snap (
    movement_id INTEGER PRIMARY KEY REFERENCES movements(id) ON DELETE CASCADE,
    item_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

// ---------- empréstimos ----------
// Tabelas novas e aditivas (CREATE IF NOT EXISTS): não mexem em dado existente.
// pessoas: quem pega emprestado (vinda do Active Directory ou cadastrada à mão); guardada para
// achar de novo sem o AD. emprestimos: o cabeçalho, com um RETRATO da pessoa no momento (o AD
// muda: turma, e-mail...). emprestimo_itens: cada item/quantidade levada e quanto voltou.
db.exec(`
  CREATE TABLE IF NOT EXISTS pessoas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL DEFAULT 'outro',
    setor TEXT NOT NULL DEFAULT '',
    matricula TEXT NOT NULL DEFAULT '',
    telefone TEXT NOT NULL DEFAULT '',
    fonte TEXT NOT NULL DEFAULT 'manual',
    atualizado_em INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pessoas_login ON pessoas(login COLLATE NOCASE)
    WHERE login IS NOT NULL AND login <> '';

  CREATE TABLE IF NOT EXISTS emprestimos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pessoa_id INTEGER NOT NULL REFERENCES pessoas(id),
    pessoa_nome TEXT NOT NULL,
    pessoa_tipo TEXT NOT NULL DEFAULT 'outro',
    pessoa_setor TEXT NOT NULL DEFAULT '',
    pessoa_email TEXT NOT NULL DEFAULT '',
    pessoa_login TEXT NOT NULL DEFAULT '',
    pessoa_matricula TEXT NOT NULL DEFAULT '',
    pessoa_telefone TEXT NOT NULL DEFAULT '',
    finalidade TEXT NOT NULL DEFAULT '',
    saiu_em INTEGER NOT NULL,
    prazo INTEGER NOT NULL,
    criado_por TEXT NOT NULL,
    fechado_em INTEGER,
    cancelado INTEGER NOT NULL DEFAULT 0,
    renovacoes INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_emprestimos_pessoa ON emprestimos(pessoa_id);

  CREATE TABLE IF NOT EXISTS emprestimo_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emprestimo_id INTEGER NOT NULL REFERENCES emprestimos(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    qtd INTEGER NOT NULL,
    tombos TEXT NOT NULL DEFAULT '',
    ok INTEGER NOT NULL DEFAULT 0,
    defeito INTEGER NOT NULL DEFAULT 0,
    perdido INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_emp_itens_item ON emprestimo_itens(item_id);
  CREATE INDEX IF NOT EXISTS idx_emp_itens_emp ON emprestimo_itens(emprestimo_id);

  CREATE TABLE IF NOT EXISTS emprestimo_eventos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emprestimo_id INTEGER NOT NULL REFERENCES emprestimos(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,
    detalhe TEXT NOT NULL DEFAULT '',
    who TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_emp_eventos ON emprestimo_eventos(emprestimo_id);
`);
// professor(a) responsável (opcional) quando quem leva é estudante — retrato do momento do empréstimo
addColumn('emprestimos', 'resp_id', 'INTEGER REFERENCES pessoas(id)');
addColumn('emprestimos', 'resp_nome', "TEXT NOT NULL DEFAULT ''");
addColumn('emprestimos', 'resp_email', "TEXT NOT NULL DEFAULT ''");
addColumn('emprestimos', 'resp_setor', "TEXT NOT NULL DEFAULT ''");
addColumn('emprestimos', 'resp_login', "TEXT NOT NULL DEFAULT ''");
// 'professor' ou 'funcionario' (servidor); '' = empréstimos de antes, quando só professor(a) podia
addColumn('emprestimos', 'resp_tipo', "TEXT NOT NULL DEFAULT ''");
// controle por tombo: quais tombos da linha já voltaram (bons, com defeito ou perdidos), no mesmo formato
// de `tombos` ("5110, 5111"). Linhas antigas ficam '' — a linha toda devolvida não tem tombo fora.
addColumn('emprestimo_itens', 'tombos_devolvidos', "TEXT NOT NULL DEFAULT ''");
// dos tombos devolvidos, quais voltaram com defeito e quais foram perdidos (o histórico da pessoa cita só
// esses na ocorrência). '' = nenhum identificado; linhas antigas ficam '' (não se sabe qual foi qual).
addColumn('emprestimo_itens', 'tombos_defeito', "TEXT NOT NULL DEFAULT ''");
addColumn('emprestimo_itens', 'tombos_perdidos', "TEXT NOT NULL DEFAULT ''");

// ---------- kits de empréstimo (aditivo e idempotente) ----------
// Conjuntos que saem juntos (notebook + carregador + mouse): itens = JSON [{itemId, qtd}]. Excluir só
// desativa (ativo = 0): a etiqueta KIT-<id> já impressa diz "kit excluído" em vez de apontar para outro
// kit, e o nome volta a ficar livre. O empréstimo guarda as próprias linhas e o NOME do kit
// (emprestimos.kit_nome, retrato do momento): editar ou excluir o kit não muda empréstimo nenhum.
db.exec(`
  CREATE TABLE IF NOT EXISTS kits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    itens TEXT NOT NULL DEFAULT '[]',
    criado_por TEXT NOT NULL DEFAULT '',
    criado_em INTEGER NOT NULL,
    atualizado_por TEXT NOT NULL DEFAULT '',
    atualizado_em INTEGER NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1
  );
  CREATE UNIQUE INDEX IF NOT EXISTS kits_nome_ativo ON kits(nome COLLATE NOCASE) WHERE ativo = 1;
`);
// nome(s) do(s) kit(s) de onde o empréstimo saiu ("Notebook completo"); '' = montado item a item
addColumn('emprestimos', 'kit_nome', "TEXT NOT NULL DEFAULT ''");
// ids desses kits (JSON [id]): a etiqueta KIT-<id> acha o empréstimo mesmo com "+" no nome do kit ou com o
// kit renomeado depois. Empréstimos antigos ficam '[]' (a busca cai no nome gravado).
addColumn('emprestimos', 'kit_ids', "TEXT NOT NULL DEFAULT '[]'");

/**
 * Atualização feita com um levantamento aberto: os 'zerar' dele são de antes da coluna d_emprestado e
 * ficaram com 0, e o "Antes × contado" acusaria "Encontrado a mais" em todo item que tinha unidades
 * emprestadas. O emprestado na abertura é refeito pelo caminho inverso: o emprestado de agora, menos o
 * que saiu emprestado depois da abertura, mais o que voltou (devolução/cancelamento) ou foi dado como
 * perdido depois dela. Roda só na vez em que a coluna nasce.
 */
function preencherEmprestadoNaAbertura() {
  const lev = db.prepare('SELECT id, started_at FROM levantamentos WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get();
  if (!lev) return;
  const zerados = db.prepare("SELECT id, item_id FROM movements WHERE lev_id = ? AND kind = 'zerar'").all(lev.id);
  if (!zerados.length) return;
  const agora = db.prepare(
    `SELECT COALESCE(SUM(ei.qtd - ei.ok - ei.defeito - ei.perdido), 0) AS n
     FROM emprestimo_itens ei JOIN emprestimos e ON e.id = ei.emprestimo_id WHERE ei.item_id = ? AND e.cancelado = 0`
  );
  const depois = db.prepare(
    `SELECT kind, delta, d_defeito AS dDefeito, note FROM movements
     WHERE item_id = ? AND ts > ? AND kind IN ('emprestimo', 'devolucao', 'perda')`
  );
  const gravar = db.prepare('UPDATE movements SET d_emprestado = ? WHERE id = ?');
  let n = 0;
  db.transaction(() => {
    for (const z of zerados) {
      let saldo = agora.get(z.item_id).n;
      for (const m of depois.all(z.item_id, lev.started_at)) {
        if (m.kind === 'emprestimo') saldo += m.delta; // delta = −qtd: saiu depois da abertura
        else if (m.kind === 'devolucao') saldo += m.delta + m.dDefeito; // voltou depois (ou foi cancelado)
        else saldo += Number(/perdido:\s*(\d+)/.exec(m.note)?.[1] ?? 0); // "Não devolvido/perdido: 2 un …"
      }
      if (saldo > 0) {
        gravar.run(saldo, z.id);
        n += 1;
      }
    }
  })();
  if (n) {
    console.log(
      `Levantamento aberto durante a atualização (#${lev.id}): emprestado na abertura refeito para ${n} ${n === 1 ? 'item' : 'itens'} ("Antes × contado").`
    );
  }
}
if (dEmprestadoNovo) preencherEmprestadoNaAbertura();

// ---------- relação de bens (carga patrimonial do SUAP ou planilha) — aditivo e idempotente ----------
// bens_importacoes: cada arquivo importado (o registro das anteriores fica como histórico). bens: só as
// linhas da relação VIGENTE (a importação mais recente); importar de novo apaga as linhas antigas.
// tombo_key = chaveConferencia(tombo) (normalize.js), a mesma chave dos tombos dos itens na conferência.
// linha_original = a linha inteira do arquivo ({cabeçalho: valor}), para mostrar o que veio além do mapeado.
db.exec(`
  CREATE TABLE IF NOT EXISTS bens_importacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    arquivo TEXT NOT NULL,
    origem TEXT NOT NULL DEFAULT 'planilha',
    linhas INTEGER NOT NULL DEFAULT 0,
    importado_por TEXT NOT NULL,
    importado_em INTEGER NOT NULL,
    formato TEXT NOT NULL DEFAULT '',
    aba TEXT NOT NULL DEFAULT '',
    cabecalhos TEXT NOT NULL DEFAULT '[]',
    mapeamento TEXT NOT NULL DEFAULT '{}',
    linhas_arquivo INTEGER NOT NULL DEFAULT 0,
    ignoradas INTEGER NOT NULL DEFAULT 0,
    repetidos TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS bens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    importacao_id INTEGER NOT NULL REFERENCES bens_importacoes(id) ON DELETE CASCADE,
    tombo TEXT NOT NULL,
    tombo_key TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    local TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT '',
    linha INTEGER NOT NULL DEFAULT 0,
    linha_original TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_bens_importacao ON bens(importacao_id);
  CREATE INDEX IF NOT EXISTS idx_bens_tombo_key ON bens(tombo_key);
`);

// ---------- segurança (aditivo e idempotente) ----------
// Sessões expiram (30 dias sem uso ou 180 desde o login): last_seen = último uso, tocado no máximo 1x
// por hora. As sessões que já existiam ganham uma janela de uso a partir de agora; o limite de 180 dias
// conta do login (created_at).
addColumn('sessions', 'last_seen', 'INTEGER');
db.prepare('UPDATE sessions SET last_seen = ? WHERE last_seen IS NULL').run(Date.now());
// Trilha das contas: quem criou, quem redefiniu a senha e quando, e quando o aviso de "sua senha foi
// redefinida" já foi mostrado à pessoa (no login seguinte).
addColumn('users', 'criado_por', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'senha_redefinida_por', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'senha_redefinida_em', 'INTEGER');
addColumn('users', 'senha_aviso_visto_em', 'INTEGER');

// ---------- perfis de acesso e desativar membro (aditivo e idempotente) ----------
// role: 'admin' | 'tecnico' | 'bolsista' | 'consulta' (matriz em permissoes.js). Na primeira vez que a
// coluna aparece, quem já existia vira técnico e o usuário mais antigo (menor id) vira administrador:
// ninguém fica trancado e alguém continua podendo gerenciar a equipe. Só nessa vez (depois, quem decide
// é o administrador). ativo = 0: não entra e as sessões caem; o nome continua no histórico.
db.transaction(() => {
  const novaRole = !hasColumn('users', 'role');
  addColumn('users', 'role', "TEXT NOT NULL DEFAULT 'tecnico'");
  if (novaRole) {
    const r = db.prepare("UPDATE users SET role = 'admin' WHERE id = (SELECT MIN(id) FROM users)").run();
    if (r.changes) console.log('Perfis de acesso: o primeiro usuário cadastrado virou Administrador; os demais, Técnico.');
  }
  addColumn('users', 'ativo', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('users', 'desativado_por', "TEXT NOT NULL DEFAULT ''");
  addColumn('users', 'desativado_em', 'INTEGER');
  // rede de segurança: há contas ativas mas nenhum administrador ativo (banco mexido à mão, por
  // exemplo) → a conta ativa mais antiga vira administradora, para alguém poder gerenciar a equipe
  const ativos = db.prepare('SELECT COUNT(*) AS n FROM users WHERE ativo = 1').get().n;
  const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE ativo = 1 AND role = 'admin'").get().n;
  if (ativos > 0 && admins === 0) {
    const u = db.prepare('SELECT id, name FROM users WHERE ativo = 1 ORDER BY id LIMIT 1').get();
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u.id);
    console.warn(`Perfis de acesso: nenhum administrador ativo; ${u.name} passou a ser Administrador.`);
  }
})();

// ---------- configurações ----------

export function getSetting(key, fallback = '') {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? fallback;
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

export const orgName = () => getSetting('org_name', 'SERTI') || 'SERTI';

// ---------- cópias do banco ----------

/**
 * Numa CÓPIA do banco (backup diário, backup antes do seed): apaga as sessões e a senha da conta de
 * serviço do AD. Quem só lê a pasta de backup (a cópia na rede, um pendrive) não leva a senha do domínio
 * nem entra como alguém da equipe. VACUUM no fim: o que foi apagado não fica nas páginas livres do
 * arquivo. Ao restaurar um backup, é preciso digitar de novo a senha do AD e entrar de novo.
 */
export function tirarSegredos(copia) {
  copia.exec("DELETE FROM sessions; UPDATE settings SET value = '' WHERE key = 'ad_bind_password';");
  copia.exec('VACUUM');
}

// ---------- WAL e encerramento ----------

/**
 * Consolida o WAL no estoque.db (o arquivo -wal fica vazio). Roda a cada hora, antes de cada backup e
 * ao parar o app: assim o estoque.db sozinho nunca fica dias atrás do que foi gravado.
 */
export function consolidarWal() {
  if (!db.open) return;
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (err) {
    console.error('Não consegui consolidar o banco (WAL):', err?.message ?? err);
  }
}

/** Fecha o banco de forma limpa (consolida o WAL antes). Idempotente. */
export function fecharBanco() {
  if (!db.open) return;
  consolidarWal();
  db.close();
}
