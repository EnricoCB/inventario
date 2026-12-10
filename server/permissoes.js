// Perfis de acesso: o ÚNICO lugar com a matriz de quem pode o quê. O servidor é a fonte da verdade
// (toda rota que muda dados passa por exige('acao')); o front recebe a mesma matriz em /auth/me e só
// esconde/desabilita os botões e explica o motivo.

/** Perfis, do mais amplo ao mais restrito. `descricao` aparece em Membros da equipe. */
export const PERFIS = {
  admin: { label: 'Administrador', descricao: 'Tudo, inclusive equipe, Active Directory e regras de empréstimo.' },
  tecnico: { label: 'Técnico', descricao: 'Toda a operação de estoque, levantamento, empréstimos e kits.' },
  bolsista: { label: 'Bolsista/estagiário', descricao: 'Registra, conta, empresta e devolve. Não edita cadastro nem faz ações em lote.' },
  consulta: { label: 'Só consulta', descricao: 'Vê, baixa planilhas e imprime. Não altera nada.' },
  balcao: { label: 'Balcão', descricao: 'PC dos alunos: só registra empréstimo novo (quem tem atraso não pega).' },
};
export const PERFIL_IDS = Object.keys(PERFIS);
/** Perfil de quem é criado sem escolher (e de linhas antigas inseridas sem a coluna). */
export const PERFIL_PADRAO = 'tecnico';

const ADM = ['admin'];
const TEC = ['admin', 'tecnico'];
const OPER = ['admin', 'tecnico', 'bolsista'];

/**
 * Ação → perfis que podem + o que aparece na recusa ("Seu perfil (Bolsista/estagiário) não pode <frase>.").
 * Ver, baixar planilhas e imprimir não estão aqui: qualquer perfil logado pode.
 */
export const PERMISSOES = {
  // estoque
  'estoque.registrar': { perfis: OPER, frase: 'registrar itens' },
  'estoque.ajustar': { perfis: OPER, frase: 'alterar quantidades' },
  'estoque.situacao': { perfis: OPER, frase: 'alterar a situação de itens' },
  'estoque.foto': { perfis: OPER, frase: 'mudar a foto de itens' },
  'estoque.localObs': { perfis: OPER, frase: 'editar local, conservação e observação de itens' },
  'estoque.cadastro': { perfis: TEC, frase: 'editar dados cadastrais (nome, categoria, mínimo, unidade, patrimônios, reposição)' },
  'estoque.lote': { perfis: TEC, frase: 'fazer ações em lote' },
  /** desfazer só as PRÓPRIAS ações (a rota confere quem fez) */
  desfazer: { perfis: OPER, frase: 'desfazer alterações' },
  // levantamento
  'levantamento.gerenciar': { perfis: TEC, frase: 'iniciar ou encerrar levantamento' },
  // empréstimos
  'emprestimo.criar': { perfis: [...OPER, 'balcao'], frase: 'emprestar itens' },
  /** regra "avisar": confirmar ("Emprestar mesmo assim") para quem tem empréstimo atrasado */
  'emprestimo.confirmarPendencia': { perfis: OPER, frase: 'emprestar para quem tem empréstimo atrasado' },
  'emprestimo.devolver': { perfis: OPER, frase: 'registrar devoluções' },
  'emprestimo.renovar': { perfis: OPER, frase: 'renovar empréstimos' },
  'emprestimo.anotar': { perfis: OPER, frase: 'anotar ou registrar cobrança em empréstimos' },
  'emprestimo.responsavel': { perfis: OPER, frase: 'vincular responsável (professor(a) ou servidor(a))' },
  'emprestimo.cancelar': { perfis: TEC, frase: 'cancelar empréstimos' },
  /** regra "bloquear": emprestar para quem tem empréstimo atrasado (com motivo) */
  'emprestimo.liberarPendencia': { perfis: ADM, frase: 'liberar empréstimo para quem tem empréstimo atrasado' },
  'emprestimo.regras': { perfis: ADM, frase: 'mudar as regras de empréstimo' },
  /** criar, editar e excluir kits (conjuntos que saem juntos); usar um kit ao emprestar é emprestimo.criar */
  'kits.gerenciar': { perfis: TEC, frase: 'criar, editar ou excluir kits de empréstimo' },
  /** juntar dois cadastros da mesma pessoa (os empréstimos passam para um só) */
  'pessoas.juntar': { perfis: TEC, frase: 'juntar cadastros de pessoas' },
  // patrimônio: importar a relação de bens (carga do SUAP ou planilha). Ver a conferência é livre.
  'patrimonio.importar': { perfis: TEC, frase: 'importar a relação de bens' },
  // administração
  'backup.ver': { perfis: TEC, frase: 'ver a situação do backup' },
  'backup.fazer': { perfis: TEC, frase: 'fazer backup' },
  'membros.gerenciar': { perfis: ADM, frase: 'gerenciar membros da equipe' },
  'ad.configurar': { perfis: ADM, frase: 'alterar a configuração do Active Directory' },
  'setor.renomear': { perfis: ADM, frase: 'mudar o nome do setor' },
};
export const ACOES = Object.keys(PERMISSOES);

