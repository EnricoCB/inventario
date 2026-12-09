import type { Item } from '../types';
import { fotoUrl } from '../api';
import { hasDefect, isLow, needsRepor, toDiscard } from '../types';
import { fmtDate } from '../format';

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

  const chips = (p.defectCount > 0 || p.discardCount > 0 || p.stateFilter) && (
    <div className="state-chips">
      {(p.defectCount > 0 || p.stateFilter === 'defeito') && (
        <button
          className={`state-chip amber${p.stateFilter === 'defeito' ? ' active' : ''}`}
          aria-pressed={p.stateFilter === 'defeito'}
          onClick={() => p.onStateFilter(p.stateFilter === 'defeito' ? null : 'defeito')}
        >
          Com defeito <span className="state-chip-count">{p.defectCount}</span>
        </button>
      )}
      {(p.discardCount > 0 || p.stateFilter === 'descarte') && (
        <button
          className={`state-chip neutral${p.stateFilter === 'descarte' ? ' active' : ''}`}
          aria-pressed={p.stateFilter === 'descarte'}
          onClick={() => p.onStateFilter(p.stateFilter === 'descarte' ? null : 'descarte')}
        >
          Para descarte <span className="state-chip-count">{p.discardCount}</span>
        </button>
      )}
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
        {chips}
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
        {chips}
        <div className="cards">
          {p.rows.map((it) => {
            const low = isLow(it);
            const flag = low || it.reporFlag || hasDefect(it) || toDiscard(it);
            const meta = [it.category, it.location, `mín. ${it.min == null ? '—' : it.min}`, fmtDate(it.updatedAt)]
              .filter(Boolean)
              .join(' · ');
            return (
              <div key={it.id} className={`card${needsRepor(it) ? ' low' : ''}`}>
                {it.fotoTs != null && (
                  <button type="button" className="card-foto" onClick={() => p.onOpenDrawer(it)} aria-label={`Abrir ${it.name}`}>
                    <img src={fotoUrl(it, 'mini')} alt="" loading="lazy" />
                  </button>
                )}
                <div className="card-info" onClick={() => p.onOpenDrawer(it)}>
                  {/* o nome usa a largura toda (até 2 linhas); os selos vão para a linha de baixo,
                      senão "EM FALTA" ao lado cortava nomes como "Adaptador de rede USB" em "Adaptador …" */}
                  <div className="card-name" title={it.name}>{it.name}</div>
                  <div className="card-meta">{meta}</div>
                  {flag && (
                    <div className="card-badges">
                      <ItemBadges item={it} />
                    </div>
                  )}
                </div>
                <button className="card-step" aria-label={`−1 ${it.name}`} onClick={() => p.onDec(it)}>−</button>
                <button className={`card-qty${low ? ' low' : ''}`} onClick={(e) => p.onOpenPop(it, e)}>
                  {it.qty}
                </button>
                <button className="card-step" aria-label={`+1 ${it.name}`} onClick={() => p.onInc(it)}>+</button>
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
      {chips}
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
                {it.fotoTs != null && (
                  <button type="button" className="row-foto" onClick={() => p.onOpenDrawer(it)} aria-label={`Foto de ${it.name}`} tabIndex={-1}>
                    <img src={fotoUrl(it, 'mini')} alt="" loading="lazy" />
                  </button>
                )}
                <button className="item-name-btn" onClick={() => p.onOpenDrawer(it)}>{it.name}</button>
                <ItemBadges item={it} />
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
