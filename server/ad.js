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

async function conectar(cfg) {
  const client = new Client({
    url: cfg.url,
    timeout: 6000,
    connectTimeout: 5000,
    tlsOptions: cfg.url.startsWith('ldaps:') ? { rejectUnauthorized: !cfg.ignorarCertificado } : undefined,
  });
  const senha = ler('senha');
  if (cfg.bindDn) await client.bind(cfg.bindDn, senha);
  return client;
}

/** Mensagem compreensível para os erros mais comuns de conexão/credencial. */
export function explicarErroAd(err) {
  const m = String(err?.message ?? err);
  const code = err?.code;
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|timeout|Timeout/i.test(m) || code === 'ECONNREFUSED') {
    return 'Não consegui falar com o servidor do AD. Confira o endereço (ex.: ldap://dc01.escola.local) e se esta máquina alcança a porta 389 (ou 636 em ldaps).';
  }
  if (err?.code === 49 || err?.name === 'InvalidCredentialsError' || /InvalidCredentials|0x31\b|data 52e/i.test(m)) {
    return 'Usuário ou senha da conta de serviço recusados pelo AD.';
  }
  if (err?.code === 50 || /0x32\b|InsufficientAccess/i.test(m)) {
    return 'A conta de serviço não tem permissão para buscar usuários nessa base.';
  }
  if (/certificate|self.signed|CERT/i.test(m)) {
    return 'Certificado do servidor LDAPS não reconhecido (certificado interno do domínio?). Marque "Aceitar certificado LDAPS não confiável".';
  }
  if (err?.code === 32 || /NoSuchObject|0000208D|0x20\b/i.test(m)) return 'A base de busca (Base DN) não existe no AD. Ex.: DC=escola,DC=local';
  return `Erro do AD: ${m}`;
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

  const client = await conectar(cfg);
  try {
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
    await client.unbind().catch(() => {});
  }
}

/** Testa conexão + credencial + base, e conta quantas pessoas uma busca simples acha. */
export async function testarAD(amostra = 'a') {
  const t0 = Date.now();
  const r = await buscarAD(amostra, 5).catch((err) => {
    if (err.muitos) return [{ nome: '(muitas)' }];
    throw err;
  });
  return { ok: true, ms: Date.now() - t0, exemplos: r.slice(0, 3).map((p) => `${p.nome}${p.tipo ? ` (${p.tipo})` : ''}`) };
}
