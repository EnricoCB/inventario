import type { AdConfig, AvisoSenha, BackupStatus, Conferencia, Conservacao, Emprestimo, ImportacaoResumo, MapeamentoRelacao, OrigemRelacao, PreviaRelacao, RelacaoBens, ResumoConferencia, HistoricoPessoa, Item, Kit, Lev, LevAtual, Andamento, Member, ModoPendencia, Movement, MovementKind, MovResumo, Perfil, PerfilInfo, Pessoa, PessoaParecida, RegrasEmprestimo, TipoPessoa, User } from './types';

export class ApiError extends Error {
  status: number;
  /** código de erro do servidor (ex.: 'duplicado', 'senha_curta', 'ja_aberto') */
  code?: string;
  /** corpo completo da resposta de erro (ex.: { item } no 409 'duplicado') */
  data: Record<string, unknown> | null;
  constructor(status: number, message: string, data: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.data = data;
    this.code = data && typeof data.code === 'string' ? data.code : undefined;
  }
}

// ---- requisições em andamento: a barrinha de progresso no topo da tela ouve isto ----
let emAndamento = 0;
const ouvintes = new Set<(n: number) => void>();
export function ouvirCarregando(fn: (n: number) => void) {
  ouvintes.add(fn);
  return () => void ouvintes.delete(fn);
}
const avisar = (d: number) => {
  emAndamento = Math.max(0, emAndamento + d);
  ouvintes.forEach((fn) => fn(emAndamento));
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  avisar(1);
  let res!: Response;
  try {
    res = await fetch(`/api${path}`, {
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      ...options,
    });
  } finally {
    avisar(-1);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* respostas sem corpo */
  }
  if (!res.ok) {
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const msg = obj && 'error' in obj ? String(obj.error) : `Erro ${res.status}`;
    throw new ApiError(res.status, msg, obj);
  }
  return body as T;
}

const post = <T>(path: string, data?: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(data ?? {}) });
const patch = <T>(path: string, data: unknown) =>
  request<T>(path, { method: 'PATCH', body: JSON.stringify(data) });
const put = <T>(path: string, data: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(data) });

export interface NewItemPayload {
  name: string;
  category: string;
  unit: string;
  min: number | null;
  qty: number;
  qtyDefeito: number;
  qtyDescarte: number;
  conservacao: Conservacao;
  location: string;
  patrimonios: string;
  reporFlag?: boolean;
  note: string;
}

/** Campos editáveis em "Dados cadastrais". */
export type ItemFields = Partial<
  Pick<Item, 'name' | 'category' | 'min' | 'unit' | 'note' | 'conservacao' | 'location' | 'patrimonios' | 'reporFlag'>
>;

/**
 * PATCH /items/:id — só os campos enviados mudam. `expect` = o valor de cada campo editado no
 * momento em que a pessoa começou a editar: se outra pessoa mudou algum deles nesse meio tempo,
 * o servidor responde 409 { code: 'alterado', campos, item } em vez de sobrescrever.
 */
export type ItemPatch = ItemFields & { expect?: ItemFields };

/** POST /items/:id/registrar — SOMA nos três baldes. */
export interface RegistrarPayload {
  uso: number;
  defeito: number;
  descarte: number;
  location: string;
  conservacao?: Conservacao;
  patrimonios?: string;
  note?: string;
}

/**
 * POST /items/:id/estado — valores ABSOLUTOS (ausente = mantém). `base` = a situação que a pessoa
 * viu ao abrir: se o item mudou desde então, volta 409 { code: 'alterado', item }.
 */
