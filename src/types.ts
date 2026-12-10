/** Perfis de acesso (a matriz de quem pode o quê fica no servidor: server/permissoes.js). */
export type Perfil = 'admin' | 'tecnico' | 'bolsista' | 'consulta' | 'balcao';

/**
 * Ações da matriz de permissões (as mesmas chaves do servidor). Ver, baixar planilhas e imprimir não
 * estão aqui: qualquer perfil pode.
 */
export type Acao =
  | 'estoque.registrar'
  | 'estoque.ajustar'
  | 'estoque.situacao'
  | 'estoque.foto'
  | 'estoque.localObs'
  | 'estoque.cadastro'
  | 'estoque.lote'
  | 'desfazer'
  | 'levantamento.gerenciar'
  | 'emprestimo.criar'
  | 'emprestimo.devolver'
  | 'emprestimo.renovar'
  | 'emprestimo.anotar'
  | 'emprestimo.responsavel'
  | 'emprestimo.cancelar'
  | 'emprestimo.confirmarPendencia'
  | 'emprestimo.liberarPendencia'
  | 'emprestimo.regras'
  | 'kits.gerenciar'
  | 'pessoas.juntar'
  | 'patrimonio.importar'
  | 'backup.ver'
  | 'backup.fazer'
  | 'membros.gerenciar'
  | 'ad.configurar'
  | 'setor.renomear';

export interface User {
  id: number;
  name: string;
  role: Perfil;
  /** nome do perfil ("Bolsista/estagiário") */
  perfil: string;
  /** ações que este usuário pode fazer */
  permissoes: Acao[];
  /** das que não pode: o motivo pronto ("Seu perfil (Bolsista/estagiário) não pode …") */
  bloqueios: Partial<Record<Acao, string>>;
}

/** Perfil com a explicação curta (Membros da equipe). */
export interface PerfilInfo {
  id: Perfil;
  label: string;
  descricao: string;
}

/** Senha mínima para novas senhas (a mesma regra do servidor). */
export const MIN_PASSWORD = 6;

export interface Member {
  id: number;
  name: string;
  createdAt: number;
  /** quem criou a conta ('' = primeiro acesso ou conta antiga) */
  criadoPor?: string;
  /** última redefinição de senha feita por outra pessoa */
  senhaRedefinidaPor?: string;
  senhaRedefinidaEm?: number | null;
  role: Perfil;
  /** false = acesso desativado (não entra; o nome continua no histórico) */
  ativo: boolean;
  desativadoPor?: string;
  desativadoEm?: number | null;
}

/** "Sua senha foi redefinida por X em dd/mm" — vem no login seguinte à redefinição. */
export interface AvisoSenha {
  por: string;
  em: number;
}

export type Unit = 'un' | 'm' | 'cx' | 'pct';
export type Conservacao = '' | 'novo' | 'bom' | 'regular' | 'ruim';

export interface Item {
  id: number;
  name: string;
  category: string;
  /** em condições de uso (é o que +/−, popover e isLow usam) */
  qty: number;
  qtyDefeito: number;
  qtyDescarte: number;
  min: number | null;
  unit: string;
  note: string;
  conservacao: Conservacao;
  /** local principal, texto livre */
  location: string;
  /** linhas "TOMBO | SN série | obs" separadas por \n */
  patrimonios: string;
  /** "precisa de reposição/substituição" marcado à mão */
  reporFlag: boolean;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  /** carimbo da foto atual (null = sem foto) */
  fotoTs: number | null;
  /** unidades fora, com alguém (empréstimos em aberto); já saíram de "em uso" */
  qtyEmprestado: number;
}

export type MovementKind =
  | 'cadastro' | 'mov' | 'levantamento' | 'zerar' | 'estado' | 'edicao'
  | 'emprestimo' | 'devolucao' | 'perda';

export interface Movement {
  id: number;
  itemId: number;
  kind: MovementKind;
  /** variação de "em uso" */
  delta: number;
  dDefeito: number;
  dDescarte: number;
  /** só no 'zerar': unidades que estavam emprestadas na abertura do levantamento (retrato, não variação) */
  dEmprestado?: number;
  /** onde o material foi encontrado/registrado */
  location: string;
  /** levantamento aberto no momento do movimento (qualquer kind); fora de levantamento é null */
  levId: number | null;
  note: string;
  who: string;
  ts: number;
  /** nome do item (join no servidor) */
  item: string;
  category: string;
  unit: string;
}

export interface Unidades {
  uso: number;
  defeito: number;
  descarte: number;
  /** emprestado (fora, com alguém) — só nas posições do estoque; resumos antigos não têm */
  emprestado?: number;
  /** uso + defeito + descarte + emprestado */
  total: number;
}

