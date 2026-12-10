// Relação de bens (carga patrimonial exportada do SUAP, em .xlsx ou .csv, ou uma planilha qualquer) e a
// conferência com o que está cadastrado no app: encontrados, não encontrados, sobrando (tombo no app que
// não está na relação), local diferente e emprestados agora.
//
// Importação em 2 passos, sem estado no servidor: (1) POST /patrimonio/relacao/previa com o arquivo no corpo
// → cabeçalhos, mapeamento sugerido, 10 primeiras linhas e números por coluna; (2) POST /patrimonio/relacao
// com o MESMO arquivo e o mapeamento escolhido → grava. O arquivo vai cru no corpo (como a foto do item),
// até 15 MB; o nome e o mapeamento vão na query string.
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import express from 'express';
import { db } from './db.js';
import { stmts, openLevantamento } from './model.js';
import { chaveConferencia, chaveTombo, normalizeName, parsePatrimonios, problemaPatrimonio } from './normalize.js';
import { tombosForaDoItem } from './emprestimos.js';

export const ARQUIVO_MAX_MB = 15;
export const ARQUIVO_MAX = ARQUIVO_MAX_MB * 1024 * 1024;
export const LINHAS_MAX = 50000;
export const AMOSTRA = 10;
const COLUNAS_MAX = 100;
/** linhas do começo do arquivo onde o cabeçalho é procurado (o SUAP põe título e filtros antes) */
const CABECALHO_BUSCA = 30;
const MAX = { tombo: 60, descricao: 500, local: 200, estado: 120, celula: 500, arquivo: 200 };
export const CAMPOS = ['tombo', 'descricao', 'local', 'estado'];
export const ORIGENS = ['suap', 'planilha'];

export class BensError extends Error {
  constructor(status, message, code, extra = {}) {
    super(message);
    this.status = status;
    this.extra = { code, ...extra };
  }
}

// ---------------------------------------------------------------- leitura do arquivo

/** Texto de uma célula: sem caracteres de controle, espaços (e quebras de linha) colapsados. */
const limpar = (s) =>
  String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const pad = (n) => String(n).padStart(2, '0');

/** Valor de célula do exceljs → texto (número inteiro sem ".0", data dd/mm/aaaa, fórmula = resultado). */
export function textoCelula(v) {
  if (v == null) return '';
  if (typeof v === 'string') return limpar(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'VERDADEIRO' : 'FALSO';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    // o exceljs entrega a data "flutuante" em UTC
    return `${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`;
  }
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return limpar(v.richText.map((t) => t?.text ?? '').join(''));
    // fórmula: vale o resultado guardado (a fórmula em si nunca é lida nem gravada)
    if ('formula' in v || 'sharedFormula' in v || 'result' in v) return textoCelula(v.result);
    if ('text' in v) return textoCelula(v.text); // hiperlink
    if ('error' in v) return '';
  }
  return limpar(String(v));
}

// Windows-1252: o Latin-1 com aspas curvas, travessão, € etc. em 0x80–0x9F (o Excel brasileiro grava assim)
const CP1252 = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š',
  0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
  0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};
const decodificarWindows1252 = (buf) => buf.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252[c.charCodeAt(0)] ?? c);

/**
 * Bytes do CSV → texto. BOM decide (UTF-8, UTF-16); sem BOM, UTF-8 se for UTF-8 válido, senão
 * Windows-1252/Latin-1 (exportações do SUAP e do Excel em português costumam vir assim).
 */
export function decodificar(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { texto: buf.subarray(3).toString('utf8'), codificacao: 'UTF-8' };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { texto: buf.subarray(2).toString('utf16le'), codificacao: 'UTF-16' };
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const b = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)));
    return { texto: b.swap16().toString('utf16le'), codificacao: 'UTF-16' };
  }
  try {
    return { texto: new TextDecoder('utf-8', { fatal: true }).decode(buf), codificacao: 'UTF-8' };
  } catch {
    return { texto: decodificarWindows1252(buf), codificacao: 'Windows-1252 (Latin-1)' };
  }
}

/**
 * CSV com aspas (RFC 4180): "a;b" é um campo só, "" é uma aspa, quebra de linha dentro de aspas fica no
 * campo. Para de ler depois de `max` registros (o chamador decide se é demais).
 */
export function parseCsv(texto, sep, max = Infinity) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  let i = 0;
  const n = texto.length;
  while (i < n) {
    const c = texto[i];
    if (inQ) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQ = false;
        i++;
        continue;
      }
      // trecho sem aspas de uma vez (bem mais rápido que caractere a caractere)
      const j = texto.indexOf('"', i);
      const fim = j === -1 ? n : j;
      field += texto.slice(i, fim);
      i = fim;
      continue;
    }
    if (c === '"' && field.trim() === '') {
      field = '';
      inQ = true;
      i++;
      continue;
    }
    if (c === sep) {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (c === '\r' || c === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      if (c === '\r' && texto[i + 1] === '\n') i++;
      i++;
      if (rows.length >= max) return { rows, cortado: i < n };
      continue;
    }
    field += c;
    i++;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return { rows, cortado: false };
}

