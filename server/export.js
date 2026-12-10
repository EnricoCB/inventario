// Planilha .xlsx (exceljs, JS puro). Fórmulas em sintaxe inglesa do OOXML, sempre com result.
import ExcelJS from 'exceljs';
import { db, orgName } from './db.js';
import { stmts, MOVEMENT_SELECT } from './model.js';
import { itemTotal, itemFisico, patrimonioWarnings } from './normalize.js';
import { listar as listarEmprestimos } from './emprestimos.js';
import { conferenciaParaPlanilha } from './bens.js';
import {
  CONSERVACAO,
  CLASSIFICACAO,
  DESTINO,
  DADOS_APAGADOS,
  compareCategory,
  conservacaoLabel,
  atualizarVocabulario,
} from './vocab.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const pad = (n) => String(n).padStart(2, '0');
/** AAAA-MM-DD na hora local do servidor. */
export const localDate = (ts = Date.now()) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const fmtDateTime = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** O exceljs grava Date como UTC; desloca para a hora local aparecer certa no Excel. */
const xlDate = (ts) => (ts == null ? null : new Date(ts - new Date(ts).getTimezoneOffset() * 60000));
const DATE_FMT = 'dd/mm/yyyy hh:mm';

const slug = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'TI';

/** Nome do arquivo para download: levantamento-<org>-AAAA-MM-DD.xlsx / estoque-<org>-AAAA-MM-DD.xlsx */
export const downloadName = (kind, ts = Date.now()) => `${kind}-${slug(orgName())}-${localDate(ts)}.xlsx`;

const emFalta = (it) => it.min != null && it.qty < it.min;
const needsRepor = (it) => emFalta(it) || !!it.repor_flag;

function situacao(it) {
  const s = [];
  if (emFalta(it)) s.push('Em falta');
  if (it.repor_flag) s.push('Repor');
  if (it.qty_defeito > 0) s.push('Defeito');
  if (it.qty_descarte > 0) s.push('Descarte');
  return s.length ? s.join(' · ') : 'OK';
}

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const FILL_HEADER = fill('FFEFEFEF');
const FILL_RED = fill('FFFEE2E2');
const FILL_AMBER = fill('FFFEF3C7');
const FILL_GREY = fill('FFF3F4F6');

function situacaoFill(it) {
  if (needsRepor(it)) return FILL_RED;
  if (it.qty_defeito > 0) return FILL_AMBER;
  if (it.qty_descarte > 0) return FILL_GREY;
  return null;
}

const byCategoryThenName = (a, b) =>
  compareCategory(a.category, b.category) || a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });

// ---------- coleta (síncrona: pode rodar dentro de uma transação) ----------

/**
 * Retrato dos dados para a planilha. Com levId, inclui as abas do levantamento.
 * Tudo síncrono, para poder ser tirado dentro da transação de encerramento.
 */
export function collectPlanilha({ levId = null, emitidoPor = '', now = Date.now() } = {}) {
  const lev = levId != null ? stmts.levById.get(levId) ?? null : null;
  const items = stmts.allItems.all().sort(byCategoryThenName);
  const warns = patrimonioWarnings(items);

  // notas dos registros que puseram algo em defeito/descarte desde a última vez que o item foi zerado
  const notes = new Map();
  for (const r of db
    .prepare(
      `SELECT m.item_id AS itemId, m.note FROM movements m
       WHERE (m.d_defeito > 0 OR m.d_descarte > 0) AND m.note NOT IN ('', 'Cadastro inicial')
         AND m.id > COALESCE((SELECT MAX(z.id) FROM movements z WHERE z.item_id = m.item_id AND z.kind = 'zerar'), 0)
       ORDER BY m.ts, m.id`
    )
    .all()) {
    if (!notes.has(r.itemId)) notes.set(r.itemId, []);
    const list = notes.get(r.itemId);
    if (!list.includes(r.note.trim())) list.push(r.note.trim());
  }

  let registros = [];
  let antesContado = [];
  if (lev) {
    registros = db
      .prepare(`${MOVEMENT_SELECT} WHERE m.lev_id = ? AND m.kind IN ('levantamento', 'estado') ORDER BY m.ts, m.id`)
      .all(lev.id);
    // antes = total na abertura (zerado + o que estava emprestado), a mesma base do contado (itemTotal)
    const zerados = db
      .prepare(
        `SELECT item_id AS itemId, -(delta + d_defeito + d_descarte) + d_emprestado AS antes FROM movements
         WHERE lev_id = ? AND kind = 'zerar'`
      )
      .all(lev.id);
    if (zerados.length) {
      const antes = new Map(zerados.map((z) => [z.itemId, z.antes]));
      const registrados = new Set(registros.filter((r) => r.kind === 'levantamento').map((r) => r.itemId));
      antesContado = items
        .filter((it) => antes.has(it.id) || registrados.has(it.id))
        .map((it) => ({ item: it, antes: antes.get(it.id) ?? 0, contado: itemTotal(it) }));
    }
  }

  // empréstimos: na posição atual, todos (histórico); no levantamento, só os que estão fora agora
  const emprestimos = listarEmprestimos().filter((e) => !lev || e.ativo);
  // levantamento com relação de bens importada: a conferência do momento (fica no retrato do encerramento)
  const conferencia = lev ? conferenciaParaPlanilha(lev.id) : null;
  return { orgName: orgName(), now, emitidoPor, lev, items, warns, notes, registros, antesContado, emprestimos, conferencia };
}

