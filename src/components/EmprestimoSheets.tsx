import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { AdConfig, Emprestimo, EmprestimoEvento, EmprestimoLinha, HistoricoPessoa, Item, Kit, PendenciaRecusa, Pessoa, TipoPessoa } from '../types';
import {
  ESTADO_EMPRESTIMO,
  TIPO_PESSOA,
  acharPatrimonio,
  bensDoItem,
  chaveDoBem,
  chaveTombo,
  listaTombos,
  normalizeName,
  parsePatrimonios,
  KIT_NOME_MAX,
  prazoTexto,
  problemaPatrimonio,
  respLabel,
  resumoKit,
  tipoPessoaLabel,
} from '../types';
import { api, ApiError, type LinhaDevolucao, type NovoEmprestimo } from '../api';
import { lerLinkDoApp, resolverCodigo, vibrarLeitura } from '../codigos';
import { Sheet } from './Sheet';
import { ScanSheet } from './ScanSheet';
import { Exit } from './Motion';
import { Stepper, toCount } from './fields';
import { Icon, categoryIcon } from './Icons';
import { Avatar, EstadoPill, PessoaChip, SeloPendencia, TipoBadge } from './Emprestimos';
import { ParecidasBox, PendenciasFaixa, RegraPendencia, itensDoEmprestimo, repetirPossivel } from './Pessoas';
import { ItemThumb } from './EstoqueView';
import { LogoMark } from './Logo';
import { SemPermissao, usePerm } from '../permissoes';

// Referências (Mobbin): Mesh/Lyft — busca de pessoa com avatar, nome e e-mail, e a escolhida vira um
// chip removível; Woolworths/Shopee — linha do tempo vertical no detalhe; Grailed — status + ação
// principal fixa no rodapé.

const DIA = 86400000;
const hoje0 = () => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime();
};
const fmtData = (ms: number) =>
  new Date(ms).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const isoDia = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const deIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12).getTime();
};

const ATALHOS: [string, number][] = [
  ['Hoje', 0],
  ['Amanhã', 1],
  ['3 dias', 3],
  ['1 semana', 7],
  ['15 dias', 15],
  ['30 dias', 30],
];

/** Prazo: atalhos (Hoje, Amanhã, 1 semana…) ou uma data. */
export function PrazoPicker({ value, onChange, base = hoje0() }: { value: number; onChange: (ms: number) => void; base?: number }) {
  const dias = Math.round((value - hoje0()) / DIA);
  return (
    <div className="prazo-picker">
      <div className="prazo-chips">
        {ATALHOS.map(([l, d]) => (
          <button
            key={l}
            type="button"
            className={`pill${dias === d ? ' active' : ''}`}
            onClick={() => onChange(base + d * DIA)}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="prazo-data">
        <Icon name="calendar" size={16} />
        <input
          type="date"
          className="field-input"
          value={isoDia(value)}
          min={isoDia(hoje0())}
          onChange={(e) => e.target.value && onChange(deIso(e.target.value))}
          aria-label="Data de devolução"
        />
        <span className="prazo-extenso">{fmtData(value)}</span>
      </div>
    </div>
  );
}


// ------------------------------------------------------------------ responsável (professor(a) ou servidor(a))

/** Quem pode ser responsável por um(a) estudante (o "funcionário" do AD é o servidor). */
const TIPOS_RESPONSAVEL: TipoPessoa[] = ['professor', 'funcionario'];

/** Busca professores e servidores (AD + já usados) ou deixa digitar nome/e-mail de quem não está no AD. */
export function ResponsavelPicker({
  value,
  onChange,
  onAuthError,
  autoFocus,
}: {
  value: Partial<Pessoa> | null;
  onChange: (p: Partial<Pessoa> | null) => void;
  onAuthError: (err: unknown) => void;
  autoFocus?: boolean;
}) {
  const [busca, setBusca] = useState('');
  const [resultados, setResultados] = useState<Pessoa[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [manual, setManual] = useState<null | { nome: string; email: string; setor: string; tipo: TipoPessoa }>(null);
  const seq = useRef(0);

  useEffect(() => {
    const termo = busca.trim();
    const n = ++seq.current;
    if (value || manual) return;
    const t = setTimeout(
      () => {
        setBuscando(true);
        api
          .pessoas(termo, TIPOS_RESPONSAVEL)
          .then((r) => {
            if (n !== seq.current) return;
            setResultados(r.resultados.slice(0, 8));
            setAviso(r.aviso);
          })
          .catch((err) => {
            if (err instanceof ApiError && err.status === 401) onAuthError(err);
          })
          .finally(() => n === seq.current && setBuscando(false));
      },
      termo ? 280 : 0
    );
    return () => clearTimeout(t);
  }, [busca, value, manual, onAuthError]);

  if (value) return <PessoaChip p={{ tipo: 'professor', ...value } as Pessoa} onRemove={() => onChange(null)} />;

  if (manual) {
    const upd = (patch: Partial<typeof manual>) => {
      const m = { ...manual, ...patch };
      setManual(m);
    };
    return (
      <div className="manual-form">
        <div className="manual-head">
          <span className="field-label">Responsável sem cadastro no AD</span>
          <button type="button" className="link-btn" onClick={() => setManual(null)}>Voltar para a busca</button>
        </div>
        <div className="seg-big" role="radiogroup" aria-label="Responsável é">
          {TIPOS_RESPONSAVEL.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={manual.tipo === t} className={manual.tipo === t ? 'active' : ''} onClick={() => upd({ tipo: t })}>
              {t === 'professor' ? 'Professor(a)' : 'Servidor(a)'}
            </button>
          ))}
        </div>
        <input className="field-input" value={manual.nome} onChange={(e) => upd({ nome: e.target.value })} placeholder="Nome *" maxLength={120} autoFocus />
        <div className="manual-grid">
          <input className="field-input" value={manual.setor} onChange={(e) => upd({ setor: e.target.value })} placeholder={manual.tipo === 'professor' ? 'Disciplina' : 'Setor'} maxLength={120} />
          <input className="field-input" type="email" value={manual.email} onChange={(e) => upd({ email: e.target.value })} placeholder="E-mail" maxLength={160} />
        </div>
        <div className="resp-manual-foot">
          <button
            type="button"
            className="btn-ghost"
            disabled={!manual.nome.trim()}
            onClick={() => onChange({ nome: manual.nome.trim(), email: manual.email.trim(), setor: manual.setor.trim(), tipo: manual.tipo, fonte: 'manual' })}
          >
            <Icon name="check" size={15} /> Usar este nome
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pessoa-busca">
      <label className="search-wrap">
        <Icon name="search" />
        <input
          className="search-input"
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar professor(a) ou servidor(a) pelo nome ou login"
          aria-label="Buscar responsável"
          autoFocus={autoFocus}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && resultados[0]) {
              e.preventDefault();
              onChange(resultados[0]);
            }
          }}
        />
        {buscando && <span className="spin" aria-hidden="true" />}
      </label>
      {aviso && <div className="reg-notice" role="alert">{aviso}</div>}
      {resultados.length > 0 && (
        <div className="pessoa-results" role="listbox" aria-label="Professores e servidores">
          {resultados.map((p) => (
            <button key={`${p.fonte}-${p.login || p.id}-${p.nome}`} type="button" role="option" className="pessoa-row" onClick={() => onChange(p)}>
              <Avatar nome={p.nome} tipo={p.tipo} />
              <span className="pessoa-row-txt">
                <span className="pessoa-row-nome">
                  {p.nome} {p.fonte === 'ad' && <span className="ad-tag">AD</span>}
                </span>
                <span className="pessoa-row-sub">{[p.setor, p.login, p.email].filter(Boolean).join(' · ')}</span>
              </span>
              <TipoBadge tipo={p.tipo} />
            </button>
          ))}
        </div>
      )}
      {busca.trim().length >= 2 && !buscando && resultados.length === 0 && !aviso && (
        <div className="field-hint">Nenhum(a) professor(a) ou servidor(a) encontrado(a) com "{busca.trim()}".</div>
      )}
      <button type="button" className="link-btn manual-link" onClick={() => setManual({ nome: busca.trim(), email: '', setor: '', tipo: 'professor' })}>
        <Icon name="user" size={15} /> Responsável que não está no AD
      </button>
    </div>
  );
}

/** Vincular / trocar / tirar o(a) responsável depois do empréstimo feito. */
export function ResponsavelSheet({
  emp,
  onSubmit,
  onAuthError,
  onClose,
}: {
  emp: Emprestimo;
  onSubmit: (r: Partial<Pessoa> | null) => Promise<boolean>;
  onAuthError: (err: unknown) => void;
  onClose: () => void;
}) {
  const [resp, setResp] = useState<Partial<Pessoa> | null>(emp.responsavel ? { ...emp.responsavel } : null);
  const [busy, setBusy] = useState(false);
  const mudou = (resp?.nome ?? '') !== (emp.responsavel?.nome ?? '') || (resp?.id ?? null) !== (emp.responsavel?.id ?? null);
  const salvar = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await onSubmit(resp);
    if (!ok) setBusy(false);
  };
  return (
    <Sheet
      title="Responsável"
      sub={`#${emp.id} · ${emp.pessoa.nome}`}
      onClose={onClose}
      escClose
      dirty={mudou}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy || !mudou} onClick={salvar}>
            {busy ? 'Salvando…' : resp ? 'Salvar responsável' : 'Remover responsável'}
          </button>
        </>
      }
    >
      <p className="field-hint resp-explica">
        Opcional. Quem acompanha o(a) estudante: aparece no termo e recebe cópia das cobranças.
      </p>
      <ResponsavelPicker value={resp} onChange={setResp} onAuthError={onAuthError} autoFocus />
    </Sheet>
  );
}

// ------------------------------------------------------------------ leitura de código (pistola / foto)

/**
 * Aviso da última leitura (fica embaixo do campo): ok = verde, senão âmbar. n muda a cada leitura.
 * linhas: detalhes (ex.: o que do kit ficou de fora).
 */
type Bip = { ok: boolean; t: string; n: number; linhas?: string[] };

function BipMsg({ bip }: { bip: Bip | null }) {
  if (!bip) return null;
  return (
    <div key={bip.n} className={`bip-msg ${bip.ok ? 'ok' : 'warn'}`} role="status">
      <Icon name={bip.ok ? 'check' : 'alert'} size={15} />
      <span className="bip-msg-txt">
        <span>{bip.t}</span>
        {bip.linhas?.map((l) => (
          <span key={l} className="bip-msg-linha">{l}</span>
        ))}
      </span>
    </div>
  );
}

/** Erro embaixo do sheet: rola até ele (o botão fica no rodapé, longe do fim do conteúdo). */
function ErroVisivel({ erro }: { erro: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [erro]);
  return (
    <div ref={ref} className="reg-error" role="alert">
      {erro}
    </div>
  );
}

/** Computador com mouse (onde fica o leitor USB): o campo de leitura pode ganhar o foco sem abrir teclado. */
const temMouse = () => !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

/**
 * Foco no campo de leitura, a menos que a pessoa já esteja digitando em outro campo (ex.: clicou em
 * "Defeito" e logo na Observação): o foco só sai de um botão (ou de lugar nenhum), nunca de outro campo.
 */
const focarSeLivre = (campo: HTMLInputElement | null) => {
  const a = document.activeElement as HTMLElement | null;
  if (!campo || a === campo) return;
  if (a && a !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  campo.focus();
};

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? nome;

// ------------------------------------------------------------------ novo empréstimo

interface Linha {
  itemId: number;
  qtd: string;
  tombos: string[];
  tombosLivre: string;
}

/** Linhas → itens do POST, juntando as do mesmo item (soma a quantidade, une os tombos sem repetir). */
export function juntarLinhas(linhas: Linha[]): { itemId: number; qtd: number; tombos: string }[] {
  const out = new Map<number, { itemId: number; qtd: number; tombos: string[] }>();
  for (const l of linhas) {
    const tombos = [...l.tombos, ...l.tombosLivre.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)];
    const cur = out.get(l.itemId);
    if (cur) {
      cur.qtd += toCount(l.qtd);
      for (const t of tombos) if (!cur.tombos.includes(t)) cur.tombos.push(t);
    } else {
      out.set(l.itemId, { itemId: l.itemId, qtd: toCount(l.qtd), tombos: [...new Set(tombos)] });
    }
  }
  return [...out.values()].map((l) => ({ ...l, tombos: l.tombos.join(', ') }));
}

