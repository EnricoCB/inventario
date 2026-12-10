// Active Directory (LDAP): busca de estudantes, professores e funcionários para os empréstimos.
// Configurado na tela (menu do usuário → Active Directory) e guardado em settings; a senha da conta
// de serviço nunca volta para o navegador. Variáveis de ambiente (AD_URL, AD_BASE_DN, AD_BIND_DN,
// AD_BIND_PASSWORD) têm prioridade, para quem preferir não guardar a senha no banco.
import { Client } from 'ldapts';
import { getSetting, setSetting } from './db.js';

const KEYS = {
  url: ['ad_url', 'AD_URL'],
  baseDn: ['ad_base_dn', 'AD_BASE_DN'],
  bindDn: ['ad_bind_dn', 'AD_BIND_DN'],
  senha: ['ad_bind_password', 'AD_BIND_PASSWORD'],
  estudantes: ['ad_padrao_estudantes', 'AD_ESTUDANTES'],
  professores: ['ad_padrao_professores', 'AD_PROFESSORES'],
  attrMatricula: ['ad_attr_matricula', 'AD_ATTR_MATRICULA'],
  attrSetor: ['ad_attr_setor', 'AD_ATTR_SETOR'],
  ignorarCertificado: ['ad_ignorar_certificado', 'AD_IGNORAR_CERTIFICADO'],
};

const PADRAO = {
  estudantes: 'aluno; alunos; estudante; estudantes; discente; discentes',
  professores: 'professor; professores; docente; docentes',
  attrMatricula: 'employeeID',
  attrSetor: 'department',
};

const ler = (k) => {
  const [setting, env] = KEYS[k];
  return (process.env[env] ?? getSetting(setting, '') ?? '').trim() || PADRAO[k] || '';
};

/**
 * Campos que a tela não muda: os definidos por variável de ambiente e, quando a SENHA vem do ambiente
 * (AD_BIND_PASSWORD), também o servidor e a conta — senão, trocar a URL pela tela mandaria a senha
 * do ambiente para outro endereço.
 */
function travados() {
  const env = Object.entries(KEYS)
    .filter(([, [, v]]) => process.env[v])
    .map(([k]) => k);
  const pelaSenha = process.env.AD_BIND_PASSWORD ? ['url', 'bindDn'].filter((k) => !env.includes(k)) : [];
  return { doAmbiente: [...env, ...pelaSenha], pelaSenha };
}

export function adConfig() {
  const t = travados();
  const alteradoEm = Number(getSetting('ad_alterado_em', '')) || null;
  return {
    url: ler('url'),
    baseDn: ler('baseDn'),
    bindDn: ler('bindDn'),
    temSenha: !!ler('senha'),
    estudantes: ler('estudantes'),
    professores: ler('professores'),
    attrMatricula: ler('attrMatricula'),
    attrSetor: ler('attrSetor'),
    ignorarCertificado: ler('ignorarCertificado') === '1',
    /** campos que a tela mostra bloqueados (variável de ambiente, ou travados pela senha do ambiente) */
    doAmbiente: t.doAmbiente,
    /** url/bindDn travados porque a senha vem de AD_BIND_PASSWORD */
    travadoPelaSenha: t.pelaSenha,
    /** última alteração pela tela */
    alteradoPor: alteradoEm ? getSetting('ad_alterado_por', '') : '',
    alteradoEm,
  };
}

export const adConfigurado = () => {
  const c = adConfig();
  return !!(c.url && c.baseDn);
};

const limpo = (v) => String(v ?? '').trim().slice(0, 500);

/** O pedido troca o servidor ou a conta de serviço (comparado com o que vale agora)? */
const trocaServidorOuConta = (b, antes) =>
  ['url', 'bindDn'].some((k) => b[k] !== undefined && limpo(b[k]) !== antes[k]);

/** Mensagem de recusa se o pedido muda um campo travado pela senha do ambiente (senão null). */
export function mudancaTravada(b) {
  const antes = adConfig();
  const k = antes.travadoPelaSenha.find((c) => b[c] !== undefined && limpo(b[c]) !== antes[c]);
  return k
    ? 'O servidor e a conta de serviço estão travados porque a senha vem da variável AD_BIND_PASSWORD. ' +
        'Para trocá-los, defina AD_URL e AD_BIND_DN no servidor.'
    : null;
}

