import { useEffect, useMemo, useRef, useState } from 'react';
import type { AdConfig, Emprestimo, EmprestimoEvento, HistoricoPessoa, Item, PendenciaRecusa, Pessoa, TipoPessoa } from '../types';
import { ESTADO_EMPRESTIMO, TIPO_PESSOA, normalizeName, patrimonioLines, prazoTexto, tipoPessoaLabel } from '../types';
import { api, ApiError, type NovoEmprestimo } from '../api';
import { Sheet } from './Sheet';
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


// ------------------------------------------------------------------ professor(a) responsável

/** Busca só professores (AD + já usados) ou deixa digitar nome/e-mail de quem não está no AD. */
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
  const [manual, setManual] = useState<null | { nome: string; email: string; setor: string }>(null);
  const seq = useRef(0);

  useEffect(() => {
    const termo = busca.trim();
    const n = ++seq.current;
    if (value || manual) return;
    const t = setTimeout(
      () => {
        setBuscando(true);
        api
          .pessoas(termo, 'professor')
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
          <span className="field-label">Professor(a) sem cadastro no AD</span>
          <button type="button" className="link-btn" onClick={() => setManual(null)}>Voltar para a busca</button>
        </div>
        <input className="field-input" value={manual.nome} onChange={(e) => upd({ nome: e.target.value })} placeholder="Nome do(a) professor(a) *" maxLength={120} autoFocus />
        <div className="manual-grid">
          <input className="field-input" value={manual.setor} onChange={(e) => upd({ setor: e.target.value })} placeholder="Disciplina" maxLength={120} />
          <input className="field-input" type="email" value={manual.email} onChange={(e) => upd({ email: e.target.value })} placeholder="E-mail" maxLength={160} />
        </div>
        <div className="resp-manual-foot">
          <button
            type="button"
            className="btn-ghost"
            disabled={!manual.nome.trim()}
            onClick={() => onChange({ nome: manual.nome.trim(), email: manual.email.trim(), setor: manual.setor.trim(), tipo: 'professor', fonte: 'manual' })}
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
          placeholder="Buscar professor(a) pelo nome ou login"
          aria-label="Buscar professor responsável"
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
        <div className="pessoa-results" role="listbox" aria-label="Professores">
          {resultados.map((p) => (
            <button key={`${p.fonte}-${p.login || p.id}-${p.nome}`} type="button" role="option" className="pessoa-row" onClick={() => onChange(p)}>
              <Avatar nome={p.nome} tipo={p.tipo} />
              <span className="pessoa-row-txt">
                <span className="pessoa-row-nome">
                  {p.nome} {p.fonte === 'ad' && <span className="ad-tag">AD</span>}
                </span>
                <span className="pessoa-row-sub">{[p.setor, p.login, p.email].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {busca.trim().length >= 2 && !buscando && resultados.length === 0 && !aviso && (
        <div className="field-hint">Nenhum(a) professor(a) encontrado(a) com "{busca.trim()}".</div>
      )}
      <button type="button" className="link-btn manual-link" onClick={() => setManual({ nome: busca.trim(), email: '', setor: '' })}>
        <Icon name="user" size={15} /> Professor(a) que não está no AD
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
  const [resp, setResp] = useState<Partial<Pessoa> | null>(emp.responsavel ? { ...emp.responsavel, tipo: 'professor' } : null);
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
      title="Professor(a) responsável"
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
  initialItemId,
  initialPessoa,
  initialLinhas,
  versao,
  onSubmit,
  onAdConfig,
  onAuthError,
  onVerEmprestimo,
  onVerPessoa,
  onClose,
}: {
  items: Item[];
  initialItemId?: number;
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
  const podeAd = usePerm().pode('ad.configurar');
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
  const [linhas, setLinhas] = useState<Linha[]>(() =>
    initialItemId
      ? [{ itemId: initialItemId, qtd: '1', tombos: [], tombosLivre: '' }]
      : (initialLinhas ?? []).map((l) => ({ itemId: l.itemId, qtd: String(l.qtd), tombos: [], tombosLivre: '' }))
  );
  const [responsavel, setResponsavel] = useState<Partial<Pessoa> | null>(null);
  const [itemBusca, setItemBusca] = useState('');
  const [prazo, setPrazo] = useState(() => hoje0() + 7 * DIA);
  const [finalidade, setFinalidade] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const buscaRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    buscaRef.current?.focus();
  }, []);

  const setPessoa = (p: Partial<Pessoa> | null) => {
    setPessoaState(p);
    setHist(null);
    setRecusa(null);
    setJustificativa('');
    setRepetirAviso('');
    setErro('');
  };
  // mudou o cadastro à mão: a recusa anterior era de outra pessoa
  useEffect(() => {
    setRecusa(null);
  }, [manual]);

  // pendências e histórico de quem vai levar (já cadastrada aqui, ou reconhecida pelo servidor no 409)
  const pessoaId = pessoa?.id ?? recusa?.pessoa.id ?? null;
  useEffect(() => {
    if (!pessoaId) {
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
  }, [pessoaId, versao, recusa, onAuthError]);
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
      setResponsavel({ ...ultimo.responsavel, tipo: 'professor', fonte: ultimo.responsavel.login ? 'ad' : 'manual' });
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

  const setLinha = (i: number, patch: Partial<Linha>) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const dirty = !!pessoa || linhas.length > 0 || !!manual;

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
      title="Novo empréstimo"
      sub="Para quem, o quê e até quando"
      onClose={onClose}
      dirty={dirty}
      wide
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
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
            <ParecidasBox
              dados={{ nome: manual.nome, tipo: manual.tipo, setor: manual.setor, matricula: manual.matricula, email: manual.email }}
              onUsar={(p) => {
                setManual(null);
                setPessoa(p);
              }}
              onAuthError={onAuthError}
            />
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
                placeholder={adOn ? 'Nome, login, matrícula ou e-mail (Active Directory)' : 'Nome, matrícula ou e-mail'}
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
            {adOn === false && (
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
            <RegraPendencia modo={regra.modo} podeLiberar={regra.podeLiberar} justificativa={justificativa} onJustificativa={setJustificativa} />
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
              Professor(a) responsável <span className="opcional">opcional</span>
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
                    setResponsavel({ id: r.id, nome: r.nome, email: r.email, setor: r.setor, login: r.login, tipo: 'professor', fonte: r.login ? 'ad' : 'manual' });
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
        {linhas.map((l, i) => {
          const it = itemOf(l.itemId);
          if (!it) return null;
          const tombosItem = patrimonioLines(it.patrimonios).map((t) => t.split('|')[0].trim()).filter(Boolean);
          return (
            <div key={l.itemId} className="emp-linha">
              <ItemThumb item={it} className="row-foto" />
              <div className="emp-linha-info">
                <div className="emp-linha-nome">{it.name}</div>
                <div className="emp-linha-sub">{it.qty} {it.unit} em condições de uso{it.location ? ` · ${it.location}` : ''}</div>
                {tombosItem.length > 0 ? (
                  <div className="tombo-chips" aria-label="Tombos">
                    {tombosItem.map((t) => {
                      const on = l.tombos.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          className={`tombo-chip${on ? ' on' : ''}`}
                          aria-pressed={on}
                          onClick={() => {
                            const tombos = on ? l.tombos.filter((x) => x !== t) : [...l.tombos, t];
                            setLinha(i, { tombos, qtd: String(Math.max(1, tombos.length || toCount(l.qtd))) });
                          }}
                        >
                          {on && <Icon name="check" size={12} />} {t}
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
          <label className="search-wrap">
            <Icon name="plus" />
            <input
              className="search-input"
              value={itemBusca}
              onChange={(e) => setItemBusca(e.target.value)}
              placeholder={linhas.length ? 'Adicionar outro item (ex.: carregador)' : 'Buscar item: notebook, projetor, cabo HDMI…'}
              aria-label="Adicionar item"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && sugestoesItens[0]) {
                  e.preventDefault();
                  setLinhas((ls) => [...ls, { itemId: sugestoesItens[0].id, qtd: '1', tombos: [], tombosLivre: '' }]);
                  setItemBusca('');
                }
              }}
            />
          </label>
          {sugestoesItens.length > 0 && (
            <div className="item-sugs">
              {sugestoesItens.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className="item-sug"
                  onClick={() => {
                    setLinhas((ls) => [...ls, { itemId: it.id, qtd: '1', tombos: [], tombosLivre: '' }]);
                    setItemBusca('');
                  }}
                >
                  <Icon name={categoryIcon(it.category)} size={16} />
                  <span className="item-sug-nome">{it.name}</span>
                  <span className="item-sug-disp">{it.qty} {it.unit} disponíveis</span>
                </button>
              ))}
            </div>
          )}
          {itemBusca.trim() && sugestoesItens.length === 0 && (
            <div className="field-hint">Nenhum item disponível com "{itemBusca.trim()}" (só aparecem itens com unidades em uso).</div>
          )}
          {repetirAviso && <div className="field-hint warn" role="note">{repetirAviso}</div>}
        </div>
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
      {erro && <div className="reg-error" role="alert">{erro}</div>}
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
  responsavel: { label: 'Professor(a) responsável', icon: 'user' },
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
              <Avatar nome={emp.responsavel.nome} tipo="professor" />
              <span className="resp-card-txt">
                <span className="resp-card-k">Professor(a) responsável</span>
                <span className="resp-card-nome">{emp.responsavel.nome}</span>
                <span className="resp-card-sub">{[emp.responsavel.setor, emp.responsavel.email].filter(Boolean).join(' · ')}</span>
              </span>
            </>
          ) : (
            <span className="resp-card-txt">
              <span className="resp-card-k">Professor(a) responsável</span>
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
              {l.tombos && <span className="emp-item-sub">Tombos: {l.tombos}</span>}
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

export function DevolverSheet({
  emp,
  onSubmit,
  onClose,
}: {
  emp: Emprestimo;
  onSubmit: (linhas: { id: number; ok: number; defeito: number; perdido: number }[], obs: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const abertas = emp.itens.filter((l) => l.pendente > 0);
  const [v, setV] = useState(() =>
    Object.fromEntries(abertas.map((l) => [l.id, { ok: String(l.pendente), defeito: '0', perdido: '0' }]))
  );
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (id: number, k: 'ok' | 'defeito' | 'perdido', val: string) => setV((s) => ({ ...s, [id]: { ...s[id], [k]: val } }));
  const tudoBom = () => setV(Object.fromEntries(abertas.map((l) => [l.id, { ok: String(l.pendente), defeito: '0', perdido: '0' }])));

  const salvar = async () => {
    setErro('');
    const linhas = abertas.map((l) => ({
      id: l.id,
      ok: toCount(v[l.id].ok),
      defeito: toCount(v[l.id].defeito),
      perdido: toCount(v[l.id].perdido),
    }));
    for (const l of linhas) {
      const a = abertas.find((x) => x.id === l.id)!;
      if (l.ok + l.defeito + l.perdido > a.pendente) return setErro(`${a.item}: só faltam ${a.pendente} para devolver.`);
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
      onClose={onClose}
      escClose
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy} onClick={salvar}>
            {busy ? 'Salvando…' : 'Confirmar devolução'}
          </button>
        </>
      }
    >
      <button type="button" className="tudo-bom" onClick={tudoBom}>
        <Icon name="check" size={16} /> Tudo voltou em ordem
      </button>
      {abertas.map((l) => {
        const soma = toCount(v[l.id].ok) + toCount(v[l.id].defeito) + toCount(v[l.id].perdido);
        return (
          <div key={l.id} className="dev-linha">
            <div className="dev-head">
              <b>{l.item}</b>
              <span className={soma > l.pendente ? 'dev-conta over' : 'dev-conta'}>
                {soma} de {l.pendente} {soma < l.pendente ? `· ${l.pendente - soma} continua emprestado` : ''}
              </span>
            </div>
            {l.tombos && <div className="field-hint">Tombos: {l.tombos}</div>}
            <Stepper label="Voltou em bom estado" value={v[l.id].ok} onChange={(x) => set(l.id, 'ok', x)} hint="volta para em uso" />
            <Stepper label="Voltou com defeito" tone="amber" value={v[l.id].defeito} onChange={(x) => set(l.id, 'defeito', x)} hint="vai para com defeito" />
            <Stepper label="Não voltou / perdido" tone="neutral" value={v[l.id].perdido} onChange={(x) => set(l.id, 'perdido', x)} hint="sai do estoque" />
          </div>
        );
      })}
      <label className="field-label">Observação</label>
      <input className="field-input" value={obs} onChange={(e) => { setObs(e.target.value); setErro(''); }} placeholder="Ex.: carregador com mau contato" maxLength={2000} />
      {erro && <div className="reg-error" role="alert">{erro}</div>}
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
        <div className="reg-notice" role="note">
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

export function TermoPrint({ emp, org, usuario }: { emp: Emprestimo; org: string; usuario: string }) {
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
                <th>Prof. responsável</th>
                <td colSpan={3}>{[emp.responsavel.nome, emp.responsavel.setor, emp.responsavel.email].filter(Boolean).join(' · ')}</td>
              </tr>
            )}
          </tbody>
        </table>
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
                <td>{l.tombos || '—'}</td>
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
            <div><span className="linha" />{emp.responsavel.nome}<br /><small>Professor(a) responsável</small></div>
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
