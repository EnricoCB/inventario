import { useEffect, useRef, useState } from 'react';
import type { Emprestimo, HistoricoPessoa, Item, ModoPendencia, Ocorrencia, PendEmprestimo, Pessoa, PessoaParecida, RegrasEmprestimo, TipoPessoa } from '../types';
import { tipoPessoaLabel } from '../types';
import { api, ApiError } from '../api';
import { Sheet } from './Sheet';
import { Icon } from './Icons';
import { Avatar, EstadoPill, SeloPendencia, TipoBadge, itensResumo } from './Emprestimos';
import { SemPermissao, usePerm } from '../permissoes';

// Pessoa: pendências ao emprestar (faixa), histórico (PessoaSheet), cadastros parecidos no cadastro à
// mão e "Juntar com…" para cadastros duplicados; regras de empréstimo (avisar × bloquear).

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ddmm = (ms: number) => {
  const d = new Date(ms);
  const mesmoAno = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('pt-BR', mesmoAno ? { day: '2-digit', month: '2-digit' } : { day: '2-digit', month: '2-digit', year: 'numeric' });
};
/** "1 Notebook ThinkPad (tombo 5110), 2 Mouse USB" */
export const itensTexto = (itens: PendEmprestimo['itens']) =>
  itens.map((l) => `${l.qtd} ${l.item}${l.tombos ? ` (tombo ${l.tombos.replace(/\n/g, ', ')})` : ''}`).join(', ');

/** Último empréstimo de verdade (sem os cancelados), para "Repetir último empréstimo". */
export const ultimoEmprestimo = (hist: HistoricoPessoa | null) => hist?.emprestimos.find((e) => !e.cancelado) ?? null;

/** "Notebook ThinkPad · 2× Mouse USB" (sem os tombos: o repetir não escolhe o mesmo bem) */
export const itensDoEmprestimo = (e: Emprestimo) =>
  e.itens.map((l) => `${l.qtd > 1 ? `${l.qtd}× ` : ''}${l.item}`).join(' · ');

/**
 * "Repetir último empréstimo" só quando faz sentido: o último já voltou (a pessoa não está com aqueles
 * itens) e há unidade em uso de pelo menos um deles.
 */
export function repetirPossivel(hist: HistoricoPessoa | null, items: Item[]) {
  const ultimo = ultimoEmprestimo(hist);
  if (!ultimo || ultimo.ativo) return null;
  const r = linhasParaRepetir(ultimo, items);
  return r.linhas.length ? { ultimo, ...r } : null;
}

/** Linhas para repetir o último empréstimo: só o que tem unidade em uso agora (qtd até o disponível). */
export function linhasParaRepetir(emp: Emprestimo, items: Item[]) {
  const linhas: { itemId: number; qtd: number }[] = [];
  const faltam: string[] = [];
  for (const l of emp.itens) {
    const it = items.find((i) => i.id === l.itemId);
    const ja = linhas.find((x) => x.itemId === l.itemId);
    if (ja) {
      ja.qtd = Math.min(it?.qty ?? 0, ja.qtd + l.qtd);
      continue;
    }
    if (!it || it.qty < 1) {
      if (!faltam.includes(l.item)) faltam.push(l.item);
    }
    else linhas.push({ itemId: l.itemId, qtd: Math.min(l.qtd, it.qty) });
  }
  return { linhas, faltam };
}

// ------------------------------------------------------------------ faixa de pendências

function LinhaPend({ tom, icon, children, onVer }: { tom: string; icon: 'alert' | 'clock' | 'check'; children: React.ReactNode; onVer?: () => void }) {
  return (
    <div className={`pend-linha ${tom}`}>
      <Icon name={icon} size={16} />
      <span className="pend-txt">{children}</span>
      {onVer && (
        <button type="button" className="pend-ver" onClick={onVer}>
          Ver
        </button>
      )}
    </div>
  );
}

const textoOcorrencia = (o: Ocorrencia) =>
  o.tipo === 'perda' ? (
    <>
      Perdeu <b>{o.qtd} {o.item}</b>
      {o.tombos ? ` (tombo ${o.tombos})` : ''} em {ddmm(o.em)}
    </>
  ) : (
    <>
      Devolveu <b>{o.qtd} {o.item}</b> com defeito em {ddmm(o.em)}
    </>
  );