export interface Grupo extends Unidades {
  tipos: number;
  registros: number;
}

export interface Andamento {
  /** nº de movimentos kind 'levantamento' */
  registros: number;
  /** itens distintos registrados */
  tipos: number;
  unidades: Unidades;
  /** posição atual por categoria (itens com total > 0); `registros` = registros do levantamento na categoria */
  porCategoria: (Grupo & { categoria: string })[];
  porLocal: (Grupo & { local: string })[];
  porPessoa: (Grupo & { who: string })[];
  /** nº de itens zerados ao iniciar */
  zerados: number;
  /** zerados que seguem sem nada aqui (em uso + defeito + descarte = 0; o emprestado não conta) */
  aindaNaoEncontrados: number;
  /** posição atual dos itens com total > 0 */
  estoque: Unidades & { tipos: number };
  /** 20 registros mais recentes (kind 'levantamento') */
  ultimos: Movement[];
}

export interface Resumo {
  tipos: number;
  unidades: Unidades;
  porCategoria: (Unidades & { categoria: string; tipos: number })[];
  porLocal: (Unidades & { local: string; tipos: number })[];
  porPessoa: (Grupo & { who: string })[];
  registros: number;
  tiposRegistrados: number;
  zerados: number;
  /** antes = total na abertura (incl. emprestado); emprestadoAntes = quanto disso estava emprestado */
  naoEncontrados: { id: number; name: string; category: string; antes: number; emprestadoAntes?: number }[];
}

export interface Lev {
  id: number;
  titulo: string;
  startedAt: number;
  startedBy: string;
  closedAt: number | null;
  closedBy: string | null;
  aberto: boolean;
  resumo: Resumo | null;
  temArquivo: boolean;
}

export interface LevAtual {
  levantamento: Lev | null;
  andamento: Andamento | null;
}

// ---------- vocabulários (mesma ordem de server/vocab.js) ----------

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
] as const;

/** Categorias em que o campo Patrimônios aparece aberto por padrão. */
export const PATRIMONIO_CATEGORIES: readonly string[] = ['Computadores', 'Monitores', 'Equipamentos'];

export const UNITS = ['un', 'm', 'cx', 'pct'] as const;

export const CONSERVACAO: { value: Exclude<Conservacao, ''>; label: string; hint: string }[] = [
  { value: 'novo', label: 'Novo', hint: 'sem uso ou como novo' },
  { value: 'bom', label: 'Bom', hint: 'funciona, poucas marcas de uso' },
  { value: 'regular', label: 'Regular', hint: 'funciona, com desgaste visível ou falhas leves' },
  { value: 'ruim', label: 'Ruim', hint: 'muito desgastado ou danificado; se NÃO funciona, conte em "Com defeito"' },
];

export const conservacaoLabel = (v: string): string => CONSERVACAO.find((c) => c.value === v)?.label ?? '';

/** Sugestões para autocompletar e padronizar nomes (cada uma traz a categoria). */
const CATALOGO_POR_CATEGORIA: Record<string, string[]> = {
  Computadores: ['Desktop', 'Notebook', 'All-in-one', 'Mini PC'],
  Monitores: ['Monitor 19"', 'Monitor 21,5"', 'Monitor 24"', 'Monitor 27"'],
  Periféricos: [
    'Mouse USB',
    'Mouse sem fio',
    'Teclado USB ABNT2',
    'Teclado sem fio',
    'Kit teclado e mouse sem fio',
    'Headset',
    'Webcam',
    'Caixa de som',
    'Leitor de código de barras',
    'Hub USB',
  ],
  'Cabos e adaptadores': [
    'Cabo HDMI',
    'Cabo VGA',
    'Cabo DisplayPort',
    'Cabo DVI',
    'Cabo de rede (patch cord)',
    'Cabo de força tripolar',
    'Cabo USB impressora (A-B)',
    'Cabo USB-C',
    'Extensão USB',
    'Adaptador HDMI → VGA',
    'Adaptador DisplayPort → HDMI',
    'Adaptador USB-C → HDMI',
    'Adaptador de rede USB (USB → RJ45)',
    'Adaptador de tomada',
    'Filtro de linha',
    'Conector RJ45',
    'Capa para conector RJ45',
  ],
  Ferramentas: [
    'Alicate de crimpagem',
    'Testador de cabo de rede',
    'Kit de chaves de precisão',
    'Chave Phillips',
    'Chave de fenda',
    'Alicate de corte',
    'Multímetro',
    'Ferro de solda',
    'Pulseira antiestática',
    'Ferramenta punch down',
    'Soprador / ar comprimido',
    'Lanterna',
  ],
  'Peças e componentes': [
    'Memória RAM DDR4',
    'Memória RAM DDR3',
    'SSD SATA',
    'SSD NVMe',
    'HD',
    'Fonte ATX',
    'Cooler',
    'Pasta térmica',
    'Bateria CMOS (CR2032)',
    'Placa de rede',
    'Placa de vídeo',
  ],
  'Toners e suprimentos': ['Toner', 'Cartucho de tinta', 'Papel A4 (resma)', 'Etiquetas adesivas'],
  Equipamentos: [
    'Switch',
    'Roteador',
    'Access point',
    'Nobreak',
    'Estabilizador',
    'Impressora',
    'Scanner',
    'Projetor',
    'Telefone IP',
  ],
};