export function NovoEmprestimoSheet({
  items,
  emprestimos,
  kits,
  initialItemId,
  initialTombo,
  initialPessoa,
  initialLinhas,
  initialKitId,
  versao,
  onSubmit,
  onAdConfig,
  onAuthError,
  onVerEmprestimo,
  onVerPessoa,
  onKits,
  onKitSalvo,
  onClose,
  fecharRef,
  balcao = false,
}: {
  /** computador de autoatendimento: sem histórico da pessoa, sem kits/AD para gerenciar, sem liberar atraso */
  balcao?: boolean;
  items: Item[];
  /** o App guarda aqui o "fechar" do sheet (o Esc pergunta antes de descartar, como o Cancelar) */
  fecharRef?: MutableRefObject<(() => void) | null>;
  /** empréstimos (para saber quais tombos já estão fora, e com quem) */
  emprestimos: Emprestimo[];
  /** kits de empréstimo: atalhos que põem vários itens na lista de uma vez */
  kits: Kit[];
  /** aberto pela etiqueta/QR de um kit (ou "Emprestar" na tela de kits): o kit já entra na lista */
  initialKitId?: number;
  /** "Gerenciar" kits (abre a tela de kits por cima) */
  onKits: () => void;
  /** "Salvar como kit" criou um kit */
  onKitSalvo: (kit: Kit) => void;
  initialItemId?: number;
  /** o item foi aberto lendo este tombo: ele já vem marcado (se não estiver emprestado) */
  initialTombo?: string;
  /** "Novo empréstimo para esta pessoa" (histórico da pessoa) */
  initialPessoa?: Partial<Pessoa>;
  /** "Repetir último empréstimo": os mesmos itens */
  initialLinhas?: { itemId: number; qtd: number }[];
  /** muda a cada alteração de empréstimo (ex.: devolução feita pelo "Ver"): relê as pendências */
  versao: number;
  /** pode lançar ApiError 'pessoa_com_pendencia' / 'pendencia_bloqueada' / 'justificativa_obrigatoria' */
  onSubmit: (data: NovoEmprestimo) => Promise<boolean>;
  onAdConfig: () => void;
  onAuthError: (err: unknown) => void;
  onVerEmprestimo: (id: number) => void;
  onVerPessoa: (id: number) => void;
  onClose: () => void;
}) {
  const perm = usePerm();
  const podeAd = perm.pode('ad.configurar');
  const podeKit = perm.pode('kits.gerenciar');
  const [pessoa, setPessoaState] = useState<Partial<Pessoa> | null>(initialPessoa ?? null);
  /** histórico de quem vai levar (pendências, último empréstimo, regra) */
  const [hist, setHist] = useState<HistoricoPessoa | null>(null);
  /** 409/403 do servidor: a pessoa tem atraso (cadastro à mão que o servidor reconheceu, atraso novo…) */
  const [recusa, setRecusa] = useState<PendenciaRecusa | null>(null);
  const [justificativa, setJustificativa] = useState('');
  const [repetirAviso, setRepetirAviso] = useState('');
  const [busca, setBusca] = useState('');
  const [resultados, setResultados] = useState<Pessoa[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [adOn, setAdOn] = useState<boolean | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [manual, setManual] = useState<null | { nome: string; tipo: TipoPessoa; setor: string; matricula: string; email: string; telefone: string }>(null);
  const [linhas, setLinhas] = useState<Linha[]>(() => {
    if (!initialItemId) return (initialLinhas ?? []).map((l) => ({ itemId: l.itemId, qtd: String(l.qtd), tombos: [], tombosLivre: '' }));
    const it = items.find((i) => i.id === initialItemId);
    const rows = parsePatrimonios(it?.patrimonios ?? '');
    const p = initialTombo ? acharPatrimonio(rows, initialTombo) : null;
    const k = initialTombo ? chaveDoBem(rows, initialTombo) : '';
    const fora = emprestimos.some((e) => e.itens.some((l) => l.itemId === initialItemId && l.tombosFora?.some((t) => chaveDoBem(rows, t) === k)));
    const livre = !!p && !fora && problemaPatrimonio(p.obs) !== 'perdido';
    return [{ itemId: initialItemId, qtd: '1', tombos: livre && initialTombo ? [initialTombo] : [], tombosLivre: '' }];
  });
  const [responsavel, setResponsavel] = useState<Partial<Pessoa> | null>(null);
  const [itemBusca, setItemBusca] = useState('');
  // padrão: devolver hoje (a maioria dos empréstimos volta no mesmo dia)
  const [prazo, setPrazo] = useState(() => hoje0());
  const [finalidade, setFinalidade] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const buscaRef = useRef<HTMLInputElement>(null);
  const itemRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  /** linhas atuais (a pistola pode mandar duas leituras antes de a tela atualizar) */
  const linhasRef = useRef(linhas);
  linhasRef.current = linhas;
  const [bip, setBip] = useState<Bip | null>(null);
  /** linhas que acabaram de receber uma leitura ou um kit (piscam) */
  const [destaque, setDestaque] = useState<{ ids: number[]; n: number } | null>(null);
  const [scan, setScan] = useState(false);
  /** kits tocados/bipados (o nome vai para o empréstimo; o servidor ignora o kit cujos itens saíram todos da lista) */
  const [kitsUsados, setKitsUsados] = useState<number[]>([]);
  const kitsUsadosRef = useRef(kitsUsados);
  /** "Salvar como kit": nome digitado (null = fechado) */
  const [nomeKit, setNomeKit] = useState<string | null>(null);
  const [erroKit, setErroKit] = useState('');
  const [busyKit, setBusyKit] = useState(false);

  useEffect(() => {
    // já com a pessoa (aberto pelo histórico dela): o foco vai direto para o campo de leitura
    if (!pessoa) buscaRef.current?.focus();
    else if (temMouse()) itemRef.current?.focus();
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /**
   * Devolve o foco ao campo "Adicionar item" (computador com leitor USB): depois de escolher a pessoa,
   * tocar num kit etc., a próxima leitura da pistola cai no campo, e não num botão (o Enter repetiria o
   * botão) nem no nada.
   */
  const focarLeitura = () => {
    if (temMouse()) requestAnimationFrame(() => focarSeLivre(itemRef.current));
  };
  // a cada leitura, o campo (com o aviso) fica à vista: as linhas novas o empurram para baixo
  useEffect(() => {
    if (bip) itemRef.current?.closest('.item-add')?.scrollIntoView({ block: 'nearest' });
  }, [bip]);
  // o destaque da linha lida dura pouco (não parece "selecionada" depois)
  useEffect(() => {
    if (!destaque) return;
    const t = setTimeout(() => setDestaque(null), 1600);
    return () => clearTimeout(t);
  }, [destaque]);

  const setPessoa = (p: Partial<Pessoa> | null) => {
    setPessoaState(p);
    setHist(null);
    setRecusa(null);
    setJustificativa('');
    setRepetirAviso('');
    setErro('');
    // a busca (ou o botão da pessoa) some quando ela é escolhida: o foco não pode ir para o nada
    if (p) focarLeitura();
    else requestAnimationFrame(() => buscaRef.current?.focus());
  };
  // mudou o cadastro à mão: a recusa anterior era de outra pessoa
  useEffect(() => {
    setRecusa(null);
  }, [manual]);

  // pendências e histórico de quem vai levar (já cadastrada aqui, ou reconhecida pelo servidor no 409)
  const pessoaId = pessoa?.id ?? recusa?.pessoa.id ?? null;
  useEffect(() => {
    if (!pessoaId || balcao) {
      setHist(null);
      return;
    }
    let vivo = true;
    api
      .historicoPessoa(pessoaId)
      .then((h) => vivo && setHist(h))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) onAuthError(err);
      });
    return () => {
      vivo = false;
    };
    // relê também a cada recusa: o histórico carregado antes pode não ter o atraso que o servidor viu
  }, [pessoaId, versao, recusa, onAuthError, balcao]);
  // o servidor recusou (409) com o usuário lá embaixo, no botão: traz a faixa à vista
  const faixaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!recusa || !hist) return;
    const suave = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    faixaRef.current?.scrollIntoView({ block: 'center', behavior: suave ? 'smooth' : 'auto' });
  }, [recusa, hist]);
  const atrasados = hist?.pendencias.atrasados ?? recusa?.atrasados ?? [];
  const regra = hist?.regra ?? (recusa ? { modo: recusa.modo, podeLiberar: recusa.podeLiberar } : null);
  const temAtraso = atrasados.length > 0;
  const bloqueado = temAtraso && regra?.modo === 'bloquear' && !regra.podeLiberar;
  const liberar = temAtraso && regra?.modo === 'bloquear' && !!regra.podeLiberar;
  const repetir = repetirPossivel(hist, items);
  const repetirUltimo = () => {
    if (!repetir) return;
    const { ultimo, linhas: ls, faltam } = repetir;
    setLinhas(ls.map((l) => ({ itemId: l.itemId, qtd: String(l.qtd), tombos: [], tombosLivre: '' })));
    setRepetirAviso(faltam.length ? `Sem unidade disponível agora: ${faltam.join(', ')}.` : '');
    if (ultimo.responsavel && !responsavel && (pessoa?.tipo ?? manual?.tipo) === 'estudante') {
      setResponsavel({ ...ultimo.responsavel, fonte: ultimo.responsavel.login ? 'ad' : 'manual' });
    }
  };

  // busca de pessoas (AD + já usadas), com atraso para não consultar o AD a cada letra
  useEffect(() => {
    const termo = busca.trim();
    const n = ++seq.current;
    if (pessoa) return;
    const t = setTimeout(
      () => {
        setBuscando(true);
        api
          .pessoas(termo)
          .then((r) => {
            if (n !== seq.current) return;
            setResultados(r.resultados);
            setAviso(r.aviso);
            setAdOn(r.adConfigurado);
          })
          .catch((err) => {
            if (err instanceof ApiError && err.status === 401) onAuthError(err);
          })
          .finally(() => n === seq.current && setBuscando(false));
      },
      termo ? 280 : 0
    );
    return () => clearTimeout(t);
  }, [busca, pessoa, onAuthError]);

  const itemOf = (id: number) => items.find((i) => i.id === id);
  const sugestoesItens = useMemo(() => {
    const k = normalizeName(itemBusca);
    if (!k) return [];
    return items
      .filter((i) => i.qty > 0 && !linhas.some((l) => l.itemId === i.id))
      .filter((i) => normalizeName(`${i.name} ${i.patrimonios} ${i.category}`).includes(k))
      .slice(0, 6);
  }, [itemBusca, items, linhas]);
  /** kits cujo nome tem o texto digitado ("apresent…"): tocar põe o kit inteiro */
  const sugestoesKits = useMemo(() => {
    const k = normalizeName(itemBusca);
    if (k.length < 2) return [];
    return kits.filter((x) => normalizeName(x.nome).includes(k)).slice(0, 3);
  }, [itemBusca, kits]);
  /** o texto digitado é um tombo / nº de série exato: a sugestão marca aquele tombo */
  const sugestaoTombo = useMemo(() => {
    const r = itemBusca.trim().length >= 3 ? resolverCodigo(itemBusca, items) : null;
    return r?.item && r.tombo ? r : null;
  }, [itemBusca, items]);

  // tombos que estão fora agora, por item (chave do bem → com quem): os chips mostram desabilitados
  const foraPorItem = useMemo(() => {
    const m = new Map<number, Map<string, { pessoa: string; id: number }>>();
    for (const e of emprestimos) {
      for (const l of e.itens) {
        if (!l.tombosFora?.length) continue;
        const rows = parsePatrimonios(items.find((i) => i.id === l.itemId)?.patrimonios ?? '');
        const doItem = m.get(l.itemId) ?? new Map<string, { pessoa: string; id: number }>();
        for (const t of l.tombosFora) doItem.set(chaveDoBem(rows, t), { pessoa: e.pessoa.nome, id: e.id });
        m.set(l.itemId, doItem);
      }
    }
    return m;
  }, [emprestimos, items]);

  /** Bens do item para os chips: livres primeiro, depois os com defeito; os fora ou perdidos por último. */
  const bensDe = (it: Item) => {
    const fora = foraPorItem.get(it.id);
    const lista = bensDoItem(it).map(({ rotulo, p }) => ({
      rotulo,
      serie: p.serie,
      obs: p.obs,
      fora: fora?.get(chaveTombo(rotulo)),
      prob: problemaPatrimonio(p.obs),
    }));
    const ordem = (b: (typeof lista)[number]) => (b.fora || b.prob === 'perdido' ? 2 : b.prob === 'defeito' ? 1 : 0);
    return lista.sort((a, b) => ordem(a) - ordem(b));
  };

  const setLinha = (i: number, patch: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const trocarLinhas = (novas: Linha[]) => {
    linhasRef.current = novas;
    setLinhas(novas);
  };
  const avisar = (ok: boolean, t: string, itemId?: number | number[], detalhes?: string[]) => {
    vibrarLeitura(ok);
    setBip((b) => ({ ok, t, n: (b?.n ?? 0) + 1, linhas: detalhes }));
    const ids = itemId == null ? [] : Array.isArray(itemId) ? itemId : [itemId];
    if (ids.length) setDestaque((d) => ({ ids, n: (d?.n ?? 0) + 1 }));
  };

  /**
   * Kit (atalho, etiqueta KIT-n ou QR): põe todos os itens na lista, somando aos que já estão. O que não
   * tem unidade em uso suficiente entra só com o que há (ou fica de fora) e é avisado, sem travar o resto.
   */
  const adicionarKit = (kit: Kit) => {
    const deNovo = kitsUsadosRef.current.includes(kit.id) && kit.itens.some((x) => linhasRef.current.some((l) => l.itemId === x.itemId));
    let atuais = linhasRef.current;
    const ids: number[] = [];
    const fora: string[] = [];
    for (const x of kit.itens) {
      const it = itemOf(x.itemId);
      if (!it) {
        fora.push(`${x.item ?? `Item nº ${x.itemId}`}: não existe mais — tirado do kit`);
        continue;
      }
      const idx = atuais.findIndex((l) => l.itemId === it.id);
      const cur = idx >= 0 ? toCount(atuais[idx].qtd) : 0;
      const n = Math.min(x.qtd, Math.max(0, it.qty - cur));
      if (n < x.qtd) {
        fora.push(
          n === 0
            ? it.qty < 1
              ? `${it.name}: nenhuma unidade disponível — tirado do kit`
              : `${it.name}: só ${it.qty} disponível${cur ? ' (já na lista)' : ''} — tirado do kit`
            : `${it.name}: só ${it.qty} disponível — ${n} de ${x.qtd} na lista`
        );
      }
      if (n === 0) continue;
      ids.push(it.id);
      atuais =
        idx >= 0
          ? atuais.map((l, j) => (j === idx ? { ...l, qtd: String(cur + n) } : l))
          : [...atuais, { itemId: it.id, qtd: String(n), tombos: [], tombosLivre: '' }];
    }
    trocarLinhas(atuais);
    if (ids.length && !kitsUsadosRef.current.includes(kit.id)) {
      kitsUsadosRef.current = [...kitsUsadosRef.current, kit.id];
      setKitsUsados(kitsUsadosRef.current);
    }
    const total = kit.itens.length;
    // o mesmo kit outra vez soma mais um: a mensagem diz isso e mostra como ficou
    const comoFicou = ids
      .map((id) => `${itemOf(id)?.name ?? `Item nº ${id}`} ${atuais.find((l) => l.itemId === id)?.qtd ?? ''}`.trim())
      .join(', ');
    const titulo = !ids.length
      ? `Kit ${kit.nome}: nada disponível agora`
      : deNovo
        ? `Kit ${kit.nome} somado de novo${fora.length ? ` (${ids.length} de ${total} ${total === 1 ? 'item' : 'itens'})` : ''}: ${comoFicou}`
        : fora.length
          ? `Kit ${kit.nome}: ${ids.length} de ${total} ${total === 1 ? 'item' : 'itens'} na lista`
          : `Kit ${kit.nome}: ${total} ${total === 1 ? 'item' : 'itens'} na lista`;
    avisar(fora.length === 0, titulo, ids, fora);
  };
  // aberto pela etiqueta/QR do kit (ou "Emprestar" na tela de kits): o kit já entra na lista
  const kitInicial = useRef(initialKitId);
  useEffect(() => {
    const id = kitInicial.current;
    kitInicial.current = undefined;
    if (id == null) return;
    const k = kits.find((x) => x.id === id);
    if (k) adicionarKit(k);
    else avisar(false, 'Este kit não existe mais (foi excluído?)');
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Leitura (pistola + Enter, foto ou tombo digitado inteiro): tombo exato → o item com aquele tombo
   * marcado (já na lista: marca o chip e a quantidade vira o nº de tombos); etiqueta ITEM-n ou QR do
   * app → o item (já na lista: +1). false = não é código: a busca por texto decide.
   */
  const adicionarPorCodigo = (texto: string): boolean => {
    const r = resolverCodigo(texto, items, kits);
    if (!r) return false;
    if (r.inexistente) {
      avisar(
        false,
        r.inexistente === 'item'
          ? 'Este item não existe mais (foi apagado?)'
          : r.inexistente === 'kit'
            ? `${r.codigo}: este kit não existe mais (foi excluído?)`
            : `${r.codigo}: etiqueta de local, não de item`
      );
      return true;
    }
    if (r.kit) {
      adicionarKit(r.kit);
      return true;
    }
    if (r.local || !r.item) {
      avisar(false, `Etiqueta de local (${r.local}): leia a etiqueta do item ou o tombo`);
      return true;
    }
    const it = r.item;
    const atuais = linhasRef.current;
    const idx = atuais.findIndex((l) => l.itemId === it.id);
    if (r.tombo) {
      const k = chaveTombo(r.tombo);
      const fora = foraPorItem.get(it.id)?.get(k);
      if (fora) {
        avisar(false, `Tombo ${r.tombo} já está emprestado (#${fora.id}, ${fora.pessoa})`);
        return true;
      }
      const obs = r.patrimonio?.obs ?? '';
      if (problemaPatrimonio(obs) === 'perdido') {
        avisar(false, `Tombo ${r.tombo}: ${obs}`);
        return true;
      }
      if (idx >= 0 && atuais[idx].tombos.some((t) => chaveTombo(t) === k)) {
        avisar(false, `Tombo ${r.tombo} já está na lista`, it.id);
        return true;
      }
      const tombos = idx >= 0 ? [...atuais[idx].tombos, r.tombo] : [r.tombo];
      if (tombos.length > it.qty) {
        avisar(false, `${it.name}: só há ${it.qty} ${it.unit} em condições de uso`, idx >= 0 ? it.id : undefined);
        return true;
      }
      trocarLinhas(
        idx >= 0
          ? atuais.map((l, j) => (j === idx ? { ...l, tombos, qtd: String(tombos.length) } : l))
          : [...atuais, { itemId: it.id, qtd: '1', tombos, tombosLivre: '' }]
      );
      const defeito = problemaPatrimonio(obs) === 'defeito';
      avisar(!defeito, defeito ? `Tombo ${r.tombo} (${it.name}): atenção, "${obs}" no patrimônio` : `Tombo ${r.tombo} · ${it.name}`, it.id);
      return true;
    }
    if (it.qty < 1) {
      avisar(false, `${it.name}: nenhuma unidade em condições de uso`);
      return true;
    }
    if (idx >= 0) {
      const n = toCount(atuais[idx].qtd) + 1;
      if (n > it.qty) {
        avisar(false, `${it.name}: só há ${it.qty} ${it.unit} em condições de uso`, it.id);
        return true;
      }
      trocarLinhas(atuais.map((l, j) => (j === idx ? { ...l, qtd: String(n) } : l)));
      avisar(true, `${it.name}: ${n} ${it.unit}`, it.id);
    } else {
      trocarLinhas([...atuais, { itemId: it.id, qtd: '1', tombos: [], tombosLivre: '' }]);
      avisar(true, `${it.name} adicionado`, it.id);
    }
    return true;
  };
  const adicionarItem = (it: Item) => {
    trocarLinhas([...linhasRef.current, { itemId: it.id, qtd: '1', tombos: [], tombosLivre: '' }]);
    setItemBusca('');
    setBip(null);
  };
  const dirty = !!pessoa || linhas.length > 0 || !!manual;
  // mudou algo desde que abriu (o item ou a pessoa que já vieram preenchidos não contam): Cancelar, ✕ e Esc
  // perguntam antes de descartar
  const retrato = JSON.stringify([pessoa?.nome ?? null, manual, linhas, responsavel?.nome ?? null, finalidade.trim(), justificativa.trim(), nomeKit]);
  const retratoInicial = useRef(retrato);
  const alterado = retrato !== retratoInicial.current;
  const fechar = () => {
    if (alterado && !window.confirm('Descartar este empréstimo? A pessoa e os itens escolhidos não serão guardados.')) return;
    onClose();
  };
  if (fecharRef) fecharRef.current = fechar;

  // "Salvar como kit": 2+ itens diferentes na lista e nenhum kit com exatamente estes itens e quantidades
  const juntos = juntarLinhas(linhas).map((l) => ({ itemId: l.itemId, qtd: Math.max(1, l.qtd) }));
  const composicao = (xs: { itemId: number; qtd: number }[]) => xs.map((x) => `${x.itemId}:${x.qtd}`).sort().join(',');
  const kitIgual = kits.some((k) => composicao(k.itens) === composicao(juntos));
  const salvarComoKit = podeKit && juntos.length >= 2 && !kitIgual;
  const salvarKit = async () => {
    const nome = (nomeKit ?? '').trim().replace(/\s+/g, ' ');
    if (busyKit || !nome) return;
    setBusyKit(true);
    setErroKit('');
    try {
      const k = await api.criarKit({ nome, descricao: '', itens: juntos });
      onKitSalvo(k);
      // o kit novo é exatamente esta lista: o empréstimo passa a sair "do kit X" (e não dos que ajudaram a montá-la)
      kitsUsadosRef.current = [k.id];
      setKitsUsados([k.id]);
      setNomeKit(null);
      focarLeitura();
      avisar(true, `Kit "${k.nome}" salvo: aparece nos atalhos acima (e em Empréstimos → Kits)`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) onAuthError(err);
      else setErroKit(err instanceof Error ? err.message : 'Não deu para salvar o kit');
    } finally {
      setBusyKit(false);
    }
  };

  const escolherManual = () => {
    setManual({ nome: busca.trim(), tipo: 'estudante', setor: '', matricula: '', email: '', telefone: '' });
  };

  const salvar = async () => {
    if (busy) return;
    setErro('');
    const p = pessoa ?? (manual && manual.nome.trim() ? { ...manual, nome: manual.nome.trim(), fonte: 'manual' as const } : null);
    if (!p) return setErro('Escolha para quem é o empréstimo.');
    if (!linhas.length) return setErro('Adicione ao menos um item.');
    for (const l of linhas) {
      const it = itemOf(l.itemId);
      if (!it) return setErro('Um dos itens não existe mais.');
      if (toCount(l.qtd) < 1) return setErro(`${it.name}: quantidade deve ser pelo menos 1.`);
    }
    // o mesmo item em mais de uma linha vira uma linha só (quantidades somadas, tombos juntos)
    const itens = juntarLinhas(linhas);
    for (const l of itens) {
      const it = itemOf(l.itemId);
      if (it && l.qtd > it.qty) return setErro(`${it.name}: só há ${it.qty} ${it.unit} em condições de uso.`);
    }
    if (bloqueado) return setErro('Bloqueado pela regra do setor: esta pessoa tem empréstimo atrasado.');
    if (liberar && !justificativa.trim()) return setErro('Escreva o motivo da liberação.');
    setBusy(true);
    try {
      const ok = await onSubmit({
        pessoa: p,
        responsavel: p.tipo === 'estudante' ? responsavel : null,
        itens,
        prazo,
        finalidade: finalidade.trim(),
        ...(temAtraso ? { confirmarPendencia: true, justificativa: justificativa.trim() } : {}),
        ...(kitsUsados.length ? { kits: kitsUsados } : {}),
      });
      if (!ok) setBusy(false);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && (err.code === 'pessoa_com_pendencia' || err.code === 'pendencia_bloqueada') && err.data) {
        // até o histórico ser relido, valem os atrasados que o servidor mandou
        setHist(null);
        setRecusa(err.data as unknown as PendenciaRecusa);
        setErro(
          err.code === 'pendencia_bloqueada'
            ? err.message
            : `${err.message.split(':')[0]}. Confira acima e, se for o caso, confirme no botão.`
        );
      } else if (err instanceof ApiError) {
        // tombo já emprestado / inexistente / a mais: a mensagem do servidor diz qual
        setErro(err.message);
      }
    }
  };
  const rotulo = busy
    ? 'Registrando…'
    : !temAtraso
      ? 'Emprestar'
      : bloqueado
        ? 'Bloqueado: tem atraso'
        : liberar
          ? 'Liberar e emprestar'
          : 'Emprestar mesmo assim';

  return (
    <Sheet
      title={balcao ? 'Pegar emprestado' : 'Novo empréstimo'}
      sub={balcao ? 'Seu nome, o que vai levar e até quando vai devolver' : 'Para quem, o quê e até quando'}
      onClose={fechar}
      dirty={dirty}
      wide
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={fechar}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className={`btn-save${temAtraso ? ' warn' : ''}`} disabled={busy || bloqueado} onClick={salvar}>
            {temAtraso && !busy && <Icon name={bloqueado ? 'lock' : 'alert'} size={16} />}
            {rotulo}
          </button>
        </>
      }
    >
      {/* 1. Pessoa */}
      <section className="emp-sec">
        <div className="emp-sec-title"><span className="emp-step">1</span> Para quem</div>
        {pessoa ? (
          <PessoaChip p={pessoa as Pessoa} onRemove={() => setPessoa(null)} />
        ) : manual ? (
          <div className="manual-form">
            <div className="manual-head">
              <span className="field-label">Pessoa sem cadastro no AD</span>
              <button type="button" className="link-btn" onClick={() => setManual(null)}>Voltar para a busca</button>
            </div>
            <input className="field-input" value={manual.nome} onChange={(e) => setManual({ ...manual, nome: e.target.value })} placeholder="Nome completo *" maxLength={120} autoFocus />
            {/* logo abaixo do nome: à vista enquanto se digita (no celular, com o teclado aberto) */}
            <ParecidasBox
              dados={{ nome: manual.nome, tipo: manual.tipo, setor: manual.setor, matricula: manual.matricula, email: manual.email }}
              onUsar={(p) => {
                setManual(null);
                setPessoa(p);
              }}
              onAuthError={onAuthError}
            />
            <div className="seg-big seg-4">
              {TIPO_PESSOA.map((t) => (
                <button key={t.value} type="button" className={manual.tipo === t.value ? 'active' : ''} onClick={() => setManual({ ...manual, tipo: t.value })}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="manual-grid">
              <input className="field-input" value={manual.setor} onChange={(e) => setManual({ ...manual, setor: e.target.value })} placeholder={manual.tipo === 'estudante' ? 'Turma (ex.: 2º Ano A)' : 'Setor / disciplina'} maxLength={120} />
              <input className="field-input" value={manual.matricula} onChange={(e) => setManual({ ...manual, matricula: e.target.value })} placeholder="Matrícula" maxLength={60} />
              <input className="field-input" type="email" value={manual.email} onChange={(e) => setManual({ ...manual, email: e.target.value })} placeholder="E-mail" maxLength={160} />
              <input className="field-input" type="tel" value={manual.telefone} onChange={(e) => setManual({ ...manual, telefone: e.target.value })} placeholder="Telefone" maxLength={40} />
            </div>
          </div>
        ) : (
          <div className="pessoa-busca">
            <label className="search-wrap">
              <Icon name="search" />
              <input
                ref={buscaRef}
                className="search-input"
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder={balcao ? 'Digite seu nome, matrícula ou login' : adOn ? 'Nome, login, matrícula ou e-mail (Active Directory)' : 'Nome, matrícula ou e-mail'}
                aria-label="Buscar pessoa"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && resultados[0]) {
                    e.preventDefault();
                    setPessoa(resultados[0]);
                  }
                }}
              />
              {buscando && <span className="spin" aria-hidden="true" />}
            </label>
            {adOn === false && !balcao && (
              <div className="field-hint">
                Active Directory não configurado: a busca mostra só quem já pegou algo emprestado.{' '}
                {podeAd ? (
                  <button type="button" className="link-btn" onClick={onAdConfig}>Configurar o AD</button>
                ) : (
                  'Peça ao administrador para configurar.'
                )}
              </div>
            )}
            {aviso && <div className="reg-notice" role="alert">{aviso}</div>}
            {resultados.length > 0 && (
              <div className="pessoa-results" role="listbox">
                <div className="pessoa-results-head">
                  {busca.trim() ? `${resultados.length} ${resultados.length === 1 ? 'pessoa encontrada' : 'pessoas encontradas'}` : 'Usadas recentemente'}
                </div>
                {resultados.map((p) => (
                  <button key={`${p.fonte}-${p.login || p.id}-${p.nome}`} type="button" role="option" className="pessoa-row" onClick={() => setPessoa(p)}>
                    <Avatar nome={p.nome} tipo={p.tipo} />
                    <span className="pessoa-row-txt">
                      <span className="pessoa-row-nome">
                        {p.nome} {p.fonte === 'ad' && <span className="ad-tag">AD</span>}
                        <SeloPendencia p={p.pendencias} />
                      </span>
                      <span className="pessoa-row-sub">{[p.setor, p.login, p.email].filter(Boolean).join(' · ')}</span>
                    </span>
                    <TipoBadge tipo={p.tipo} />
                  </button>
                ))}
              </div>
            )}
            {busca.trim().length >= 2 && !buscando && resultados.length === 0 && !aviso && (
              <div className="field-hint">Ninguém encontrado com "{busca.trim()}".</div>
            )}
            <button type="button" className="link-btn manual-link" onClick={escolherManual}>
              <Icon name="user" size={15} /> Cadastrar pessoa que não está no AD
            </button>
          </div>
        )}
        <div ref={faixaRef} className="pend-bloco">
          {hist && (pessoa || recusa) && (
            <PendenciasFaixa hist={hist} onVerEmprestimo={onVerEmprestimo} onVerHistorico={() => onVerPessoa(hist.pessoa.id)} />
          )}
          {temAtraso && regra && (
            <RegraPendencia
              modo={regra.modo}
              podeLiberar={regra.podeLiberar}
              justificativa={justificativa}
              onJustificativa={setJustificativa}
              focar={liberar && temMouse()}
            />
          )}
        </div>
        {repetir && linhas.length === 0 && (pessoa || recusa) && (
          <button type="button" className="repetir-btn" onClick={repetirUltimo}>
            <Icon name="repeat" size={16} />
            <span className="repetir-txt">
              <b>Repetir último empréstimo</b>
              <span>{itensDoEmprestimo(repetir.ultimo)}</span>
            </span>
          </button>
        )}
        {(pessoa?.tipo ?? manual?.tipo) === 'estudante' && (pessoa || manual?.nome.trim()) && (
          <div className="resp-bloco">
            <div className="resp-titulo">
              Responsável: professor(a) ou servidor(a) <span className="opcional">opcional</span>
            </div>
            {!responsavel && hist?.responsaveis[0] && (
              <div className="resp-sugestao">
                <span>
                  Nos últimos empréstimos: <b>{hist.responsaveis[0].nome}</b>
                </span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    const r = hist.responsaveis[0];
                    setResponsavel({ id: r.id, nome: r.nome, email: r.email, setor: r.setor, login: r.login, tipo: r.tipo, fonte: r.login ? 'ad' : 'manual' });
                  }}
                >
                  Usar
                </button>
              </div>
            )}
            <ResponsavelPicker value={responsavel} onChange={setResponsavel} onAuthError={onAuthError} />
          </div>
        )}
      </section>

      {/* 2. Itens */}
      <section className="emp-sec">
        <div className="emp-sec-title"><span className="emp-step">2</span> O que vai levar</div>
        {kits.length > 0 && (
          <div className="kit-atalhos" role="group" aria-label="Kits">
            {kits.map((k) => {
              const usado = kitsUsados.includes(k.id) && k.itens.some((x) => linhas.some((l) => l.itemId === x.itemId));
              return (
                <button
                  key={k.id}
                  type="button"
                  className={`kit-chip${usado ? ' usado' : ''}`}
                  onClick={() => {
                    adicionarKit(k);
                    focarLeitura();
                  }}
                  title={`${resumoKit(k, items)}${usado ? ' — tocar de novo soma mais um kit' : ''}`}
                >
                  <Icon name={usado ? 'check' : 'kit'} size={15} />
                  <span className="kit-chip-nome">{k.nome}</span>{' '}
                  <span className="kit-chip-n">· {k.itens.length} {k.itens.length === 1 ? 'item' : 'itens'}</span>
                </button>
              );
            })}
            {!balcao && (
              <button type="button" className="link-btn kit-gerenciar" onClick={onKits}>
                {podeKit ? 'Gerenciar' : 'Ver kits'}
              </button>
            )}
          </div>
        )}
        {linhas.map((l, i) => {
          const it = itemOf(l.itemId);
          if (!it) return null;
          const bens = bensDe(it);
          const marcado = (b: { rotulo: string }) => l.tombos.some((t) => chaveTombo(t) === chaveTombo(b.rotulo));
          const marcadosComDefeito = bens.filter((b) => b.prob === 'defeito' && !b.fora && marcado(b));
          // marcado aqui, mas alguém emprestou nesse meio tempo (a lista foi relida): precisa desmarcar
          const marcadosFora = bens.filter((b) => b.fora && marcado(b));
          const pisca = destaque?.ids.includes(l.itemId) ? ` bip-${destaque.n % 2 ? 'a' : 'b'}` : '';
          return (
            <div key={l.itemId} className={`emp-linha${pisca}`}>
              <ItemThumb item={it} className="row-foto" />
              <div className="emp-linha-info">
                <div className="emp-linha-nome">{it.name}</div>
                <div className="emp-linha-sub">{it.qty} {it.unit} em condições de uso{it.location ? ` · ${it.location}` : ''}</div>
                {bens.length > 0 ? (
                  <div className="tombo-chips" aria-label="Tombos">
                    {bens.map((b) => {
                      const on = l.tombos.some((t) => chaveTombo(t) === chaveTombo(b.rotulo));
                      const bloqueado = !on && (!!b.fora || b.prob === 'perdido');
                      const title = b.fora
                        ? `Com ${b.fora.pessoa} (empréstimo #${b.fora.id})`
                        : [b.serie, b.obs].filter(Boolean).join(' · ') || undefined;
                      return (
                        <button
                          key={b.rotulo}
                          type="button"
                          className={`tombo-chip${on ? ' on' : ''}${b.prob === 'defeito' ? ' def' : ''}${bloqueado ? ' fora' : ''}${on && b.fora ? ' conflito' : ''}`}
                          aria-pressed={on}
                          disabled={bloqueado}
                          title={title}
                          onClick={() => {
                            const tombos = on ? l.tombos.filter((x) => chaveTombo(x) !== chaveTombo(b.rotulo)) : [...l.tombos, b.rotulo];
                            setLinha(i, { tombos, qtd: String(Math.max(1, tombos.length || toCount(l.qtd))) });
                          }}
                        >
                          {on ? <Icon name="check" size={12} /> : b.prob === 'defeito' && !bloqueado ? <Icon name="alert" size={12} /> : null}
                          <span>{b.rotulo}</span>
                          {(bloqueado || b.fora) && <span className="tombo-chip-q">{b.fora ? `com ${primeiroNome(b.fora.pessoa)}` : 'perdido'}</span>}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    className="field-input tombo-livre"
                    value={l.tombosLivre}
                    onChange={(e) => setLinha(i, { tombosLivre: e.target.value })}
                    placeholder="Tombo / nº de série (opcional)"
                    maxLength={300}
                  />
                )}
                {marcadosFora.map((b) => (
                  <div key={b.rotulo} className="field-hint tombo-aviso conflito" role="alert">
                    <Icon name="alert" size={13} /> Tombo {b.rotulo} já está com {b.fora!.pessoa} (empréstimo #{b.fora!.id}): desmarque para emprestar.
                  </div>
                ))}
                {marcadosComDefeito.map((b) => (
                  <div key={b.rotulo} className="field-hint warn tombo-aviso" role="note">
                    <Icon name="alert" size={13} /> Tombo {b.rotulo}: "{b.obs}" no patrimônio — confira antes de entregar.
                  </div>
                ))}
              </div>
              <div className="emp-linha-qtd">
                <Stepper label="" value={l.qtd} onChange={(v) => setLinha(i, { qtd: v })} hint="" />
                <button type="button" className="link-btn danger" onClick={() => setLinhas((ls) => ls.filter((_, j) => j !== i))}>
                  Tirar
                </button>
              </div>
            </div>
          );
        })}
        <div className="item-add">
          <div className="item-add-row">
            <label className="search-wrap">
              <Icon name="plus" />
              <input
                ref={itemRef}
                className="search-input"
                value={itemBusca}
                onChange={(e) => setItemBusca(e.target.value)}
                placeholder={linhas.length ? 'Outro item, tombo ou etiqueta' : 'Item (notebook, cabo HDMI…), tombo ou etiqueta'}
                aria-label="Adicionar item"
                autoComplete="off"
                enterKeyHint="go"
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  // leitor USB ("pistola"): digita o código e aperta Enter; o campo limpa para a próxima leitura
                  const v = e.currentTarget.value;
                  if (!v.trim()) return;
                  if (adicionarPorCodigo(v)) setItemBusca('');
                  else if (sugestoesItens[0]) adicionarItem(sugestoesItens[0]);
                  else if (sugestoesKits[0]) {
                    adicionarKit(sugestoesKits[0]);
                    setItemBusca('');
                  }
                }}
              />
            </label>
            <button type="button" className="icon-btn" onClick={() => setScan(true)} title="Ler código (foto da etiqueta ou do tombo)" aria-label="Ler código do item">
              <Icon name="scan" />
            </button>
          </div>
          <BipMsg bip={bip} />
          {(sugestaoTombo || sugestoesItens.length > 0 || sugestoesKits.length > 0) && (
            <div className="item-sugs">
              {sugestaoTombo?.item && (
                <button
                  type="button"
                  className="item-sug tombo"
                  onClick={() => {
                    if (adicionarPorCodigo(itemBusca)) setItemBusca('');
                    focarLeitura();
                  }}
                >
                  <Icon name="scan" size={16} />
                  <span className="item-sug-nome">
                    {sugestaoTombo.item.name}
                    <span className={`item-sug-tombo${problemaPatrimonio(sugestaoTombo.patrimonio?.obs ?? '') ? ' def' : ''}`}>
                      Tombo {sugestaoTombo.tombo}
                      {problemaPatrimonio(sugestaoTombo.patrimonio?.obs ?? '') ? ` · ${sugestaoTombo.patrimonio?.obs}` : ''}
                    </span>
                  </span>
                  <span className="item-sug-disp">marcar este tombo</span>
                </button>
              )}
              {sugestoesItens.filter((it) => it.id !== sugestaoTombo?.item?.id).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className="item-sug"
                  onClick={() => {
                    adicionarItem(it);
                    focarLeitura();
                  }}
                >
                  <Icon name={categoryIcon(it.category)} size={16} />
                  <span className="item-sug-nome">{it.name}</span>
                  <span className="item-sug-disp">{it.qty} {it.unit} disponíveis</span>
                </button>
              ))}
              {sugestoesKits.map((k) => (
                <button
                  key={`kit-${k.id}`}
                  type="button"
                  className="item-sug kit"
                  onClick={() => {
                    adicionarKit(k);
                    setItemBusca('');
                    focarLeitura();
                  }}
                >
                  <Icon name="kit" size={16} />
                  <span className="item-sug-nome">
                    Kit {k.nome}
                    <span className="item-sug-kit">{resumoKit(k, items)}</span>
                  </span>
                  <span className="item-sug-disp">{k.itens.length} {k.itens.length === 1 ? 'item' : 'itens'}</span>
                </button>
              ))}
            </div>
          )}
          {itemBusca.trim() && !sugestaoTombo && sugestoesItens.length === 0 && sugestoesKits.length === 0 && (
            <div className="field-hint">Nenhum item disponível com "{itemBusca.trim()}" (só aparecem itens com unidades em uso).</div>
          )}
          {repetirAviso && <div className="field-hint warn" role="note">{repetirAviso}</div>}
        </div>
        {salvarComoKit && nomeKit == null && (
          <button
            type="button"
            className="link-btn kit-salvar-link"
            onClick={() => {
              setNomeKit('');
              setErroKit('');
            }}
          >
            <Icon name="kit" size={15} /> Salvar estes {juntos.length} itens como kit
          </button>
        )}
        {nomeKit != null && (
          <div className="kit-salvar">
            <label className="field-label" htmlFor="kit-salvar-nome">
              Salvar como kit <span className="opcional">{juntos.length} itens, com estas quantidades</span>
            </label>
            <div className="kit-salvar-row">
              <input
                id="kit-salvar-nome"
                className="field-input"
                value={nomeKit}
                onChange={(e) => {
                  setNomeKit(e.target.value);
                  setErroKit('');
                }}
                placeholder="Nome do kit (ex.: Notebook completo)"
                maxLength={KIT_NOME_MAX}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    salvarKit();
                  } else if (e.key === 'Escape') {
                    // fecha só o "Salvar como kit", não o empréstimo
                    e.stopPropagation();
                    setNomeKit(null);
                  }
                }}
              />
              <button type="button" className="btn-secondary" disabled={busyKit || !nomeKit.trim()} onClick={salvarKit}>
                {busyKit ? 'Salvando…' : 'Salvar kit'}
              </button>
              <button type="button" className="link-btn" onClick={() => setNomeKit(null)}>Não salvar kit</button>
            </div>
            {erroKit && <div className="field-hint err" role="alert">{erroKit}</div>}
          </div>
        )}
      </section>

      {/* 3. Prazo */}
      <section className="emp-sec">
        <div className="emp-sec-title"><span className="emp-step">3</span> Devolver até</div>
        <PrazoPicker value={prazo} onChange={setPrazo} />
        <input
          className="field-input"
          value={finalidade}
          onChange={(e) => setFinalidade(e.target.value)}
          placeholder="Finalidade / observação (ex.: aula no laboratório, sala 12)"
          maxLength={2000}
        />
      </section>
      {erro && <ErroVisivel erro={erro} />}
      <Exit show={scan}>
        {scan && (
          <ScanSheet
            onResult={(c) => {
              setScan(false);
              if (!adicionarPorCodigo(c)) {
                setItemBusca(c);
                avisar(false, `"${c}" não é etiqueta nem tombo: veja as sugestões`);
              }
              if (temMouse()) itemRef.current?.focus();
            }}
            onClose={() => setScan(false)}
          />
        )}
      </Exit>
    </Sheet>
  );
}

