// Carrega dados de demonstração (itens nas categorias novas, com defeito/descarte, locais e tombos).
// Uso: npm run seed        — só executa se o banco estiver vazio
//      npm run seed -- --force  — apaga movimentações, levantamentos e itens e recarrega
import fs from 'node:fs';
import path from 'node:path';
import { db, FOTOS_DIR } from './db.js';

const force = process.argv.includes('--force');
const count = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;

if (count > 0 && !force) {
  console.log(`O banco já tem ${count} itens. Use "npm run seed -- --force" para recarregar os dados de demonstração.`);
  process.exit(0);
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
})();

console.log(`Dados de demonstração carregados: ${ITEMS.length} itens.`);
