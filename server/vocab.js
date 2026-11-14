// Vocabulários do app e da planilha. Para ajustar as listas suspensas da aba
// "Defeito e descarte" à norma do órgão, edite este arquivo e reinicie o servidor (sem rebuild).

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

/** Listas suspensas da aba "Defeito e descarte" (a preencher pelo setor de patrimônio). */
export const CLASSIFICACAO = ['Ocioso', 'Recuperável', 'Antieconômico', 'Irrecuperável'];
export const DESTINO = [
  'Conserto',
  'Garantia',
  'Redistribuir',
  'Doação/recondicionamento',
  'Destinação ambientalmente adequada',
];
export const DADOS_APAGADOS = ['Sim', 'Não', 'N/A'];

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