/** Separador mais provável (;  ,  tab  |): o que dá o mesmo nº de colunas (> 1) no maior nº de linhas. */
export function detectarSeparador(texto) {
  const amostra = texto.slice(0, 64 * 1024);
  let melhor = { sep: ';', score: 0 };
  for (const sep of [';', ',', '\t', '|']) {
    const { rows } = parseCsv(amostra, sep, 60);
    const uteis = rows.slice(0, rows.length > 1 ? -1 : undefined).filter((r) => r.some((c) => c.trim()));
    const freq = new Map();
    for (const r of uteis) freq.set(r.length, (freq.get(r.length) ?? 0) + 1);
    let score = 0;
    for (const [cols, f] of freq) if (cols > 1) score = Math.max(score, f * 1000 + cols);
    if (score > melhor.score) melhor = { sep, score };
  }
  return melhor.sep;
}

/** CSV que veio como ="00123" (truque do Excel para manter zeros) → 00123 */
const limparCsv = (s) => {
  const t = limpar(s);
  const m = /^="(.*)"$/.exec(t);
  return m ? m[1] : t;
};

const ehZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5 || b[2] === 7);
const ehXlsAntigo = (b) => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
const ehPdf = (b) => b.subarray(0, 5).toString('latin1') === '%PDF-';
const ehBinario = (b) => {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return false; // UTF-16
  return b.subarray(0, 8192).includes(0);
};

const SALVE_COMO = 'Abra no Excel ou no LibreOffice e salve como .xlsx (ou .csv).';

/**
 * Teto do .xlsx DEScompactado (o .xlsx é um zip): um arquivo pequeno que vira gigabytes derrubaria o
 * servidor. Uma relação do SUAP com dezenas de milhares de bens fica bem abaixo disso.
 */
export const DESCOMPACTADO_MAX_MB = 60;
export const DESCOMPACTADO_MAX = DESCOMPACTADO_MAX_MB * 1024 * 1024;
/**
 * Teto de células (somando as abas; os textos compartilhados têm o mesmo teto). O exceljs monta a planilha inteira na
 * memória e o servidor fica ocupado enquanto lê: ~0,7 s para 500 mil células. Acima disso, recusa antes
 * de abrir (linhas repetidas também contam, cada uma).
 */
export const CELULAS_MAX = 500_000;

/**
 * Soma dos tamanhos descompactados declarados no diretório central do zip (sem descompactar nada).
 * Infinity = zip64 (só arquivos enormes usam); null = não achou o diretório (o exceljs decide).
 */
export function tamanhoDescompactado(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) !== 0x06054b50) continue;
    const n = buf.readUInt16LE(i + 10);
    let off = buf.readUInt32LE(i + 16);
    if (n === 0xffff || off === 0xffffffff) return Infinity;
    let total = 0;
    for (let k = 0; k < n; k++) {
      if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) return null;
      const tam = buf.readUInt32LE(off + 24);
      if (tam === 0xffffffff) return Infinity;
      total += tam;
      off += 46 + buf.readUInt16LE(off + 28) + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
    }
    return total;
  }
  return null;
}

const inflateRaw = promisify(zlib.inflateRaw);
const msgDescompactada = () =>
  `Planilha grande demais depois de descompactada (mais de ${DESCOMPACTADO_MAX_MB} MB). Exporte só os bens do setor ou salve como .csv.`;
const msgCelulas = () =>
  `A planilha tem células demais para ler aqui (mais de ${CELULAS_MAX.toLocaleString('pt-BR')}). Exporte só os bens do setor, ` +
  'apague as colunas que não interessam ou salve como .csv.';
const PADROES_CELULA = ['<c ', '<c>', '<c/'].map((p) => Buffer.from(p));
const PADROES_LINHA = ['<row ', '<row>'].map((p) => Buffer.from(p));
const PADROES_TEXTO = ['<si>', '<si '].map((p) => Buffer.from(p));
const contar = (b, padroes) => {
  let n = 0;
  for (const p of padroes) for (let i = b.indexOf(p); i !== -1; i = b.indexOf(p, i + p.length)) n++;
  return n;
};

/**
 * Confere o .xlsx pelo que ele REALMENTE descompacta, não pelo tamanho que o diretório do zip declara
 * (quem monta o arquivo escreve o que quiser ali): cada entrada é descompactada com teto de saída (no
 * threadpool, sem travar as outras requisições) e as células e linhas das abas são contadas, antes de o
 * exceljs abrir. Lança BensError: 413 'arquivo_grande' (descompactado ou células demais), 400
 * 'linhas_demais' (aba com linhas demais, inclusive repetidas) ou 400 'arquivo_invalido' (zip que não
 * dá para percorrer). Devolve { descompactado, celulas }.
 */
