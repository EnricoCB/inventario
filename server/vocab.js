// Vocabulários do app e da planilha.
// As listas suspensas da aba "Defeito e descarte" (classificação, destino, dados apagados) podem ser
// ajustadas à norma do órgão SEM mexer neste arquivo (que o git atualiza): crie DATA_DIR/vocab.json
// (modelo em server/vocab.exemplo.json). Ele vale na próxima planilha gerada, sem reiniciar.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

/** Mesma ordem de src/types.ts. */
export const CATEGORIES = [
  'Computadores',
  'Monitores',
  'Periféricos',
  'Cabos e adaptadores',
  'Ferramentas',
  'Peças e componentes',
  'Toners e suprimentos',
  'Equipamentos',
  'Outros',
];

export const UNITS = ['un', 'm', 'cx', 'pct'];

/** '' = não informado. */
export const CONSERVACAO = [
  { value: 'novo', label: 'Novo', hint: 'sem uso ou como novo' },
  { value: 'bom', label: 'Bom', hint: 'funciona, poucas marcas de uso' },
  { value: 'regular', label: 'Regular', hint: 'funciona, com desgaste visível ou falhas leves' },
  {
    value: 'ruim',
    label: 'Ruim',
    hint: 'muito desgastado ou danificado; se NÃO funciona, conte em "Com defeito"',
  },
];
export const CONSERVACAO_VALUES = ['', ...CONSERVACAO.map((c) => c.value)];
export const conservacaoLabel = (v) => CONSERVACAO.find((c) => c.value === v)?.label ?? '';

/** Listas suspensas da aba "Defeito e descarte" (a preencher pelo setor de patrimônio): padrões. */
const PADRAO_LISTAS = {
  classificacao: ['Ocioso', 'Recuperável', 'Antieconômico', 'Irrecuperável'],
  destino: ['Conserto', 'Garantia', 'Redistribuir', 'Doação/recondicionamento', 'Destinação ambientalmente adequada'],
  dadosApagados: ['Sim', 'Não', 'N/A'],
};
// `let`: o vocab.json troca os valores (os módulos que importam veem o valor novo)
export let CLASSIFICACAO = PADRAO_LISTAS.classificacao;
export let DESTINO = PADRAO_LISTAS.destino;
export let DADOS_APAGADOS = PADRAO_LISTAS.dadosApagados;

export const VOCAB_FILE = path.join(DATA_DIR, 'vocab.json');
const MAX_OPCOES = 100;
const MAX_TEXTO = 120;

/**
 * Confere o conteúdo do vocab.json. Devolve { listas, erros, avisos }: cada lista válida entra; uma
 * lista inválida fica com o padrão e gera um erro explicando o que corrigir.
 */
export function validarVocab(obj) {
  const listas = {};
  const erros = [];
  const avisos = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { listas, erros: ['o arquivo deve ser um objeto JSON: { "classificacao": [...], "destino": [...], "dadosApagados": [...] }'], avisos };
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('_')) continue; // comentários ("_leia": "...")
    if (!(k in PADRAO_LISTAS)) {
      avisos.push(`chave "${k}" ignorada (use ${Object.keys(PADRAO_LISTAS).join(', ')})`);
      continue;
    }
    if (!Array.isArray(v) || v.length === 0) {
      erros.push(`"${k}" deve ser uma lista com pelo menos uma opção, ex.: ["Opção 1", "Opção 2"]`);
      continue;
    }
    if (v.length > MAX_OPCOES) {
      erros.push(`"${k}" tem ${v.length} opções (máximo ${MAX_OPCOES})`);
      continue;
    }
    const opcoes = [];
    let problema = '';
    for (const [i, x] of v.entries()) {
      const t = typeof x === 'string' ? x.trim() : '';
      if (!t) problema = `"${k}", opção ${i + 1}: deve ser um texto não vazio`;
      else if (t.length > MAX_TEXTO) problema = `"${k}", opção ${i + 1}: texto com mais de ${MAX_TEXTO} caracteres`;
      else if (opcoes.some((o) => o.toLowerCase() === t.toLowerCase())) problema = `"${k}": a opção "${t}" está repetida`;
      if (problema) break;
      opcoes.push(t);
    }
    if (problema) erros.push(problema);
    else listas[k] = opcoes;
  }
  return { listas, erros, avisos };
}

let vocabVisto = null; // mtime do vocab.json já lido (ou 'nenhum')

/**
 * Lê DATA_DIR/vocab.json se ele mudou desde a última vez (chamado ao gerar cada planilha). Arquivo
 * inválido: erro claro no log e as listas padrão continuam valendo.
 */
export function atualizarVocabulario() {
  let st = null;
  try {
    st = fs.statSync(VOCAB_FILE);
  } catch {
    /* sem arquivo: padrões */
  }
  const marca = st ? `${st.mtimeMs}:${st.size}` : 'nenhum';
  if (marca === vocabVisto) return;
  vocabVisto = marca;
  let listas = {};
  if (st) {
    let obj;
    try {
      obj = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      console.error(`Vocabulário: ${VOCAB_FILE} não é um JSON válido (${err.message}). Usando as listas padrão.`);
      obj = null;
    }
    if (obj !== null) {
      const r = validarVocab(obj);
      for (const e of r.erros) console.error(`Vocabulário: ${VOCAB_FILE}: ${e}. Essa lista fica com o padrão.`);
      for (const a of r.avisos) console.warn(`Vocabulário: ${VOCAB_FILE}: ${a}.`);
      listas = r.listas;
      const usadas = Object.keys(listas);
      if (usadas.length) console.log(`Vocabulário personalizado de ${VOCAB_FILE}: ${usadas.join(', ')}.`);
    }
  }
  CLASSIFICACAO = listas.classificacao ?? PADRAO_LISTAS.classificacao;
  DESTINO = listas.destino ?? PADRAO_LISTAS.destino;
  DADOS_APAGADOS = listas.dadosApagados ?? PADRAO_LISTAS.dadosApagados;
}

atualizarVocabulario();

/** Rótulos dos tipos de movimentação (kind). */
export const KIND_LABEL = {
  cadastro: 'Cadastro',
  mov: 'Entrada/Saída',
  levantamento: 'Levantamento',
  zerar: 'Zerado p/ levantamento',
  estado: 'Mudança de situação',
  edicao: 'Edição',
};

/** Ordena categorias: as de CATEGORIES na ordem definida, depois as demais em ordem alfabética. */
export function compareCategory(a, b) {
  const ia = CATEGORIES.indexOf(a);
  const ib = CATEGORIES.indexOf(b);
  if (ia !== -1 || ib !== -1) {
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  }
  return a.localeCompare(b, 'pt-BR');
}