/** Retrato → JSON (os Map viram listas de pares), para guardar em lev_snapshots. */
export const snapshotToJson = (data) =>
  JSON.stringify({ ...data, warns: [...data.warns], notes: [...data.notes] });

/** JSON de lev_snapshots → retrato aceito por buildWorkbook. */
export function snapshotFromJson(json) {
  const o = JSON.parse(json);
  return { ...o, warns: new Map(o.warns ?? []), notes: new Map(o.notes ?? []), registros: o.registros ?? [], antesContado: o.antesContado ?? [], emprestimos: o.emprestimos ?? [] };
}

// ---------- montagem ----------

function styleHeader(ws, ncols, { filter = true } = {}) {
  const header = ws.getRow(1);
  header.font = { bold: true };
  for (let c = 1; c <= ncols; c++) {
    const cell = header.getCell(c);
    cell.fill = FILL_HEADER;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  if (filter) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ncols } };
}

const pageSetup = (titles = true) => ({
  paperSize: 9,
  orientation: 'landscape',
  fitToPage: true,
  fitToWidth: 1,
  fitToHeight: 0,
  margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
  ...(titles ? { printTitlesRow: '1:1' } : {}),
});

/**
 * Aba de tabela: colunas [{ header, key, width, wrap?, date?, text? }]. Obs.: width 9 é o padrão do exceljs e
 * não é gravado. text: formato Texto (@) — o que veio de arquivo de fora (relação de bens) fica texto puro
 * mesmo se alguém editar a célula ("=..." / "+..." / "-..." / "@..." nunca viram fórmula).
 */
function tableSheet(wb, name, columns, { state } = {}) {
  const ws = wb.addWorksheet(name, { pageSetup: pageSetup(), ...(state ? { state } : {}) });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  styleHeader(ws, columns.length);
  ws._cols = columns;
  return ws;
}

/** Máximo de caracteres numa célula do Excel; acima disso ele pede reparo e corta o conteúdo. */
const XL_CELL_MAX = 32767;
const XL_CUT = ' […texto cortado: limite de uma célula do Excel]';
export const fitCell = (v) =>
  typeof v === 'string' && v.length > XL_CELL_MAX ? v.slice(0, XL_CELL_MAX - XL_CUT.length) + XL_CUT : v;

/** Adiciona uma linha aplicando formatos de data/quebra de linha da coluna. */
function addRow(ws, values) {
  const fitted = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, fitCell(v)]));
  const row = ws.addRow(fitted);
  ws._cols.forEach((c, i) => {
    const cell = row.getCell(i + 1);
    if (c.date) cell.numFmt = DATE_FMT;
    if (c.text) {
      cell.numFmt = '@';
      if (cell.value != null && typeof cell.value !== 'string') cell.value = String(cell.value);
    }
    cell.alignment = { vertical: 'top', wrapText: !!c.wrap };
  });
  return row;
}

function emptyRow(ws, text) {
  const row = ws.addRow([text]);
  row.getCell(1).font = { italic: true, color: { argb: 'FF6B7280' } };
  return row;
}