export interface EstadoPayload {
  uso?: number;
  defeito?: number;
  descarte?: number;
  conservacao?: Conservacao;
  note?: string;
  base?: { uso: number; defeito: number; descarte: number; conservacao: Conservacao };
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export interface NovoEmprestimo {
  /** pessoa já cadastrada ({id}) ou os dados (do AD ou digitados) */
  pessoa: Partial<Pessoa>;
  /** professor(a) responsável (opcional; só para estudante) */
  responsavel?: Partial<Pessoa> | null;
  itens: { itemId: number; qtd: number; tombos: string }[];
  /** data de devolução (qualquer hora do dia; o servidor usa o fim do dia) */
  prazo: number;
  finalidade: string;
  /** a pessoa tem empréstimo atrasado e quem empresta confirmou ("Emprestar mesmo assim") */
  confirmarPendencia?: boolean;
  /** motivo (obrigatório para o administrador liberar com a regra "bloquear") */
  justificativa?: string;
  /** kits usados para montar a lista (o nome fica gravado no empréstimo) */
  kits?: number[];
}

/** POST/PUT /kits */
export interface KitPayload {
  nome: string;
  descricao: string;
  itens: { itemId: number; qtd: number }[];
}

/** Uma linha da devolução: quantos voltaram em cada estado e, quando a linha tem tombos, quais. */
export interface LinhaDevolucao {
  id: number;
  ok: number;
  defeito: number;
  perdido: number;
  tombos?: { ok: string[]; defeito: string[]; perdido: string[] };
}

export type LoteAcao = 'local' | 'categoria' | 'repor' | 'descarte';

export interface MovFiltros {
  itemId?: number;
  levId?: number;
  kind?: MovementKind;
  desde?: number;
  ate?: number;
  antes?: string;
  limit?: number;
}

/** Envia um arquivo cru no corpo (relação de bens); 413 → mensagem em português. */
async function enviarArquivo<T>(path: string, arquivo: Blob): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: arquivo,
  });
  let body: Record<string, unknown> | null = null;
  try {
    body = await res.json();
  } catch {
    /* sem corpo */
  }
  if (!res.ok) {
    const msg = body && 'error' in body ? String(body.error) : res.status === 413 ? 'Arquivo grande demais (máx. 15 MB).' : `Erro ${res.status}`;
    throw new ApiError(res.status, msg, body);
  }
  return body as T;
}

/** POST /patrimonio/relacao: o arquivo de novo + o mapeamento confirmado */
export interface ImportarRelacao {
  mapeamento: MapeamentoRelacao;
  origem: OrigemRelacao;
  aba?: string | null;
}

/** cursor da próxima página: "ts:id" da última movimentação recebida */
export const cursorDe = (m: Pick<Movement, 'ts' | 'id'>) => `${m.ts}:${m.id}`;