export async function conferirZip(buf) {
  const invalido = () => new BensError(400, `Não consegui ler esta planilha. ${SALVE_COMO}`, 'arquivo_invalido');
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw invalido();
  const n = buf.readUInt16LE(fim + 10);
  let off = buf.readUInt32LE(fim + 16);
  let total = 0;
  let celulas = 0;
  let textos = 0;
  for (let k = 0; k < n; k++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw invalido();
    const metodo = buf.readUInt16LE(off + 10);
    const compactado = buf.readUInt32LE(off + 20);
    const nNome = buf.readUInt16LE(off + 28);
    const local = buf.readUInt32LE(off + 42);
    const nome = buf.subarray(off + 46, off + 46 + nNome).toString('utf8');
    off += 46 + nNome + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw invalido();
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (ini + compactado > buf.length) throw invalido();
    const dados = buf.subarray(ini, ini + compactado);
    const resta = DESCOMPACTADO_MAX - total;
    let saida;
    if (metodo === 0) saida = dados;
    else if (metodo === 8) {
      try {
        saida = await inflateRaw(dados, { maxOutputLength: Math.max(1, resta) });
      } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) throw new BensError(413, msgDescompactada(), 'arquivo_grande');
        throw invalido();
      }
    } else throw invalido();
    if (saida.length > resta) throw new BensError(413, msgDescompactada(), 'arquivo_grande');
    total += saida.length;
    if (/^xl\/worksheets\/[^/]+\.xml$/i.test(nome)) {
      if (contar(saida, PADROES_LINHA) > LINHAS_MAX + CABECALHO_BUSCA) {
        throw new BensError(400, msgLinhasDemais(), 'linhas_demais', { limite: LINHAS_MAX });
      }
      celulas += contar(saida, PADROES_CELULA);
    } else if (/^xl\/sharedStrings\.xml$/i.test(nome)) textos = contar(saida, PADROES_TEXTO);
    // textos compartilhados: cada um é de ao menos uma célula, então o mesmo teto vale para eles
    if (celulas > CELULAS_MAX || textos > CELULAS_MAX) throw new BensError(413, msgCelulas(), 'arquivo_grande');
  }
  return { descompactado: total, celulas, textos };
}

async function lerXlsx(buf, abaPedida) {
  if (buf.subarray(0, 120).toString('latin1').includes('opendocument')) {
    throw new BensError(400, `Planilha do LibreOffice (.ods) não é lida aqui. ${SALVE_COMO}`, 'formato_nao_suportado');
  }
  // o que o zip declara (rápido) e depois o que ele de fato descompacta (o declarado pode ser mentira)
  const t = tamanhoDescompactado(buf);
  if (t != null && t > DESCOMPACTADO_MAX) throw new BensError(413, msgDescompactada(), 'arquivo_grande');
  await conferirZip(buf);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf);
  } catch {
    throw new BensError(400, `Não consegui ler esta planilha. ${SALVE_COMO}`, 'arquivo_invalido');
  }
  const abas = wb.worksheets.filter((ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden');
  if (!abas.length) throw new BensError(400, 'A planilha não tem nenhuma aba visível.', 'sem_linhas');
  const linhasDe = (ws) => {
    if (ws.actualRowCount > LINHAS_MAX + CABECALHO_BUSCA) {
      throw new BensError(400, msgLinhasDemais(), 'linhas_demais', { limite: LINHAS_MAX });
    }
    const out = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const cells = [];
      const max = Math.min(row.cellCount, COLUNAS_MAX);
      for (let c = 1; c <= max; c++) cells.push(textoCelula(row.getCell(c).value));
      if (cells.some(Boolean)) out.push({ n, cells });
    });
    return out;
  };
  let ws;
  if (abaPedida) {
    ws = abas.find((w) => w.name === abaPedida);
    if (!ws) throw new BensError(400, `A planilha não tem a aba “${abaPedida}”.`, 'aba_inexistente', { abas: abas.map((w) => w.name) });
    return { abas: abas.map((w) => w.name), aba: ws.name, linhas: linhasDe(ws) };
  }
  // sem aba escolhida: a primeira em que se reconhece a coluna do tombo; senão a primeira com dados
  let primeira = null;
  for (const w of abas) {
    const linhas = linhasDe(w);
    if (!linhas.length) continue;
    primeira ??= { w, linhas };
    if (acharCabecalho(linhas).reconhecido) return { abas: abas.map((x) => x.name), aba: w.name, linhas };
  }
  const p = primeira ?? { w: abas[0], linhas: [] };
  return { abas: abas.map((x) => x.name), aba: p.w.name, linhas: p.linhas };
}

function lerCsv(buf) {
  const { texto, codificacao } = decodificar(buf);
  const separador = detectarSeparador(texto);
  const { rows, cortado } = parseCsv(texto, separador, LINHAS_MAX + CABECALHO_BUSCA + 1);
  if (cortado) throw new BensError(400, msgLinhasDemais(), 'linhas_demais', { limite: LINHAS_MAX });
  const linhas = rows
    .map((cells, i) => ({ n: i + 1, cells: cells.slice(0, COLUNAS_MAX).map(limparCsv) }))
    .filter((l) => l.cells.some(Boolean));
  return { codificacao, separador, linhas };
}

const msgLinhasDemais = () =>
  `O arquivo passa de ${LINHAS_MAX.toLocaleString('pt-BR')} linhas. Exporte só os bens do setor (ou divida por sala) e importe de novo.`;

// ---------------------------------------------------------------- cabeçalho e mapeamento