function sheetResumo(wb, data) {
  const { lev, items, orgName: org } = data;
  const ws = wb.addWorksheet('Resumo', { pageSetup: pageSetup(false) });
  ws.columns = [{ width: 40 }, { width: 13 }, { width: 16 }, { width: 13 }, { width: 13 }, { width: 12 }, { width: 11 }, { width: 11 }, { width: 16 }];

  const title = ws.addRow([lev ? `Levantamento de materiais — ${org}` : `Posição do estoque — ${org}`]);
  title.font = { bold: true, size: 14 };
  ws.mergeCells(title.number, 1, title.number, 8);
  ws.addRow([`Emitido em ${fmtDateTime(data.now)}${data.emitidoPor ? ` por ${data.emitidoPor}` : ''}`]).font = {
    color: { argb: 'FF4B5563' },
  };
  if (data.aviso) {
    const r = ws.addRow([data.aviso]);
    r.font = { bold: true, color: { argb: 'FFB45309' } };
    r.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    ws.mergeCells(r.number, 1, r.number, 8);
    r.height = 30;
  }
  ws.addRow([]);

  if (lev) {
    const info = [
      ['Levantamento', lev.titulo],
      ['Início', xlDate(lev.started_at)],
      ['Aberto por', lev.started_by],
      ['Fim', lev.closed_at != null ? xlDate(lev.closed_at) : 'em andamento'],
      ['Encerrado por', lev.closed_by ?? '—'],
    ];
    for (const [k, v] of info) {
      const r = ws.addRow([k, v]);
      r.getCell(1).font = { bold: true };
      if (v instanceof Date) r.getCell(2).numFmt = DATE_FMT;
      r.getCell(2).alignment = { horizontal: 'left' };
      ws.mergeCells(r.number, 2, r.number, 8);
    }
    const regs = data.registros.filter((r) => r.kind === 'levantamento');
    const naoEncontrados = data.antesContado.filter(naoEncontradoAC).length;
    const extra = [
      ['Registros feitos', regs.length],
      ['Tipos de item registrados', new Set(regs.map((r) => r.itemId)).size],
      ['Itens zerados ao iniciar (tinham saldo)', data.antesContado.filter((a) => a.antes > 0).length],
      ['Itens não encontrados', naoEncontrados],
    ];
    for (const [k, v] of extra) {
      const r = ws.addRow([k, v]);
      r.getCell(1).font = { bold: true };
      r.getCell(2).alignment = { horizontal: 'left' };
    }
    ws.addRow([]);
  }

  const headers = [
    'Categoria',
    'Tipos de item',
    'Em condições de uso',
    'Com defeito',
    'Para descarte',
    'Emprestado',
    'Total',
    'Em falta',
    'Precisam reposição',
  ];
  const head = ws.addRow(headers);
  head.font = { bold: true };
  head.eachCell((c) => {
    c.fill = FILL_HEADER;
    c.alignment = { vertical: 'middle', wrapText: true };
    c.border = { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
  });

  const cats = new Map();
  for (const it of items) {
    // no levantamento, "Tipos de item" conta só os que têm alguma unidade (como o resumo do app);
    // itens zerados e não encontrados entram só em "Em falta"/"Precisam reposição"
    const conta = !lev || itemTotal(it) > 0;
    if (!cats.has(it.category)) cats.set(it.category, { tipos: 0, uso: 0, defeito: 0, descarte: 0, emprestado: 0, falta: 0, repor: 0 });
    const g = cats.get(it.category);
    if (conta) g.tipos += 1;
    g.uso += it.qty;
    g.defeito += it.qty_defeito;
    g.descarte += it.qty_descarte;
    g.emprestado += it.qty_emprestado ?? 0;
    if (emFalta(it)) g.falta += 1;
    if (needsRepor(it)) g.repor += 1;
  }
  const first = head.number + 1;
  for (const [cat, g] of [...cats.entries()].sort((a, b) => compareCategory(a[0], b[0]))) {
    const r = ws.addRow([cat, g.tipos, g.uso, g.defeito, g.descarte, g.emprestado, null, g.falta, g.repor]);
    r.getCell(7).value = { formula: `SUM(C${r.number}:F${r.number})`, result: g.uso + g.defeito + g.descarte + g.emprestado };
  }
  const last = ws.rowCount;
  const tot = { tipos: 0, uso: 0, defeito: 0, descarte: 0, emprestado: 0, falta: 0, repor: 0 };
  for (const g of cats.values()) for (const k of Object.keys(tot)) tot[k] += g[k];
  const totalRow = ws.addRow(['TOTAL']);
  const totals = [
    tot.tipos, tot.uso, tot.defeito, tot.descarte, tot.emprestado,
    tot.uso + tot.defeito + tot.descarte + tot.emprestado, tot.falta, tot.repor,
  ];
  totals.forEach((v, i) => {
    const col = String.fromCharCode(66 + i); // B..I
    totalRow.getCell(i + 2).value = cats.size ? { formula: `SUM(${col}${first}:${col}${last})`, result: v } : v;
  });
  totalRow.font = { bold: true };
  totalRow.eachCell((c) => (c.border = { top: { style: 'thin' } }));

  ws.addRow([]);
  ws.addRow(['Unidades diferentes (un/m/cx/pct) somadas apenas como referência.']).font = {
    italic: true,
    color: { argb: 'FF4B5563' },
  };
  ws.addRow([]);
  ws.addRow(['Escala de conservação (estado físico predominante)']).font = { bold: true };
  for (const c of CONSERVACAO) ws.addRow([c.label, c.hint]);
  ws.addRow([]);
  ws.addRow(['Situação de funcionamento']).font = { bold: true };
  ws.addRow(['Em condições de uso', 'funciona e pode ser usado']);
  ws.addRow(['Com defeito', 'não funciona; aguarda conserto, garantia ou laudo']);
  ws.addRow(['Para descarte', 'inservível, separado à espera de recolhimento ou baixa']);
  ws.addRow(['Emprestado', 'fora da SERTI com alguém (aba Empréstimos), volta para o estoque na devolução']);
  return ws;
}

function sheetInventario(wb, data) {
  const ws = tableSheet(wb, 'Inventário', [
    { header: 'Categoria', key: 'categoria', width: 20 },
    { header: 'Item', key: 'item', width: 34, wrap: true },
    { header: 'Local', key: 'local', width: 20, wrap: true },
    { header: 'Unidade', key: 'unidade', width: 8 },
    { header: 'Em condições de uso', key: 'uso', width: 11 },
    { header: 'Com defeito', key: 'defeito', width: 10 },
    { header: 'Para descarte', key: 'descarte', width: 10 },
    { header: 'Emprestado', key: 'emprestado', width: 11 },
    { header: 'Total', key: 'total', width: 10 },
    { header: 'Estoque mínimo', key: 'min', width: 10 },
    { header: 'Repor', key: 'repor', width: 8 },
    { header: 'Conservação', key: 'conservacao', width: 12 },
    { header: 'Situação', key: 'situacao', width: 20, wrap: true },
    { header: 'Patrimônios', key: 'patrimonios', width: 40, wrap: true },
    { header: 'Aviso tombos', key: 'aviso', width: 28, wrap: true },
    { header: 'Observação', key: 'obs', width: 32, wrap: true },
    { header: 'Cadastrado por', key: 'por', width: 14 },
    { header: 'Atualizado em', key: 'atualizado', width: 16, date: true },
    { header: 'ID', key: 'id', width: 7 },
  ]);
  for (const it of data.items) {
    const row = addRow(ws, {
      categoria: it.category,
      item: it.name,
      local: it.location,
      unidade: it.unit,
      uso: it.qty,
      defeito: it.qty_defeito,
      descarte: it.qty_descarte,
      emprestado: it.qty_emprestado ?? 0,
      min: it.min,
      conservacao: conservacaoLabel(it.conservacao),
      situacao: situacao(it),
      patrimonios: it.patrimonios,
      aviso: (data.warns.get(it.id) ?? []).join('\n'),
      obs: it.note,
      por: it.created_by,
      atualizado: xlDate(it.updated_at),
      id: it.id,
    });
    const n = row.number;
    row.getCell('total').value = { formula: `SUM(E${n}:H${n})`, result: itemTotal(it) };
    row.getCell('repor').value = {
      formula: `IF(J${n}="","",MAX(0,J${n}-E${n}))`,
      result: it.min == null ? '' : Math.max(0, it.min - it.qty),
    };
    const f = situacaoFill(it);
    if (f) row.getCell('situacao').fill = f;
  }
  if (!data.items.length) emptyRow(ws, 'Nenhum item cadastrado.');
  return ws;
}

function sheetDefeitoDescarte(wb, data) {
  const ws = tableSheet(wb, 'Defeito e descarte', [
    { header: 'Categoria', key: 'categoria', width: 18 },
    { header: 'Item', key: 'item', width: 30, wrap: true },
    { header: 'ID', key: 'id', width: 7 },
    { header: 'Patrimônios', key: 'patrimonios', width: 36, wrap: true },
    { header: 'Local', key: 'local', width: 18, wrap: true },
    { header: 'Com defeito', key: 'defeito', width: 10 },
    { header: 'Para descarte', key: 'descarte', width: 10 },
    { header: 'Descrição', key: 'descricao', width: 40, wrap: true },
    { header: 'Classificação', key: 'classificacao', width: 16 },
    { header: 'Destino previsto', key: 'destino', width: 22 },
    { header: 'Dados apagados', key: 'apagados', width: 10 },
    { header: 'Nº laudo/processo', key: 'laudo', width: 18 },
    { header: 'Observação do patrimônio', key: 'obsPatrimonio', width: 30, wrap: true },
  ]);
  const rows = data.items.filter((it) => it.qty_defeito > 0 || it.qty_descarte > 0);
  const lists = [
    ['classificacao', `'_listas'!$A$2:$A$${CLASSIFICACAO.length + 1}`],
    ['destino', `'_listas'!$B$2:$B$${DESTINO.length + 1}`],
    ['apagados', `'_listas'!$C$2:$C$${DADOS_APAGADOS.length + 1}`],
  ];
  for (const it of rows) {
    const desc = [it.note.trim(), ...(data.notes.get(it.id) ?? [])].filter(Boolean);
    const row = addRow(ws, {
      categoria: it.category,
      item: it.name,
      id: it.id,
      patrimonios: it.patrimonios,
      local: it.location,
      defeito: it.qty_defeito,
      descarte: it.qty_descarte,
      descricao: [...new Set(desc)].join('\n'),
    });
    for (const [key, formula] of lists) {
      row.getCell(key).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [formula],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: 'Valor fora da lista',
        error: 'Escolha um valor da lista (aba _listas).',
      };
    }
  }
  if (!rows.length) emptyRow(ws, 'Nenhum item com defeito ou para descarte.');
  return ws;
}

