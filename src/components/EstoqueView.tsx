import type { Item } from '../types';
import { isLow } from '../types';
import { fmtDate } from '../format';

export type SortKey = 'name' | 'category' | 'qty';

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
  onNewItem: () => void;
  showLowBar: boolean;
  lowCount: number;
  onPrint: () => void;
  onInc: (item: Item) => void;
  onDec: (item: Item) => void;
  onOpenPop: (item: Item, e: React.MouseEvent<HTMLButtonElement>) => void;
  onOpenDrawer: (item: Item) => void;
}

export function EstoqueView(p: Props) {
  const arrow = (k: SortKey) => (p.sortKey === k ? (p.sortDir === 1 ? ' ↑' : ' ↓') : '');

  const lowBar = p.showLowBar && (
    <div className="low-bar">
      <div className="low-bar-text">
        {p.lowCount} {p.lowCount === 1 ? 'item abaixo do estoque mínimo' : 'itens abaixo do estoque mínimo'}
      </div>
      <button className="low-bar-btn" onClick={p.onPrint}>Imprimir lista para a gestora</button>
    </div>
  );

  if (p.totalItems === 0) {
    return (
      <div className="empty-state all">
        <div className="empty-title">Nenhum item cadastrado</div>
        <div className="empty-text">Cadastre o primeiro item do estoque para começar.</div>
        <button className="empty-new-btn" onClick={p.onNewItem}>+ Novo item</button>
      </div>
    );
  }

  if (p.rows.length === 0) {
    return (
      <>
        {lowBar}
        <div className="empty-state">
          <div className="empty-title">Nada encontrado</div>
          <div className="empty-text">
            Nenhum item corresponde a "{p.search}"{p.hasActiveFilters ? ' com os filtros ativos' : ''}.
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
            return (
              <div key={it.id} className={`card${low ? ' low' : ''}`}>
                <div className="card-info" onClick={() => p.onOpenDrawer(it)}>
                  <div className="card-title-row">
                    <div className="card-name">{it.name}</div>
                    {low && <span className="badge-low">EM FALTA</span>}
                  </div>
                  <div className="card-meta">
                    {it.category} · mín. {it.min == null ? '—' : it.min} · {fmtDate(it.updatedAt)}
                  </div>
                </div>
                <button className="card-step" onClick={() => p.onDec(it)}>−</button>
                <button className={`card-qty${low ? ' low' : ''}`} onClick={(e) => p.onOpenPop(it, e)}>
                  {it.qty}
                </button>
                <button className="card-step" onClick={() => p.onInc(it)}>+</button>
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
          <button className="th-btn th-qty" onClick={() => p.onSort('qty')}>Quantidade{arrow('qty')}</button>
          <div className="th-right">Mín.</div>
          <div className="th-right">Atualizado</div>
        </div>
        {p.rows.map((it) => {
          const low = isLow(it);
          return (
            <div key={it.id} className={`table-row${low ? ' low' : ''}`}>
              <div className="cell-name">
                <button className="item-name-btn" onClick={() => p.onOpenDrawer(it)}>{it.name}</button>
                {low && <span className="badge-low">EM FALTA</span>}
              </div>
              <div className="cell-category">{it.category}</div>
              <div className="cell-qty">
                <button className="qty-step" title="−1" onClick={() => p.onDec(it)}>−</button>
                <button
                  className={`qty-value${low ? ' low' : ''}`}
                  title="Ajustar quantidade"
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