/** "Nº Patrimônio" → "n patrimonio"; "Estado de Conservação" → "estado de conservacao" */
export const chaveCabecalho = (h) =>
  normalizeName(h)
    .replace(/[º°ª]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Para cada campo, os nomes de coluna aceitos, do mais forte ao mais fraco. `parciais`: também valem
 * dentro de um nome maior, como palavra inteira ("Descrição do bem", "Sala/Ambiente"), a menos que o nome
 * tenha uma palavra de `evitar` ("Data do inventário" não é o tombo).
 */
const SINONIMOS = {
  tombo: {
    nomes: [
      'tombo', 'n tombo', 'no tombo', 'numero tombo', 'numero do tombo', 'numero de tombo',
      'n patrimonio', 'no patrimonio', 'numero patrimonio', 'numero do patrimonio', 'numero de patrimonio', 'patrimonio',
      'n inventario', 'no inventario', 'numero inventario', 'numero do inventario', 'inventario',
      'numero', 'n', 'no', 'num', 'nro', 'n do bem', 'numero do bem',
    ],
    parciais: ['tombo', 'patrimonio', 'inventario'],
    evitar: /\b(data|valor|serie|serial|nota|empenho|processo|responsavel|situacao|estado|antigo|anterior|relatorio|descricao)\b/,
  },
  descricao: {
    nomes: ['descricao', 'descricao do bem', 'descricao do material', 'denominacao', 'material', 'bem', 'especificacao', 'nome do bem', 'nome', 'item'],
    parciais: ['descricao', 'denominacao', 'especificacao', 'material'],
    evitar: /\b(codigo|cod|elemento|grupo|natureza|categoria)\b/,
  },
  local: {
    nomes: ['sala', 'local', 'localizacao', 'ambiente', 'sala ambiente', 'local de guarda', 'localizacao atual', 'lotacao', 'setor'],
    parciais: ['sala', 'localizacao', 'ambiente', 'local'],
    evitar: /\b(responsavel|data)\b/,
  },
  estado: {
    nomes: ['estado de conservacao', 'conservacao', 'estado', 'estado do bem', 'situacao', 'condicao'],
    parciais: ['conservacao', 'estado', 'situacao'],
    evitar: /\b(data)\b/,
  },
};

/** Menor = melhor; null = a coluna não serve para o campo. */
function pontuar(campo, chave) {
  if (!chave) return null;
  const s = SINONIMOS[campo];
  const i = s.nomes.indexOf(chave);
  if (i >= 0) return i * 2;
  if (s.evitar.test(chave)) return null;
  let melhor = null;
  for (const p of s.parciais) {
    if (!` ${chave} `.includes(` ${p} `)) continue;
    const r = s.nomes.indexOf(p) * 2 + 1;
    if (melhor == null || r < melhor) melhor = r;
  }
  return melhor;
}

/** Cabeçalhos → { tombo, descricao, local, estado } (índice da coluna ou null). Uma coluna, um campo. */
export function sugerirMapeamento(cabecalhos) {
  const chaves = cabecalhos.map(chaveCabecalho);
  const usadas = new Set();
  const m = {};
  for (const campo of CAMPOS) {
    let melhor = null;
    chaves.forEach((k, i) => {
      if (usadas.has(i)) return;
      const p = pontuar(campo, k);
      if (p != null && (melhor == null || p < melhor.p)) melhor = { i, p };
    });
    m[campo] = melhor ? melhor.i : null;
    if (melhor) usadas.add(melhor.i);
  }
  return m;
}

/** Linha do cabeçalho: a que reconhece a coluna do tombo e mais campos, entre as primeiras 30. */
function acharCabecalho(linhas) {
  let melhor = null;
  for (let i = 0; i < Math.min(linhas.length, CABECALHO_BUSCA); i++) {
    const cells = linhas[i].cells;
    // título mesclado ("Relação de bens — Campus X") repete o mesmo texto: não é cabeçalho
    if (new Set(cells.filter(Boolean)).size < 2) continue;
    const m = sugerirMapeamento(cells);
    if (m.tombo == null) continue;
    const n = CAMPOS.filter((c) => m[c] != null).length;
    if (!melhor || n > melhor.n) melhor = { i, n };
  }
  if (melhor) return { indice: melhor.i, reconhecido: true };
  const i = linhas.findIndex((l) => new Set(l.cells.filter(Boolean)).size >= 2);
  return { indice: i >= 0 ? i : 0, reconhecido: false };
}

const letraColuna = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Assinatura de uma exportação do SUAP (inventário/carga): colunas típicas. */
const COLUNAS_SUAP = new Set([
  'numero', 'descricao', 'sala', 'estado de conservacao', 'situacao', 'campus', 'responsavel', 'setor responsavel',
  'valor', 'valor inicial', 'valor atual', 'data de entrada', 'numero de serie', 'elemento de despesa', 'ed', 'carga contabil',
  'rotulo', 'rotulos', 'marca', 'modelo',
]);
export function detectarOrigem(nomeArquivo, cabecalhos) {
  if (/suap/.test(normalizeName(nomeArquivo))) return 'suap';
  const n = cabecalhos.map(chaveCabecalho).filter((k) => COLUNAS_SUAP.has(k)).length;
  return n >= 4 ? 'suap' : 'planilha';
}

/**
 * Arquivo → { formato, codificacao, separador, abas, aba, linhaCabecalho, cabecalhos, dados[{n, cells}] }.
 * Lança BensError (400) para arquivo vazio, .xls antigo, .ods, PDF, binário, sem linhas ou com linhas demais.
 */
export async function lerArquivo(buf, { aba = null } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new BensError(400, 'Envie o arquivo da relação de bens (.xlsx ou .csv).', 'arquivo_vazio');
  }
  if (buf.length > ARQUIVO_MAX) {
    throw new BensError(413, `Arquivo grande demais (máx. ${ARQUIVO_MAX_MB} MB).`, 'arquivo_grande');
  }
  let lido;
  if (ehZip(buf)) {
    lido = { formato: 'xlsx', codificacao: null, separador: null, ...(await lerXlsx(buf, aba)) };
  } else if (ehXlsAntigo(buf)) {
    throw new BensError(400, `Planilha no formato antigo do Excel (.xls). ${SALVE_COMO}`, 'formato_xls');
  } else if (ehPdf(buf)) {
    throw new BensError(400, 'PDF não dá para ler como tabela. No SUAP, exporte a relação em planilha (.xlsx ou .csv).', 'formato_nao_suportado');
  } else if (ehBinario(buf)) {
    throw new BensError(400, `Este arquivo não é uma planilha .xlsx nem um texto .csv. ${SALVE_COMO}`, 'arquivo_invalido');
  } else {
    lido = { formato: 'csv', abas: [], aba: null, ...lerCsv(buf) };
  }
  const { linhas } = lido;
  if (!linhas.length) throw new BensError(400, 'O arquivo não tem nenhuma linha preenchida.', 'sem_linhas');
  const { indice } = acharCabecalho(linhas);
  const dados = linhas.slice(indice + 1);
  if (!dados.length) throw new BensError(400, 'O arquivo só tem o cabeçalho, sem nenhum bem.', 'sem_linhas');
  if (dados.length > LINHAS_MAX) throw new BensError(400, msgLinhasDemais(), 'linhas_demais', { limite: LINHAS_MAX });
  const ncols = Math.min(COLUNAS_MAX, Math.max(linhas[indice].cells.length, ...dados.slice(0, 2000).map((d) => d.cells.length)));
  const vistos = new Map();
  const cabecalhos = Array.from({ length: ncols }, (_, i) => {
    const nome = (linhas[indice].cells[i] ?? '').slice(0, 120) || `Coluna ${letraColuna(i)}`;
    const k = nome.toLowerCase();
    const n = (vistos.get(k) ?? 0) + 1;
    vistos.set(k, n);
    return n > 1 ? `${nome} (${n})` : nome;
  });
  return {
    formato: lido.formato,
    codificacao: lido.codificacao,
    separador: lido.separador,
    abas: lido.abas,
    aba: lido.aba,
    linhaCabecalho: linhas[indice].n,
    cabecalhos,
    dados,
  };
}