function sheetReposicao(wb, data) {
  const ws = tableSheet(wb, 'Reposição', [
    { header: 'Categoria', key: 'categoria', width: 20 },
    { header: 'Item', key: 'item', width: 34, wrap: true },
    { header: 'Unidade', key: 'unidade', width: 8 },
    { header: 'Em condições de uso', key: 'uso', width: 11 },
    { header: 'Mínimo', key: 'min', width: 10 },
    { header: 'Repor (mín.)', key: 'repor', width: 10 },
    { header: 'Motivo', key: 'motivo', width: 44, wrap: true },
    { header: 'Qtde sugerida', key: 'sugerida', width: 12 },
  ]);
  const rows = data.items.filter(needsRepor);
  for (const it of rows) {
    const motivo = [];
    if (emFalta(it)) motivo.push('abaixo do mínimo');
    if (it.repor_flag) motivo.push(it.note.trim() ? `marcado para reposição: ${it.note.trim()}` : 'marcado para reposição');
    const row = addRow(ws, {
      categoria: it.category,
      item: it.name,
      unidade: it.unit,
      uso: it.qty,
      min: it.min,
      motivo: motivo.join(' · '),
    });
    const n = row.number;
    row.getCell('repor').value = {
      formula: `IF(E${n}="","",MAX(0,E${n}-D${n}))`,
      result: it.min == null ? '' : Math.max(0, it.min - it.qty),
    };
  }
  if (!rows.length) emptyRow(ws, 'Nenhum item precisa de reposição.');
  return ws;
}

