// Carrega dados de demonstração (itens nas categorias novas, com defeito/descarte, locais e tombos).
// Uso: npm run seed   — só executa se o banco estiver vazio; com dados, só avisa e não mexe em nada.
//      npm run seed -- --force --sim-apagar-tudo
//                      — APAGA itens, movimentações, levantamentos, empréstimos, kits, relação de bens e fotos e recarrega os
//                        exemplos. Só para máquina de teste. Antes de apagar, grava um backup completo
//                        (banco + fotos) em DATA_DIR/backups/antes-do-seed-AAAAMMDD-HHmmss*.
//      --force sozinho não apaga: explica e sai com código 1.
import './tz.js'; // primeiro: fixa o fuso antes de qualquer data
import './log.js'; // o que o seed fizer fica também no log do servidor
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { db, FOTOS_DIR, fecharBanco, tirarSegredos } from './db.js';
import { BACKUPS_DIR } from './paths.js';

const force = process.argv.includes('--force');
const simApagar = process.argv.includes('--sim-apagar-tudo');
const count = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
const nEmp = db.prepare('SELECT COUNT(*) AS n FROM emprestimos').get().n;

if (force && !simApagar) {
  console.error(
    `ATENÇÃO: "--force" APAGA todos os itens, movimentações, levantamentos, empréstimos, kits, relação de bens e fotos deste banco ` +
      `(${count} itens, ${nEmp} empréstimos) e põe os dados de demonstração no lugar. Use só em máquina de teste.\n` +
      'Nada foi alterado. Se é isso mesmo, rode: npm run seed -- --force --sim-apagar-tudo ' +
      '(um backup completo do banco e das fotos é gravado antes, em data/backups/).'
  );
  fecharBanco();
  process.exit(1);
}

if (count > 0 && !force) {
  console.log(
    `O banco já tem ${count} itens: os dados de demonstração só são carregados num banco vazio. Nada foi alterado.`
  );
  fecharBanco();
  process.exit(0);
}