/**
 * Salva a configuração. senha: undefined = mantém, '' = apaga. Trocar o servidor ou a conta sem
 * digitar a senha de novo APAGA a senha guardada: ela nunca é enviada a um servidor que não foi
 * configurado junto com ela. Campos travados (ambiente) não mudam. Devolve { senhaApagada }.
 */
export function salvarAdConfig(b, who = '') {
  const antes = adConfig();
  const trav = antes.doAmbiente;
  const set = (k, v) => setSetting(KEYS[k][0], limpo(v));
  for (const k of ['url', 'baseDn', 'bindDn', 'estudantes', 'professores', 'attrMatricula', 'attrSetor']) {
    if (b[k] !== undefined && !trav.includes(k)) set(k, b[k]);
  }
  if (b.ignorarCertificado !== undefined && !trav.includes('ignorarCertificado')) {
    set('ignorarCertificado', b.ignorarCertificado ? '1' : '0');
  }
  let senhaApagada = false;
  if (!trav.includes('senha')) {
    if (typeof b.senha === 'string' && b.senha !== '') set('senha', b.senha);
    else if (b.senha === '') set('senha', '');
    else if (antes.temSenha && trocaServidorOuConta(b, antes)) {
      set('senha', '');
      senhaApagada = true;
    }
  }
  zerarDisjuntor(); // configuração nova: volta a tentar o AD
  const now = Date.now();
  setSetting('ad_alterado_por', who);
  setSetting('ad_alterado_em', String(now));
  // nunca a senha: só quem mudou e o endereço
  console.log(
    `Active Directory: configuração alterada por ${who || '?'} (servidor ${adConfig().url || '—'})` +
      (senhaApagada ? ' · senha guardada apagada (servidor ou conta mudou)' : '')
  );
  return { senhaApagada };
}

/** RFC 4515: escapa o texto digitado antes de pôr no filtro LDAP. */
const esc = (s) =>
  String(s).replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));

const padroes = (txt) =>
  txt
    .split(/[;,\n]/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

/** Estudante / professor pelo DN e pelos grupos (memberOf), conforme os padrões configurados. */
function classificar(dn, grupos, cfg) {
  const alvo = [dn, ...grupos].join('\n').toLowerCase();
  const tem = (lista) => padroes(lista).some((p) => alvo.includes(p));
  if (tem(cfg.professores)) return 'professor';
  if (tem(cfg.estudantes)) return 'estudante';
  return 'funcionario';
}

/** Primeira OU do DN ("CN=Ana,OU=3A,OU=Alunos,DC=..." → "3A"): turma/setor quando o atributo vem vazio. */
const primeiraOu = (dn) => /(?:^|,)OU=([^,]+)/i.exec(dn)?.[1]?.replace(/\\,/g, ',') ?? '';

const um = (v) => (Array.isArray(v) ? v[0] : v) ?? '';
const lista = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String);

/** Limites de espera: AD lento não pode segurar a tela de empréstimo (antes: 5 s + 6 s + 6 s). */
export const AD_CONNECT_TIMEOUT = 3000;
export const AD_TIMEOUT = 4000;

/** Conecta e autentica a conta de serviço. Se o bind falhar, fecha a conexão antes de lançar. */
async function conectar(cfg) {
  const client = new Client({
    url: cfg.url,
    timeout: AD_TIMEOUT,
    connectTimeout: AD_CONNECT_TIMEOUT,
    tlsOptions: cfg.url.startsWith('ldaps:') ? { rejectUnauthorized: !cfg.ignorarCertificado } : undefined,
  });
  try {
    if (cfg.bindDn) await client.bind(cfg.bindDn, ler('senha'));
    return client;
  } catch (err) {
    await client.unbind().catch(() => {});
    throw err;
  }
}

const textoErro = (err) => String(err?.message ?? err ?? '');

/** Credencial recusada (LDAP 49): senha errada, expirada, conta bloqueada/desativada… */
const ehCredencial = (err) =>
  err?.code === 49 || err?.name === 'InvalidCredentialsError' || /InvalidCredentials|0x31\b|data 5[23][2e3]|data 7(01|73|75)/i.test(textoErro(err));