/** Por coluna: quantas linhas preenchidas, quantas têm cara de tombo e quantos tombos se repetem. */
function estatisticasColunas(dados, ncols) {
  return Array.from({ length: ncols }, (_, c) => {
    let preenchidas = 0;
    let tombos = 0;
    let repetidas = 0;
    const vistos = new Set();
    const exemplos = [];
    for (const d of dados) {
      const v = d.cells[c] ?? '';
      if (!v) continue;
      preenchidas += 1;
      const k = chaveConferencia(v);
      if (!k) continue;
      tombos += 1;
      if (vistos.has(k)) {
        repetidas += 1;
        if (exemplos.length < 5 && !exemplos.includes(v)) exemplos.push(v);
      } else vistos.add(k);
    }
    return { indice: c, preenchidas, tombos, repetidas, exemplosRepetidos: exemplos };
  });
}

// ---------------------------------------------------------------- relação vigente

const q = {
  vigente: db.prepare('SELECT * FROM bens_importacoes ORDER BY id DESC LIMIT 1'),
  historico: db.prepare(
    'SELECT id, arquivo, origem, linhas, importado_por, importado_em FROM bens_importacoes ORDER BY id DESC LIMIT 10'
  ),
  bens: db.prepare('SELECT * FROM bens WHERE importacao_id = ? ORDER BY id'),
  insImp: db.prepare(
    `INSERT INTO bens_importacoes (arquivo, origem, linhas, importado_por, importado_em, formato, aba, cabecalhos, mapeamento,
       linhas_arquivo, ignoradas, repetidos)
     VALUES (@arquivo, @origem, @linhas, @por, @em, @formato, @aba, @cabecalhos, @mapeamento, @linhasArquivo, @ignoradas, @repetidos)`
  ),
  insBem: db.prepare(
    `INSERT INTO bens (importacao_id, tombo, tombo_key, descricao, local, estado, linha, linha_original)
     VALUES (@imp, @tombo, @key, @descricao, @local, @estado, @linha, @original)`
  ),
  apagarAntigos: db.prepare('DELETE FROM bens WHERE importacao_id <> ?'),
  contados: db.prepare("SELECT DISTINCT item_id AS id FROM movements WHERE lev_id = ? AND kind = 'levantamento'"),
};

const json = (s, padrao) => {
  try {
    return JSON.parse(s);
  } catch {
    return padrao;
  }
};