/**
 * O que a pessoa deve ou já teve de problema, logo abaixo do cartão dela: atrasados (vermelho), em aberto
 * no prazo (neutro), perdas e defeitos dos últimos 12 meses (âmbar). Sem nada: uma linha discreta.
 */
export function PendenciasFaixa({
  hist,
  onVerEmprestimo,
  onVerHistorico,
  maxOcorrencias = 3,
}: {
  hist: HistoricoPessoa;
  onVerEmprestimo: (id: number) => void;
  onVerHistorico?: () => void;
  maxOcorrencias?: number;
}) {
  const { atrasados, abertos, ocorrencias } = hist.pendencias;
  const r = hist.resumo;
  const nada = !atrasados.length && !abertos.length && !ocorrencias.length;
  const resto = ocorrencias.length - maxOcorrencias;
  return (
    <div className="pend-faixa" role="status" aria-label="Pendências da pessoa">
      {atrasados.map((e) => (
        <LinhaPend key={`a${e.id}`} tom="late" icon="alert" onVer={() => onVerEmprestimo(e.id)}>
          Deve <b>{itensTexto(e.itens)}</b> — venceu há {plural(e.diasAtraso, 'dia', 'dias')}
        </LinhaPend>
      ))}
      {abertos.map((e) => (
        <LinhaPend key={`o${e.id}`} tom="open" icon="clock" onVer={() => onVerEmprestimo(e.id)}>
          Já está com <b>{itensTexto(e.itens)}</b> {e.estado === 'vence_hoje' ? 'até hoje' : `até ${ddmm(e.prazo)}`}
        </LinhaPend>
      ))}
      {ocorrencias.slice(0, maxOcorrencias).map((o, i) => (
        <LinhaPend key={`x${o.emprestimoId}-${o.itemId}-${o.tipo}-${i}`} tom="issue" icon="alert" onVer={() => onVerEmprestimo(o.emprestimoId)}>
          {textoOcorrencia(o)}
        </LinhaPend>
      ))}
      {resto > 0 && <div className="pend-mais">+{plural(resto, 'outra ocorrência', 'outras ocorrências')} nos últimos 12 meses</div>}
      {nada && (
        <LinhaPend tom="ok" icon="check">
          Nada pendente
          {r.total ? ` · ${plural(r.total, 'empréstimo anterior', 'empréstimos anteriores')}, todos devolvidos` : ' · primeiro empréstimo'}
        </LinhaPend>
      )}
      {onVerHistorico && r.total > 0 && (
        <button type="button" className="pend-hist" onClick={onVerHistorico}>
          <Icon name="history" size={15} />
          <span>
            Histórico: {plural(r.total, 'empréstimo', 'empréstimos')}
            {r.atrasos > 0 && ` · ${plural(r.atrasos, 'atraso', 'atrasos')}`}
            {r.perdas > 0 && ` · ${plural(r.perdas, 'perda', 'perdas')}`}
          </span>
          <Icon name="chevron" size={14} className="pend-hist-seta" />
        </button>
      )}
    </div>
  );
}

/**
 * Regra quando a pessoa tem atraso: explica e, conforme o caso, pede o motivo (opcional no "avisar",
 * obrigatório para o administrador liberar no "bloquear").
 */