/** Sem resposta do servidor: recusado, nome não resolve, rede fora, tempo esgotado, conexão caiu. */
const ehConexao = (err) =>
  err?.code !== 3 && // TimeLimitExceeded: a busca demorou no servidor (não é falta de conexão)
  (['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'EPIPE'].includes(err?.code) ||
  /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ECONNRESET|EAI_AGAIN|EPIPE|timed out|time ?out|socket hang up|Connection closed|closed the connection|Socket connection not established|getaddrinfo/i.test(textoErro(err)));

const ehCertificado = (err) =>
  /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)|ALTNAME/.test(String(err?.code ?? '')) ||
  /certificate|self.signed|unable to verify/i.test(textoErro(err));

/** Mensagem compreensível (em português) para os erros do AD. */
export function explicarErroAd(err) {
  const m = textoErro(err);
  const code = err?.code;
  if (ehCredencial(err)) {
    if (/data 775/i.test(m)) return 'A conta de serviço está BLOQUEADA no AD (muitas senhas erradas). Peça o desbloqueio e confira a senha.';
    if (/data 532/i.test(m)) return 'A senha da conta de serviço EXPIROU no AD. Troque a senha no AD e salve a nova aqui.';
    if (/data 533/i.test(m)) return 'A conta de serviço está DESATIVADA no AD.';
    if (/data 701/i.test(m)) return 'A conta de serviço EXPIROU no AD.';
    if (/data 773/i.test(m)) return 'O AD pede que a senha da conta de serviço seja trocada antes do uso.';
    return 'Usuário ou senha da conta de serviço recusados pelo AD.';
  }
  if (ehCertificado(err) && !/timed out|timeout/i.test(m)) {
    return 'Certificado do servidor LDAPS não reconhecido (certificado interno do domínio?). Marque "Aceitar certificado LDAPS não confiável".';
  }
  if (ehConexao(err)) {
    if (/timed out|time ?out|ETIMEDOUT/i.test(m)) {
      return 'O servidor do AD não respondeu a tempo. Confira o endereço (ex.: ldap://dc01.escola.local) e se esta máquina alcança a porta 389 (ou 636 em ldaps).';
    }
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(m)) return 'Não encontrei o servidor do AD pelo nome. Confira o endereço (ex.: ldap://dc01.escola.local) ou use o IP.';
    return 'Não consegui falar com o servidor do AD. Confira o endereço (ex.: ldap://dc01.escola.local) e se esta máquina alcança a porta 389 (ou 636 em ldaps).';
  }
  if (code === 50 || /0x32\b|InsufficientAccess/i.test(m)) {
    return 'A conta de serviço não tem permissão para buscar usuários nessa base.';
  }
  if (code === 32 || /NoSuchObject|0000208D|0x20\b/i.test(m)) return 'A base de busca (Base DN) não existe no AD. Ex.: DC=escola,DC=local';
  if (code === 34 || /InvalidDNSyntax|0x22\b/i.test(m)) return 'A base de busca ou a conta de serviço não está no formato certo (ex.: DC=escola,DC=local).';
  if (code === 51 || code === 52 || /Busy|Unavailable|0x3[34]\b/i.test(m)) return 'O servidor do AD está ocupado ou indisponível agora. Tente de novo em instantes.';
  if (code === 53 || /UnwillingToPerform|0x35\b/i.test(m)) return 'O AD recusou a operação (conta de serviço sem permissão ou exigência de ldaps://).';
  if (code === 8 || /StrongerAuthRequired|0x8\b/i.test(m)) return 'O AD exige conexão segura: use ldaps:// (porta 636).';
  if (code === 3 || /TimeLimitExceeded/i.test(m)) return 'A busca no AD demorou demais. Digite mais letras do nome ou o login.';
  return `Erro do AD não reconhecido: ${m}`;
}

// ---------- disjuntor ----------
// AD fora do ar: depois de uma falha de conexão/tempo esgotado, a busca de pessoas pula o AD por 1 min
// e responde na hora com as pessoas já cadastradas. Credencial recusada: não tenta mais até a
// configuração mudar (Salvar), para não bloquear a conta de serviço no domínio com binds errados.
// "Salvar e testar" (testarAD) ignora o disjuntor.

