import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Andamento, Item, Lev, Movement, MovResumo } from '../types';
import { kindLabel, moveSum, needsRepor, total } from '../types';
import { api, cursorDe, downloads } from '../api';
import { REDUNDANT_NOTES, fmtDateTime, fmtDelta, fmtNum, moveDelta, moveDetail } from '../format';
import { SemPermissao, usePerm } from '../permissoes';
import { RelacaoBensPainel } from './RelacaoBens';

export type ShowFilter = 'falta' | 'defeito' | 'descarte';

interface Props {
  items: Item[];
  /** muda a cada mutação ou foco da janela: recarrega os números e a lista do período */
  versao: number;
  period: number; // 7 | 30 | 0 (tudo)
  onPeriod: (p: number) => void;
  /** levantamento aberto (se houver) e o andamento dele */
  lev: Lev | null;
  andamento: Andamento | null;
  /** todos os levantamentos (o aberto também), mais recentes primeiro */
  levs: Lev[];
  onStartLev: () => void;
  onAndamento: () => void;
  onEncerrar: () => void;
  onPrintFolha: () => void;
  onResumo: (lev: Lev) => void;
  /** cards "Em falta / Com defeito / Para descarte agora" levam ao Estoque já filtrado */
  onShow: (f: ShowFilter) => void;
  /** erro ao carregar (401 → sessão expirada) */
  onError: (err: unknown) => void;
  /** relação de bens: abrir o item de um tombo encontrado/sobrando */
  onAbrirItem: (itemId: number) => void;
  /** aviso rápido (toast) */
  onAviso: (msg: string) => void;
}

const PERIODS = [
  { label: '7 dias', v: 7 },
  { label: '30 dias', v: 30 },
  { label: 'Tudo', v: 0 },
];

/** linhas mostradas por vez na lista */
const PAGE = 25;
/** movimentações pedidas ao servidor por vez (a lista não baixa o histórico inteiro) */
const LOTE = 300;
const TETO = 5000;

const sumAll = moveSum;

/** Cor da etiqueta do tipo de movimentação. */
function kindTone(m: Movement): string {
  switch (m.kind) {
    case 'mov': {
      const q = sumAll(m);
      return q > 0 ? 'in' : q < 0 ? 'out' : 'neutral';
    }
    case 'cadastro':
      return 'in';
    case 'levantamento':
      return 'lev';
    case 'estado':
      return 'estado';
    default:
      return 'neutral';
  }
}

/** Linha da lista; os 'zerar' de um mesmo levantamento viram uma linha só. */
interface MoveRow {
  key: string;
  m: Movement;
  zerados?: { count: number; sum: number };
}

/**
 * Agrupa os 'zerar' de cada levantamento numa linha. `totais` (do resumo do servidor) dá a contagem
 * certa mesmo quando só parte dos 'zerar' já foi baixada.
 */
function groupRows(moves: Movement[], totais: Map<string, { itens: number; soma: number }>): MoveRow[] {
  const rows: MoveRow[] = [];
  const zerar = new Map<string, MoveRow>();
  for (const m of moves) {
    if (m.kind === 'zerar') {
      const k = String(m.levId ?? 'x');
      const g = zerar.get(k);
      if (g?.zerados) {
        g.zerados.count += 1;
        g.zerados.sum += sumAll(m);
        continue;
      }
      const row: MoveRow = { key: `z-${k}`, m, zerados: { count: 1, sum: sumAll(m) } };
      zerar.set(k, row);
      rows.push(row);
      continue;
    }
    rows.push({ key: String(m.id), m });
  }
  for (const [k, row] of zerar) {
    const t = totais.get(k);
    if (t && row.zerados) row.zerados = { count: Math.max(t.itens, row.zerados.count), sum: t.itens >= row.zerados.count ? t.soma : row.zerados.sum };
  }
  return rows;
}

/** "Hoje", "Ontem", "seg., 07/12" — cabeçalho de cada dia na lista de movimentações */
function rotuloDia(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const h = new Date();
  h.setHours(0, 0, 0, 0);
  const n = Math.round((h.getTime() - d.getTime()) / 86400000);
  if (n === 0) return 'Hoje';
  if (n === 1) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: d.getFullYear() === h.getFullYear() ? undefined : 'numeric' });
}

/**
 * Números (resumo do servidor) e lista do período, buscados aqui: só o período escolhido, em lotes.
 * Ao mudar de período, limpa; numa recarga (versao), mantém o que já aparecia até chegar o novo.
 */