function sheetRegistros(wb, data) {
  const ws = tableSheet(wb, 'Registros do levantamento', [
    { header: 'Data', key: 'data', width: 16, date: true },
    { header: 'Item', key: 'item', width: 34, wrap: true },
    { header: 'Categoria', key: 'categoria', width: 20 },
    { header: 'Local', key: 'local', width: 20, wrap: true },
    { header: '+ Bons', key: 'uso', width: 10 },
    { header: '+ Defeito', key: 'defeito', width: 10 },
    { header: '+ Descarte', key: 'descarte', width: 10 },
    { header: 'Registrado por', key: 'who', width: 16 },
    { header: 'Observação', key: 'obs', width: 40, wrap: true },
  ]);
  for (const m of data.registros) {
    const obs = m.kind === 'estado' ? `Mudança de situação${m.note ? `: ${m.note}` : ''}` : m.note;
    addRow(ws, {
      data: xlDate(m.ts),
      item: m.item,
      categoria: m.category,
      local: m.location,
      uso: m.delta,
      defeito: m.dDefeito,
      descarte: m.dDescarte,
      who: m.who,
      obs,
    });
  }
  if (!data.registros.length) emptyRow(ws, 'Nenhum registro ainda.');
  return ws;
}

/**
 * "Não encontrado": tinha saldo na abertura e, fisicamente, ficou sem nada (em uso + defeito +
 * descarte = 0). Unidades emprestadas não contam: estão com alguém, não sumiram. Calculado do item
 * guardado na linha, assim vale também para retratos antigos.
 */
const naoEncontradoAC = (a) => a.antes > 0 && itemFisico(a.item) === 0;

function sheetAntesContado(wb, data) {
  const ws = tableSheet(wb, 'Antes × contado', [
    { header: 'Item', key: 'item', width: 34, wrap: true },
    { header: 'Categoria', key: 'categoria', width: 20 },
    { header: 'Antes (total)', key: 'antes', width: 12 },
    { header: 'Contado (total)', key: 'contado', width: 12 },
    { header: 'Diferença', key: 'dif', width: 11 },
    { header: 'Resultado', key: 'resultado', width: 22 },
  ]);
  for (const a of data.antesContado) {
    let resultado;
    // "Não encontrado" = tinha saldo antes e não sobrou nada aqui (mesma regra do Resumo). Um item
    // registrado no levantamento sem saldo anterior (ex.: só tombos, total 0) é "Sem saldo antes".
    if (a.antes === 0) resultado = 'Sem saldo antes';
    else if (naoEncontradoAC(a)) resultado = 'Não encontrado';
    else if (a.contado === a.antes) resultado = 'Igual';
    else resultado = a.contado > a.antes ? 'Encontrado a mais' : 'Encontrado a menos';
    const row = addRow(ws, {
      item: a.item.name,
      categoria: a.item.category,
      antes: a.antes,
      contado: a.contado,
      resultado,
    });
    const n = row.number;
    row.getCell('dif').value = { formula: `D${n}-C${n}`, result: a.contado - a.antes };
    if (resultado === 'Não encontrado') row.getCell('resultado').fill = FILL_RED;
  }
  return ws;
}

function sheetListas(wb) {
  const ws = wb.addWorksheet('_listas', { state: 'hidden' });
  ws.columns = [
    { header: 'Classificação', key: 'a', width: 18 },
    { header: 'Destino previsto', key: 'b', width: 34 },
    { header: 'Dados apagados', key: 'c', width: 14 },
  ];
  const n = Math.max(CLASSIFICACAO.length, DESTINO.length, DADOS_APAGADOS.length);
  for (let i = 0; i < n; i++) ws.addRow([CLASSIFICACAO[i] ?? null, DESTINO[i] ?? null, DADOS_APAGADOS[i] ?? null]);
  ws.getRow(1).font = { bold: true };
  return ws;
}

const ESTADO_LABEL = {
  em_dia: 'Em dia', vence_hoje: 'Vence hoje', atrasado: 'Atrasado', devolvido: 'Devolvido',
  devolvido_ocorrencia: 'Devolvido com ocorrência', cancelado: 'Cancelado',
};
const TIPO_PESSOA = { estudante: 'Estudante', professor: 'Professor(a)', funcionario: 'Funcionário(a)', outro: 'Outro' };

