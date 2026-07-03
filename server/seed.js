// Carrega os dados de demonstração do protótipo (16 itens + histórico).
// Uso: npm run seed        — só executa se o banco estiver vazio
//      npm run seed -- --force  — apaga itens/movimentações e recarrega
import { db } from './db.js';

const force = process.argv.includes('--force');
const count = db.prepare('SELECT COUNT(*) AS n FROM items').get().n;

if (count > 0 && !force) {
  console.log(`O banco já tem ${count} itens. Use "npm run seed -- --force" para recarregar os dados de demonstração.`);
  process.exit(0);
}

const now = Date.now();
const H = 3600e3;
const D = 24 * H;

// (nome, categoria, qtd, mín, unidade, atualizado há, histórico extra)
const ITEMS = [
  ['Cabo de rede Cat6 2m', 'Cabos e conectores', 34, 10, 'un', 2 * H, [
    { ts: now - 2 * H, delta: -4, note: 'Bancadas do lab 2', who: 'Juliana' },
    { ts: now - 3 * D, delta: 20, note: 'Compra NF 4412', who: 'Marcos' },
  ]],
  ['Cabo HDMI 1.5m', 'Cabos e conectores', 8, 10, 'un', 5 * H, [
    { ts: now - 5 * H, delta: -2, note: 'Sala de reunião 3', who: 'Rafael' },
  ]],
  ['Conector RJ45', 'Cabos e conectores', 240, 100, 'un', 6 * D, []],
  ['Cabo de força tripolar', 'Cabos e conectores', 15, 8, 'un', 9 * D, []],
  ['Mouse USB', 'Periféricos', 12, 5, 'un', 26 * H, [
    { ts: now - 26 * H, delta: -1, note: 'Troca — financeiro', who: 'Juliana' },
  ]],
  ['Teclado ABNT2', 'Periféricos', 6, 4, 'un', 26 * H, []],
  ['Headset com microfone', 'Periféricos', 3, 5, 'un', 2 * D, [
    { ts: now - 2 * D, delta: -2, note: 'Onboarding suporte', who: 'Marcos' },
  ]],
  ['Webcam 1080p', 'Periféricos', 4, 2, 'un', 12 * D, []],
  ['Toner HP 105A', 'Toners e suprimentos', 2, 3, 'un', 3 * H, [
    { ts: now - 3 * H, delta: -1, note: 'Impressora RH', who: 'Rafael' },
  ]],
  ['Toner Brother TN-1060', 'Toners e suprimentos', 7, 3, 'un', 8 * D, []],
  ['Papel A4 (caixa)', 'Toners e suprimentos', 9, 4, 'cx', 4 * D, []],
  ['SSD 480GB', 'Peças e componentes', 5, 3, 'un', 7 * D, []],
  ['Memória DDR4 8GB', 'Peças e componentes', 3, 4, 'un', 32 * H, [
    { ts: now - 32 * H, delta: -1, note: 'Upgrade máquina dev-07', who: 'Marcos' },
  ]],
  ['Fonte ATX 500W', 'Peças e componentes', 6, 2, 'un', 15 * D, []],
  ['Monitor 24"', 'Equipamentos', 3, 2, 'un', 10 * D, []],
  ['Switch 8 portas', 'Equipamentos', 2, 1, 'un', 20 * D, []],
];

const insertItem = db.prepare(
  `INSERT INTO items (name, category, qty, min, unit, note, updated_at, created_at)
   VALUES (?, ?, ?, ?, ?, '', ?, ?)`
);
const insertMovement = db.prepare(
  `INSERT INTO movements (item_id, delta, note, who, ts) VALUES (?, ?, ?, ?, ?)`
);

db.transaction(() => {
  if (force) {
    db.prepare('DELETE FROM movements').run();
    db.prepare('DELETE FROM items').run();
  }
  for (const [name, category, qty, min, unit, ago, hist] of ITEMS) {
    const updatedAt = now - ago;
    const { lastInsertRowid: id } = insertItem.run(name, category, qty, min, unit, updatedAt, now - 30 * D);
    for (const h of hist) insertMovement.run(id, h.delta, h.note, h.who, h.ts);
    insertMovement.run(id, qty, 'Cadastro inicial', 'Rafael', now - 30 * D);
  }
})();

console.log(`Dados de demonstração carregados: ${ITEMS.length} itens.`);