export function RegraPendencia({
  modo,
  podeLiberar,
  justificativa,
  onJustificativa,
  focar = false,
}: {
  modo: ModoPendencia;
  podeLiberar: boolean;
  justificativa: string;
  onJustificativa: (s: string) => void;
  /** foco no motivo ao aparecer (liberação obrigatória, no computador) */
  focar?: boolean;
}) {
  const motivoRef = useRef<HTMLInputElement>(null);
  const focarRef = useRef(focar);
  focarRef.current = focar;
  useEffect(() => {
    if (focarRef.current) motivoRef.current?.focus();
  }, []);
  if (modo === 'bloquear' && !podeLiberar) {
    return (
      <SemPermissao
        className="pend-bloq"
        texto="Regra do setor: quem tem empréstimo atrasado só leva outro com liberação de um administrador. Registre a devolução primeiro ou chame um administrador."
      />
    );
  }
  return (
    <div className="pend-regra">
      <div className="field-hint">
        {modo === 'bloquear'
          ? 'Regra do setor: bloquear. Como administrador, você pode liberar — escreva o motivo; fica no histórico do empréstimo.'
          : 'Para emprestar mesmo assim, confirme no botão abaixo. Fica registrado no histórico do empréstimo.'}
      </div>
      <input
        ref={motivoRef}
        className="field-input"
        value={justificativa}
        onChange={(e) => onJustificativa(e.target.value)}
        placeholder={modo === 'bloquear' ? 'Motivo da liberação *' : 'Motivo (opcional), ex.: devolve amanhã'}
        aria-label={modo === 'bloquear' ? 'Motivo da liberação' : 'Motivo para emprestar mesmo assim'}
        maxLength={2000}
      />
    </div>
  );
}

// ------------------------------------------------------------------ cadastros parecidos (cadastro à mão)

/**
 * Enquanto se digita o cadastro à mão: "Já cadastrado: Aluno Teste (2º Ano A) — usar este". A que o
 * servidor reaproveitaria sozinho ao salvar (mesma matrícula, e-mail ou nome + tipo + turma) vem marcada.
 */