export interface CatalogoEntry {
  name: string;
  category: string;
}

export const CATALOGO: CatalogoEntry[] = Object.entries(CATALOGO_POR_CATEGORIA).flatMap(([category, names]) =>
  names.map((name) => ({ name, category }))
);

/** Rótulos dos tipos de movimentação. 'mov' vira Entrada/Saída pelo sinal (ver kindLabel). */
export const KIND_LABEL: Record<MovementKind, string> = {
  cadastro: 'Cadastro',
  mov: 'Entrada/Saída',
  levantamento: 'Levantamento',
  zerar: 'Zerado p/ levantamento',
  estado: 'Mudança de situação',
  edicao: 'Edição',
  emprestimo: 'Empréstimo',
  devolucao: 'Devolução',
  perda: 'Perda',
};

/** Soma dos três baldes de um movimento (um registro fora do levantamento pode ter só defeito). */
export const moveSum = (m: Pick<Movement, 'delta'> & Partial<Pick<Movement, 'dDefeito' | 'dDescarte'>>): number =>
  m.delta + (m.dDefeito ?? 0) + (m.dDescarte ?? 0);

export function kindLabel(m: Pick<Movement, 'kind' | 'delta'> & Partial<Pick<Movement, 'dDefeito' | 'dDescarte'>>): string {
  if (m.kind === 'mov' || !m.kind) {
    const sum = moveSum(m);
    return sum > 0 ? 'Entrada' : sum < 0 ? 'Saída' : 'Ajuste';
  }
  return KIND_LABEL[m.kind] ?? m.kind;
}

// ---------- helpers ----------

/** Tudo que a SERTI tem do item: em uso + defeito + descarte + emprestado (fora, mas é nosso). */
export const total = (it: Pick<Item, 'qty' | 'qtyDefeito' | 'qtyDescarte'> & Partial<Pick<Item, 'qtyEmprestado'>>): number =>
  (it.qty ?? 0) + (it.qtyDefeito ?? 0) + (it.qtyDescarte ?? 0) + (it.qtyEmprestado ?? 0);

/** O que está fisicamente na SERTI: em uso + defeito + descarte (sem o emprestado). */
export const fisico = (it: Pick<Item, 'qty' | 'qtyDefeito' | 'qtyDescarte'>): number =>
  (it.qty ?? 0) + (it.qtyDefeito ?? 0) + (it.qtyDescarte ?? 0);

/** Abaixo do estoque mínimo (só "em condições de uso" conta). */
export const isLow = (it: Item): boolean => it.min != null && it.qty < it.min;

/** Em falta OU marcado à mão para reposição/substituição. */
export const needsRepor = (it: Item): boolean => isLow(it) || !!it.reporFlag;

export const hasDefect = (it: Item): boolean => (it.qtyDefeito ?? 0) > 0;

export const toDiscard = (it: Item): boolean => (it.qtyDescarte ?? 0) > 0;