// ------------------------------------------------------------------ detalhe

const EVENTO: Record<EmprestimoEvento['tipo'], { label: string; icon: Parameters<typeof Icon>[0]['name'] }> = {
  saida: { label: 'Saiu', icon: 'loan' },
  devolucao: { label: 'Devolução', icon: 'undo' },
  renovacao: { label: 'Prazo renovado', icon: 'calendar' },
  cancelamento: { label: 'Cancelado', icon: 'x' },
  nota: { label: 'Anotação', icon: 'note' },
  cobranca: { label: 'Cobrança enviada', icon: 'mail' },
  responsavel: { label: 'Responsável', icon: 'user' },
  pendencia: { label: 'Emprestado com atraso pendente', icon: 'alert' },
  pessoa: { label: 'Cadastro da pessoa', icon: 'merge' },
};

export function EmprestimoDetalhe({
  emp,
  onDevolver,
  onRenovar,
  onCancelar,
  onTermo,
  onCobrar,
  onNota,
  onResponsavel,
  onAbrirItem,
  onPessoa,
  onClose,
}: {
  emp: Emprestimo;
  /** histórico da pessoa (tocar no cartão dela) */
  onPessoa: () => void;
  onResponsavel: () => void;
  onDevolver: () => void;
  onRenovar: () => void;
  onCancelar: () => void;
  onTermo: () => void;
  onCobrar: () => void;
  onNota: () => void;
  onAbrirItem: (itemId: number) => void;
  onClose: () => void;
}) {
  const p = emp.pessoa;
  const perm = usePerm();
  const semDevolucao = emp.itens.every((l) => l.ok + l.defeito + l.perdido === 0);
  const podeDevolver = perm.pode('emprestimo.devolver');
  const podeRenovar = perm.pode('emprestimo.renovar');
  const podeAnotar = perm.pode('emprestimo.anotar');
  // só consulta: nenhuma ação de empréstimo — o detalhe explica no lugar dos botões
  const soConsulta = !podeDevolver && !podeRenovar && !podeAnotar;
  return (
    <Sheet
      title={`Empréstimo #${emp.id}`}
      sub={<EstadoPill e={emp} />}
      onClose={onClose}
      wide
      lado
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onTermo}>
            <Icon name="printer" size={16} /> Termo
          </button>
          <div className="sheet-foot-spacer" />
          {emp.ativo && (podeRenovar || podeDevolver) ? (
            <>
              {podeRenovar && <button type="button" className="btn-secondary" onClick={onRenovar}>Renovar</button>}
              {podeDevolver && <button type="button" className="btn-save" onClick={onDevolver}>Registrar devolução</button>}
            </>
          ) : (
            <button type="button" className="btn-save" onClick={onClose}>Fechar</button>
          )}
        </>
      }
    >
      <div className={`emp-banner est-${emp.estado}`}>
        <Icon name={emp.estado === 'atrasado' ? 'alert' : emp.ativo ? 'clock' : 'check'} size={20} />
        <div>
          <div className="emp-banner-t">{prazoTexto(emp)}</div>
          <div className="emp-banner-s">
            Saiu {new Date(emp.saiuEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} por {emp.criadoPor} · prazo{' '}
            {new Date(emp.prazo).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}
            {emp.renovacoes > 0 && ` · renovado ${emp.renovacoes}×`}
          </div>
        </div>
      </div>

      <PessoaChip p={{ ...p, fonte: p.login ? 'ad' : 'manual' }} onAbrir={onPessoa} />
      <div className="pessoa-acoes">
        {/* sem e-mail do(a) estudante, a cobrança vai para o(a) professor(a) responsável */}
        {podeAnotar && (p.email || emp.responsavel?.email) && (
          <button type="button" className="btn-secondary small" onClick={onCobrar} title={p.email ? p.email : `Para ${emp.responsavel?.nome}: ${emp.responsavel?.email}`}>
            <Icon name="mail" size={15} />{' '}
            {p.email ? (emp.estado === 'atrasado' ? 'Cobrar por e-mail' : 'E-mail') : 'E-mail ao(à) professor(a)'}
          </button>
        )}
        {p.telefone && (
          <a className="btn-secondary btn-link small" href={`tel:${p.telefone.replace(/[^\d+]/g, '')}`}>
            <Icon name="phone" size={15} /> {p.telefone}
          </a>
        )}
        {podeAnotar && (
          <button type="button" className="btn-secondary small" onClick={onNota}>
            <Icon name="note" size={15} /> Anotação
          </button>
        )}
      </div>
      {soConsulta && emp.ativo && (
        <SemPermissao texto={`Seu perfil (${perm.perfil}) não pode registrar devolução, renovar nem anotar: só consultar e imprimir o termo.`} />
      )}

      {p.tipo === 'estudante' && (emp.responsavel || !emp.cancelado) && (
        <div className={`resp-card${emp.responsavel ? '' : ' vazio'}`}>
          {emp.responsavel ? (
            <>
              <Avatar nome={emp.responsavel.nome} tipo={emp.responsavel.tipo} />
              <span className="resp-card-txt">
                <span className="resp-card-k">{respLabel(emp.responsavel)}</span>
                <span className="resp-card-nome">{emp.responsavel.nome}</span>
                <span className="resp-card-sub">{[emp.responsavel.setor, emp.responsavel.email].filter(Boolean).join(' · ')}</span>
              </span>
            </>
          ) : (
            <span className="resp-card-txt">
              <span className="resp-card-k">Responsável (professor(a) ou servidor(a))</span>
              <span className="resp-card-sub">Nenhum vinculado (opcional)</span>
            </span>
          )}
          {!emp.cancelado && perm.pode('emprestimo.responsavel') && (
            <button type="button" className="btn-ghost small" onClick={onResponsavel}>
              {emp.responsavel ? 'Trocar' : 'Vincular'}
            </button>
          )}
        </div>
      )}

      <div className="drawer-section-title">Itens</div>
      {emp.kitNome && (
        <div className="emp-kit">
          <Icon name="kit" size={15} />
          <span>
            {emp.kitNome.includes(' + ') ? 'Kits' : 'Kit'}: <b>{emp.kitNome}</b>
          </span>
        </div>
      )}
      <div className="emp-itens-det">
        {emp.itens.map((l) => (
          <button key={l.id} type="button" className="emp-item-det" onClick={() => onAbrirItem(l.itemId)}>
            <span className="thumb row-foto">
              <Icon name={categoryIcon(l.categoria)} size={18} />
            </span>
            <span className="emp-item-txt">
              <span className="emp-item-nome">
                {l.qtd} {l.unidade} · {l.item}
              </span>
              {l.tombos && (
                <span className="emp-item-sub">
                  Tombos: {l.tombos}
                  {l.pendente > 0 && l.tombosDevolvidos && l.tombosFora.length > 0 && <b className="pend">com a pessoa: {l.tombosFora.join(', ')}</b>}
                </span>
              )}
              <span className="emp-item-sub">
                {[
                  l.pendente > 0 && <b key="p" className="pend">{l.pendente} com a pessoa</b>,
                  l.ok > 0 && <span key="o">{l.ok} voltou bem</span>,
                  l.defeito > 0 && <span key="d" className="def">{l.defeito} voltou com defeito</span>,
                  l.perdido > 0 && <span key="x" className="perd">{l.perdido} perdido</span>,
                ].filter(Boolean)}
              </span>
            </span>
          </button>
        ))}
      </div>
      {emp.finalidade && (
        <>
          <div className="drawer-section-title">Finalidade</div>
          <div className="emp-finalidade">{emp.finalidade}</div>
        </>
      )}

      <div className="drawer-section-title">Histórico</div>
      <ol className="timeline">
        {[...(emp.eventos ?? [])].reverse().map((v) => (
          <li key={v.id} className={`tl-${v.tipo}`}>
            <span className="tl-dot"><Icon name={EVENTO[v.tipo]?.icon ?? 'note'} size={13} /></span>
            <div className="tl-body">
              <div className="tl-t">{EVENTO[v.tipo]?.label ?? v.tipo}</div>
              {v.detalhe && <div className="tl-d">{v.detalhe}</div>}
              <div className="tl-m">
                {new Date(v.ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · {v.who}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {emp.ativo && semDevolucao && perm.pode('emprestimo.cancelar') && (
        <button type="button" className="link-btn danger cancel-link" onClick={onCancelar}>
          Cancelar empréstimo (registrado por engano)
        </button>
      )}
      {emp.ativo && semDevolucao && !perm.pode('emprestimo.cancelar') && !soConsulta && (
        <SemPermissao
          className="cancel-perm"
          texto={`${perm.motivo('emprestimo.cancelar')} Registrado por engano? Use o Desfazer logo depois de registrar ou peça a um técnico.`}
        />
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ devolução

type EstadoTombo = 'fora' | 'ok' | 'defeito' | 'perdido';
const OPCOES_TOMBO: [EstadoTombo, string][] = [
  ['fora', 'Emprestado'],
  ['ok', 'Bom'],
  ['defeito', 'Defeito'],
  ['perdido', 'Perdido'],
];
interface DevLinha {
  /** estado de cada tombo que estava com a pessoa ('fora' = continua emprestado) */
  tombos: Record<string, EstadoTombo>;
  /** unidades sem tombo */
  ok: string;
  defeito: string;
  perdido: string;
}

/**
 * A linha é devolvida tombo a tombo quando os tombos que estão fora cabem no que falta (empréstimo
 * antigo com devolução parcial sem dizer qual tombo voltou: só por quantidade).
 */
const porTombo = (l: EmprestimoLinha) => l.tombosFora.length > 0 && l.tombosFora.length <= l.pendente;
/** unidades da linha sem tombo (as com tombo são marcadas uma a uma) */
const semTombo = (l: EmprestimoLinha) => (porTombo(l) ? l.pendente - l.tombosFora.length : l.pendente);

/** Tudo bom (o atalho de sempre) ou tudo zerado ("Emprestado"), para começar a bipar. */
function estadoDevolucao(abertas: EmprestimoLinha[], tudoBom: boolean): Record<number, DevLinha> {
  return Object.fromEntries(
    abertas.map((l) => [
      l.id,
      {
        tombos: Object.fromEntries((porTombo(l) ? l.tombosFora : []).map((t) => [t, tudoBom ? 'ok' : 'fora'])),
        ok: String(tudoBom ? semTombo(l) : 0),
        defeito: '0',
        perdido: '0',
      },
    ])
  );
}

export function DevolverSheet({
  emp,
  items,
  inicial,
  onSubmit,
  onClose,
}: {
  emp: Emprestimo;
  items: Item[];
  /** aberto pelo leitor: só esta linha (e este tombo) vem marcada como boa; o resto, emprestado */
  inicial?: { linhaId: number; tombo?: string } | null;
  onSubmit: (linhas: LinhaDevolucao[], obs: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const abertas = emp.itens.filter((l) => l.pendente > 0);
  const [v, setV] = useState<Record<number, DevLinha>>(() => {
    if (!inicial) return estadoDevolucao(abertas, true);
    const z = estadoDevolucao(abertas, false);
    const l = abertas.find((x) => x.id === inicial.linhaId);
    const d = l && z[l.id];
    if (l && d) {
      if (inicial.tombo && inicial.tombo in d.tombos) d.tombos[inicial.tombo] = 'ok';
      else if (semTombo(l) > 0) d.ok = '1';
      else if (porTombo(l) && l.tombosFora.length === 1) d.tombos[l.tombosFora[0]] = 'ok';
    }
    return z;
  });
  const vRef = useRef(v);
  vRef.current = v;
  /** 'bipar': começou a ler o que voltou — o que não for lido continua emprestado */
  const [modo, setModo] = useState<'padrao' | 'bipar'>(inicial ? 'bipar' : 'padrao');
  const [bipTxt, setBipTxt] = useState('');
  const [bip, setBip] = useState<Bip | null>(() => {
    const l = inicial && abertas.find((x) => x.id === inicial.linhaId);
    if (!l) return null;
    return { ok: true, t: inicial.tombo ? `Tombo ${inicial.tombo} · ${l.item}: voltou bom` : `${l.item}: 1 voltou bom`, n: 1 };
  });
  const [destaque, setDestaque] = useState<{ id: number; n: number } | null>(inicial ? { id: inicial.linhaId, n: 1 } : null);
  const [scan, setScan] = useState(false);
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const bipRef = useRef<HTMLInputElement>(null);
  const linhaRefs = useRef(new Map<number, HTMLDivElement>());
  useEffect(() => {
    if (temMouse()) bipRef.current?.focus();
  }, []);
  // a linha que recebeu a leitura fica à vista, com um destaque que dura pouco
  useEffect(() => {
    if (!destaque) return;
    linhaRefs.current.get(destaque.id)?.scrollIntoView({ block: 'nearest' });
    const t = setTimeout(() => setDestaque(null), 1600);
    return () => clearTimeout(t);
  }, [destaque]);

  const trocar = (novo: Record<number, DevLinha>) => {
    vRef.current = novo;
    setV(novo);
    setErro('');
  };
  const set = (id: number, k: 'ok' | 'defeito' | 'perdido', val: string) => trocar({ ...vRef.current, [id]: { ...vRef.current[id], [k]: val } });
  /** o foco volta ao campo de leitura (computador com leitor USB): a próxima leitura não aperta o botão tocado */
  const focarLeitura = () => {
    if (temMouse()) requestAnimationFrame(() => focarSeLivre(bipRef.current));
  };
  const setTombo = (id: number, t: string, e: EstadoTombo) => {
    trocar({ ...vRef.current, [id]: { ...vRef.current[id], tombos: { ...vRef.current[id].tombos, [t]: e } } });
    focarLeitura();
  };
  const tudoBom = () => {
    trocar(estadoDevolucao(abertas, true));
    setModo('padrao');
    setBip(null);
    focarLeitura();
  };
  const rowsDe = (itemId: number) => parsePatrimonios(items.find((i) => i.id === itemId)?.patrimonios ?? '');
  const serieDe = (itemId: number, t: string) => acharPatrimonio(rowsDe(itemId), t)?.serie ?? '';
  const somaSemTombo = (d: DevLinha) => toCount(d.ok) + toCount(d.defeito) + toCount(d.perdido);
  /** está tudo como "Tudo voltou em ordem" (o botão aparece marcado) */
  const tudoOk = JSON.stringify(v) === JSON.stringify(estadoDevolucao(abertas, true));
  const marcadosDe = (d: DevLinha) => Object.values(d.tombos).filter((e) => e !== 'fora').length;
  /** leu, marcou ou escreveu algo: tocar fora não fecha, e Cancelar / ✕ / Esc perguntam antes */
  const dirty = modo === 'bipar' || !tudoOk || !!obs.trim();
  const fechar = () => {
    if (dirty && !window.confirm('Descartar a devolução em andamento? O que foi lido ou marcado não será registrado.')) return;
    onClose();
  };

  /**
   * Leitura do que voltou (pistola + Enter, foto): tombo → aquele tombo, bom, na linha certa; etiqueta
   * ITEM-n → +1 bom na linha do item. Na primeira leitura, o "tudo voltou" sai: só o lido volta.
   */
  const bipar = (texto: string) => {
    const t = texto.trim();
    if (!t) return;
    const avisar = (ok: boolean, msg: string, id?: number) => {
      vibrarLeitura(ok);
      setBip((b) => ({ ok, t: msg, n: (b?.n ?? 0) + 1 }));
      if (id != null) setDestaque((d) => ({ id, n: (d?.n ?? 0) + 1 }));
    };
    // etiqueta de kit: não diz qual unidade voltou (e não tira o "tudo voltou" de quem já ia confirmar)
    if (lerLinkDoApp(t)?.kit) {
      avisar(false, 'Etiqueta de kit: leia o tombo ou a etiqueta de cada item que voltou (ou use Tudo voltou em ordem)');
      return;
    }
    let base = vRef.current;
    if (modo === 'padrao') {
      base = estadoDevolucao(abertas, false);
      setModo('bipar');
    }
    const r = resolverCodigo(t, items);
    // tombo: a linha onde ele está fora (o bem, não o texto: "SN 8H2L1" = 4522)
    const lido = r?.tombo ?? (r ? null : t);
    if (lido) {
      for (const l of abertas) {
        if (!porTombo(l) || (r?.item && r.item.id !== l.itemId)) continue;
        const rows = rowsDe(l.itemId);
        const k = chaveDoBem(rows, lido);
        const tb = l.tombosFora.find((x) => chaveDoBem(rows, x) === k);
        if (!tb) continue;
        if (modo === 'bipar' && base[l.id].tombos[tb] === 'ok') {
          avisar(false, `Tombo ${tb} já estava marcado`, l.id);
        } else {
          trocar({ ...base, [l.id]: { ...base[l.id], tombos: { ...base[l.id].tombos, [tb]: 'ok' } } });
          avisar(true, `Tombo ${tb} · ${l.item}: voltou bom`, l.id);
        }
        return;
      }
    }
    if (r?.item) {
      const l = abertas.find((x) => x.itemId === r.item!.id);
      if (!l) {
        trocar(base);
        avisar(false, r.tombo ? `Tombo ${r.tombo} não está neste empréstimo` : `${r.item.name} não está neste empréstimo`);
        return;
      }
      const d = base[l.id];
      if (r.tombo) {
        // é deste item, mas este tombo não está entre os que saíram (ou já voltou)
        const voltou = listaTombos(l.tombosDevolvidos).some((x) => chaveTombo(x) === chaveTombo(r.tombo!));
        if (!voltou && somaSemTombo(d) < semTombo(l)) {
          // a linha tem unidade que saiu sem tombo marcado (empréstimo antigo): conta como +1 bom
          const n = toCount(d.ok) + 1;
          trocar({ ...base, [l.id]: { ...d, ok: String(n) } });
          avisar(true, `Tombo ${r.tombo} · ${l.item}: +1 bom (saiu sem tombo marcado)`, l.id);
          return;
        }
        trocar(base);
        avisar(false, voltou ? `Tombo ${r.tombo} já foi devolvido` : `Tombo ${r.tombo} não saiu neste empréstimo (${l.tombosFora.join(', ') || 'sem tombo'})`, l.id);
        return;
      }
      if (somaSemTombo(d) < semTombo(l)) {
        const n = toCount(d.ok) + 1;
        trocar({ ...base, [l.id]: { ...d, ok: String(n) } });
        avisar(true, `${l.item}: ${n} de ${l.pendente} voltou bom`, l.id);
        return;
      }
      const restantes = Object.entries(d.tombos).filter(([, e]) => e === 'fora').map(([x]) => x);
      if (restantes.length === 1) {
        trocar({ ...base, [l.id]: { ...d, tombos: { ...d.tombos, [restantes[0]]: 'ok' } } });
        avisar(true, `Tombo ${restantes[0]} · ${l.item}: voltou bom`, l.id);
        return;
      }
      trocar(base);
      avisar(false, restantes.length ? `${l.item}: leia o tombo (${restantes.join(', ')})` : `${l.item}: tudo já marcado`, l.id);
      return;
    }
    trocar(base);
    avisar(false, `Nada deste empréstimo com "${t}"`);
  };

  const salvar = async () => {
    setErro('');
    const linhas: LinhaDevolucao[] = [];
    for (const l of abertas) {
      const d = v[l.id];
      const st = { ok: toCount(d.ok), defeito: toCount(d.defeito), perdido: toCount(d.perdido) };
      if (!porTombo(l)) {
        if (st.ok + st.defeito + st.perdido > l.pendente) return setErro(`${l.item}: só faltam ${l.pendente} para devolver.`);
        linhas.push({ id: l.id, ...st });
        continue;
      }
      if (st.ok + st.defeito + st.perdido > semTombo(l)) {
        return setErro(`${l.item}: só ${semTombo(l)} sem tombo — os com tombo são marcados um a um.`);
      }
      const tombos: { ok: string[]; defeito: string[]; perdido: string[] } = { ok: [], defeito: [], perdido: [] };
      for (const [t, e] of Object.entries(d.tombos)) if (e !== 'fora') tombos[e].push(t);
      linhas.push({
        id: l.id,
        ok: st.ok + tombos.ok.length,
        defeito: st.defeito + tombos.defeito.length,
        perdido: st.perdido + tombos.perdido.length,
        tombos,
      });
    }
    if (!linhas.some((l) => l.ok + l.defeito + l.perdido > 0)) return setErro('Informe o que voltou.');
    if (linhas.some((l) => l.defeito > 0) && !obs.trim()) return setErro('Descreva o defeito na observação (ex.: tela trincada).');
    setBusy(true);
    const ok = await onSubmit(linhas, obs.trim());
    if (!ok) setBusy(false);
  };

  return (
    <Sheet
      title="Registrar devolução"
      sub={`#${emp.id} · ${emp.pessoa.nome}`}
      onClose={fechar}
      dirty={dirty}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={fechar}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy} onClick={salvar}>
            {busy ? 'Salvando…' : 'Confirmar devolução'}
          </button>
        </>
      }
    >
      <div className="bipar-dev">
        <div className="item-add-row">
          <label className="search-wrap">
            <Icon name="undo" />
            <input
              ref={bipRef}
              className="search-input"
              value={bipTxt}
              onChange={(e) => setBipTxt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                bipar(e.currentTarget.value);
                setBipTxt('');
              }}
              placeholder={temMouse() ? 'Bipar o que voltou (tombo ou etiqueta)' : 'Ler tombo ou etiqueta'}
              aria-label="Bipar o que voltou"
              autoComplete="off"
              enterKeyHint="go"
            />
          </label>
          <button type="button" className="icon-btn" onClick={() => setScan(true)} title="Ler código (foto)" aria-label="Ler código do que voltou">
            <Icon name="scan" />
          </button>
        </div>
        <BipMsg bip={bip} />
        {modo === 'bipar' && <div className="field-hint">Volta só o que foi lido ou marcado; o resto continua emprestado.</div>}
      </div>
      <button type="button" className={`tudo-bom${tudoOk ? ' ativo' : ''}`} aria-pressed={tudoOk} onClick={tudoBom}>
        <Icon name="check" size={16} /> Tudo voltou em ordem
      </button>
      {abertas.map((l) => {
        const d = v[l.id];
        const soma = somaSemTombo(d) + marcadosDe(d);
        const comTombo = porTombo(l);
        const extra = semTombo(l);
        const pisca = destaque?.id === l.id ? ` bip-${destaque.n % 2 ? 'a' : 'b'}` : '';
        return (
          <div
            key={l.id}
            className={`dev-linha${pisca}`}
            ref={(el) => {
              if (el) linhaRefs.current.set(l.id, el);
              else linhaRefs.current.delete(l.id);
            }}
          >
            <div className="dev-head">
              <b>{l.item}</b>
              <span className={soma > l.pendente ? 'dev-conta over' : 'dev-conta'}>
                {soma} de {l.pendente} {soma < l.pendente ? `· ${l.pendente - soma} continua emprestado` : ''}
              </span>
            </div>
            {comTombo ? (
              <div className="dev-tombos" role="group" aria-label={`Tombos de ${l.item}`}>
                {l.tombosFora.map((t) => {
                  const est = d.tombos[t] ?? 'fora';
                  const serie = serieDe(l.itemId, t);
                  return (
                    <div key={t} className={`dev-tombo st-${est}`}>
                      <span className="dev-tombo-id">
                        <b>{t}</b>
                        {serie && <small>{serie}</small>}
                      </span>
                      <div className="seg-tombo" role="radiogroup" aria-label={`Tombo ${t}`}>
                        {OPCOES_TOMBO.map(([e, label]) => (
                          <button
                            key={e}
                            type="button"
                            role="radio"
                            aria-checked={est === e}
                            className={`seg-tombo-op op-${e}${est === e ? ' active' : ''}`}
                            onClick={() => setTombo(l.id, t, e)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              l.tombos && <div className="field-hint">Tombos: {l.tombosFora.join(', ') || l.tombos}</div>
            )}
            {extra > 0 && (
              <>
                {comTombo && <div className="dev-sem-tombo">{extra} sem tombo</div>}
                <Stepper label="Voltou em bom estado" value={d.ok} onChange={(x) => set(l.id, 'ok', x)} hint="volta para em uso" />
                <Stepper label="Voltou com defeito" tone="amber" value={d.defeito} onChange={(x) => set(l.id, 'defeito', x)} hint="vai para com defeito" />
                <Stepper label="Não voltou / perdido" tone="neutral" value={d.perdido} onChange={(x) => set(l.id, 'perdido', x)} hint="sai do estoque" />
              </>
            )}
          </div>
        );
      })}
      {abertas.some((l) => porTombo(l) && Object.values(v[l.id].tombos).some((e) => e === 'defeito' || e === 'perdido')) && (
        <div className="field-hint dev-nota-pat">O tombo com defeito ou perdido fica anotado nos patrimônios do item.</div>
      )}
      <label className="field-label">Observação</label>
      <input className="field-input" value={obs} onChange={(e) => { setObs(e.target.value); setErro(''); }} placeholder="Ex.: carregador com mau contato" maxLength={2000} />
      {erro && <ErroVisivel erro={erro} />}
      <Exit show={scan}>
        {scan && (
          <ScanSheet
            onResult={(c) => {
              setScan(false);
              bipar(c);
              if (temMouse()) bipRef.current?.focus();
            }}
            onClose={() => setScan(false)}
          />
        )}
      </Exit>
    </Sheet>
  );
}

// ------------------------------------------------------------------ renovar

export function RenovarSheet({
  emp,
  onSubmit,
  onClose,
}: {
  emp: Emprestimo;
  onSubmit: (prazo: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const [prazo, setPrazo] = useState(() => Math.max(hoje0(), emp.prazo) + 7 * DIA);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="Renovar prazo"
      sub={`#${emp.id} · ${emp.pessoa.nome} · prazo atual ${new Date(emp.prazo).toLocaleDateString('pt-BR')}`}
      onClose={onClose}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button
            type="button"
            className="btn-save"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              if (!(await onSubmit(prazo))) setBusy(false);
            }}
          >
            Renovar até {new Date(prazo).toLocaleDateString('pt-BR')}
          </button>
        </>
      }
    >
      <PrazoPicker value={prazo} onChange={setPrazo} />
    </Sheet>
  );
}

// ------------------------------------------------------------------ texto curto (anotação, motivo)

export function TextoSheet({
  title,
  sub,
  label,
  placeholder,
  confirmLabel,
  danger,
  obrigatorio,
  onSubmit,
  onClose,
}: {
  title: string;
  sub?: string;
  label: string;
  placeholder: string;
  confirmLabel: string;
  danger?: boolean;
  obrigatorio?: boolean;
  onSubmit: (texto: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [t, setT] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title={title}
      sub={sub}
      onClose={onClose}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Voltar</button>
          <div className="sheet-foot-spacer" />
          <button
            type="button"
            className={danger ? 'btn-save danger' : 'btn-save'}
            disabled={busy || (obrigatorio && !t.trim())}
            onClick={async () => {
              setBusy(true);
              if (!(await onSubmit(t.trim()))) setBusy(false);
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <label className="field-label">{label}</label>
      <textarea className="field-textarea" rows={3} value={t} onChange={(e) => setT(e.target.value)} placeholder={placeholder} maxLength={2000} autoFocus />
    </Sheet>
  );
}

// ------------------------------------------------------------------ configuração do AD

export function AdConfigSheet({ onClose, onAuthError }: { onClose: () => void; onAuthError: (err: unknown) => void }) {
  const perm = usePerm();
  /** quem não é administrador vê a configuração, sem poder salvar */
  const soLeitura = !perm.pode('ad.configurar');
  const [cfg, setCfg] = useState<AdConfig | null>(null);
  /** como está salvo no servidor: trocar o servidor ou a conta sem digitar a senha apaga a guardada */
  const [salvo, setSalvo] = useState<AdConfig | null>(null);
  const [senha, setSenha] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [amostra, setAmostra] = useState('');

  useEffect(() => {
    api
      .adConfig()
      .then((c) => {
        setCfg(c);
        setSalvo(c);
      })
      .catch(onAuthError);
  }, [onAuthError]);

  if (!cfg) {
    return (
      <Sheet title="Active Directory" onClose={onClose} escClose footer={<button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>}>
        <div className="lev-empty">Carregando…</div>
      </Sheet>
    );
  }
  const travado = (k: string) => soLeitura || cfg.doAmbiente.includes(k);
  const set = (patch: Partial<AdConfig>) => setCfg({ ...cfg, ...patch });
  // trocou o servidor ou a conta? a senha guardada não vai para o endereço novo: precisa digitar de novo
  const trocouServidor = !!salvo && (cfg.url.trim() !== salvo.url || cfg.bindDn.trim() !== salvo.bindDn);
  const semTls = /^ldap:\/\//i.test(cfg.url.trim());

  const salvar = async (testar: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const novo = await api.salvarAdConfig({
        url: cfg.url, baseDn: cfg.baseDn, bindDn: cfg.bindDn, estudantes: cfg.estudantes, professores: cfg.professores,
        attrMatricula: cfg.attrMatricula, attrSetor: cfg.attrSetor, ignorarCertificado: cfg.ignorarCertificado,
        ...(senha ? { senha } : {}),
      });
      setCfg(novo);
      setSalvo(novo);
      setSenha('');
      if (novo.senhaApagada) {
        setMsg({ ok: false, t: 'O servidor ou a conta mudou e a senha guardada foi apagada. Digite a senha da conta de serviço e salve de novo.' });
        return;
      }
      if (testar) {
        const r = await api.testarAd(amostra.trim() || 'a');
        setMsg({ ok: true, t: `Conectado em ${r.ms} ms. ${r.exemplos.length ? `Exemplos: ${r.exemplos.join(', ')}` : 'Nenhuma pessoa achada com a busca de teste.'}` });
      } else {
        setMsg({ ok: true, t: 'Configuração salva.' });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      setMsg({ ok: false, t: err instanceof Error ? err.message : 'Erro' });
    } finally {
      setBusy(false);
    }
  };

  const campo = (k: keyof AdConfig, label: string, ph: string, hint?: string) => (
    <div>
      <label className="field-label">{label}</label>
      <input
        className="field-input mono"
        value={String(cfg[k] ?? '')}
        disabled={travado(k)}
        onChange={(e) => set({ [k]: e.target.value } as Partial<AdConfig>)}
        placeholder={ph}
        autoComplete="off"
        spellCheck={false}
      />
      {soLeitura ? null : cfg.travadoPelaSenha.includes(k) ? (
        <div className="field-hint">Travado: a senha vem da variável AD_BIND_PASSWORD (para trocar, defina AD_URL e AD_BIND_DN).</div>
      ) : travado(k) ? (
        <div className="field-hint">Definido por variável de ambiente no servidor.</div>
      ) : (
        hint && <div className="field-hint">{hint}</div>
      )}
    </div>
  );

  return (
    <Sheet
      title="Active Directory"
      sub="Buscar estudantes, professores e funcionários nos empréstimos"
      onClose={onClose}
      escClose
      wide
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
          <div className="sheet-foot-spacer" />
          {!soLeitura && (
            <>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => salvar(false)}>Salvar</button>
              <button type="button" className="btn-save" disabled={busy} onClick={() => salvar(true)}>
                {busy ? 'Testando…' : 'Salvar e testar'}
              </button>
            </>
          )}
        </>
      }
    >
      {soLeitura && <SemPermissao acao="ad.configurar" />}
      {salvo?.suspenso && !msg && (
        <div className="ad-suspenso" role="status">{salvo.suspenso}</div>
      )}
      {semTls && (
        <div className="reg-notice ad-aviso-ldap" role="note">
          Endereço <b>ldap://</b> (sem TLS): a senha da conta de serviço trafega sem criptografia na rede; prefira{' '}
          <b>ldaps://</b> (porta 636).
        </div>
      )}
      <div className="ad-grid">
        {campo('url', 'Servidor', 'ldap://dc01.escola.local', 'ldaps://servidor:636 (criptografado, recomendado) ou ldap://servidor:389.')}
        {campo('baseDn', 'Base de busca (Base DN)', 'DC=escola,DC=local', 'Onde procurar as pessoas. Pode ser só uma OU: OU=Usuarios,DC=escola,DC=local')}
        {campo('bindDn', 'Conta de serviço', 'CN=svc-estoque,OU=Servico,DC=escola,DC=local', 'Conta só de leitura. Também aceita usuario@escola.local.')}
        <div>
          <label className="field-label">Senha da conta de serviço</label>
          <input
            className="field-input"
            type="password"
            value={senha}
            disabled={travado('senha')}
            onChange={(e) => setSenha(e.target.value)}
            placeholder={cfg.temSenha && !trocouServidor ? '•••••••• (guardada — deixe vazio para manter)' : 'senha'}
            autoComplete="new-password"
          />
          {trocouServidor && cfg.temSenha && !senha ? (
            <div className="field-hint warn" role="note">
              Ao trocar o servidor ou a conta, digite a senha de novo (a guardada será apagada ao salvar).
            </div>
          ) : (
            <div className="field-hint">Fica só no servidor; nunca volta para o navegador. Ao trocar o servidor ou a conta, digite a senha de novo.</div>
          )}
        </div>
        {campo('estudantes', 'Quem é estudante', 'GG-Alunos; OU=Alunos', 'Nomes de grupos ou OUs (separados por ;). Basta aparecer no DN ou nos grupos da pessoa.')}
        {campo('professores', 'Quem é professor(a)', 'GG-Professores; OU=Professores', 'Quem não for nenhum dos dois aparece como funcionário(a).')}
        {campo('attrMatricula', 'Atributo da matrícula', 'employeeID')}
        {campo('attrSetor', 'Atributo da turma / setor', 'department', 'Vazio na pessoa? Usa o nome da primeira OU (ex.: OU=3A → 3A).')}
      </div>
      <label className="check-row">
        <input type="checkbox" checked={cfg.ignorarCertificado} disabled={soLeitura} onChange={(e) => set({ ignorarCertificado: e.target.checked })} />
        <span>Aceitar certificado LDAPS não confiável (certificado interno do domínio)</span>
      </label>
      {!soLeitura && (
        <div className="ad-teste">
          <label className="field-label">Busca de teste</label>
          <input className="field-input" value={amostra} onChange={(e) => setAmostra(e.target.value)} placeholder="Um nome para testar (ex.: maria)" />
        </div>
      )}
      {msg && <div className={msg.ok ? 'ad-msg ok' : 'reg-error'} role="status">{msg.t}</div>}
      {salvo?.alteradoEm && (
        <div className="field-hint">
          Última alteração: {salvo.alteradoPor || '—'}, em {new Date(salvo.alteradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
        </div>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ termo (impressão)

/** "4522 (SN 8H2L1), 4523 (SN 8H2L7)": os tombos da linha com o nº de série do patrimônio, quando há. */
function tombosComSerie(l: EmprestimoLinha, items: Item[]): string {
  const rows = parsePatrimonios(items.find((i) => i.id === l.itemId)?.patrimonios ?? '');
  return listaTombos(l.tombos)
    .map((t) => {
      const p = acharPatrimonio(rows, t);
      const sn = p?.serie && chaveTombo(p.serie) !== chaveTombo(t) ? p.serie : '';
      return sn ? `${t} (${/^sn\b/i.test(sn) ? sn : `SN ${sn}`})` : t;
    })
    .join(', ');
}

export function TermoPrint({ emp, org, usuario, items = [] }: { emp: Emprestimo; org: string; usuario: string; items?: Item[] }) {
  const p = emp.pessoa;
  return (
    <div className="print-only print-doc termo">
      <div className="print-inner">
        <div className="print-head">
          <div className="termo-marca">
            <LogoMark size={36} />
            <div>
            <div className="print-title">Termo de responsabilidade — empréstimo de equipamento</div>
            <div className="print-org">{org} · Empréstimo nº {emp.id}</div>
            </div>
          </div>
          <div className="print-date">Emitido em {new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
        </div>
        <table className="print-table termo-dados">
          <tbody>
            <tr><th>Nome</th><td colSpan={3}>{p.nome}</td></tr>
            <tr>
              <th>Vínculo</th><td>{tipoPessoaLabel(p.tipo)}</td>
              <th>{p.tipo === 'estudante' ? 'Turma' : 'Setor'}</th><td>{p.setor || '—'}</td>
            </tr>
            <tr>
              <th>Matrícula</th><td>{p.matricula || '—'}</td>
              <th>Login</th><td>{p.login || '—'}</td>
            </tr>
            <tr>
              <th>E-mail</th><td>{p.email || '—'}</td>
              <th>Telefone</th><td>{p.telefone || '—'}</td>
            </tr>
            {emp.responsavel && (
              <tr>
                <th>{emp.responsavel.tipo === 'funcionario' ? 'Serv. responsável' : 'Prof. responsável'}</th>
                <td colSpan={3}>{[emp.responsavel.nome, emp.responsavel.setor, emp.responsavel.email].filter(Boolean).join(' · ')}</td>
              </tr>
            )}
          </tbody>
        </table>
        {emp.kitNome && (
          <div className="termo-kit">
            <b>{emp.kitNome.includes(' + ') ? 'Kits' : 'Kit'}:</b> {emp.kitNome}
          </div>
        )}
        <table className="print-table">
          <thead>
            <tr>
              <th className="num">Qtde</th>
              <th>Equipamento</th>
              <th>Tombo / nº de série</th>
              <th>Estado na saída</th>
            </tr>
          </thead>
          <tbody>
            {emp.itens.map((l) => (
              <tr key={l.id}>
                <td className="num">{l.qtd} {l.unidade}</td>
                <td>{l.item}</td>
                <td>{l.tombos ? tombosComSerie(l, items) : '—'}</td>
                <td>Em condições de uso</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="termo-prazo">
          <b>Retirado em:</b> {new Date(emp.saiuEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
          &nbsp;&nbsp; <b>Devolver até:</b> {new Date(emp.prazo).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}
          {emp.finalidade && <><br /><b>Finalidade:</b> {emp.finalidade}</>}
        </div>
        <div className="termo-texto">
          Declaro ter recebido o(s) equipamento(s) acima, em condições de uso, e me comprometo a: usá-lo(s) somente
          para a finalidade informada; devolvê-lo(s) no prazo, no mesmo estado, com seus acessórios; comunicar
          imediatamente ao setor de TI qualquer defeito, dano, perda ou furto. Estou ciente de que o atraso, o dano
          por mau uso ou a perda serão comunicados à coordenação.
        </div>
        <div className={`termo-assin${emp.responsavel ? ' tres' : ''}`}>
          <div><span className="linha" />{p.nome}<br /><small>Responsável pelo empréstimo</small></div>
          {emp.responsavel && (
            <div><span className="linha" />{emp.responsavel.nome}<br /><small>{respLabel(emp.responsavel)}</small></div>
          )}
          <div><span className="linha" />{usuario}<br /><small>Entregue por — {org}</small></div>
        </div>
        <div className="termo-devol">
          <b>Devolução</b>
          <div className="termo-devol-linhas">
            <span>Data: ____/____/________</span>
            <span>Estado: ( ) em ordem ( ) com defeito ( ) faltando itens</span>
            <span>Recebido por: ______________________________</span>
          </div>
        </div>
        <div className="print-foot">{ESTADO_EMPRESTIMO[emp.estado].label} · {org} · Controle de Estoque TI</div>
      </div>
    </div>
  );
}