function usePeriodo(period: number, versao: number, onError: (err: unknown) => void) {
  const [resumo, setResumo] = useState<MovResumo | null>(null);
  const [moves, setMoves] = useState<Movement[]>([]);
  const [temMais, setTemMais] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const seq = useRef(0);
  const desdeRef = useRef<number | undefined>(undefined);
  const movesRef = useRef<Movement[]>([]);
  movesRef.current = moves;
  const periodRef = useRef(period);
  const onErr = useRef(onError);
  onErr.current = onError;

  useEffect(() => {
    const s = ++seq.current;
    const mudouPeriodo = periodRef.current !== period;
    periodRef.current = period;
    if (mudouPeriodo) {
      setResumo(null);
      setMoves([]);
      movesRef.current = [];
    }
    const desde = period ? Date.now() - period * 864e5 : undefined;
    desdeRef.current = desde;
    // recarga: traz de novo pelo menos o tanto que já estava carregado (a lista não "encolhe")
    const quantos = Math.min(TETO, Math.max(LOTE, movesRef.current.length));
    setBuscando(true);
    Promise.all([api.movementsResumo(desde), api.movements({ desde, limit: quantos })])
      .then(([r, m]) => {
        if (s !== seq.current) return;
        setResumo(r);
        setMoves(m);
        setTemMais(m.length === quantos);
      })
      .catch((err) => {
        if (s === seq.current) onErr.current(err);
      })
      .finally(() => {
        if (s === seq.current) setBuscando(false);
      });
  }, [period, versao]);

  /** próximo lote (mais antigo) do mesmo período */
  const buscarMais = () => {
    const ultimo = movesRef.current[movesRef.current.length - 1];
    if (!ultimo || buscando) return;
    const s = seq.current;
    setBuscando(true);
    api
      .movements({ desde: desdeRef.current, antes: cursorDe(ultimo), limit: LOTE })
      .then((m) => {
        if (s !== seq.current) return;
        setMoves((prev) => {
          const ids = new Set(prev.map((x) => x.id));
          return [...prev, ...m.filter((x) => !ids.has(x.id))];
        });
        setTemMais(m.length === LOTE);
      })
      .catch((err) => {
        if (s !== seq.current) return;
        // não insiste sozinho (o efeito do "Mostrar mais" pediria de novo sem parar); a próxima
        // recarga (foco, mudança) tenta outra vez
        setTemMais(false);
        onErr.current(err);
      })
      .finally(() => {
        if (s === seq.current) setBuscando(false);
      });
  };

  return { resumo, moves, temMais, buscando, buscarMais };
}

