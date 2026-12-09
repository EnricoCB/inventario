import type { Item } from '../types';
import { fotoUrl } from '../api';
import { hasDefect, isLow, needsRepor, toDiscard } from '../types';
import { fmtDate } from '../format';
import { Icon, categoryIcon } from './Icons';

export type SortKey = 'name' | 'category' | 'qty';
export type StateFilter = 'defeito' | 'descarte' | null;

interface Props {
  rows: Item[];
  totalItems: number;
  isMobile: boolean;
  sortKey: SortKey;
  sortDir: 1 | -1;
  onSort: (key: SortKey) => void;
  search: string;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  /** há levantamento aberto (muda o estado vazio) */
  levOpen: boolean;
  onNewItem: () => void;
  onStartLev: () => void;
  showLowBar: boolean;
  lowCount: number;
  onPrint: () => void;
  defectCount: number;
  discardCount: number;
  stateFilter: StateFilter;
  onStateFilter: (f: StateFilter) => void;
  onInc: (item: Item) => void;
  onDec: (item: Item) => void;
  onOpenPop: (item: Item, e: React.MouseEvent<HTMLButtonElement>) => void;
  onOpenDrawer: (item: Item) => void;
}

/** EM FALTA · REPOR · DEFEITO n · DESCARTE n */
export function ItemBadges({ item }: { item: Item }) {
  return (
    <>
      {isLow(item) && <span className="badge-low">EM FALTA</span>}
      {item.reporFlag && <span className="badge-repor" title="Marcado para reposição/substituição">REPOR</span>}
      {hasDefect(item) && <span className="badge-def">DEFEITO {item.qtyDefeito}</span>}
      {toDiscard(item) && <span className="badge-desc">DESCARTE {item.qtyDescarte}</span>}
    </>
  );
}

/** Foto do item (miniatura) ou, sem foto, o ícone da categoria num quadrado neutro. */
export function ItemThumb({ item, className }: { item: Item; className: string }) {
  return (
    <span className={`thumb ${className}`} aria-hidden="true">
      {item.fotoTs != null ? (
        <img src={fotoUrl(item, 'mini')} alt="" loading="lazy" />
      ) : (
        <Icon name={categoryIcon(item.category)} size={className === 'card-foto' ? 22 : 18} />
      )}
    </span>
  );
}

/** Resumo no topo: tipos, unidades por situação (barra) e itens em falta. */
export function EstoqueSummary({
  items,
  lowCount,
  lowOnly,
  onLow,
}: {
  items: Item[];
  lowCount: number;
  lowOnly: boolean;
  onLow: () => void;
}) {
  let tipos = 0, uso = 0, defeito = 0, descarte = 0;
  for (const it of items) {
    const t = it.qty + it.qtyDefeito + it.qtyDescarte;
    if (t > 0) tipos += 1;
    uso += it.qty;
    defeito += it.qtyDefeito;
    descarte += it.qtyDescarte;
  }
  const total = uso + defeito + descarte;
  const pct = (n: number) => (total ? `${(n / total) * 100}%` : '0%');
  const fmt = (n: number) => n.toLocaleString('pt-BR');
  return (
    <div className="summary">
      <div className="summary-card summary-tipos">
        <div className="summary-label">Tipos de item</div>
        <div className="summary-value">{fmt(tipos)}</div>
        <div className="summary-sub">com saldo · {fmt(items.length)} cadastrados</div>
      </div>
      <div className="summary-card wide">
        <div className="summary-label">
          Unidades <span className="summary-aside">{fmt(tipos)} {tipos === 1 ? 'tipo' : 'tipos'} com saldo</span>
        </div>
        <div className="summary-value">{fmt(total)}</div>
        <div className="summary-bar" role="img" aria-label={`${uso} em uso, ${defeito} com defeito, ${descarte} para descarte`}>
          <span className="seg uso" style={{ width: pct(uso) }} />
          <span className="seg defeito" style={{ width: pct(defeito) }} />
          <span className="seg descarte" style={{ width: pct(descarte) }} />
        </div>
        <div className="summary-legend">
          <span><i className="dot uso" />Em uso <b>{fmt(uso)}</b></span>
          <span><i className="dot defeito" />Defeito <b>{fmt(defeito)}</b></span>
          <span><i className="dot descarte" />Descarte <b>{fmt(descarte)}</b></span>
        </div>
      </div>
      <button
        type="button"
        className={`summary-card summary-low${lowCount > 0 ? ' has' : ''}${lowOnly ? ' active' : ''}`}
        onClick={onLow}
        aria-pressed={lowOnly}
      >
        <div className="summary-label">Em falta</div>
        <div className="summary-value">{fmt(lowCount)}</div>
        <div className="summary-sub">{lowOnly ? 'mostrando só estes · tocar para ver todos' : 'abaixo do mínimo ou para repor'}</div>
      </button>
    </div>
  );
}