/** Backup completo (banco + fotos) antes de apagar. Sem backup, não apaga. */
function backupAntesDoSeed() {
  const pad = (n) => String(n).padStart(2, '0');
  const d = new Date();
  const base = `antes-do-seed-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const arquivo = path.join(BACKUPS_DIR, `${base}.db`);
  db.prepare('VACUUM INTO ?').run(arquivo);
  // a cópia não leva sessões nem a senha do AD (veja tirarSegredos)
  const copia = new Database(arquivo);
  try {
    tirarSegredos(copia);
  } finally {
    copia.close();
  }
  const fotos = path.join(BACKUPS_DIR, `${base}-fotos`);
  const nFotos = fs.existsSync(FOTOS_DIR) ? fs.readdirSync(FOTOS_DIR).length : 0;
  if (nFotos) fs.cpSync(FOTOS_DIR, fotos, { recursive: true });
  console.log(`Backup completo antes de apagar: ${arquivo}${nFotos ? ` e ${fotos} (${nFotos} arquivos de foto)` : ''}.`);
  console.log(
    '  Para voltar: pare o app, guarde o data/estoque.db atual em outro lugar (junto com o -wal e o -shm, se houver), ' +
      `copie ${path.basename(arquivo)} para data/estoque.db${nFotos ? ' e o conteúdo da pasta de fotos para data/fotos/' : ''} e inicie o app.`
  );
}

if (force) {
  try {
    backupAntesDoSeed();
  } catch (err) {
    console.error(`Não consegui fazer o backup antes de apagar (${err.message}). Nada foi apagado.`);
    fecharBanco();
    process.exit(1);
  }
}

const now = Date.now();
const H = 3600e3;
const D = 24 * H;

const ARM_A = 'SERTI · Almoxarifado · Armário A';
const ARM_B = 'SERTI · Almoxarifado · Armário B';
const BANCADA = 'SERTI · Bancada';
const SEPARADOS = 'SERTI · Separados p/ defeito';

// h = histórico depois do cadastro: { ago, kind ('mov' | 'estado'), uso, defeito, descarte, note, who }
const ITEMS = [
  {
    name: 'Desktop Dell OptiPlex 3080 — i5/8GB/SSD 256', category: 'Computadores', qty: 3, def: 1, desc: 0, min: null,
    location: BANCADA, cons: 'bom', ago: 2 * D,
    patrimonios: '4521 | SN 8H2K9 | defeito: não liga\n4522 | SN 8H2L1 | ok\n4523 | SN 8H2L7 | ok\n4524 | SN 8H2M3 | ok',
    note: 'Unidade 4521 aguardando laudo',
    h: [{ ago: 2 * D, kind: 'estado', uso: -1, defeito: 1, note: 'Tombo 4521 não liga (fonte?)', who: 'Juliana' }],
  },
  {
    name: 'Notebook Lenovo ThinkPad E14', category: 'Computadores', qty: 2, min: null, location: ARM_A, cons: 'regular',
    ago: 6 * D, patrimonios: '5110 | SN PF2ABC1 | ok\n5111 | SN PF2ABC9 | bateria fraca',
  },
  {
    name: 'Monitor 24" HDMI/VGA', category: 'Monitores', qty: 4, desc: 1, min: 2, location: ARM_B, cons: 'bom', ago: 10 * D,
    patrimonios: '4630 | SN CN0X1 | ok\n4631 | SN CN0X2 | ok\n4632 | SN CN0X3 | ok\n4633 | SN CN0X4 | ok\n4634 | SN CN0X5 | tela trincada',
    h: [{ ago: 10 * D, kind: 'estado', uso: -1, descarte: 1, note: 'Tela trincada (tombo 4634)', who: 'Marcos' }],
  },
  {
    name: 'Monitor 19"', category: 'Monitores', qty: 1, desc: 2, min: null, location: SEPARADOS, cons: 'ruim', repor: 1,
    ago: 12 * D, note: 'Modelo antigo, substituir por 24"',
    patrimonios: '3011 | SN AOC19A | ok\n3012 | SN AOC19B | sem imagem\n3013 | SN AOC19C | carcaça quebrada',
  },
  {
    name: 'Mouse USB', category: 'Periféricos', qty: 12, def: 2, min: 5, location: ARM_A, cons: 'bom', ago: 26 * H,
    h: [
      { ago: 3 * D, kind: 'estado', uso: -2, defeito: 2, note: '2 com scroll falhando', who: 'Juliana' },
      { ago: 26 * H, kind: 'mov', uso: -1, note: 'Troca — financeiro', who: 'Juliana' },
    ],
  },
  { name: 'Teclado USB ABNT2', category: 'Periféricos', qty: 6, desc: 1, min: 4, location: ARM_A, cons: 'regular', ago: 26 * H },
  {
    name: 'Headset', category: 'Periféricos', qty: 3, min: 5, location: ARM_A, cons: 'novo', ago: 2 * D,
    h: [{ ago: 2 * D, kind: 'mov', uso: -2, note: 'Onboarding suporte', who: 'Marcos' }],
  },
  { name: 'Webcam', category: 'Periféricos', qty: 4, min: 2, location: ARM_A, cons: 'bom', ago: 12 * D },
  {
    name: 'Cabo HDMI', category: 'Cabos e adaptadores', qty: 8, min: 10, location: ARM_A, cons: 'bom', ago: 5 * H,
    h: [{ ago: 5 * H, kind: 'mov', uso: -2, note: 'Sala de reunião 3', who: 'Rafael' }],
  },
  {
    name: 'Cabo de rede (patch cord)', category: 'Cabos e adaptadores', qty: 34, desc: 3, min: 10, location: ARM_A, ago: 2 * H,
    note: 'Cat6, 2 m',
    h: [
      { ago: 3 * D, kind: 'mov', uso: 20, note: 'Compra NF 4412', who: 'Marcos' },
      { ago: 2 * H, kind: 'mov', uso: -4, note: 'Bancadas do lab 2', who: 'Juliana' },
    ],
  },
  { name: 'Conector RJ45', category: 'Cabos e adaptadores', qty: 240, min: 100, location: ARM_A, ago: 6 * D },
  { name: 'Cabo de força tripolar', category: 'Cabos e adaptadores', qty: 15, min: 8, location: ARM_A, ago: 9 * D },
  {
    name: 'Adaptador HDMI → VGA', category: 'Cabos e adaptadores', qty: 3, def: 1, min: 2, location: ARM_A, cons: 'bom',
    ago: 4 * D, note: 'Um com mau contato',
  },
  { name: 'Adaptador USB-C → HDMI', category: 'Cabos e adaptadores', qty: 2, min: 2, location: ARM_A, cons: 'novo', ago: 8 * D },
  {
    name: 'Adaptador de rede USB (USB → RJ45)', category: 'Cabos e adaptadores', qty: 1, min: 3, location: ARM_A, cons: 'bom',
    ago: 1 * D, h: [{ ago: 1 * D, kind: 'mov', uso: -1, note: 'Notebook da diretoria', who: 'Rafael' }],
  },
  { name: 'Alicate de crimpagem', category: 'Ferramentas', qty: 2, min: null, location: BANCADA, cons: 'bom', ago: 20 * D },
  { name: 'Testador de cabo de rede', category: 'Ferramentas', qty: 1, min: null, location: BANCADA, cons: 'regular', ago: 20 * D },
  { name: 'Kit de chaves de precisão', category: 'Ferramentas', qty: 1, min: null, location: BANCADA, cons: 'bom', ago: 20 * D },
  {
    name: 'Toner HP 105A', category: 'Toners e suprimentos', qty: 2, min: 3, location: ARM_B, cons: 'novo', ago: 3 * H,
    h: [{ ago: 3 * H, kind: 'mov', uso: -1, note: 'Impressora RH', who: 'Rafael' }],
  },
  { name: 'Papel A4 (resma)', category: 'Toners e suprimentos', qty: 9, min: 4, unit: 'pct', location: ARM_B, ago: 4 * D },
  { name: 'SSD SATA 480GB', category: 'Peças e componentes', qty: 5, min: 3, location: BANCADA, cons: 'novo', ago: 7 * D },
  {
    name: 'Memória RAM DDR4 8GB', category: 'Peças e componentes', qty: 3, min: 4, location: BANCADA, cons: 'bom', ago: 32 * H,
    h: [{ ago: 32 * H, kind: 'mov', uso: -1, note: 'Upgrade máquina dev-07', who: 'Marcos' }],
  },
  {
    name: 'Fonte ATX 500W', category: 'Peças e componentes', qty: 6, def: 1, min: 2, location: BANCADA, cons: 'bom', ago: 15 * D,
    note: 'Uma queimada',
  },
  { name: 'Switch 8 portas', category: 'Equipamentos', qty: 2, min: 1, location: ARM_B, cons: 'bom', ago: 20 * D },
  {
    name: 'Nobreak 600VA', category: 'Equipamentos', qty: 1, desc: 1, min: null, location: SEPARADOS, cons: 'ruim', ago: 9 * D,
    note: 'Bateria estufada no que vai para descarte', patrimonios: '2210 | SN NB600-1 | ok\n2211 | SN NB600-2 | bateria estufada',
  },
];

const insertItem = db.prepare(
  `INSERT INTO items (name, category, qty, qty_defeito, qty_descarte, min, unit, note, conservacao, location, patrimonios,
                      repor_flag, created_by, updated_at, created_at)
   VALUES (@name, @category, @qty, @def, @desc, @min, @unit, @note, @cons, @location, @patrimonios, @repor, 'Rafael',
           @updatedAt, @createdAt)`
);
const insertMovement = db.prepare(
  `INSERT INTO movements (item_id, kind, delta, d_defeito, d_descarte, location, note, who, ts)
   VALUES (@itemId, @kind, @delta, @dDefeito, @dDescarte, @location, @note, @who, @ts)`
);

db.transaction(() => {
  if (force) {
    // ordem por causa das FKs (movements.lev_id → levantamentos, movements.item_id → items)
    db.prepare('DELETE FROM emprestimo_eventos').run();
    db.prepare('DELETE FROM emprestimo_itens').run();
    db.prepare('DELETE FROM emprestimos').run();
    db.prepare('DELETE FROM kits').run();
    db.prepare('DELETE FROM bens').run();
    db.prepare('DELETE FROM bens_importacoes').run();
    db.prepare('DELETE FROM movements').run();
    db.prepare('DELETE FROM lev_snapshots').run();
    db.prepare('DELETE FROM levantamentos').run();
    db.prepare('DELETE FROM items').run();
    // fotos dos itens apagados (os ids novos não se repetem, mas não deixa lixo na pasta)
    for (const f of fs.readdirSync(FOTOS_DIR)) fs.rmSync(path.join(FOTOS_DIR, f), { force: true });
  }
  for (const it of ITEMS) {
    const row = {
      def: 0, desc: 0, unit: 'un', note: '', cons: '', patrimonios: '', repor: 0, h: [], ...it,
    };
    const createdAt = now - 30 * D;
    const { lastInsertRowid: itemId } = insertItem.run({ ...row, updatedAt: now - row.ago, createdAt });
    // cadastro com o saldo que, somado ao histórico, dá a posição atual
    const sum = (k) => row.h.reduce((s, m) => s + (m[k] ?? 0), 0);
    insertMovement.run({
      itemId, kind: 'cadastro', delta: row.qty - sum('uso'), dDefeito: row.def - sum('defeito'),
      dDescarte: row.desc - sum('descarte'), location: row.location, note: 'Cadastro inicial', who: 'Rafael', ts: createdAt,
    });
    for (const m of row.h) {
      insertMovement.run({
        itemId, kind: m.kind, delta: m.uso ?? 0, dDefeito: m.defeito ?? 0, dDescarte: m.descarte ?? 0,
        location: m.kind === 'estado' ? row.location : '', note: m.note, who: m.who, ts: now - m.ago,
      });
    }
  }

  // empréstimos de exemplo: um atrasado, um que vence hoje, um em dia e um já devolvido
  const byName = (n) => db.prepare('SELECT * FROM items WHERE name = ?').get(n);
  const insPessoa = db.prepare(
    `INSERT INTO pessoas (login, nome, email, tipo, setor, matricula, fonte, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)
     ON CONFLICT DO NOTHING`
  );
  const pessoa = (login, nome, tipo, setor, matricula) => {
    insPessoa.run(login, nome, `${login}@escola.local`, tipo, setor, matricula, now);
    return db.prepare('SELECT * FROM pessoas WHERE login = ?').get(login);
  };
  const fim = (ms) => {
    const d = new Date(ms);
    d.setHours(23, 59, 59, 999);
    return d.getTime();
  };
  const emprestar = (p, linhas, saiuDiasAtras, prazoDias, finalidade, devolvidoDiasAtras = null, resp = null) => {
    const saiu = now - saiuDiasAtras * D;
    const { lastInsertRowid: id } = db
      .prepare(
        `INSERT INTO emprestimos (pessoa_id, pessoa_nome, pessoa_tipo, pessoa_setor, pessoa_email, pessoa_login,
           pessoa_matricula, finalidade, saiu_em, prazo, criado_por, fechado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Rafael', ?)`
      )
      .run(p.id, p.nome, p.tipo, p.setor, p.email, p.login, p.matricula, finalidade, saiu, fim(now + prazoDias * D),
        devolvidoDiasAtras == null ? null : now - devolvidoDiasAtras * D);
    if (resp) {
      db.prepare('UPDATE emprestimos SET resp_id = ?, resp_nome = ?, resp_email = ?, resp_setor = ?, resp_login = ? WHERE id = ?')
        .run(resp.id, resp.nome, resp.email, resp.setor, resp.login, id);
    }
    for (const [nome, qtd, tombos] of linhas) {
      const it = byName(nome);
      if (!it || it.qty < qtd) continue;
      const volta = devolvidoDiasAtras != null;
      db.prepare('INSERT INTO emprestimo_itens (emprestimo_id, item_id, qtd, tombos, ok) VALUES (?, ?, ?, ?, ?)').run(
        id, it.id, qtd, tombos ?? '', volta ? qtd : 0
      );
      insertMovement.run({
        itemId: it.id, kind: 'emprestimo', delta: -qtd, dDefeito: 0, dDescarte: 0, location: '',
        note: `Empréstimo #${id} → ${p.nome}`, who: 'Rafael', ts: saiu,
      });
      if (volta) {
        insertMovement.run({
          itemId: it.id, kind: 'devolucao', delta: qtd, dDefeito: 0, dDescarte: 0, location: '',
          note: `Devolução #${id} · ${p.nome}`, who: 'Rafael', ts: now - devolvidoDiasAtras * D,
        });
      } else {
        db.prepare('UPDATE items SET qty = qty - ? WHERE id = ?').run(qtd, it.id);
      }
    }
    db.prepare("INSERT INTO emprestimo_eventos (emprestimo_id, tipo, detalhe, who, ts) VALUES (?, 'saida', ?, 'Rafael', ?)").run(
      id, linhas.map(([n, q]) => `${q} un ${n}`).join(' · '), saiu
    );
    if (devolvidoDiasAtras != null) {
      db.prepare("INSERT INTO emprestimo_eventos (emprestimo_id, tipo, detalhe, who, ts) VALUES (?, 'devolucao', 'Tudo voltou em ordem', 'Rafael', ?)").run(
        id, now - devolvidoDiasAtras * D
      );
    }
  };
  const mariana = pessoa('mariana.costa', 'Mariana Costa', 'professor', 'Matemática', '20190311');
  const lucas = pessoa('lucas.pereira', 'Lucas Pereira', 'estudante', '2º Ano A', '2024015');
  const fernanda = pessoa('fernanda.lima', 'Fernanda Lima', 'professor', 'Língua Portuguesa', '20170822');
  const pedro = pessoa('pedro.alves', 'Pedro Alves', 'estudante', '3º Ano B', '2023044');
  emprestar(mariana, [['Notebook Lenovo ThinkPad E14', 1, '5110']], 10, -3, 'Aulas no laboratório');
  emprestar(lucas, [['Mouse USB', 1]], 1, 0, 'Trabalho da feira de ciências', null, fernanda);
  emprestar(fernanda, [['Adaptador HDMI → VGA', 1], ['Cabo HDMI', 1]], 2, 5, 'Projetor da sala 12');
  emprestar(pedro, [['Headset', 1]], 6, -2, 'Prova de inglês', 2);

  // kits de empréstimo (atalhos do Novo empréstimo): os itens que costumam sair juntos
  const insKit = db.prepare(
    `INSERT INTO kits (nome, descricao, itens, criado_por, criado_em, atualizado_por, atualizado_em)
     VALUES (?, ?, ?, 'Rafael', ?, 'Rafael', ?)`
  );
  const kit = (nome, descricao, linhas) => {
    const itens = linhas.map(([n, qtd]) => ({ itemId: byName(n)?.id, qtd })).filter((x) => x.itemId);
    if (itens.length) insKit.run(nome, descricao, JSON.stringify(itens), now - 20 * D, now - 20 * D);
  };
  kit('Notebook completo', 'Para aula ou prova fora do laboratório', [['Notebook Lenovo ThinkPad E14', 1], ['Mouse USB', 1], ['Headset', 1]]);
  kit('Apresentação', 'Notebook no projetor da sala', [['Adaptador HDMI → VGA', 1], ['Cabo HDMI', 1]]);
})();

console.log(`Dados de demonstração carregados: ${ITEMS.length} itens, 4 empréstimos e 2 kits.`);
fecharBanco();