export const DISJUNTOR_MS = 60 * 1000;
let disjuntor = null; // { tipo: 'conexao' | 'credencial', ate, assinatura, mensagem, tecnico, em }

/** o que identifica a configuração: mudou qualquer um destes, o bloqueio por credencial cai */
const assinatura = () => {
  const c = adConfig();
  return JSON.stringify([c.url, c.bindDn, ler('senha'), c.baseDn]);
};

/** Aviso para a tela se o AD está sendo pulado agora (senão null). */
export function adPulado() {
  if (!disjuntor) return null;
  if (disjuntor.tipo === 'credencial') {
    if (disjuntor.assinatura !== assinatura()) {
      disjuntor = null;
      return null;
    }
    return `${disjuntor.mensagem} O app parou de consultar o AD para não bloquear a conta: corrija em Active Directory → Salvar e testar. Dá para cadastrar a pessoa à mão.`;
  }
  if (Date.now() >= disjuntor.ate) {
    disjuntor = null;
    return null;
  }
  return disjuntor.aviso;
}

const AVISO_SEM_RESPOSTA = 'AD sem resposta — tentando de novo em 1 min; dá para cadastrar à mão.';

/** Registra a falha (abre o disjuntor quando é de conexão ou de credencial). */
function anotarFalha(err) {
  if (ehCredencial(err)) {
    const novo = !disjuntor || disjuntor.tipo !== 'credencial';
    disjuntor = { tipo: 'credencial', ate: Infinity, assinatura: assinatura(), mensagem: explicarErroAd(err), tecnico: textoErro(err), em: Date.now() };
    if (novo) console.error(`Active Directory: ${disjuntor.mensagem} Buscas no AD suspensas até a configuração ser salva de novo.`);
  } else if (ehConexao(err) || ehCertificado(err)) {
    const novo = !disjuntor;
    const mensagem = explicarErroAd(err);
    // certificado recusado: diz o motivo (não é "sem resposta"); o resto: o aviso padrão
    const aviso = ehCertificado(err) && !ehConexao(err) ? `${mensagem} Tentando de novo em 1 min; dá para cadastrar à mão.` : AVISO_SEM_RESPOSTA;
    disjuntor = { tipo: 'conexao', ate: Date.now() + DISJUNTOR_MS, assinatura: '', mensagem, aviso, tecnico: textoErro(err), em: Date.now() };
    if (novo) console.error(`Active Directory sem resposta (${textoErro(err)}). Buscas no AD suspensas por 1 min.`);
  }
}

const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
/** Detalhe técnico do erro (sem repetir o que a explicação já diz), cortado para caber na tela. */
const detalheTecnico = (t) => (t ? ` Detalhe: ${String(t).replace(/\s+/g, ' ').slice(0, 160)}.` : '');

/**
 * Para a tela do Active Directory (administrador): por que as buscas estão pulando o AD, com a causa e a
 * hora — não o aviso do balcão ("dá para cadastrar à mão"). null = não está suspenso.
 */
export function adSuspensoMotivo() {
  if (!adPulado() || !disjuntor) return null;
  if (disjuntor.tipo === 'credencial') {
    return `Buscas suspensas desde ${hhmm(disjuntor.em)}: ${disjuntor.mensagem}${detalheTecnico(disjuntor.tecnico)} Corrija e use Salvar e testar.`;
  }
  return `Falha às ${hhmm(disjuntor.em)}: ${disjuntor.mensagem}${detalheTecnico(disjuntor.tecnico)} As buscas pulam o AD até ${hhmm(disjuntor.ate)} e então tentam de novo.`;
}

/** Zera o disjuntor (configuração salva ou teste bem-sucedido). */
export function zerarDisjuntor() {
  disjuntor = null;
}

/**
 * Busca de pessoas para a tela: respeita o disjuntor. Devolve { resultados, aviso } — nunca lança;
 * com o AD fora, resultados = [] e o aviso diz o que houve.
 */