/** Linha de bens_importacoes → API. */
export function importacaoRow(r) {
  if (!r) return null;
  const rep = json(r.repetidos, []);
  const repetidos = Array.isArray(rep) ? { total: rep.length, linhas: 0, lista: rep } : rep;
  return {
    id: r.id,
    arquivo: r.arquivo,
    origem: r.origem,
    formato: r.formato ?? '',
    aba: r.aba ?? '',
    bens: r.linhas,
    linhasArquivo: r.linhas_arquivo ?? r.linhas,
    ignoradas: r.ignoradas ?? 0,
    repetidos: { total: repetidos.total ?? 0, linhas: repetidos.linhas ?? 0, lista: (repetidos.lista ?? []).slice(0, 50) },
    mapeamento: json(r.mapeamento, {}),
    importadoPor: r.importado_por,
    importadoEm: r.importado_em,
  };
}

export const relacaoVigente = () => importacaoRow(q.vigente.get());

const resumoImportacao = (r) =>
  r ? { id: r.id, arquivo: r.arquivo, origem: r.origem, bens: r.linhas, importadoPor: r.importado_por, importadoEm: r.importado_em } : null;

// ---------------------------------------------------------------- prévia e importação

/** Nome do arquivo que veio na query: só o nome, sem pasta nem caracteres de controle. */
export function nomeArquivo(v) {
  const s = limpar(String(v ?? '').split(/[\\/]/).pop());
  return s.slice(0, MAX.arquivo) || 'relacao';
}

const completar = (cells, n) => Array.from({ length: n }, (_, i) => (cells[i] ?? '').slice(0, 200));

/** Passo 1: o que o arquivo tem e como o app sugere ler. Não grava nada. */
export async function previa(buf, { arquivo, aba = null } = {}) {
  const a = await lerArquivo(buf, { aba });
  const n = a.cabecalhos.length;
  return {
    arquivo,
    formato: a.formato,
    codificacao: a.codificacao,
    separador: a.separador,
    abas: a.abas,
    aba: a.aba,
    linhaCabecalho: a.linhaCabecalho,
    cabecalhos: a.cabecalhos,
    mapeamento: sugerirMapeamento(a.cabecalhos),
    origem: detectarOrigem(arquivo, a.cabecalhos),
    totalLinhas: a.dados.length,
    amostra: a.dados.slice(0, AMOSTRA).map((d) => completar(d.cells, n)),
    colunas: estatisticasColunas(a.dados, n),
    relacaoAtual: resumoImportacao(q.vigente.get()),
  };
}

/** Mapeamento vindo da query: tombo obrigatório; os outros, índice ou vazio. Uma coluna por campo. */
export function lerMapeamento(src, ncols) {
  const m = {};
  for (const campo of CAMPOS) {
    const v = src?.[campo];
    if (v === undefined || v === null || v === '' || v === '-1' || v === -1) {
      m[campo] = null;
      continue;
    }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n >= ncols) {
      throw new BensError(400, `Coluna inválida para “${campo}”.`, 'mapeamento_invalido', { campo });
    }
    m[campo] = n;
  }
  if (m.tombo == null) throw new BensError(400, 'Escolha a coluna do tombo (número do patrimônio).', 'mapeamento_invalido', { campo: 'tombo' });
  const usadas = CAMPOS.map((c) => m[c]).filter((v) => v != null);
  if (new Set(usadas).size !== usadas.length) {
    throw new BensError(400, 'A mesma coluna foi escolhida para dois campos.', 'mapeamento_invalido');
  }
  return m;
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const cortar = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

/**
 * Passo 2: grava a relação. A importação nova vira a vigente e as linhas da anterior são apagadas (o
 * registro dela fica, como histórico). Linhas sem tombo são ignoradas; tombo repetido vale a 1ª linha.
 */