export function ParecidasBox({
  dados,
  onUsar,
  onAuthError,
}: {
  dados: { nome: string; tipo: TipoPessoa; setor: string; matricula: string; email: string };
  onUsar: (p: Pessoa) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [lista, setLista] = useState<PessoaParecida[]>([]);
  const seq = useRef(0);
  const chave = JSON.stringify(dados);
  useEffect(() => {
    const n = ++seq.current;
    const d = JSON.parse(chave) as typeof dados;
    if (d.nome.trim().length < 3 && !d.matricula.trim() && !d.email.trim()) {
      setLista([]);
      return;
    }
    const t = setTimeout(() => {
      api
        .pessoasParecidas(d)
        .then((r) => n === seq.current && setLista(r.parecidas))
        .catch((err) => {
          if (err instanceof ApiError && err.status === 401) onAuthError(err);
        });
    }, 300);
    return () => clearTimeout(t);
  }, [chave, onAuthError]);

  if (!lista.length) return null;
  const auto = lista.find((p) => p.automatica);
  return (
    <div className={`parecidas${auto ? ' auto' : ''}`} role="status" aria-label="Já cadastrados">
      <div className="parecidas-head">
        <Icon name="users" size={15} />
        {auto ? 'Já cadastrado — o empréstimo vai para este cadastro' : lista.length === 1 ? 'Já cadastrado com nome parecido' : 'Já cadastrados com nome parecido'}
      </div>
      {lista.map((p) => (
        <div key={p.id} className={`parecida${p.automatica ? ' auto' : ''}`}>
          <Avatar nome={p.nome} tipo={p.tipo} size="sm" />
          <span className="parecida-txt">
            <span className="parecida-nome">
              {p.nome}
              {p.setor && <span className="parecida-setor"> ({p.setor})</span>}
              <SeloPendencia p={p.pendencias} />
            </span>
            <span className="parecida-sub">
              {[tipoPessoaLabel(p.tipo), p.matricula && `mat. ${p.matricula}`, p.email, plural(p.total, 'empréstimo', 'empréstimos'), p.motivo].filter(Boolean).join(' · ')}
            </span>
          </span>
          <button type="button" className="btn-ghost small" onClick={() => onUsar(p)}>
            Usar este
          </button>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ juntar cadastros

function JuntarPainel({
  hist,
  onFeito,
  onAuthError,
}: {
  hist: HistoricoPessoa;
  onFeito: (destinoId: number, msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const eu = hist.pessoa;
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<Pessoa[]>([]);
  const [outro, setOutro] = useState<(Pessoa & { id: number }) | null>(null);
  /** true: fica o cadastro do outro (padrão); false: fica este */
  const [ficaOutro, setFicaOutro] = useState(true);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const seq = useRef(0);

  useEffect(() => {
    if (!aberto || outro) return;
    const termo = busca.trim();
    const n = ++seq.current;
    if (termo.length < 2) {
      setAchados([]);
      return;
    }
    const t = setTimeout(() => {
      api
        .pessoas(termo)
        .then((r) => n === seq.current && setAchados(r.resultados.filter((p) => p.id && p.id !== eu.id).slice(0, 8)))
        .catch((err) => err instanceof ApiError && err.status === 401 && onAuthError(err));
    }, 280);
    return () => clearTimeout(t);
  }, [busca, aberto, outro, eu.id, onAuthError]);

  if (!aberto) {
    return (
      <div className="juntar-cta">
        <span className="field-hint">Cadastro em dobro (ex.: a mesma pessoa cadastrada à mão duas vezes)?</span>
        <button type="button" className="btn-ghost small" onClick={() => setAberto(true)}>
          <Icon name="merge" size={15} /> Juntar com…
        </button>
      </div>
    );
  }

  const linha = (p: Pessoa & { id: number }, extra?: string) => (
    <button key={p.id} type="button" className="pessoa-row" onClick={() => { setOutro(p); setFicaOutro(true); setErro(''); }}>
      <Avatar nome={p.nome} tipo={p.tipo} />
      <span className="pessoa-row-txt">
        <span className="pessoa-row-nome">
          {p.nome} <span className="juntar-id">#{p.id}</span>
        </span>
        <span className="pessoa-row-sub">{[tipoPessoaLabel(p.tipo), p.setor, p.matricula && `mat. ${p.matricula}`, p.email, extra].filter(Boolean).join(' · ')}</span>
      </span>
    </button>
  );

  if (!outro) {
    return (
      <div className="juntar">
        <div className="juntar-head">
          <b>Juntar com outro cadastro</b>
          <button type="button" className="link-btn" onClick={() => setAberto(false)}>Cancelar</button>
        </div>
        {hist.possiveisDuplicados.length > 0 && (
          <div className="pessoa-results" role="listbox" aria-label="Possíveis duplicados">
            <div className="pessoa-results-head">Pode ser a mesma pessoa</div>
            {hist.possiveisDuplicados.map((p) => linha(p, `${plural(p.total, 'empréstimo', 'empréstimos')} · ${p.motivo}`))}
          </div>
        )}
        <label className="search-wrap">
          <Icon name="search" />
          <input
            className="search-input"
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar o outro cadastro pelo nome ou matrícula"
            aria-label="Buscar cadastro para juntar"
            autoFocus={!hist.possiveisDuplicados.length}
          />
        </label>
        {achados.length > 0 && (
          <div className="pessoa-results" role="listbox" aria-label="Cadastros">
            {achados.map((p) => linha(p as Pessoa & { id: number }))}
          </div>
        )}
      </div>
    );
  }

  const fica = ficaOutro ? outro : eu;
  const sai = ficaOutro ? eu : outro;
  // quantos empréstimos mudam de cadastro (do outro, só quando veio das sugestões, que trazem o total)
  const nSai = ficaOutro ? hist.resumo.total : ((outro as Partial<PessoaParecida>).total ?? null);
  const quais =
    nSai == null ? 'Os empréstimos' : nSai === 0 ? null : nSai === 1 ? 'O empréstimo' : `Os ${nSai} empréstimos`;
  const juntar = async () => {
    setBusy(true);
    setErro('');
    try {
      const r = await api.juntarPessoas(sai.id, fica.id);
      onFeito(
        fica.id,
        r.movidos
          ? `Cadastros juntados: ${plural(r.movidos, 'empréstimo passou', 'empréstimos passaram')} para ${fica.nome} (#${fica.id})`
          : `Cadastros juntados em ${fica.nome} (#${fica.id})`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      setErro(err instanceof Error ? err.message : 'Erro');
      setBusy(false);
    }
  };
  const cartao = (p: Pessoa & { id: number }, papel: string) => (
    <div className={`juntar-card${p.id === fica.id ? ' fica' : ''}`}>
      <span className="juntar-papel">{papel}</span>
      <span className="juntar-nome">
        {p.nome} <span className="juntar-id">#{p.id}</span>
      </span>
      <span className="pessoa-row-sub">{[tipoPessoaLabel(p.tipo), p.setor, p.matricula && `mat. ${p.matricula}`, p.login, p.email].filter(Boolean).join(' · ') || '—'}</span>
    </div>
  );
  return (
    <div className="juntar">
      <div className="juntar-head">
        <b>Juntar os cadastros</b>
        <button type="button" className="link-btn" onClick={() => setOutro(null)}>Escolher outro</button>
      </div>
      <div className="juntar-par">
        {cartao(sai, 'Deixa de existir')}
        <button type="button" className="juntar-inverter" onClick={() => setFicaOutro((v) => !v)} aria-label="Inverter: manter o outro cadastro" title="Inverter qual cadastro fica">
          <Icon name="arrowUpDown" size={16} />
        </button>
        {cartao(fica, 'Fica')}
      </div>
      <p className="field-hint juntar-explica">
        {quais
          ? `${quais} de ${sai.nome} (#${sai.id}) ${nSai === 1 ? 'passa' : 'passam'} para ${fica.nome} (#${fica.id}), `
          : `${sai.nome} (#${sai.id}) não tem empréstimos. ${fica.nome} (#${fica.id}) fica, `}
        que completa com os dados do outro o que tiver em branco. O que foi gravado em cada empréstimo (nome, turma
        e e-mail na data) não muda, e cada um ganha um registro no histórico.
      </p>
      {erro && <div className="reg-error" role="alert">{erro}</div>}
      <div className="juntar-acoes">
        <button type="button" className="btn-cancel" onClick={() => setAberto(false)}>Cancelar</button>
        <button type="button" className="btn-save" disabled={busy} onClick={juntar}>
          {busy ? 'Juntando…' : `Juntar em ${fica.nome.split(' ')[0]} (#${fica.id})`}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ histórico da pessoa

export function PessoaSheet({
  pessoaId,
  versao,
  items,
  podeNovo,
  onClose,
  onAbrirEmprestimo,
  onNovo,
  onJuntado,
  onAuthError,
}: {
  pessoaId: number;
  /** muda a cada alteração de empréstimo: relê o histórico */
  versao: number;
  items: Item[];
  /** mostrar "Novo empréstimo"/"Repetir último" (não quando já há um Novo empréstimo aberto embaixo) */
  podeNovo: boolean;
  onClose: () => void;
  onAbrirEmprestimo: (id: number) => void;
  onNovo: (pessoa: Pessoa & { id: number }, linhas?: { itemId: number; qtd: number }[]) => void;
  onJuntado: (destinoId: number, msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const perm = usePerm();
  const [hist, setHist] = useState<HistoricoPessoa | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let vivo = true;
    setErro('');
    api
      .historicoPessoa(pessoaId)
      .then((h) => vivo && setHist(h))
      .catch((err) => {
        if (!vivo) return;
        if (err instanceof ApiError && err.status === 401) return onAuthError(err);
        setErro(err instanceof ApiError && err.status === 404 ? 'Cadastro não encontrado (pode ter sido juntado com outro).' : err instanceof Error ? err.message : 'Erro');
      });
    return () => {
      vivo = false;
    };
  }, [pessoaId, versao, onAuthError]);

  const fechar = (
    <button type="button" className="btn-cancel" onClick={onClose}>
      Fechar
    </button>
  );
  if (!hist || hist.pessoa.id !== pessoaId) {
    return (
      <Sheet title="Pessoa" onClose={onClose} escClose wide lado footer={fechar}>
        {erro ? <div className="reg-error" role="alert">{erro}</div> : <div className="lev-empty">Carregando…</div>}
      </Sheet>
    );
  }
  const p = hist.pessoa;
  const r = hist.resumo;
  const repetir = repetirPossivel(hist, items);
  const podeEmprestar = podeNovo && perm.pode('emprestimo.criar');
  return (
    <Sheet
      title={p.nome}
      sub={
        <span className="pes-sub">
          <TipoBadge tipo={p.tipo} /> {[p.setor, p.matricula && `mat. ${p.matricula}`].filter(Boolean).join(' · ')}
        </span>
      }
      onClose={onClose}
      escClose
      wide
      lado
      footer={
        <>
          {fechar}
          <div className="sheet-foot-spacer" />
          {podeEmprestar && repetir && (
            <button type="button" className="btn-secondary" onClick={() => onNovo(p, repetir.linhas)} title={`Mesmos itens do empréstimo #${repetir.ultimo.id}: ${itensDoEmprestimo(repetir.ultimo)}`}>
              <Icon name="repeat" size={16} /> Repetir último
            </button>
          )}
          {podeEmprestar && (
            <button type="button" className="btn-save" onClick={() => onNovo(p)}>
              Novo empréstimo
            </button>
          )}
        </>
      }
    >
      {(p.email || p.telefone || p.login) && (
        <div className="pes-contato">
          {p.email && (
            <a href={`mailto:${p.email}`}>
              <Icon name="mail" size={15} /> {p.email}
            </a>
          )}
          {p.telefone && (
            <a href={`tel:${p.telefone.replace(/[^\d+]/g, '')}`}>
              <Icon name="phone" size={15} /> {p.telefone}
            </a>
          )}
          {p.login && (
            <span>
              <Icon name="user" size={15} /> {p.login}
              {p.fonte === 'ad' && <span className="ad-tag">AD</span>}
            </span>
          )}
        </div>
      )}
      <div className="pes-stats" role="list" aria-label="Resumo">
        <div role="listitem" className="pes-stat">
          <span className="pes-stat-n">{r.total}</span>
          <span className="pes-stat-l">{r.total === 1 ? 'empréstimo' : 'empréstimos'}</span>
        </div>
        <div role="listitem" className={`pes-stat${r.emAberto ? ' open' : ''}`}>
          <span className="pes-stat-n">{r.emAberto}</span>
          <span className="pes-stat-l">em aberto</span>
        </div>
        <div role="listitem" className={`pes-stat${r.atrasados ? ' late' : ''}`}>
          <span className="pes-stat-n">{r.atrasos}</span>
          <span className="pes-stat-l">{r.atrasos === 1 ? 'atraso' : 'atrasos'}{r.atrasados ? ` (${r.atrasados} agora)` : ''}</span>
        </div>
        <div role="listitem" className={`pes-stat${r.perdas ? ' issue' : ''}`}>
          <span className="pes-stat-n">{r.perdas}</span>
          <span className="pes-stat-l">{r.perdas === 1 ? 'perda' : 'perdas'}{r.defeitos ? ` · ${r.defeitos} c/ defeito` : ''}</span>
        </div>
      </div>

      <div className="drawer-section-title">Pendências</div>
      <PendenciasFaixa hist={hist} onVerEmprestimo={onAbrirEmprestimo} maxOcorrencias={6} />

      {p.tipo === 'estudante' && hist.responsaveis.length > 0 && (
        <>
          <div className="drawer-section-title">Professor(a) responsável nos últimos empréstimos</div>
          <div className="pes-resps">
            {hist.responsaveis.map((x) => (
              <div key={`${x.id}-${x.nome}`} className="pes-resp">
                <Avatar nome={x.nome} tipo="professor" size="sm" />
                <span className="pes-resp-txt">
                  <b>{x.nome}</b>
                  <span>{[x.setor, x.email].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="pes-resp-n">
                  {x.vezes}× · último em {ddmm(x.ultimoEm)}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="drawer-section-title">Empréstimos</div>
      {hist.emprestimos.length === 0 ? (
        <div className="field-hint">Nenhum empréstimo registrado para este cadastro.</div>
      ) : (
        <div className="pes-emps">
          {hist.emprestimos.map((e) => (
            <button key={e.id} type="button" className={`pes-emp est-${e.estado}`} onClick={() => onAbrirEmprestimo(e.id)}>
              <span className="pes-emp-num">#{e.id}</span>
              <span className="pes-emp-txt">
                <span className="pes-emp-itens">{itensResumo({ ...e, ativo: false }, 3)}</span>
                <span className="pes-emp-sub">
                  {new Date(e.saiuEm).toLocaleDateString('pt-BR')}
                  {e.responsavel ? ` · Resp.: ${e.responsavel.nome}` : ''}
                  {e.itens.some((l) => l.perdido > 0) && <b className="perd"> · perda</b>}
                  {e.itens.some((l) => l.defeito > 0) && <b className="def"> · defeito</b>}
                </span>
              </span>
              <EstadoPill e={e} />
            </button>
          ))}
        </div>
      )}
      {podeEmprestar && repetir && repetir.faltam.length > 0 && (
        <div className="field-hint">Repetir último: sem unidade disponível agora de {repetir.faltam.join(', ')}.</div>
      )}

      {hist.possiveisDuplicados.length > 0 && (
        <div className="pes-dup" role="note">
          <Icon name="users" size={15} />
          <span>
            Pode ser a mesma pessoa:{' '}
            {hist.possiveisDuplicados.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ', '}
                <b>{d.nome}</b> #{d.id}
                {d.setor ? ` (${d.setor})` : ''} · {d.motivo}
              </span>
            ))}
          </span>
        </div>
      )}
      {perm.pode('pessoas.juntar') ? (
        <JuntarPainel key={p.id} hist={hist} onFeito={onJuntado} onAuthError={onAuthError} />
      ) : (
        hist.possiveisDuplicados.length > 0 && <SemPermissao acao="pessoas.juntar" />
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ regras de empréstimo

const MODOS: { v: ModoPendencia; t: string; d: string }[] = [
  {
    v: 'avisar',
    t: 'Avisar (padrão)',
    d: 'Ao emprestar, o atraso aparece em vermelho e o botão vira "Emprestar mesmo assim". Quem empresta decide, e a confirmação fica no histórico do empréstimo.',
  },
  {
    v: 'bloquear',
    t: 'Bloquear',
    d: 'Quem tem empréstimo atrasado só leva outro depois de devolver — ou com a liberação de um administrador, que escreve o motivo.',
  },
];

export function RegrasEmprestimoSheet({
  onClose,
  onSalvo,
  onAuthError,
}: {
  onClose: () => void;
  onSalvo: (r: RegrasEmprestimo) => void;
  onAuthError: (err: unknown) => void;
}) {
  const perm = usePerm();
  const soLeitura = !perm.pode('emprestimo.regras');
  const [regras, setRegras] = useState<RegrasEmprestimo | null>(null);
  const [modo, setModo] = useState<ModoPendencia>('avisar');
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api
      .regrasEmprestimo()
      .then((r) => {
        setRegras(r);
        setModo(r.modo);
      })
      .catch(onAuthError);
  }, [onAuthError]);
  const salvar = async () => {
    setBusy(true);
    setErro('');
    try {
      const r = await api.salvarRegrasEmprestimo(modo);
      onSalvo(r);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError(err);
      setErro(err instanceof Error ? err.message : 'Erro');
      setBusy(false);
    }
  };
  return (
    <Sheet
      title="Regras de empréstimo"
      sub="Quando quem vai levar tem empréstimo atrasado"
      onClose={onClose}
      escClose
      dirty={!!regras && modo !== regras.modo}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>
            {soLeitura ? 'Fechar' : 'Cancelar'}
          </button>
          <div className="sheet-foot-spacer" />
          {!soLeitura && (
            <button type="button" className="btn-save" disabled={busy || !regras || modo === regras.modo} onClick={salvar}>
              {busy ? 'Salvando…' : 'Salvar regra'}
            </button>
          )}
        </>
      }
    >
      {soLeitura && <SemPermissao acao="emprestimo.regras" />}
      {!regras ? (
        <div className="lev-empty">Carregando…</div>
      ) : (
        <>
          <div className="regras-opcoes" role="radiogroup" aria-label="Regra">
            {MODOS.map((m) => (
              <label key={m.v} className={`regra-op${modo === m.v ? ' on' : ''}${soLeitura ? ' ro' : ''}`}>
                <input type="radio" name="modo-pendencia" value={m.v} checked={modo === m.v} disabled={soLeitura} onChange={() => setModo(m.v)} />
                <span className="regra-op-txt">
                  <b>{m.t}</b>
                  <span>{m.d}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="field-hint">
            Vale para todos, na hora. Perdas e empréstimos em aberto no prazo só aparecem como aviso, sem
            bloquear. A busca de pessoas mostra um selo em quem tem pendência.
          </p>
          {erro && <div className="reg-error" role="alert">{erro}</div>}
          {regras.alteradoEm && (
            <div className="field-hint">
              Última alteração: {regras.alteradoPor || '—'}, em{' '}
              {new Date(regras.alteradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