export async function buscarADComAviso(q, limite) {
  const pulado = adPulado();
  if (pulado) return { resultados: [], aviso: pulado, pulado: true };
  try {
    return { resultados: await buscarAD(q, limite), aviso: null };
  } catch (err) {
    if (err?.muitos) return { resultados: [], aviso: err.message };
    anotarFalha(err);
    if (disjuntor?.tipo === 'conexao') return { resultados: [], aviso: disjuntor.aviso };
    if (disjuntor?.tipo === 'credencial') return { resultados: [], aviso: adPulado() };
    return { resultados: [], aviso: explicarErroAd(err) };
  }
}

/**
 * Busca pessoas ativas no AD por nome, login, e-mail ou matrícula. Devolve no máximo `limite`.
 * Várias palavras ("ana souza") viram *ana*souza* no nome.
 */
export async function buscarAD(q, limite = 20) {
  const cfg = adConfig();
  const termo = String(q ?? '').trim();
  if (!termo) return [];
  const words = termo.split(/\s+/).map(esc);
  const nomeLike = `*${words.join('*')}*`;
  const one = esc(termo);
  const attrMat = /^[A-Za-z][\w-]*$/.test(cfg.attrMatricula) ? cfg.attrMatricula : 'employeeID';
  const attrSetor = /^[A-Za-z][\w-]*$/.test(cfg.attrSetor) ? cfg.attrSetor : 'department';
  const filter =
    '(&(objectCategory=person)(objectClass=user)' +
    '(!(userAccountControl:1.2.840.113556.1.4.803:=2))' + // conta desativada fica de fora
    `(|(displayName=${nomeLike})(cn=${nomeLike})(sAMAccountName=${one}*)(mail=${one}*)(${attrMat}=${one}*)))`;

  let client = null;
  try {
    client = await conectar(cfg);
    let entries = [];
    try {
      ({ searchEntries: entries } = await client.search(cfg.baseDn, {
        scope: 'sub',
        filter,
        sizeLimit: limite,
        attributes: [
          'sAMAccountName', 'displayName', 'cn', 'givenName', 'sn', 'mail', 'department', 'title',
          'telephoneNumber', 'mobile', 'memberOf', attrMat, attrSetor,
        ],
      }));
    } catch (err) {
      // muitos resultados: o AD corta em sizeLimit; o ldapts avisa com erro — pede para digitar mais
      if (/SizeLimit/i.test(err?.name ?? '') || err?.code === 4) {
        const e = new Error('Muitas pessoas com esse termo. Digite mais letras do nome ou o login.');
        e.muitos = true;
        throw e;
      }
      throw err;
    }
    return entries.slice(0, limite).map((raw) => {
      // nomes de atributo sem diferenciar maiúsculas (AD devolve "sAMAccountName"; outros, minúsculo)
      const low = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]));
      const e = new Proxy(low, { get: (o, k) => (typeof k === 'string' ? o[k.toLowerCase()] : undefined) });
      const dn = String(raw.dn);
      const grupos = lista(e.memberOf);
      const tipo = classificar(dn, grupos, cfg);
      return {
        login: String(um(e.sAMAccountName)),
        nome: String(um(e.displayName) || um(e.cn) || `${um(e.givenName)} ${um(e.sn)}`.trim()),
        email: String(um(e.mail)),
        tipo,
        setor: String(um(e[attrSetor]) || um(e.department) || primeiraOu(dn)),
        matricula: String(um(e[attrMat])),
        telefone: String(um(e.mobile) || um(e.telephoneNumber)),
        cargo: String(um(e.title)),
        fonte: 'ad',
      };
    });
  } finally {
    // sempre fecha a conexão (antes, um bind recusado deixava o socket aberto a cada busca)
    if (client) await client.unbind().catch(() => {});
  }
}

/**
 * Testa conexão + credencial + base, e conta quantas pessoas uma busca simples acha. Ignora o
 * disjuntor (é o "Salvar e testar"); deu certo → zera; falhou → o disjuntor segue a falha.
 */
export async function testarAD(amostra = 'a') {
  const t0 = Date.now();
  const r = await buscarAD(amostra, 5).catch((err) => {
    if (err.muitos) return [{ nome: '(muitas)' }];
    anotarFalha(err);
    throw err;
  });
  zerarDisjuntor();
  return { ok: true, ms: Date.now() - t0, exemplos: r.slice(0, 3).map((p) => `${p.nome}${p.tipo ? ` (${p.tipo})` : ''}`) };
}