export async function importar(buf, { arquivo, aba = null, origem = null, mapeamento }, who) {
  const a = await lerArquivo(buf, { aba });
  const m = lerMapeamento(mapeamento, a.cabecalhos.length);
  if (origem != null && !ORIGENS.includes(origem)) throw new BensError(400, 'Origem inválida (suap ou planilha).', 'origem_invalida');
  const orig = origem ?? detectarOrigem(arquivo, a.cabecalhos);

  const bens = [];
  const porChave = new Map(); // chave → índice em bens
  const repetidos = new Map(); // chave → { tombo, linhas[] }
  let ignoradas = 0;
  let linhasRepetidas = 0;
  const cel = (d, campo, max) => (m[campo] == null ? '' : cortar(d.cells[m[campo]] ?? '', max));
  for (const d of a.dados) {
    const tombo = cel(d, 'tombo', MAX.tombo);
    const key = chaveConferencia(tombo);
    if (!key) {
      ignoradas += 1;
      continue;
    }
    if (porChave.has(key)) {
      linhasRepetidas += 1;
      if (!repetidos.has(key)) repetidos.set(key, { tombo: bens[porChave.get(key)].tombo, linhas: [bens[porChave.get(key)].linha] });
      const r = repetidos.get(key);
      if (r.linhas.length < 10) r.linhas.push(d.n);
      continue;
    }
    const original = {};
    a.cabecalhos.forEach((h, i) => {
      const v = d.cells[i] ?? '';
      if (v) original[h] = cortar(v, MAX.celula);
    });
    porChave.set(key, bens.length);
    bens.push({
      tombo,
      key,
      descricao: cel(d, 'descricao', MAX.descricao),
      local: cel(d, 'local', MAX.local),
      estado: cel(d, 'estado', MAX.estado),
      linha: d.n,
      original: JSON.stringify(original),
    });
  }
  if (!bens.length) {
    throw new BensError(
      400,
      `Nenhuma linha tem tombo na coluna “${a.cabecalhos[m.tombo]}”. Confira qual coluna tem o número do patrimônio.`,
      'sem_tombos'
    );
  }

  const nomes = Object.fromEntries(CAMPOS.map((c) => [c, m[c] == null ? null : a.cabecalhos[m[c]]]));
  const anterior = q.vigente.get();
  const now = Date.now();
  const id = db.transaction(() => {
    const imp = q.insImp.run({
      arquivo,
      origem: orig,
      linhas: bens.length,
      por: who,
      em: now,
      formato: a.formato,
      aba: a.aba ?? '',
      cabecalhos: JSON.stringify(a.cabecalhos),
      mapeamento: JSON.stringify(nomes),
      linhasArquivo: a.dados.length,
      ignoradas,
      repetidos: JSON.stringify({ total: repetidos.size, linhas: linhasRepetidas, lista: [...repetidos.values()].slice(0, 500) }),
    }).lastInsertRowid;
    q.apagarAntigos.run(imp);
    for (const b of bens) q.insBem.run({ imp, ...b });
    return imp;
  })();
  const importacao = relacaoVigente();
  console.log(
    `Relação de bens importada por ${who}: "${arquivo}" (${orig === 'suap' ? 'SUAP' : 'planilha'}, ${bens.length} bens` +
      `${ignoradas ? `, ${plural(ignoradas, 'linha sem tombo ignorada', 'linhas sem tombo ignoradas')}` : ''}` +
      `${repetidos.size ? `, ${plural(repetidos.size, 'tombo repetido', 'tombos repetidos')}` : ''})` +
      `${anterior ? ` — substitui "${anterior.arquivo}" de ${new Date(anterior.importado_em).toLocaleString('pt-BR')}` : ''}.`
  );
  return { importacao: { ...importacao, id }, substituiu: resumoImportacao(anterior) };
}

// ---------------------------------------------------------------- conferência

/** Local da relação × local do item: igual se, sem acento/caixa/pontuação, um contém o outro ("Bancada" × "SERTI · Bancada"). */
const chaveLocal = (s) => normalizeName(s).replace(/[^a-z0-9]+/g, ' ').trim();
export function localDiferente(daRelacao, doApp) {
  const a = chaveLocal(daRelacao);
  const b = chaveLocal(doApp);
  if (!a || !b || a === b) return false;
  return !(` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `));
}

/** As outras colunas da linha (não mapeadas), para ajudar a achar o bem: "Situação: Ativo · Marca: Dell". */
function outrasColunas(original, mapeadas) {
  const o = json(original, {});
  const partes = [];
  for (const [k, v] of Object.entries(o)) if (!mapeadas.has(k) && v) partes.push(`${k}: ${v}`);
  return cortar(partes.join(' · '), 240);
}

/**
 * Compara a relação vigente com os tombos dos itens (1º campo de cada linha de Patrimônios, pela mesma
 * chave: chaveConferencia). Encontrado = o tombo está em algum item; não encontrado = só na relação;
 * sobrando = só no app. Com levantamento aberto, diz se o item do bem já foi contado nele. `levId`: o
 * levantamento a considerar (a planilha do encerramento passa o dela, já marcada como encerrada).
 */