export const api = {
  // auth
  /** precisaCodigo: sem usuários e o aparelho não é o próprio servidor → o primeiro acesso pede o código */
  /** user traz o perfil, as permissões e os motivos das recusas; perfis = explicação de cada perfil */
  me: () => request<{ user: User | null; hasUsers: boolean; perfis: PerfilInfo[]; precisaCodigo?: boolean }>('/auth/me'),
  /**
   * 429 'muitas_tentativas' depois de 5 erros seguidos (por aparelho e por nome); 403
   * 'acesso_desativado' quando a senha confere mas o acesso foi desativado.
   */
  login: (name: string, password: string) =>
    post<{ user: User; avisoSenha: AvisoSenha | null; perfis: PerfilInfo[] }>('/auth/login', { name, password }),
  /**
   * Só funciona sem nenhum usuário (primeiro acesso); senão 403 'cadastro_fechado'. De outro aparelho
   * exige o código de configuração do console do servidor (403 'codigo_invalido').
   */
  register: (name: string, password: string, codigo?: string) =>
    post<{ user: User; perfis: PerfilInfo[] }>('/auth/register', { name, password, ...(codigo ? { codigo } : {}) }),
  logout: () => post<{ ok: true }>('/auth/logout'),

  // usuários
  users: () => request<Member[]>('/users'),
  /** Cria membro (com o perfil; padrão técnico) sem trocar a sessão de quem criou. Só administrador. */
  createUser: (name: string, password: string, role?: Perfil) => post<Member>('/users', { name, password, role }),
  /**
   * Muda o perfil e/ou desativa/reativa (só administrador). 400 'proprio_usuario' (a si mesmo),
   * 409 'ultimo_admin' (ficaria sem administrador ativo).
   */
  updateUser: (id: number, data: { role?: Perfil; ativo?: boolean }) => patch<Member>(`/users/${id}`, data),
  /** minhaSenha = a senha de quem está redefinindo (400 'senha_incorreta' se não confere) */
  resetPassword: (id: number, password: string, minhaSenha: string) =>
    patch<{ ok: true; senhaRedefinidaPor: string; senhaRedefinidaEm: number }>(`/users/${id}/password`, { password, minhaSenha }),
  changeMyPassword: (current: string, password: string) => patch<{ ok: true }>('/me/password', { current, password }),

  // configurações
  settings: () => request<{ orgName: string }>('/settings'),
  saveSettings: (orgName: string) => put<{ orgName: string }>('/settings', { orgName }),

  // itens
  items: () => request<Item[]>('/items'),
  /** 409 { code: 'duplicado', item } se já existe um item com o mesmo nome normalizado. */
  createItem: (data: NewItemPayload) => post<Item>('/items', data),
  updateItem: (id: number, data: ItemPatch) => patch<Item>(`/items/${id}`, data),
  /** movement: a movimentação gravada (null se nada mudou, ex.: já estava em 0) */
  adjust: (id: number, delta: number, note?: string) =>
    post<{ item: Item; realDelta: number; movement: Movement | null }>(`/items/${id}/adjust`, { delta, note: note ?? '' }),
  registrar: (id: number, data: RegistrarPayload) =>
    post<{ item: Item; movement: Movement }>(`/items/${id}/registrar`, data),
  estado: (id: number, data: EstadoPayload) =>
    post<{ item: Item; movement: Movement | null }>(`/items/${id}/estado`, data),

  /** Desfaz a última mudança do item (se foi minha, há < 10 min e ninguém mexeu depois). */
  desfazer: (id: number) =>
    post<{ item: Item | null; deletedId: number | null; movementId: number | null }>(`/items/${id}/desfazer`),
  /** Ações em lote: local, categoria, repor (true/false) ou descarte ('defeito' | 'tudo'). */
  lote: (ids: number[], acao: LoteAcao, valor: string | boolean) =>
    post<{ items: Item[]; alterados: number }>('/items/lote', { ids, acao, valor }),

  // foto (corpo binário JPEG; o aparelho já reduziu a imagem)
  uploadFoto: async (id: number, blob: Blob, tam: 'grande' | 'mini') => {
    const res = await fetch(`/api/items/${id}/foto?tam=${tam}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    });
    let body: Record<string, unknown> | null = null;
    try {
      body = await res.json();
    } catch {
      /* sem corpo */
    }
    if (!res.ok) {
      const msg = res.status === 413 ? 'Foto grande demais' : body && 'error' in body ? String(body.error) : `Erro ${res.status}`;
      throw new ApiError(res.status, msg, body);
    }
    return body as unknown as { ok?: true; item: Item; movement: Movement };
  },
  deleteFoto: (id: number) =>
    request<{ item: Item; movement: Movement | null }>(`/items/${id}/foto`, { method: 'DELETE' }),

  /** endereços http://IP:porta do servidor na rede (para os QR das etiquetas) */
  rede: () => request<{ enderecos: string[] }>('/rede'),

  // empréstimos
  emprestimos: () => request<Emprestimo[]>('/emprestimos'),
  emprestimo: (id: number) => request<Emprestimo>(`/emprestimos/${id}`),
  /** 409 { code: 'sem_saldo', item } se não houver unidades em uso suficientes */
  criarEmprestimo: (data: NovoEmprestimo) => post<Emprestimo>('/emprestimos', data),
  /** 400 'tombo_invalido' / 'tombos_demais' quando um tombo marcado não bate com a linha */
  devolver: (id: number, linhas: LinhaDevolucao[], observacao: string) =>
    post<Emprestimo>(`/emprestimos/${id}/devolver`, { linhas, observacao }),
  definirResponsavel: (id: number, responsavel: Partial<Pessoa> | null) =>
    put<Emprestimo>(`/emprestimos/${id}/responsavel`, { responsavel }),
  renovar: (id: number, prazo: number) => post<Emprestimo>(`/emprestimos/${id}/renovar`, { prazo }),
  cancelarEmprestimo: (id: number, motivo: string) => post<Emprestimo>(`/emprestimos/${id}/cancelar`, { motivo }),
  eventoEmprestimo: (id: number, tipo: 'nota' | 'cobranca', detalhe: string) =>
    post<Emprestimo>(`/emprestimos/${id}/eventos`, { tipo, detalhe }),
  comQuemEsta: (itemId: number) =>
    request<{ emprestimoId: number; pessoa: string; tipo: string; qtd: number; tombos: string; prazo: number; estado: string }[]>(
      `/items/${itemId}/emprestimos`
    ),
  /** tipo: um ou vários (ex.: ['professor', 'funcionario']) */
  pessoas: (q: string, tipo?: TipoPessoa | TipoPessoa[]) => {
    const tipos = tipo ? [tipo].flat().join(',') : '';
    return request<{ resultados: Pessoa[]; adConfigurado: boolean; aviso: string | null }>(
      `/pessoas?q=${encodeURIComponent(q)}${tipos ? `&tipo=${tipos}` : ''}`
    );
  },
  /** cadastros parecidos com o que está sendo digitado (o servidor reaproveita a `automatica` ao salvar) */
  pessoasParecidas: (d: { nome: string; tipo: TipoPessoa; setor: string; matricula: string; email: string }) =>
    request<{ automatica: (Pessoa & { id: number; motivo: string }) | null; parecidas: PessoaParecida[] }>(
      `/pessoas/parecidas${qs({ ...d })}`
    ),
  historicoPessoa: (id: number) => request<HistoricoPessoa>(`/pessoas/${id}/historico`),
  /** os empréstimos de `id` passam para `destinoId`; o cadastro `id` deixa de existir */
  juntarPessoas: (id: number, destinoId: number) =>
    post<{ movidos: number; comoResponsavel: number; historico: HistoricoPessoa }>(`/pessoas/${id}/juntar`, { destinoId }),
  regrasEmprestimo: () => request<RegrasEmprestimo>('/emprestimos/regras'),
  // kits de empréstimo (ver: qualquer perfil; criar/editar/excluir: técnico e administrador)
  kits: () => request<Kit[]>('/kits'),
  /** 409 'kit_duplicado' (nome já usado), 400 'item_repetido' / 'item_inexistente' / 'quantidade_invalida' / 'kit_sem_itens' */
  criarKit: (data: KitPayload) => post<Kit>('/kits', data),
  salvarKit: (id: number, data: Partial<KitPayload>) => put<Kit>(`/kits/${id}`, data),
  excluirKit: (id: number) => request<{ ok: true; id: number }>(`/kits/${id}`, { method: 'DELETE' }),
  salvarRegrasEmprestimo: (modo: ModoPendencia) => put<RegrasEmprestimo>('/emprestimos/regras', { modo }),
  adConfig: () => request<AdConfig>('/ad/config'),
  salvarAdConfig: (data: Partial<AdConfig> & { senha?: string }) => put<AdConfig>('/ad/config', data),
  testarAd: (amostra: string) => post<{ ok: true; ms: number; exemplos: string[] }>('/ad/testar', { amostra }),

  // movimentações
  /**
   * Lista (mais novas primeiro), sempre com limite: padrão 500 (com levId, 5000), teto 5000.
   * desde/ate: período (ms). antes: cursor "ts:id" do último item da página anterior (veja cursorDe).
   */
  movements: (filters: MovFiltros = {}) => request<Movement[]>(`/movements${qs({ ...filters })}`),
  /** números de Relatórios no período, calculados no servidor */
  movementsResumo: (desde?: number) => request<MovResumo>(`/movements/resumo${qs({ desde })}`),
  /** locais já usados (itens e registros), para sugerir no campo Local */
  locais: () => request<string[]>('/locais'),

  // relação de bens (SUAP ou planilha) e conferência patrimonial
  /** passo 1: cabeçalhos, mapeamento sugerido e as primeiras linhas (não grava nada) */
  previaRelacao: (arquivo: Blob, nome: string, aba?: string | null) =>
    enviarArquivo<PreviaRelacao>(`/patrimonio/relacao/previa${qs({ arquivo: nome, aba })}`, arquivo),
  /** passo 2: grava (substitui a relação vigente). Técnico e administrador. */
  importarRelacao: (arquivo: Blob, nome: string, { mapeamento, origem, aba }: ImportarRelacao) =>
    enviarArquivo<{ importacao: RelacaoBens; substituiu: ImportacaoResumo | null; conferencia: ResumoConferencia }>(
      `/patrimonio/relacao${qs({ arquivo: nome, aba, origem, ...mapeamento })}`,
      arquivo
    ),
  conferencia: () => request<Conferencia>('/patrimonio/conferencia'),

  // backup
  backupStatus: () => request<BackupStatus>('/backup/status'),
  /** faz o backup agora; 500 'backup_falhou' com { status } se der errado */
  fazerBackup: () => post<BackupStatus>('/backup'),

  // levantamentos
  levantamentos: () => request<Lev[]>('/levantamentos'),
  levAtual: () => request<LevAtual>('/levantamentos/atual'),
  levGet: (id: number) => request<{ levantamento: Lev; andamento: Andamento }>(`/levantamentos/${id}`),
  /** 409 { code: 'ja_aberto', levantamento } se já houver um aberto. */
  levStart: (titulo: string) => post<{ levantamento: Lev; zerados: number }>('/levantamentos', { titulo }),
  levEncerrar: (id: number) =>
    post<{ levantamento: Lev; arquivo: string | null; aviso: string | null }>(`/levantamentos/${id}/encerrar`),
};

/** Downloads: um <a href download> comum basta (autenticado pelo cookie de sessão). */
/** URL da foto do item (?v= muda a cada troca, então o navegador pode guardar em cache). */
export const fotoUrl = (item: Pick<Item, 'id' | 'fotoTs'>, tam: 'grande' | 'mini' = 'grande') =>
  item.fotoTs == null ? '' : `/api/items/${item.id}/foto?${tam === 'mini' ? 'tam=mini&' : ''}v=${item.fotoTs}`;

export const downloads = {
  levPlanilha: (id: number) => `/api/levantamentos/${id}/planilha.xlsx`,
  estoquePlanilha: '/api/export/planilha.xlsx',
  conferencia: '/api/patrimonio/conferencia.xlsx',
};