function sheetEmprestimos(wb, data) {
  const ws = tableSheet(wb, 'Empréstimos', [
    { header: 'Nº', key: 'id', width: 7 },
    { header: 'Situação', key: 'estado', width: 16 },
    { header: 'Pessoa', key: 'pessoa', width: 28, wrap: true },
    { header: 'Tipo', key: 'tipo', width: 13 },
    { header: 'Turma/setor', key: 'setor', width: 16, wrap: true },
    { header: 'Login', key: 'login', width: 14 },
    { header: 'Matrícula', key: 'matricula', width: 12 },
    { header: 'E-mail', key: 'email', width: 26 },
    { header: 'Responsável (prof. ou servidor)', key: 'resp', width: 26, wrap: true },
    { header: 'Item', key: 'item', width: 30, wrap: true },
    { header: 'Qtde', key: 'qtd', width: 7 },
    { header: 'Tombos', key: 'tombos', width: 22, wrap: true },
    { header: 'Voltou bom', key: 'ok', width: 8 },
    { header: 'Voltou c/ defeito', key: 'defeito', width: 9 },
    { header: 'Perdido', key: 'perdido', width: 8 },
    { header: 'Falta devolver', key: 'pendente', width: 9 },
    { header: 'Saiu em', key: 'saiu', width: 16, date: true },
    { header: 'Prazo', key: 'prazo', width: 12, date: true },
    { header: 'Devolvido em', key: 'fechado', width: 16, date: true },
    { header: 'Finalidade', key: 'finalidade', width: 28, wrap: true },
    { header: 'Registrado por', key: 'por', width: 14 },
    // no fim: as colunas que já existiam (A até U) não mudam de lugar (fórmulas e conferências feitas na planilha)
    { header: 'Tombos devolvidos', key: 'tombosDev', width: 22, wrap: true },
    { header: 'Kit', key: 'kit', width: 18, wrap: true },
  ]);
  for (const e of data.emprestimos) {
    for (const l of e.itens) {
      const row = addRow(ws, {
        id: e.id,
        estado: ESTADO_LABEL[e.estado] ?? e.estado,
        pessoa: e.pessoa.nome,
        tipo: TIPO_PESSOA[e.pessoa.tipo] ?? e.pessoa.tipo,
        setor: e.pessoa.setor,
        login: e.pessoa.login,
        matricula: e.pessoa.matricula,
        email: e.pessoa.email,
        resp: e.responsavel ? `${e.responsavel.nome} (${e.responsavel.tipo === 'funcionario' ? 'servidor(a)' : 'professor(a)'})` : '',
        kit: e.kitNome ?? '',
        item: l.item,
        qtd: l.qtd,
        tombos: l.tombos,
        tombosDev: l.tombosDevolvidos ?? '',
        ok: l.ok,
        defeito: l.defeito,
        perdido: l.perdido,
        pendente: l.pendente,
        saiu: xlDate(e.saiuEm),
        prazo: xlDate(e.prazo),
        fechado: e.fechadoEm ? xlDate(e.fechadoEm) : null,
        finalidade: e.finalidade,
        por: e.criadoPor,
      });
      if (e.estado === 'atrasado') row.getCell('estado').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      if (e.estado === 'vence_hoje') row.getCell('estado').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    }
  }
  if (!data.emprestimos.length) emptyRow(ws, 'Nenhum empréstimo registrado.');
  return ws;
}

// ---------- conferência com a relação de bens (SUAP ou planilha) ----------
// Tudo o que veio do arquivo importado (tombo, descrição, local, estado, outras colunas) vai em colunas
// `text` (formato Texto): fica texto puro, nunca fórmula, mesmo começando com = + - @.

const ORIGEM_LABEL = { suap: 'SUAP', planilha: 'Planilha' };
const simNao = (v) => (v == null ? '' : v ? 'Sim' : 'Não');
const comQuem = (e) => (e ? `${e.pessoa} (empréstimo #${e.emprestimoId})` : '');
const obsApp = (x) => x.obs || '';
const nInt = (n) => Number(n ?? 0);

/** Aba com algumas linhas de informação no topo e a tabela (cabeçalho com filtro e congelado) embaixo. */
function tabelaComTopo(wb, name, columns, topo) {
  const hdr = topo.length + 1;
  const ws = wb.addWorksheet(name, { pageSetup: { ...pageSetup(false), printTitlesRow: `${hdr}:${hdr}` } });
  ws.columns = columns.map((c) => ({ key: c.key, width: c.width }));
  topo.forEach((t, i) => {
    const r = ws.getRow(i + 1);
    if (!t) return;
    r.getCell(1).value = t.text;
    r.getCell(1).numFmt = '@';
    r.getCell(1).font = t.font ?? { color: { argb: 'FF4B5563' } };
  });
  const head = ws.getRow(hdr);
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true };
    cell.fill = FILL_HEADER;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
  });
  ws.views = [{ state: 'frozen', ySplit: hdr }];
  ws.autoFilter = { from: { row: hdr, column: 1 }, to: { row: hdr, column: columns.length } };
  ws._cols = columns;
  return ws;
}

/** "relacao.csv (SUAP), importada em 09/12/2026 14:30 por Ana · 118 bens" */
const relacaoTexto = (r) =>
  `${r.arquivo} (${ORIGEM_LABEL[r.origem] ?? r.origem}), importada em ${fmtDateTime(r.importadoEm)} por ${r.importadoPor} · ${r.bens} bens`;

const contagemTexto = (s) =>
  `Encontrados: ${s.encontrados} · Não encontrados: ${s.naoEncontrados} · Sobrando: ${s.sobrando} · Local diferente: ${s.localDiferente} · Emprestados agora: ${s.emprestados}`;