export function conferencia({ levId = null } = {}) {
  const imp = q.vigente.get();
  const importacoes = q.historico.all().map(resumoImportacao);
  const lev = levId != null ? stmts.levById.get(levId) ?? null : openLevantamento();
  if (!imp) return { relacao: null, importacoes, resumo: null, levantamento: null, encontrados: [], naoEncontrados: [], sobrando: [] };

  const relacao = importacaoRow(imp);
  const mapeadas = new Set(Object.values(relacao.mapeamento).filter(Boolean));
  const items = stmts.allItems.all();
  /** chave → [{ it, p, rows }] (um tombo pode estar, por engano, em mais de um item) */
  const doApp = new Map();
  for (const it of items) {
    const rows = parsePatrimonios(it.patrimonios);
    for (const p of rows) {
      const k = chaveConferencia(p.tombo);
      if (!k) continue;
      if (!doApp.has(k)) doApp.set(k, []);
      doApp.get(k).push({ it, p, rows });
    }
  }
  const contados = lev ? new Set(q.contados.all(lev.id).map((r) => r.id)) : null;
  const foraCache = new Map();
  const emprestado = (it, rows, p) => {
    if (!((it.qty_emprestado ?? 0) > 0)) return null;
    if (!foraCache.has(it.id)) foraCache.set(it.id, tombosForaDoItem(it.id, rows));
    const f = foraCache.get(it.id).get(chaveTombo(p.tombo));
    return f ? { emprestimoId: f.emprestimoId, pessoa: f.pessoa } : null;
  };
  const itemInfo = (it) => ({ id: it.id, nome: it.name, local: it.location, categoria: it.category });
  // levantamento aberto: o item do bem já foi registrado nele? O bem emprestado está fora e não entra na
  // contagem (o levantamento já o considera emprestado): null, como sem levantamento.
  const contadoNoLev = (it, emp) => (contados && !emp ? contados.has(it.id) : null);

  const encontrados = [];
  const naoEncontrados = [];
  const naRelacao = new Set();
  for (const b of q.bens.all(imp.id)) {
    naRelacao.add(b.tombo_key);
    const base = {
      id: b.id,
      tombo: b.tombo,
      descricao: b.descricao,
      local: b.local,
      estado: b.estado,
      linha: b.linha,
      outros: outrasColunas(b.linha_original, mapeadas),
    };
    const achados = doApp.get(b.tombo_key);
    if (!achados) {
      naoEncontrados.push(base);
      continue;
    }
    const { it, p, rows } = achados[0];
    const emp = emprestado(it, rows, p);
    encontrados.push({
      ...base,
      item: itemInfo(it),
      tomboApp: p.tombo,
      serie: p.serie,
      obs: p.obs,
      problema: problemaPatrimonio(p.obs),
      localDiferente: localDiferente(b.local, it.location),
      emprestado: emp,
      contado: contadoNoLev(it, emp),
      tambemEm: [...new Set(achados.slice(1).map((x) => x.it.name).filter((n) => n !== it.name))],
    });
  }
  const sobrando = [];
  for (const [k, lista] of doApp) {
    if (naRelacao.has(k)) continue;
    for (const { it, p, rows } of lista) {
      const emp = emprestado(it, rows, p);
      sobrando.push({
        tombo: p.tombo,
        serie: p.serie,
        obs: p.obs,
        problema: problemaPatrimonio(p.obs),
        item: itemInfo(it),
        emprestado: emp,
        contado: contadoNoLev(it, emp),
      });
    }
  }
  sobrando.sort(
    (a, b) =>
      a.item.nome.localeCompare(b.item.nome, 'pt-BR') ||
      a.tombo.localeCompare(b.tombo, 'pt-BR', { numeric: true })
  );

  const nContados = encontrados.filter((e) => e.contado === true).length;
  const nNaoContados = encontrados.filter((e) => e.contado === false).length;
  return {
    relacao,
    importacoes,
    resumo: {
      bens: encontrados.length + naoEncontrados.length,
      encontrados: encontrados.length,
      naoEncontrados: naoEncontrados.length,
      sobrando: sobrando.length,
      localDiferente: encontrados.filter((e) => e.localDiferente).length,
      emprestados: encontrados.filter((e) => e.emprestado).length,
      comProblema: encontrados.filter((e) => e.problema).length,
    },
    levantamento: lev ? { id: lev.id, titulo: lev.titulo, contados: nContados, naoContados: nNaoContados } : null,
    encontrados,
    naoEncontrados,
    sobrando,
  };
}

/**
 * Para a planilha do levantamento `levId`: a conferência no momento (null sem relação importada). O
 * levantamento vai explícito: no encerramento ele já está com closed_at gravado (mesma transação), e
 * "Contado no levantamento" precisa continuar saindo na planilha congelada.
 */
export function conferenciaParaPlanilha(levId) {
  const c = conferencia({ levId });
  return c.relacao ? c : null;
}

// ---------------------------------------------------------------- rotas

/** Corpo cru (o arquivo), até 15 MB; acima disso, 413 em português (não o erro genérico). */
const raw = express.raw({ type: () => true, limit: ARQUIVO_MAX });
const corpoArquivo = (req, res, next) =>
  raw(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: `Arquivo grande demais (máx. ${ARQUIVO_MAX_MB} MB).`, code: 'arquivo_grande' });
    }
    return res.status(400).json({ error: 'Não consegui receber o arquivo. Tente de novo.', code: 'arquivo_invalido' });
  });

export function registrarRotasBens(api, { h, HttpError, exige, sendXlsx, conferenciaBuffer, downloadName }) {
  /** BensError → HttpError (o h() devolve { error, code } em português) */
  const traduz = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof BensError) throw new HttpError(err.status, err.message, err.extra);
      throw err;
    }
  };
  const corpo = (req) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  const abaDe = (req) => (req.query.aba ? String(req.query.aba).slice(0, 200) : null);

  api.post(
    '/patrimonio/relacao/previa',
    exige('patrimonio.importar'),
    corpoArquivo,
    h(traduz(async (req, res) => {
      res.json(await previa(corpo(req), { arquivo: nomeArquivo(req.query.arquivo), aba: abaDe(req) }));
    }))
  );

  api.post(
    '/patrimonio/relacao',
    exige('patrimonio.importar'),
    corpoArquivo,
    h(traduz(async (req, res) => {
      const origem = req.query.origem ? String(req.query.origem) : null;
      const out = await importar(
        corpo(req),
        { arquivo: nomeArquivo(req.query.arquivo), aba: abaDe(req), origem, mapeamento: req.query },
        req.user.name
      );
      res.status(201).json({ ...out, conferencia: conferencia().resumo });
    }))
  );

  // ver e baixar: qualquer perfil logado
  api.get(
    '/patrimonio/conferencia',
    h((_req, res) => res.json(conferencia()))
  );

  api.get(
    '/patrimonio/conferencia.xlsx',
    h(async (req, res) => {
      const c = conferencia();
      if (!c.relacao) throw new HttpError(404, 'Nenhuma relação de bens importada ainda.', { code: 'sem_relacao' });
      sendXlsx(res, await conferenciaBuffer(c, req.user.name), downloadName('conferencia'));
    })
  );
}
