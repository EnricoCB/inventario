import { Fragment, useMemo, useState } from 'react';
import type { Andamento, Item, Lev, Movement } from '../types';
import { kindLabel, moveSum, needsRepor, total } from '../types';
import { downloads } from '../api';
import { REDUNDANT_NOTES, fmtDateTime, fmtDelta, fmtNum, moveDelta, moveDetail } from '../format';

export type ShowFilter = 'falta' | 'defeito' | 'descarte';

interface Props {
  items: Item[];
  movements: Movement[];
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
}

const PERIODS = [
  { label: '7 dias', v: 7 },
  { label: '30 dias', v: 30 },
  { label: 'Tudo', v: 0 },
];

const PAGE = 25;

const sumAll = moveSum;

/**
 * Entradas/saídas do dia a dia: só kind 'mov' (pelo sinal) e o 'cadastro' fora de levantamento como
 * entrada. Registros do levantamento, zerar, mudanças de situação e edições não contam.
 * A quantidade soma os três baldes: "Registrar item" fora do levantamento com 5 bons + 2 com defeito
 * é uma entrada de 7, igual a cadastrar um item novo com as mesmas quantidades.
 */
const isEntrada = (m: Movement) =>
  (m.kind === 'mov' && sumAll(m) > 0) || (m.kind === 'cadastro' && m.levId == null && sumAll(m) > 0);
const entradaQtd = sumAll;
const isSaida = (m: Movement) => m.kind === 'mov' && sumAll(m) < 0;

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

function groupRows(moves: Movement[]): MoveRow[] {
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

export function RelatoriosView(p: Props) {
  const { items, movements, period, onPeriod } = p;
  const [limit, setLimit] = useState(PAGE);

  const data = useMemo(() => {
    const cutoff = period ? Date.now() - period * 864e5 : 0;
    const moves = movements.filter((m) => m.ts >= cutoff);

    const movesIn = moves.filter(isEntrada);
    const movesOut = moves.filter(isSaida);
    const entradas = movesIn.reduce((a, m) => a + entradaQtd(m), 0);
    const saidas = movesOut.reduce((a, m) => a - sumAll(m), 0);

    const catTotals: Record<string, number> = {};
    movesOut.forEach((m) => {
      catTotals[m.category] = (catTotals[m.category] || 0) - sumAll(m);
    });
    const maxCat = Math.max(1, ...Object.values(catTotals));
    const catBars = Object.entries(catTotals)
      .sort((a, b) => b[1] - a[1])
      .map(([name, v]) => ({ name, value: v, pct: Math.round((v / maxCat) * 100) }));

    // "mais movimentados": só entradas/saídas do dia a dia (kind 'mov')
    const itemTotals = new Map<number, { name: string; in: number; out: number }>();
    moves.forEach((m) => {
      const q = sumAll(m);
      if (m.kind !== 'mov' || q === 0) return;
      const t = itemTotals.get(m.itemId) ?? { name: m.item, in: 0, out: 0 };
      if (q > 0) t.in += q;
      else t.out -= q;
      itemTotals.set(m.itemId, t);
    });
    const topItems = [...itemTotals.entries()]
      .map(([id, t]) => ({ id, name: t.name, total: t.in + t.out, in: t.in, out: t.out }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, 6);

    const rows = groupRows(moves);
    const lowCount = items.filter(needsRepor).length;
    const totalUnits = items.reduce((a, it) => a + total(it), 0);
    const defItems = items.filter((it) => it.qtyDefeito > 0);
    const descItems = items.filter((it) => it.qtyDescarte > 0);
    const defUnits = defItems.reduce((a, it) => a + it.qtyDefeito, 0);
    const descUnits = descItems.reduce((a, it) => a + it.qtyDescarte, 0);

    return {
      movesIn,
      movesOut,
      entradas,
      saidas,
      catBars,
      topItems,
      rows,
      lowCount,
      totalUnits,
      defCount: defItems.length,
      descCount: descItems.length,
      defUnits,
      descUnits,
    };
  }, [items, movements, period]);

  const itens = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  const movs = (n: number) => `${n} ${n === 1 ? 'movimentação' : 'movimentações'}`;

  const statCards: { label: string; value: string; cls: string; sub: string; show?: ShowFilter }[] = [
    { label: 'Entradas no período', value: `+${fmtNum(data.entradas)}`, cls: data.entradas ? 'green' : '', sub: movs(data.movesIn.length) },
    { label: 'Saídas no período', value: `−${fmtNum(data.saidas)}`, cls: data.saidas ? 'red' : '', sub: movs(data.movesOut.length) },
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

  const shown = data.rows.slice(0, limit);

  return (
    <div>
      <LevantamentosSection {...p} />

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
          <div className="moves-count">{data.rows.length} registros</div>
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
        {data.rows.length > limit && (
          <button type="button" className="moves-more" onClick={() => setLimit((l) => l + PAGE)}>
            Mostrar mais ({data.rows.length - limit} restantes)
          </button>
        )}
      </div>
    </div>
  );
}

/** Seção Levantamentos: o aberto (se houver) + histórico com a planilha congelada de cada um. */
function LevantamentosSection({ lev, andamento, levs, onStartLev, onAndamento, onEncerrar, onPrintFolha, onResumo }: Props) {
  const closed = levs.filter((l) => !l.aberto);
  return (
    <div className="levs-card">
      <div className="levs-head">
        <div className="moves-title">Levantamentos</div>
        <div className="levs-head-actions">
          <button type="button" className="lev-btn" onClick={onPrintFolha}>Imprimir folha em branco</button>
          {!lev && (
            <button type="button" className="lev-btn primary" onClick={onStartLev}>Iniciar levantamento</button>
          )}
        </div>
      </div>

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
            <button type="button" className="lev-btn" onClick={onEncerrar}>Encerrar</button>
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