function confResumo(wb, conf, { orgName: org, now, emitidoPor }) {
  const { relacao: r, resumo: s, levantamento: lev } = conf;
  const ws = wb.addWorksheet('Resumo', { pageSetup: pageSetup(false) });
  ws.columns = [{ width: 52 }, { width: 46 }];
  const title = ws.addRow([`Conferência patrimonial — ${org}`]);
  title.font = { bold: true, size: 14 };
  ws.addRow([`Emitido em ${fmtDateTime(now)}${emitidoPor ? ` por ${emitidoPor}` : ''}`]).font = { color: { argb: 'FF4B5563' } };
  ws.addRow([]);
  const par = (k, v, { text = false, date = false } = {}) => {
    const row = ws.addRow([k, v]);
    row.getCell(1).font = { bold: true };
    const c = row.getCell(2);
    c.alignment = { horizontal: 'left', wrapText: true };
    if (text) c.numFmt = '@';
    if (date) c.numFmt = DATE_FMT;
    return row;
  };
  par('Relação de bens (arquivo)', r.arquivo, { text: true });
  par('Origem', ORIGEM_LABEL[r.origem] ?? r.origem);
  par('Importada em', xlDate(r.importadoEm), { date: true });
  par('Importada por', r.importadoPor, { text: true });
  par('Linhas do arquivo', nInt(r.linhasArquivo));
  par('Bens na relação', nInt(r.bens));
  par('Linhas sem tombo (ignoradas)', nInt(r.ignoradas));
  par('Tombos repetidos no arquivo (vale a 1ª linha)', nInt(r.repetidos?.total));
  ws.addRow([]);
  const head = ws.addRow(['Resultado', 'Quantidade']);
  head.font = { bold: true };
  head.eachCell((c) => {
    c.fill = FILL_HEADER;
    c.border = { bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
  });
  const linhas = [
    ['Encontrados (tombo cadastrado em algum item do app)', s.encontrados],
    ['Não encontrados (na relação, sem nenhum item com o tombo)', s.naoEncontrados, FILL_RED],
    ['Sobrando (tombo no app que não está na relação)', s.sobrando, FILL_AMBER],
    ['Local diferente (encontrados com local da relação ≠ local no app)', s.localDiferente, FILL_AMBER],
    ['Emprestados agora (encontrados que estão fora)', s.emprestados],
    ['Extraviados ou com defeito (anotado no patrimônio do item)', s.comProblema],
  ];
  for (const [k, v, f] of linhas) {
    const row = ws.addRow([k, v]);
    row.getCell(2).alignment = { horizontal: 'left' };
    if (f && v > 0) row.getCell(2).fill = f;
  }
  if (lev) {
    ws.addRow([]);
    par('Levantamento em andamento', lev.titulo, { text: true });
    par('Encontrados já contados no levantamento', lev.contados);
    par('Encontrados ainda não contados', lev.naoContados);
  }
  ws.addRow([]);
  ws.addRow(['Como foi feita a comparação']).font = { bold: true };
  for (const t of [
    'O tombo de cada bem da relação é comparado com o 1º campo de cada linha de Patrimônios dos itens do app.',
    'Sem diferença de maiúsculas, acentos, espaços, ponto de milhar e zeros à esquerda (004521 = 4521).',
    'Local diferente: nenhum dos dois locais contém o outro (ex.: "Bancada" e "SERTI · Bancada" contam como o mesmo).',
  ]) {
    const row = ws.addRow([t]);
    ws.mergeCells(row.number, 1, row.number, 2);
    row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    row.height = 30;
  }
  return ws;
}

const COLS_CONF = {
  tombo: { header: 'Tombo', key: 'tombo', width: 12, text: true },
  descricao: { header: 'Descrição na relação', key: 'descricao', width: 40, wrap: true, text: true },
  local: { header: 'Local na relação', key: 'local', width: 24, wrap: true, text: true },
  estado: { header: 'Estado na relação', key: 'estado', width: 16, wrap: true, text: true },
  item: { header: 'Item no app', key: 'item', width: 32, wrap: true, text: true },
  localApp: { header: 'Local no app', key: 'localApp', width: 24, wrap: true, text: true },
  localDif: { header: 'Local diferente', key: 'localDif', width: 10 },
  obs: { header: 'Observação no app', key: 'obs', width: 26, wrap: true, text: true },
  emprestado: { header: 'Emprestado agora', key: 'emprestado', width: 24, wrap: true, text: true },
  contado: { header: 'Contado no levantamento', key: 'contado', width: 12 },
  linha: { header: 'Linha do arquivo', key: 'linha', width: 9 },
  outros: { header: 'Outras colunas da relação', key: 'outros', width: 44, wrap: true, text: true },
  serie: { header: 'Nº de série', key: 'serie', width: 16, text: true },
};

function confTabela(wb, name, cols, rows, vazio) {
  const ws = tableSheet(wb, name, cols.map((k) => COLS_CONF[k]));
  for (const r of rows) addRow(ws, r);
  if (!rows.length) emptyRow(ws, vazio);
  return ws;
}

const valoresEncontrado = (e) => ({
  tombo: e.tombo,
  descricao: e.descricao,
  local: e.local,
  estado: e.estado,
  item: e.item.nome + (e.tambemEm?.length ? ` (também em: ${e.tambemEm.join(', ')})` : ''),
  localApp: e.item.local,
  localDif: e.localDiferente ? 'Sim' : '',
  obs: obsApp(e),
  emprestado: comQuem(e.emprestado),
  contado: simNao(e.contado),
  linha: e.linha,
  outros: e.outros,
});

/** Planilha "Baixar conferência": Resumo, Não encontrados, Sobrando, Local diferente, Encontrados. */
export function conferenciaWorkbook(conf, opts) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Controle de Estoque TI';
  wb.created = new Date(opts.now);
  wb.modified = new Date(opts.now);
  const comLev = !!conf.levantamento;
  confResumo(wb, conf, opts);
  confTabela(
    wb,
    'Não encontrados',
    ['tombo', 'descricao', 'local', 'estado', 'linha', 'outros'],
    conf.naoEncontrados.map((b) => ({ tombo: b.tombo, descricao: b.descricao, local: b.local, estado: b.estado, linha: b.linha, outros: b.outros })),
    'Todos os bens da relação têm item no app.'
  );
  confTabela(
    wb,
    'Sobrando',
    ['tombo', 'serie', 'item', 'localApp', 'obs', 'emprestado', ...(comLev ? ['contado'] : [])],
    conf.sobrando.map((x) => ({
      tombo: x.tombo, serie: x.serie, item: x.item.nome, localApp: x.item.local, obs: obsApp(x), emprestado: comQuem(x.emprestado), contado: simNao(x.contado),
    })),
    'Nenhum tombo do app fora da relação.'
  );
  confTabela(
    wb,
    'Local diferente',
    ['tombo', 'descricao', 'item', 'local', 'localApp', 'linha'],
    conf.encontrados.filter((e) => e.localDiferente).map(valoresEncontrado),
    'Nenhum bem encontrado com local diferente.'
  );
  const ws = confTabela(
    wb,
    'Encontrados',
    ['tombo', 'descricao', 'item', 'local', 'localApp', 'localDif', 'estado', 'obs', 'emprestado', ...(comLev ? ['contado'] : []), 'linha'],
    conf.encontrados.map(valoresEncontrado),
    'Nenhum bem da relação tem item no app.'
  );
  conf.encontrados.forEach((e, i) => {
    const row = ws.getRow(i + 2);
    if (e.localDiferente) row.getCell('localDif').fill = FILL_AMBER;
    if (e.problema === 'perdido') row.getCell('obs').fill = FILL_RED;
    else if (e.problema === 'defeito') row.getCell('obs').fill = FILL_AMBER;
  });
  return wb;
}