/** Perfil válido (o que vier fora da lista vale como o padrão). */
export const perfilDe = (role) => (PERFIS[role] ? role : PERFIL_PADRAO);
export const perfilLabel = (role) => PERFIS[perfilDe(role)].label;

/** user = { role } (req.user) ou o próprio perfil (string). Ação desconhecida → não pode. */
export function pode(user, acao) {
  const role = perfilDe(typeof user === 'string' ? user : user?.role);
  return !!PERMISSOES[acao]?.perfis.includes(role);
}

export function motivoProibido(user, acao) {
  const role = typeof user === 'string' ? user : user?.role;
  return `Seu perfil (${perfilLabel(role)}) não pode ${PERMISSOES[acao]?.frase ?? 'fazer isso'}.`;
}

export class SemPermissaoError extends Error {
  constructor(user, acao) {
    super(motivoProibido(user, acao));
    this.status = 403;
    this.extra = { code: 'sem_permissao', acao };
  }
}

/** Lança 403 'sem_permissao' (mensagem em português) se o usuário não pode. */
export function conferir(user, acao) {
  if (!pode(user, acao)) throw new SemPermissaoError(user, acao);
}

const MUTACOES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const ehMutacao = (req) => MUTACOES.has(req.method);

/**
 * Balcão (autoatendimento): só o que a tela de novo empréstimo usa. Tudo o mais (estoque com histórico,
 * lista de empréstimos, histórico de pessoas, relatórios, equipe, trocar senha…) é recusado com 403,
 * mesmo as leituras que os outros perfis fazem livremente.
 */
const BALCAO_LIBERADO = [
  ['GET', /^\/auth\/me$/],
  ['GET', /^\/settings$/],
  ['GET', /^\/items$/],
  ['GET', /^\/items\/\d+\/foto$/],
  ['GET', /^\/kits$/],
  ['GET', /^\/pessoas$/],
  ['GET', /^\/pessoas\/parecidas$/],
  ['GET', /^\/emprestimos\/regras$/],
  ['POST', /^\/emprestimos$/],
];
export const ehBalcao = (user) => user?.role === 'balcao';

/** Middleware (depois do requireAuth): o perfil balcão só chega às rotas da lista acima. */
export function restringirBalcao(req, res, next) {
  if (!ehBalcao(req.user)) return next();
  const metodo = req.method === 'HEAD' ? 'GET' : req.method;
  if (BALCAO_LIBERADO.some(([m, re]) => m === metodo && re.test(req.path))) return next();
  res.status(403).json({ error: 'Este computador é só para registrar empréstimos.', code: 'sem_permissao' });
}

/**
 * Middleware: exige('estoque.lote'). Recusa com 403 { error, code: 'sem_permissao', acao }.
 * `ou(req)` (opcional): exceção que libera mesmo sem a permissão (ex.: desfazer o próprio empréstimo).
 * Marca req.permissaoConferida: o h() recusa qualquer mutação que não passou por aqui (falha fechada).
 */
export function exige(acao, { ou } = {}) {
  if (!PERMISSOES[acao]) throw new Error(`Permissão desconhecida: ${acao}`);
  const mw = (req, res, next) => {
    if (pode(req.user, acao) || (ou && ou(req))) {
      req.permissaoConferida = true;
      return next();
    }
    res.status(403).json({ error: motivoProibido(req.user, acao), code: 'sem_permissao', acao });
  };
  mw.acao = acao;
  return mw;
}

/** Mutação liberada para qualquer perfil logado (ex.: trocar a própria senha). */
export const qualquerPerfil = (req, _res, next) => {
  req.permissaoConferida = true;
  next();
};
qualquerPerfil.acao = '*';

/** Para o front: os perfis com a explicação curta (Membros da equipe). O que cada um pode vai em usuarioPublico. */
export const matrizPublica = () => ({
  perfis: PERFIL_IDS.map((id) => ({ id, label: PERFIS[id].label, descricao: PERFIS[id].descricao })),
});

/** Usuário logado como o front recebe: perfil, o que pode e, do que não pode, o motivo pronto. */
export function usuarioPublico(u) {
  const role = perfilDe(u.role);
  const permissoes = ACOES.filter((a) => pode(role, a));
  const bloqueios = Object.fromEntries(ACOES.filter((a) => !pode(role, a)).map((a) => [a, motivoProibido(role, a)]));
  return { id: u.id, name: u.name, role, perfil: PERFIS[role].label, permissoes, bloqueios };
}