/** Minúsculas, sem acentos, espaços colapsados, trim — MESMO algoritmo de server/normalize.js. */
export function normalizeName(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Patrimonio {
  tombo: string;
  serie: string;
  obs: string;
}

/** Linhas não vazias, já aparadas. */
export function patrimonioLines(text: string): string[] {
  return String(text ?? '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Chave de comparação de uma linha de patrimônio (mesma de server/normalize.js). */
const patLineKey = (line: string) =>
  line
    .split('|')
    .map((p) => p.trim().replace(/\s+/g, ' ').toLowerCase())
    .join('|');

/**
 * Junta três versões do texto de patrimônios (linha a linha): `base` = de onde a pessoa partiu,
 * `mine` = o que ela editou, `theirs` = o que está no servidor agora. Mantém as edições dela e as
 * linhas que outra pessoa anexou nesse meio tempo; uma linha apagada por qualquer um dos lados sai.
 */
export function mergePatrimonios3(base: string, mine: string, theirs: string): string {
  const baseKeys = new Set(patrimonioLines(base).map(patLineKey));
  const theirLines = patrimonioLines(theirs);
  const theirKeys = new Set(theirLines.map(patLineKey));
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (line: string) => {
    const k = patLineKey(line);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(line);
  };
  // minhas linhas, menos as que eu não mexi e a outra pessoa apagou
  for (const line of patrimonioLines(mine)) {
    const k = patLineKey(line);
    if (baseKeys.has(k) && !theirKeys.has(k)) continue;
    push(line);
  }
  // linhas novas do outro lado (que não estavam na base)
  for (const line of theirLines) if (!baseKeys.has(patLineKey(line))) push(line);
  return out.join('\n');
}

/** "TOMBO | SN série | observação" por linha → [{tombo, serie, obs}] (tolerante). */
export function parsePatrimonios(text: string): Patrimonio[] {
  return patrimonioLines(text).map((line) => {
    const p = line.split('|').map((s) => s.trim());
    return { tombo: p[0] || '', serie: p[1] || '', obs: p.slice(2).join(' | ') };
  });
}

/** Chave de comparação de tombo; '' quando não é um tombo de verdade (ex.: "s/plaqueta"). */
export function tomboKey(tombo: string): string {
  const k = normalizeName(tombo).replace(/\s+/g, '');
  return /\d/.test(k) ? k : '';
}

// ---------- tombos nos empréstimos (MESMO algoritmo de server/normalize.js) ----------

/** Tombos de uma linha de empréstimo ("5110, 5111", com ; ou um por linha) → ['5110', '5111']. */
export function listaTombos(s: string | null | undefined): string[] {
  return String(s ?? '')
    .split(/[,;\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Chave para comparar tombo / nº de série: sem acento, caixa e espaços, e sem o "SN" da frente. */
export function chaveTombo(t: string): string {
  return normalizeName(t).replace(/^sn[\s:.#-]*/, '').replace(/\s+/g, '');
}

/** Como o bem aparece (chip, termo): o tombo, se tiver número; senão o nº de série. '' = sem identificação. */
export function rotuloPatrimonio(p: Patrimonio): string {
  if (tomboKey(p.tombo)) return p.tombo;
  return p.serie || '';
}

/** A linha de patrimônio cujo tombo (de verdade) ou nº de série é exatamente `codigo`; null se nenhuma. */
export function acharPatrimonio(rows: Patrimonio[], codigo: string): Patrimonio | null {
  const k = chaveTombo(codigo);
  if (!k) return null;
  return rows.find((p) => (tomboKey(p.tombo) && chaveTombo(p.tombo) === k) || (p.serie && chaveTombo(p.serie) === k)) ?? null;
}

/** Observação do patrimônio que indica problema: 'perdido' (extraviado, furtado…) ou 'defeito'. */
export function problemaPatrimonio(obs: string): 'perdido' | 'defeito' | null {
  const o = normalizeName(obs);
  if (!o) return null;
  if (/perdid|extraviad|furtad|roubad|nao devolvid/.test(o)) return 'perdido';
  if (/defeit|nao liga|quebrad|trincad|queimad|sem imagem|nao da imagem|nao funciona|estufad|mau contato|danificad|nao carrega/.test(o)) {
    return 'defeito';
  }
  return null;
}

/** Chave do bem: a da linha de patrimônio que o texto identifica (tombo ou nº de série), senão a do texto. */
export function chaveDoBem(rows: Patrimonio[], t: string): string {
  const p = acharPatrimonio(rows, t);
  return chaveTombo(p ? rotuloPatrimonio(p) || t : t);
}

/** Bens do item com identificação (tombo ou nº de série), sem repetir: { rotulo, p }[]. */
export function bensDoItem(it: Pick<Item, 'patrimonios'>): { rotulo: string; p: Patrimonio }[] {
  const out: { rotulo: string; p: Patrimonio }[] = [];
  const vistos = new Set<string>();
  for (const p of parsePatrimonios(it.patrimonios)) {
    const rotulo = rotuloPatrimonio(p);
    const k = chaveTombo(rotulo);
    if (!rotulo || !k || vistos.has(k)) continue;
    vistos.add(k);
    out.push({ rotulo, p });
  }
  return out;
}

/**
 * Avisos de tombos por item (mesma regra da planilha):
 *  "3 tombos para 4 un" · "tombo 4521 repetido" · "tombo 4521 repetido em Monitor 24"".
 */
export function tomboWarnings(items: Item[]): Map<number, string[]> {
  const owners = new Map<string, { id: number; name: string }[]>();
  const parsed = new Map<number, Patrimonio[]>();
  for (const it of items) {
    const rows = parsePatrimonios(it.patrimonios);
    parsed.set(it.id, rows);
    for (const r of rows) {
      const k = tomboKey(r.tombo);
      if (!k) continue;
      const list = owners.get(k) ?? [];
      list.push({ id: it.id, name: it.name });
      owners.set(k, list);
    }
  }
  const out = new Map<number, string[]>();
  for (const it of items) {
    const rows = parsed.get(it.id) ?? [];
    const warns: string[] = [];
    const t = total(it);
    // o bem perdido continua na lista (o patrimônio precisa do tombo), mas já não conta no total
    const presentes = rows.filter((r) => problemaPatrimonio(r.obs) !== 'perdido').length;
    if (rows.length > 0 && presentes !== t) {
      warns.push(`${presentes} ${presentes === 1 ? 'tombo' : 'tombos'} para ${t} ${it.unit || 'un'}`);
    }
    const done = new Set<string>();
    for (const r of rows) {
      const k = tomboKey(r.tombo);
      if (!k || done.has(k)) continue;
      done.add(k);
      const list = owners.get(k) ?? [];
      const mine = list.filter((o) => o.id === it.id).length;
      const others = [...new Set(list.filter((o) => o.id !== it.id).map((o) => o.name))];
      if (mine > 1) warns.push(`tombo ${r.tombo} repetido`);
      if (others.length) warns.push(`tombo ${r.tombo} repetido em ${others.join(', ')}`);
    }
    out.set(it.id, warns);
  }
  return out;
}

/** CATEGORIES na ordem definida, depois as demais categorias do banco (nenhum item fica órfão). */
export function categoryOptions(items: Pick<Item, 'category'>[]): string[] {
  const base: string[] = [...CATEGORIES];
  const extra = [...new Set(items.map((i) => i.category).filter((c) => c && !base.includes(c)))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR')
  );
  return [...base, ...extra];
}

/** Locais já usados (itens e registros), em ordem alfabética. */
/** Locais para sugerir: os dos itens e os já usados em registros (extras, vindos de GET /locais). */
export function locationOptions(items: Pick<Item, 'location'>[], extras: string[] = []): string[] {
  const seen = new Map<string, string>();
  for (const l of [...items.map((i) => i.location), ...extras]) {
    const v = (l || '').trim();
    if (v && !seen.has(normalizeName(v))) seen.set(normalizeName(v), v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Procura um item pelo nome normalizado (o mesmo critério do 409 'duplicado'). */
export function findByName(items: Item[], name: string): Item | undefined {
  const key = normalizeName(name);
  if (!key) return undefined;
  return items.find((it) => normalizeName(it.name) === key);
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Título padrão: "Levantamento de materiais — nov/2026". */
export const defaultLevTitulo = (d = new Date()): string =>
  `Levantamento de materiais — ${MESES[d.getMonth()]}/${d.getFullYear()}`;

/** Ordem das categorias: CATEGORIES primeiro, depois as demais em ordem alfabética (igual ao servidor). */
export function compareCategory(a: string, b: string): number {
  const base = CATEGORIES as readonly string[];
  const ia = base.indexOf(a);
  const ib = base.indexOf(b);
  if (ia !== -1 || ib !== -1) {
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  }
  return a.localeCompare(b, 'pt-BR');
}

// ---------- empréstimos ----------

export type TipoPessoa = 'estudante' | 'professor' | 'funcionario' | 'outro';
export const TIPO_PESSOA: { value: TipoPessoa; label: string; plural: string }[] = [
  { value: 'estudante', label: 'Estudante', plural: 'Estudantes' },
  { value: 'professor', label: 'Professor(a)', plural: 'Professores' },
  { value: 'funcionario', label: 'Funcionário(a)', plural: 'Funcionários' },
  { value: 'outro', label: 'Outro', plural: 'Outros' },
];
export const tipoPessoaLabel = (t: string) => TIPO_PESSOA.find((x) => x.value === t)?.label ?? 'Outro';

export interface Pessoa {
  /** id local (null = veio do AD e ainda não foi usada aqui) */
  id: number | null;
  login: string;
  nome: string;
  email: string;
  tipo: TipoPessoa;
  setor: string;
  matricula: string;
  telefone: string;
  cargo?: string;
  fonte: 'ad' | 'manual';
  /** só na busca: o que a pessoa já cadastrada tem pendente (selo "1 atrasado"); null = ainda não usada aqui */
  pendencias?: PendenciasContagem | null;
}

/** Contagem por pessoa: empréstimos atrasados, em aberto no prazo e com perda/defeito nos últimos 12 meses. */
export interface PendenciasContagem {
  atrasados: number;
  abertos: number;
  ocorrencias: number;
}

/** Empréstimo em aberto da pessoa, só com o que ainda está com ela. */
export interface PendEmprestimo {
  id: number;
  saiuEm: number;
  prazo: number;
  estado: EstadoEmprestimo;
  diasAtraso: number;
  diasRestantes: number;
  itens: { itemId: number; item: string; unidade: string; qtd: number; tombos: string }[];
}

/** Perda ou defeito numa devolução (últimos 12 meses). */
export interface Ocorrencia {
  emprestimoId: number;
  itemId: number;
  item: string;
  unidade: string;
  tombos: string;
  tipo: 'perda' | 'defeito';
  qtd: number;
  /** quando voltou (ou deveria ter voltado) */
  em: number;
}

export type ModoPendencia = 'avisar' | 'bloquear';

/** Cadastro que pode ser a mesma pessoa (cadastro à mão em digitação ou "Juntar com…"). */
export interface PessoaParecida extends Pessoa {
  id: number;
  /** "mesma matrícula", "mesmo nome"… */
  motivo: string;
  /** o servidor usaria este cadastro sozinho ao salvar */
  automatica?: boolean;
  /** empréstimos (sem os cancelados) */
  total: number;
}

/** GET /pessoas/:id/historico */
export interface HistoricoPessoa {
  pessoa: Pessoa & { id: number; atualizadoEm: number };
  resumo: {
    total: number;
    emAberto: number;
    atrasados: number;
    /** atrasados agora + devolvidos depois do prazo */
    atrasos: number;
    /** unidades perdidas / devolvidas com defeito (todo o histórico) */
    perdas: number;
    defeitos: number;
    ultimoEm: number | null;
  };
  pendencias: { atrasados: PendEmprestimo[]; abertos: PendEmprestimo[]; ocorrencias: Ocorrencia[] };
  /** mais novos primeiro (com os cancelados) */
  emprestimos: Emprestimo[];
  /** professores responsáveis dos últimos empréstimos (estudante) */
  responsaveis: (Responsavel & { vezes: number; ultimoEm: number })[];
  possiveisDuplicados: PessoaParecida[];
  regra: { modo: ModoPendencia; podeLiberar: boolean };
}

/** 409 'pessoa_com_pendencia' (ou 403 'pendencia_bloqueada') do POST /emprestimos */
export interface PendenciaRecusa {
  pessoa: Pessoa & { id: number };
  atrasados: PendEmprestimo[];
  modo: ModoPendencia;
  podeLiberar: boolean;
}

export interface RegrasEmprestimo {
  modo: ModoPendencia;
  alteradoPor: string;
  alteradoEm: number | null;
}

export type EstadoEmprestimo = 'em_dia' | 'vence_hoje' | 'atrasado' | 'devolvido' | 'devolvido_ocorrencia' | 'cancelado';
export const ESTADO_EMPRESTIMO: Record<EstadoEmprestimo, { label: string; tone: string }> = {
  em_dia: { label: 'Em dia', tone: 'ok' },
  vence_hoje: { label: 'Vence hoje', tone: 'warn' },
  atrasado: { label: 'Atrasado', tone: 'late' },
  devolvido: { label: 'Devolvido', tone: 'done' },
  devolvido_ocorrencia: { label: 'Devolvido c/ ocorrência', tone: 'issue' },
  cancelado: { label: 'Cancelado', tone: 'muted' },
};

export interface EmprestimoLinha {
  id: number;
  itemId: number;
  item: string;
  categoria: string;
  unidade: string;
  fotoTs: number | null;
  qtd: number;
  tombos: string;
  /** tombos que já voltaram (bons, com defeito ou perdidos) — "5110, 5111" */
  tombosDevolvidos: string;
  /** tombos que ainda estão com a pessoa */
  tombosFora: string[];
  /** dos devolvidos, os que voltaram com defeito / os perdidos (quando se sabe qual) */
  tombosDefeito?: string;
  tombosPerdidos?: string;
  ok: number;
  defeito: number;
  perdido: number;
  pendente: number;
}

export interface EmprestimoEvento {
  id: number;
  tipo: 'saida' | 'devolucao' | 'renovacao' | 'cancelamento' | 'nota' | 'cobranca' | 'responsavel' | 'pendencia' | 'pessoa';
  detalhe: string;
  who: string;
  ts: number;
}

export interface Responsavel {
  id: number | null;
  nome: string;
  email: string;
  setor: string;
  login: string;
  /** professor(a) ou servidor(a) (o "funcionário" do AD) */
  tipo: 'professor' | 'funcionario';
}

/** "Professor(a) responsável" / "Servidor(a) responsável" */
export const respLabel = (r: Pick<Responsavel, 'tipo'> | null | undefined) =>
  r?.tipo === 'funcionario' ? 'Servidor(a) responsável' : 'Professor(a) responsável';

export interface Emprestimo {
  id: number;
  pessoa: Omit<Pessoa, 'fonte' | 'cargo'> & { id: number };
  /** professor(a) ou servidor(a) responsável (opcional, só quando quem leva é estudante) */
  responsavel: Responsavel | null;
  finalidade: string;
  /** kit(s) de onde saiu ("Notebook completo"); '' = montado item a item */
  kitNome: string;
  /** ids dos kits usados (a etiqueta KIT-n acha o empréstimo mesmo com o kit renomeado); [] nos antigos */
  kitIds: number[];
  saiuEm: number;
  prazo: number;
  criadoPor: string;
  fechadoEm: number | null;
  cancelado: boolean;
  renovacoes: number;
  estado: EstadoEmprestimo;
  ativo: boolean;
  parcial: boolean;
  diasAtraso: number;
  diasRestantes: number;
  pendente: number;
  itens: EmprestimoLinha[];
  eventos?: EmprestimoEvento[];
}

/** Kit de empréstimo: itens que saem juntos (GET /kits). item = nome de agora (null: o item não existe mais). */
export interface KitItem {
  itemId: number;
  qtd: number;
  item: string | null;
  unidade: string;
}
export interface Kit {
  id: number;
  nome: string;
  descricao: string;
  itens: KitItem[];
  criadoPor: string;
  criadoEm: number;
  atualizadoPor: string;
  atualizadoEm: number;
  ativo: boolean;
}
/** limites do servidor (server/kits.js) */
export const KIT_NOME_MAX = 60;
export const KIT_DESCRICAO_MAX = 200;

/** "1 Notebook Lenovo ThinkPad E14 · 1 Mouse USB · 1 Headset" (nome atual do item, se ainda existe) */
export function resumoKit(k: Pick<Kit, 'itens'>, items?: Pick<Item, 'id' | 'name'>[]): string {
  return k.itens
    .map((x) => `${x.qtd} ${items?.find((i) => i.id === x.itemId)?.name ?? x.item ?? `item nº ${x.itemId} (não existe mais)`}`)
    .join(' · ');
}

/** GET /movements/resumo — números de Relatórios no período (calculados no servidor). */
export interface MovResumo {
  entradas: number;
  nEntradas: number;
  saidas: number;
  nSaidas: number;
  /** saídas por categoria, maior primeiro */
  porCategoria: { nome: string; qtd: number }[];
  /** até 6 itens com mais entradas + saídas do dia a dia */
  maisMovimentados: { id: number; nome: string; entradas: number; saidas: number }[];
  /** linhas da lista (os 'zerar' de um levantamento contam como uma) */
  registros: number;
  /** 'zerar' de cada levantamento no período: quantos itens e a soma */
  zerados: { levId: number | null; itens: number; soma: number }[];
}

/** GET /backup/status */
export interface BackupStatus {
  ultimo: { em: number; arquivo: string; tamanho: number; ms: number; motivo: string } | null;
  erro: { em: number; mensagem: string } | null;
  /** cópia para BACKUP_DIR (null se não configurada) */
  extra: { pasta: string; em?: number; ok?: boolean; erro?: string; fotos?: number; planilhas?: number } | null;
  /** DATA_DIR/backups no servidor */
  pasta: string;
  dataDir: string;
  proximo: number | null;
  emAndamento: boolean;
  arquivos: { nome: string; tamanho: number; tipo: 'diario' | 'mensal' }[];
  diarios: number;
  mensais: number;
  /** texto pronto para a tela quando algo precisa de atenção (falhou, atrasado); senão null */
  aviso: string | null;
}

export interface AdConfig {
  url: string;
  baseDn: string;
  bindDn: string;
  temSenha: boolean;
  estudantes: string;
  professores: string;
  attrMatricula: string;
  attrSetor: string;
  ignorarCertificado: boolean;
  /** campos que a tela não muda (variável de ambiente ou travados pela senha do ambiente) */
  doAmbiente: string[];
  /** url/bindDn travados porque a senha vem de AD_BIND_PASSWORD */
  travadoPelaSenha: string[];
  alteradoPor: string;
  alteradoEm: number | null;
  /** só na resposta do salvar: a senha guardada foi apagada (servidor ou conta mudou) */
  senhaApagada?: boolean;
  /** as buscas estão pulando o AD agora (sem resposta há pouco ou senha recusada): o motivo; senão null */
  suspenso?: string | null;
}

/** "Atrasado há 3 dias" · "Vence hoje" · "Vence amanhã" · "Vence em 5 dias" · "Devolvido em 12/12" */
export function prazoTexto(e: Pick<Emprestimo, 'estado' | 'diasAtraso' | 'diasRestantes' | 'fechadoEm' | 'prazo'>): string {
  switch (e.estado) {
    case 'atrasado':
      return `Atrasado há ${e.diasAtraso} ${e.diasAtraso === 1 ? 'dia' : 'dias'}`;
    case 'vence_hoje':
      return 'Vence hoje';
    case 'em_dia':
      return e.diasRestantes === 1 ? 'Vence amanhã' : `Vence em ${e.diasRestantes} dias`;
    case 'cancelado':
      return 'Cancelado';
    default:
      return e.fechadoEm ? `Devolvido em ${new Date(e.fechadoEm).toLocaleDateString('pt-BR')}` : 'Devolvido';
  }
}

export const iniciais = (nome: string) =>
  nome
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-ZÁÉÍÓÚ]/.test(w))
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

// ---------- relação de bens (SUAP ou planilha) e conferência patrimonial ----------

export type OrigemRelacao = 'suap' | 'planilha';
export type CampoRelacao = 'tombo' | 'descricao' | 'local' | 'estado';
/** índice da coluna do arquivo para cada campo (null = não usar) */
export type MapeamentoRelacao = Record<CampoRelacao, number | null>;

/** números de uma coluna do arquivo (para avisar linhas sem tombo e tombos repetidos antes de importar) */
export interface ColunaRelacao {
  indice: number;
  preenchidas: number;
  /** linhas com cara de tombo (têm algum dígito) */
  tombos: number;
  /** linhas cujo tombo já apareceu antes no arquivo */
  repetidas: number;
  exemplosRepetidos: string[];
}

export interface ImportacaoResumo {
  id: number;
  arquivo: string;
  origem: OrigemRelacao;
  bens: number;
  importadoPor: string;
  importadoEm: number;
}

/** POST /patrimonio/relacao/previa — nada é gravado */
export interface PreviaRelacao {
  arquivo: string;
  formato: 'xlsx' | 'csv';
  codificacao: string | null;
  separador: string | null;
  abas: string[];
  aba: string | null;
  linhaCabecalho: number;
  cabecalhos: string[];
  mapeamento: MapeamentoRelacao;
  origem: OrigemRelacao;
  totalLinhas: number;
  amostra: string[][];
  colunas: ColunaRelacao[];
  relacaoAtual: ImportacaoResumo | null;
}

export interface RelacaoBens {
  id: number;
  arquivo: string;
  origem: OrigemRelacao;
  formato: string;
  aba: string;
  bens: number;
  linhasArquivo: number;
  ignoradas: number;
  repetidos: { total: number; linhas: number; lista: { tombo: string; linhas: number[] }[] };
  /** nome da coluna usada em cada campo */
  mapeamento: Record<CampoRelacao, string | null>;
  importadoPor: string;
  importadoEm: number;
}

export interface BemRelacao {
  id: number;
  tombo: string;
  descricao: string;
  local: string;
  estado: string;
  /** linha no arquivo */
  linha: number;
  /** as colunas não mapeadas ("Situação: Em uso · Valor: 899,00") */
  outros: string;
}

export interface BemItemApp {
  id: number;
  nome: string;
  local: string;
  categoria: string;
}

export interface BemEmprestado {
  emprestimoId: number;
  pessoa: string;
}

export interface BemEncontrado extends BemRelacao {
  item: BemItemApp;
  tomboApp: string;
  serie: string;
  obs: string;
  problema: 'perdido' | 'defeito' | null;
  localDiferente: boolean;
  emprestado: BemEmprestado | null;
  /** com levantamento aberto: o item já foi registrado nele; null = nenhum levantamento aberto ou bem emprestado (fora da contagem) */
  contado: boolean | null;
  /** outros itens com o mesmo tombo (cadastro repetido) */
  tambemEm: string[];
}

export interface BemSobrando {
  tombo: string;
  serie: string;
  obs: string;
  problema: 'perdido' | 'defeito' | null;
  item: BemItemApp;
  emprestado: BemEmprestado | null;
  contado: boolean | null;
}

export interface ResumoConferencia {
  bens: number;
  encontrados: number;
  naoEncontrados: number;
  sobrando: number;
  localDiferente: number;
  emprestados: number;
  comProblema: number;
}

/** GET /patrimonio/conferencia */
export interface Conferencia {
  relacao: RelacaoBens | null;
  /** importações (a vigente primeiro), só os dados do arquivo */
  importacoes: ImportacaoResumo[];
  resumo: ResumoConferencia | null;
  levantamento: { id: number; titulo: string; contados: number; naoContados: number } | null;
  encontrados: BemEncontrado[];
  naoEncontrados: BemRelacao[];
  sobrando: BemSobrando[];
}