export async function conferenciaBuffer(conf, emitidoPor) {
  const buf = await conferenciaWorkbook(conf, { orgName: orgName(), now: Date.now(), emitidoPor }).xlsx.writeBuffer();
  return Buffer.from(buf);
}

/** Aba "Conferência patrimonial" da planilha do levantamento: tudo numa tabela, com a situação na 1ª coluna. */
function sheetConferenciaPatrimonial(wb, data) {
  const conf = data.conferencia;
  const cols = [
    { header: 'Situação', key: 'situacao', width: 15 },
    COLS_CONF.tombo,
    COLS_CONF.descricao,
    COLS_CONF.local,
    COLS_CONF.estado,
    COLS_CONF.item,
    COLS_CONF.localApp,
    COLS_CONF.localDif,
    COLS_CONF.contado,
    COLS_CONF.emprestado,
    COLS_CONF.obs,
    COLS_CONF.linha,
  ];
  const ws = tabelaComTopo(wb, 'Conferência patrimonial', cols, [
    { text: `Conferência com a relação de bens — ${data.lev?.titulo ?? ''}`, font: { bold: true, size: 12 } },
    { text: `Relação: ${relacaoTexto(conf.relacao)}` },
    { text: contagemTexto(conf.resumo) },
  ]);
  for (const b of conf.naoEncontrados) {
    const row = addRow(ws, { situacao: 'Não encontrado', tombo: b.tombo, descricao: b.descricao, local: b.local, estado: b.estado, linha: b.linha });
    row.getCell('situacao').fill = FILL_RED;
  }
  for (const e of conf.encontrados) {
    const row = addRow(ws, { situacao: 'Encontrado', ...valoresEncontrado(e) });
    if (e.localDiferente) row.getCell('localDif').fill = FILL_AMBER;
  }
  for (const x of conf.sobrando) {
    const row = addRow(ws, {
      situacao: 'Sobrando', tombo: x.tombo, item: x.item.nome, localApp: x.item.local, obs: obsApp(x),
      emprestado: comQuem(x.emprestado), contado: simNao(x.contado),
    });
    row.getCell('situacao').fill = FILL_AMBER;
  }
  return ws;
}

/** Monta o workbook a partir do retrato de collectPlanilha. */
export function buildWorkbook(data) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Controle de Estoque TI';
  wb.created = new Date(data.now);
  wb.modified = new Date(data.now);
  sheetResumo(wb, data);
  sheetInventario(wb, data);
  sheetDefeitoDescarte(wb, data);
  sheetReposicao(wb, data);
  if (data.emprestimos?.length) sheetEmprestimos(wb, data);
  if (data.lev) {
    sheetRegistros(wb, data);
    if (data.antesContado.length) sheetAntesContado(wb, data);
    if (data.conferencia?.relacao) sheetConferenciaPatrimonial(wb, data);
  }
  sheetListas(wb);
  return wb;
}

export async function planilhaBuffer(data) {
  atualizarVocabulario(); // DATA_DIR/vocab.json novo ou alterado vale já nesta planilha
  const buf = await buildWorkbook(data).xlsx.writeBuffer();
  return Buffer.from(buf);
}