export function RelatoriosView(p: Props) {
  const { items, period, onPeriod, versao, onError } = p;
  const [limit, setLimit] = useState(PAGE);
  const { resumo, moves, temMais, buscando, buscarMais } = usePeriodo(period, versao, onError);

  const rows = useMemo(() => {
    const totais = new Map((resumo?.zerados ?? []).map((z) => [String(z.levId ?? 'x'), z]));
    return groupRows(moves, totais);
  }, [moves, resumo]);

  // "Mostrar mais" além do que já foi baixado: pede o próximo lote ao servidor
  useEffect(() => {
    if (rows.length < limit && temMais && !buscando) buscarMais();
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const data = useMemo(() => {
    const maxCat = Math.max(1, ...(resumo?.porCategoria ?? []).map((c) => c.qtd));
    const catBars = (resumo?.porCategoria ?? []).map((c) => ({ name: c.nome, value: c.qtd, pct: Math.round((c.qtd / maxCat) * 100) }));
    const topItems = (resumo?.maisMovimentados ?? []).map((t) => ({ id: t.id, name: t.nome, in: t.entradas, out: t.saidas }));
    const lowCount = items.filter(needsRepor).length;
    const totalUnits = items.reduce((a, it) => a + total(it), 0);
    const defItems = items.filter((it) => it.qtyDefeito > 0);
    const descItems = items.filter((it) => it.qtyDescarte > 0);
    const defUnits = defItems.reduce((a, it) => a + it.qtyDefeito, 0);
    const descUnits = descItems.reduce((a, it) => a + it.qtyDescarte, 0);

    return {
      nIn: resumo?.nEntradas ?? 0,
      nOut: resumo?.nSaidas ?? 0,
      entradas: resumo?.entradas ?? 0,
      saidas: resumo?.saidas ?? 0,
      catBars,
      topItems,
      lowCount,
      totalUnits,
      defCount: defItems.length,
      descCount: descItems.length,
      defUnits,
      descUnits,
    };
  }, [items, resumo]);

  const itens = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  const movs = (n: number) => `${n} ${n === 1 ? 'movimentação' : 'movimentações'}`;

  const statCards: { label: string; value: string; cls: string; sub: string; show?: ShowFilter }[] = [
    { label: 'Entradas no período', value: `+${fmtNum(data.entradas)}`, cls: data.entradas ? 'green' : '', sub: movs(data.nIn) },
    { label: 'Saídas no período', value: `−${fmtNum(data.saidas)}`, cls: data.saidas ? 'red' : '', sub: movs(data.nOut) },
    {
      label: 'Em falta agora',
      value: String(data.lowCount),
      cls: data.lowCount ? 'red' : '',
      sub: 'abaixo do mínimo ou para repor',
      show: 'falta',
    },
    {
      label: 'Com defeito agora',
      value: fmtNum(data.defUnits),
      cls: data.defUnits ? 'amber' : '',
      sub: data.defCount ? `unidades em ${itens(data.defCount)}` : 'nenhum item',
      show: 'defeito',
    },
    {
      label: 'Para descarte agora',
      value: fmtNum(data.descUnits),
      cls: data.descUnits ? 'neutral' : '',
      sub: data.descCount ? `unidades em ${itens(data.descCount)}` : 'nenhum item',
      show: 'descarte',
    },
    { label: 'Itens cadastrados', value: String(items.length), cls: '', sub: `${fmtNum(data.totalUnits)} unidades somadas` },
  ];

  const shown = rows.slice(0, limit);
  const nRegistros = resumo ? Math.max(resumo.registros, rows.length) : rows.length;
  // ainda há linhas: já baixadas e escondidas, ou no servidor
  const restantes = temMais ? Math.max(nRegistros - shown.length, 1) : Math.max(rows.length - shown.length, 0);

  return (
    <div>
      <LevantamentosSection {...p} />
      <RelacaoBensPainel versao={versao} onAbrirItem={p.onAbrirItem} onError={onError} onAviso={p.onAviso} />

      <div className="period-row">
        <div className="period-label">Período:</div>
        {PERIODS.map((pp) => (
          <button
            key={pp.v}
            className={`period-chip${period === pp.v ? ' active' : ''}`}
            onClick={() => {
              onPeriod(pp.v);
              setLimit(PAGE);
            }}
          >
            {pp.label}
          </button>
        ))}
      </div>

      {!resumo ? (
        <div className="relat-loading" aria-busy="true" aria-label="Carregando relatórios">
          <div className="stat-grid">
            {statCards.map((c) => (
              <div key={c.label} className="stat-sk sk-card">
                <span className="sk sk-line w40" />
                <span className="sk sk-line w25 tall" />
                <span className="sk sk-line w70" />
              </div>
            ))}
          </div>
        </div>
      ) : (
      <>
      <div className="stat-grid">
        {statCards.map((c) => {
          const body = (
            <>
              <div className="stat-label">{c.label}</div>
              <div className={`stat-value ${c.cls}`}>{c.value}</div>
              <div className="stat-sub">{c.sub}</div>
            </>
          );
          return c.show ? (
            <button
              key={c.label}
              type="button"
              className="stat-card stat-link"
              title="Ver no Estoque"
              onClick={() => p.onShow(c.show as ShowFilter)}
            >
              {body}
            </button>
          ) : (
            <div key={c.label} className="stat-card">
              {body}
            </div>
          );
        })}
      </div>

      <div className="report-grid">
        <div className="report-card">
          <div className="report-card-title">Saídas por categoria</div>
          {data.catBars.length > 0 ? (
            <div className="cat-bars">
              {data.catBars.map((c) => (
                <div key={c.name}>
                  <div className="cat-bar-head">
                    <span className="cat-bar-name">{c.name}</span>
                    <span className="cat-bar-value">−{c.value}</span>
                  </div>
                  <div className="cat-bar-track">
                    <div className="cat-bar-fill" style={{ width: `${c.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="report-empty">Sem saídas no período.</div>
          )}
        </div>

        <div className="report-card">
          <div className="report-card-title tight">Itens mais movimentados</div>
          {data.topItems.length > 0 ? (
            <div className="top-items">
              {data.topItems.map((t) => (
                <div key={t.id} className="top-item">
                  <div className="top-item-name">{t.name}</div>
                  <div className="top-item-counts">
                    <span className="in">+{t.in}</span> <span className="sep">/</span> <span className="out">−{t.out}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="report-empty">Sem entradas ou saídas no período.</div>
          )}
        </div>
      </div>

      <div className="moves-card">
        <div className="moves-head">
          <div className="moves-title">Movimentações no período</div>
          <div className="moves-count">{fmtNum(nRegistros)} {nRegistros === 1 ? 'registro' : 'registros'}</div>
        </div>
        {shown.length > 0 ? (
          shown.map(({ key, m, zerados }, i) => {
            const dia = rotuloDia(m.ts);
            const novoDia = i === 0 || rotuloDia(shown[i - 1].m.ts) !== dia;
            const d = zerados ? { text: fmtDelta(zerados.sum), cls: 'zero' } : moveDelta(m);
            const detail = zerados ? '' : moveDetail(m);
            const note = !zerados && m.note && !REDUNDANT_NOTES.has(m.note) ? m.note : '';
            return (
              <Fragment key={key}>
              {novoDia && <div className="move-day">{dia}</div>}
              <div className="move-row">
                <div className={`move-delta ${d.cls}`}>{d.text}</div>
                <div className="move-body">
                  <span className={`move-kind ${kindTone(m)}`}>{kindLabel(m)}</span>
                  <span className="move-item">
                    {zerados && zerados.count > 1 ? `${zerados.count} itens` : m.item}
                  </span>
                  {detail && <span className="move-detail"> · {detail}</span>}
                  {note && <span className="move-note"> — {m.kind === 'edicao' ? note : `“${note}”`}</span>}
                </div>
                <div className="move-meta">
                  {new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · {m.who}
                </div>
              </div>
              </Fragment>
            );
          })
        ) : (
          <div className="moves-empty">Sem movimentações no período.</div>
        )}
        {restantes > 0 && (
          <button
            type="button"
            className="moves-more"
            disabled={buscando && rows.length <= limit}
            onClick={() => setLimit((l) => l + PAGE)}
          >
            {buscando && rows.length <= limit ? 'Carregando…' : `Mostrar mais (${fmtNum(restantes)} restantes)`}
          </button>
        )}
      </div>
      </>
      )}
    </div>
  );
}

/** Seção Levantamentos: o aberto (se houver) + histórico com a planilha congelada de cada um. */
function LevantamentosSection({ lev, andamento, levs, onStartLev, onAndamento, onEncerrar, onPrintFolha, onResumo }: Props) {
  const closed = levs.filter((l) => !l.aberto);
  // iniciar/encerrar: técnico e administrador (o servidor confere)
  const podeGerenciar = usePerm().pode('levantamento.gerenciar');
  return (
    <div className="levs-card">
      <div className="levs-head">
        <div className="moves-title">Levantamentos</div>
        <div className="levs-head-actions">
          <button type="button" className="lev-btn" onClick={onPrintFolha}>Imprimir folha em branco</button>
          {!lev && podeGerenciar && (
            <button type="button" className="lev-btn primary" onClick={onStartLev}>Iniciar levantamento</button>
          )}
        </div>
      </div>
      {!podeGerenciar && <SemPermissao acao="levantamento.gerenciar" className="levs-perm" />}

      {lev && (
        <div className="levs-open">
          <div className="levs-row-info">
            <span className="lev-bar-tag">
              <span className="lev-dot" />
              Em andamento
            </span>
            <div className="levs-title">{lev.titulo}</div>
            <div className="levs-meta">
              desde {fmtDateTime(lev.startedAt)} · aberto por {lev.startedBy}
              {andamento && (
                <>
                  {' '}· <b>{fmtNum(andamento.registros)}</b> registros · <b>{fmtNum(andamento.estoque.tipos)}</b> tipos ·{' '}
                  <b>{fmtNum(andamento.estoque.total)}</b> unidades
                </>
              )}
            </div>
          </div>
          <div className="levs-actions">
            <button type="button" className="lev-btn" onClick={onAndamento}>Andamento</button>
            <a className="lev-btn" href={downloads.levPlanilha(lev.id)} download>Baixar planilha</a>
            {podeGerenciar && (
              <button type="button" className="lev-btn" onClick={onEncerrar}>Encerrar</button>
            )}
          </div>
        </div>
      )}

      {closed.length === 0 ? (
        <div className="moves-empty">
          {lev
            ? 'Nenhum levantamento encerrado ainda.'
            : 'Nenhum levantamento feito ainda. No levantamento as quantidades são contadas do zero, local por local, e no fim sai uma planilha de controle.'}
        </div>
      ) : (
        closed.map((l) => (
          <div key={l.id} className="levs-row">
            <div className="levs-row-info">
              <div className="levs-title">{l.titulo}</div>
              <div className="levs-meta">
                {fmtDateTime(l.startedAt)} → {l.closedAt != null ? fmtDateTime(l.closedAt) : '—'} · por {l.startedBy}
                {l.closedBy && l.closedBy !== l.startedBy && <> · encerrado por {l.closedBy}</>}
              </div>
            </div>
            <div className="levs-nums">
              {l.resumo ? (
                <>
                  <b>{fmtNum(l.resumo.tipos)}</b> tipos · <b>{fmtNum(l.resumo.unidades.total)}</b> unidades
                </>
              ) : (
                '—'
              )}
            </div>
            <div className="levs-actions">
              {l.resumo && (
                <button type="button" className="lev-btn" onClick={() => onResumo(l)}>Resumo</button>
              )}
              <a className="lev-btn" href={downloads.levPlanilha(l.id)} download>Baixar planilha</a>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