export function EstoqueView(p: Props) {
  const arrow = (k: SortKey) => (p.sortKey === k ? (p.sortDir === 1 ? ' ↑' : ' ↓') : '');

  const lowBar = p.showLowBar && (
    <div className="low-bar">
      <div className="low-bar-text">
        {p.lowCount} {p.lowCount === 1 ? 'item em falta ou para repor' : 'itens em falta ou para repor'}
      </div>
      <button className="low-bar-btn" onClick={p.onPrint}>Imprimir lista para a gestora</button>
    </div>
  );

  if (p.totalItems === 0) {
    return p.levOpen ? (
      <div className="empty-state all">
        <div className="empty-title">Nenhum item registrado ainda</div>
        <div className="empty-text">Registre o primeiro material encontrado no levantamento.</div>
        <div className="empty-actions">
          <button className="empty-new-btn" onClick={p.onNewItem}>+ Registrar item</button>
        </div>
      </div>
    ) : (
      <div className="empty-state all">
        <div className="empty-title">Nenhum item cadastrado</div>
        <div className="empty-text">
          Comece pelo levantamento: percorra os locais e registre cada tipo de material e quantos há de cada.
        </div>
        <div className="empty-actions">
          <button className="empty-new-btn" onClick={p.onStartLev}>Iniciar levantamento</button>
          <button className="empty-clear-btn" onClick={p.onNewItem}>+ Novo item</button>
        </div>
      </div>
    );
  }

  if (p.rows.length === 0) {
    const q = p.search.trim();
    return (
      <>
        {lowBar}
        <div className="empty-state">
          <div className="empty-title">Nada encontrado</div>
          <div className="empty-text">
            {q
              ? `Nenhum item corresponde a "${q}"${p.hasActiveFilters ? ' com os filtros ativos' : ''}.`
              : 'Nenhum item com os filtros ativos.'}
          </div>
          <button className="empty-clear-btn" onClick={p.onClearFilters}>Limpar busca e filtros</button>
        </div>
      </>
    );
  }

  if (p.isMobile) {
    return (
      <>
        {lowBar}
        <div className="cards">
          {p.rows.map((it) => {
            const low = isLow(it);
            const flag = low || it.reporFlag || hasDefect(it) || toDiscard(it);
            const meta = [it.category, it.location, it.min == null ? '' : `mín. ${it.min}`]
              .filter(Boolean)
              .join(' · ');
            return (
              <div key={it.id} className={`card${needsRepor(it) ? ' low' : ''}`}>
                <button type="button" className="card-thumb-btn" onClick={() => p.onOpenDrawer(it)} aria-label={`Abrir ${it.name}`} tabIndex={-1}>
                  <ItemThumb item={it} className="card-foto" />
                </button>
                <div className="card-info" onClick={() => p.onOpenDrawer(it)}>
                  <div className="card-name" title={it.name}>{it.name}</div>
                  <div className="card-meta">{meta}</div>
                </div>
                <div className="card-foot">
                  <div className="card-badges">{flag && <ItemBadges item={it} />}</div>
                  <div className="qty-pill">
                    <button className="card-step" aria-label={`−1 ${it.name}`} onClick={() => p.onDec(it)}>−</button>
                    <button className={`card-qty${low ? ' low' : ''}`} onClick={(e) => p.onOpenPop(it, e)}>
                      {it.qty}
                      <span className="qty-unit">{it.unit}</span>
                    </button>
                    <button className="card-step" aria-label={`+1 ${it.name}`} onClick={() => p.onInc(it)}>+</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      {lowBar}
      <div className="table">
        <div className="table-head">
          <button className="th-btn" onClick={() => p.onSort('name')}>Item{arrow('name')}</button>
          <button className="th-btn" onClick={() => p.onSort('category')}>Categoria{arrow('category')}</button>
          <button className="th-btn th-qty" title="Em condições de uso" onClick={() => p.onSort('qty')}>
            Quantidade{arrow('qty')}
          </button>
          <div className="th-right">Mín.</div>
          <div className="th-right">Atualizado</div>
        </div>
        {p.rows.map((it) => {
          const low = isLow(it);
          return (
            <div key={it.id} className={`table-row${needsRepor(it) ? ' low' : ''}`}>
              <div className="cell-name">
                <button type="button" className="row-thumb-btn" onClick={() => p.onOpenDrawer(it)} aria-label={`Abrir ${it.name}`} tabIndex={-1}>
                  <ItemThumb item={it} className="row-foto" />
                </button>
                <div className="name-stack">
                  <button className="item-name-btn" onClick={() => p.onOpenDrawer(it)}>{it.name}</button>
                  <ItemBadges item={it} />
                </div>
              </div>
              <div className="cell-category">
                <div className="cell-category-name">{it.category}</div>
                {it.location && <div className="cell-location" title={it.location}>{it.location}</div>}
              </div>
              <div className="cell-qty">
                <button className="qty-step" title="−1" onClick={() => p.onDec(it)}>−</button>
                <button
                  className={`qty-value${low ? ' low' : ''}`}
                  title="Ajustar quantidade em condições de uso"
                  onClick={(e) => p.onOpenPop(it, e)}
                >
                  {it.qty}
                  <span className="qty-unit">{it.unit}</span>
                </button>
                <button className="qty-step" title="+1" onClick={() => p.onInc(it)}>+</button>
              </div>
              <div className="cell-min">{it.min == null ? '—' : it.min}</div>
              <div className="cell-updated">{fmtDate(it.updatedAt)}</div>
            </div>
          );
        })}
      </div>
    </>
  );
}
