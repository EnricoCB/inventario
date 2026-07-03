import { useMemo } from 'react';
import type { Item, Movement } from '../types';
import { isLow } from '../types';
import { fmtDate, fmtDelta } from '../format';

interface Props {
  items: Item[];
  movements: Movement[];
  period: number; // 7 | 30 | 0 (tudo)
  onPeriod: (p: number) => void;
}

const PERIODS = [
  { label: '7 dias', v: 7 },
  { label: '30 dias', v: 30 },
  { label: 'Tudo', v: 0 },
];

export function RelatoriosView({ items, movements, period, onPeriod }: Props) {
  const data = useMemo(() => {
    const cutoff = period ? Date.now() - period * 864e5 : 0;
    const moves = movements.filter((m) => m.ts >= cutoff);

    const movesIn = moves.filter((m) => m.delta > 0);
    const movesOut = moves.filter((m) => m.delta < 0);
    const entradas = movesIn.reduce((a, m) => a + m.delta, 0);
    const saidas = movesOut.reduce((a, m) => a - m.delta, 0);

    const catTotals: Record<string, number> = {};
    movesOut.forEach((m) => {
      catTotals[m.category] = (catTotals[m.category] || 0) - m.delta;
    });
    const maxCat = Math.max(1, ...Object.values(catTotals));
    const catBars = Object.entries(catTotals)
      .sort((a, b) => b[1] - a[1])
      .map(([name, v]) => ({ name, value: v, pct: Math.round((v / maxCat) * 100) }));

    const itemTotals: Record<string, { in: number; out: number }> = {};
    moves.forEach((m) => {
      const t = itemTotals[m.item] || (itemTotals[m.item] = { in: 0, out: 0 });
      if (m.delta > 0) t.in += m.delta;
      else t.out -= m.delta;
    });
    const topItems = Object.entries(itemTotals)
      .map(([name, t]) => ({ name, total: t.in + t.out, in: t.in, out: t.out }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    const recentMoves = moves.slice(0, 25);
    const lowCount = items.filter(isLow).length;
    const totalUnits = items.reduce((a, it) => a + it.qty, 0);

    return { moves, movesIn, movesOut, entradas, saidas, catBars, topItems, recentMoves, lowCount, totalUnits };
  }, [items, movements, period]);

  const statCards = [
    { label: 'Entradas no período', value: `+${data.entradas}`, cls: 'green', sub: `${data.movesIn.length} movimentações` },
    { label: 'Saídas no período', value: `−${data.saidas}`, cls: 'red', sub: `${data.movesOut.length} movimentações` },
    { label: 'Em falta agora', value: String(data.lowCount), cls: data.lowCount ? 'red' : '', sub: 'abaixo do mínimo' },
    { label: 'Itens cadastrados', value: String(items.length), cls: '', sub: `${data.totalUnits} unidades somadas` },
  ];

  return (
    <div>
      <div className="period-row">
        <div className="period-label">Período:</div>
        {PERIODS.map((p) => (
          <button
            key={p.v}
            className={`period-chip${period === p.v ? ' active' : ''}`}
            onClick={() => onPeriod(p.v)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="stat-grid">
        {statCards.map((c) => (
          <div key={c.label} className="stat-card">
            <div className="stat-label">{c.label}</div>
            <div className={`stat-value ${c.cls}`}>{c.value}</div>
            <div className="stat-sub">{c.sub}</div>
          </div>
        ))}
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
                <div key={t.name} className="top-item">
                  <div className="top-item-name">{t.name}</div>
                  <div className="top-item-counts">
                    <span className="in">+{t.in}</span> <span className="sep">/</span> <span className="out">−{t.out}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="report-empty">Sem movimentações no período.</div>
          )}
        </div>
      </div>

      <div className="moves-card">
        <div className="moves-head">
          <div className="moves-title">Movimentações no período</div>
          <div className="moves-count">{data.moves.length} registros</div>
        </div>
        {data.recentMoves.length > 0 ? (
          data.recentMoves.map((mv) => (
            <div key={mv.id} className="move-row">
              <div className={`move-delta ${mv.delta > 0 ? 'in' : 'out'}`}>{fmtDelta(mv.delta)}</div>
              <div className="move-body">
                <span className="move-item">{mv.item}</span>
                {mv.note && <span className="move-note"> — {mv.note}</span>}
              </div>
              <div className="move-meta">{fmtDate(mv.ts)} · {mv.who}</div>
            </div>
          ))
        ) : (
          <div className="moves-empty">Sem movimentações no período.</div>
        )}
      </div>
    </div>
  );
}
