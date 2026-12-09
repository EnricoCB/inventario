import { useMemo, useRef } from 'react';
import type { Item } from '../types';
import { fotoUrl } from '../api';
import { compareCategory, hasDefect, isLow, needsRepor, toDiscard, total } from '../types';
import { fmtDate } from '../format';
import { Icon, categoryIcon } from './Icons';
import { usePerm } from '../permissoes';

export type SortKey = 'name' | 'category' | 'qty';
export type StateFilter = 'defeito' | 'descarte' | null;
export type Layout = 'lista' | 'grade';
export type GroupBy = 'nenhum' | 'local' | 'categoria';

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
  layout: Layout;
  groupBy: GroupBy;
  /** modo seleção (ações em lote): tocar no item marca/desmarca em vez de abrir */
  selecting: boolean;
  selected: Set<number>;
  onToggleSelect: (id: number) => void;
  onSelectMany: (ids: number[], on: boolean) => void;
  /** itens que acabaram de mudar (destaque rápido) */
  flash: Map<number, number>;
  /** celular: segurar o dedo num item entra no modo seleção */
  onLongPress: (item: Item) => void;
}

/** EM FALTA · REPOR · DEFEITO n · DESCARTE n */
export function ItemBadges({ item }: { item: Item }) {
  return (
    <>
      {isLow(item) && <span className="badge-low">EM FALTA</span>}
      {item.reporFlag && <span className="badge-repor" title="Marcado para reposição/substituição">REPOR</span>}
      {hasDefect(item) && <span className="badge-def">DEFEITO {item.qtyDefeito}</span>}
      {toDiscard(item) && <span className="badge-desc">DESCARTE {item.qtyDescarte}</span>}
      {item.qtyEmprestado > 0 && (
        <span className="badge-emp" title="Unidades emprestadas agora">EMPRESTADO {item.qtyEmprestado}</span>
      )}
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
  let tipos = 0, uso = 0, defeito = 0, descarte = 0, emprestado = 0;
  for (const it of items) {
    const t = it.qty + it.qtyDefeito + it.qtyDescarte + (it.qtyEmprestado ?? 0);
    if (t > 0) tipos += 1;
    uso += it.qty;
    defeito += it.qtyDefeito;
    descarte += it.qtyDescarte;
    emprestado += it.qtyEmprestado ?? 0;
  }
  const total = uso + defeito + descarte + emprestado;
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
        <div className="summary-bar" role="img" aria-label={`${uso} em uso, ${emprestado} emprestados, ${defeito} com defeito, ${descarte} para descarte`}>
          <span className="seg uso" style={{ width: pct(uso) }} />
          <span className="seg emprestado" style={{ width: pct(emprestado) }} />
          <span className="seg defeito" style={{ width: pct(defeito) }} />
          <span className="seg descarte" style={{ width: pct(descarte) }} />
        </div>
        <div className="summary-legend">
          <span><i className="dot uso" />Em uso <b>{fmt(uso)}</b></span>
          {emprestado > 0 && <span><i className="dot emprestado" />Emprestado <b>{fmt(emprestado)}</b></span>}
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

const SEM_LOCAL = 'Sem local';

interface Group {
  key: string;
  title: string;
  rows: Item[];
  unidades: number;
}

function groupRows(rows: Item[], by: GroupBy): Group[] {
  if (by === 'nenhum') return [{ key: '*', title: '', rows, unidades: 0 }];
  const map = new Map<string, Item[]>();
  for (const it of rows) {
    const k = by === 'local' ? it.location.trim() || SEM_LOCAL : it.category;
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(it);
  }
  const keys = [...map.keys()].sort((a, b) =>
    by === 'categoria'
      ? compareCategory(a, b)
      : a === SEM_LOCAL
        ? 1
        : b === SEM_LOCAL
          ? -1
          : a.localeCompare(b, 'pt-BR', { numeric: true })
  );
  return keys.map((k) => {
    const rs = map.get(k)!;
    return { key: k, title: k, rows: rs, unidades: rs.reduce((n, it) => n + total(it), 0) };
  });
}

/** segurar ~0,5 s sem arrastar */
function useLongPress(cb: (it: Item) => void) {
  const t = useRef<ReturnType<typeof setTimeout>>();
  const fired = useRef(false);
  const start = useRef<[number, number]>([0, 0]);
  return (it: Item) => ({
    onPointerDown: (e: React.PointerEvent) => {
      fired.current = false;
      start.current = [e.clientX, e.clientY];
      clearTimeout(t.current);
      t.current = setTimeout(() => {
        fired.current = true;
        cb(it);
      }, 500);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.abs(e.clientX - start.current[0]) + Math.abs(e.clientY - start.current[1]) > 10) clearTimeout(t.current);
    },
    onPointerUp: () => clearTimeout(t.current),
    onPointerCancel: () => clearTimeout(t.current),
    onContextMenu: (e: React.MouseEvent) => {
      if (fired.current) e.preventDefault();
    },
    /** o clique que vem depois do toque longo não abre o item */
    onClickCapture: (e: React.MouseEvent) => {
      if (fired.current) {
        e.stopPropagation();
        e.preventDefault();
        fired.current = false;
      }
    },
  });
}

export function EstoqueView(p: Props) {
  const perm = usePerm();
  // sem permissão (só consulta): a quantidade aparece, sem −/+ nem o ajuste
  const podeAjustar = perm.pode('estoque.ajustar');
  const motivoAjuste = perm.motivo('estoque.ajustar');
  const podeRegistrar = perm.pode('estoque.registrar');
  const longPress = useLongPress(p.onLongPress);
  const arrow = (k: SortKey) => (p.sortKey === k ? (p.sortDir === 1 ? ' ↑' : ' ↓') : '');
  const groups = useMemo(() => groupRows(p.rows, p.groupBy), [p.rows, p.groupBy]);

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
        {podeRegistrar && (
          <div className="empty-actions">
            <button className="empty-new-btn" onClick={p.onNewItem}>+ Registrar item</button>
          </div>
        )}
      </div>
    ) : (
      <div className="empty-state all">
        <div className="empty-title">Nenhum item cadastrado</div>
        <div className="empty-text">
          Comece pelo levantamento: percorra os locais e registre cada tipo de material e quantos há de cada.
        </div>
        {(perm.pode('levantamento.gerenciar') || podeRegistrar) && (
          <div className="empty-actions">
            {perm.pode('levantamento.gerenciar') && (
              <button className="empty-new-btn" onClick={p.onStartLev}>Iniciar levantamento</button>
            )}
            {podeRegistrar && <button className="empty-clear-btn" onClick={p.onNewItem}>+ Novo item</button>}
          </div>
        )}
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

  /** tocar no item: abre o detalhe, ou marca/desmarca no modo seleção */
  const open = (it: Item) => (p.selecting ? p.onToggleSelect(it.id) : p.onOpenDrawer(it));
  const cls = (base: string, it: Item) =>
    `${base}${needsRepor(it) ? ' low' : ''}${p.selected.has(it.id) ? ' selected' : ''}${p.flash.has(it.id) ? ' flash' : ''}`;
  const check = (it: Item) =>
    p.selecting && (
      <span className={`sel-check${p.selected.has(it.id) ? ' on' : ''}`} aria-hidden="true">
        {p.selected.has(it.id) && <Icon name="check" size={14} />}
      </span>
    );

  const groupHead = (g: Group, inTable = false) => {
    if (p.groupBy === 'nenhum') return null;
    const ids = g.rows.map((it) => it.id);
    const all = p.selecting && ids.every((id) => p.selected.has(id));
    return (
      <div className={`group-head${inTable ? ' in-table' : ''}`} key={`h-${g.key}`}>
        <Icon name={p.groupBy === 'local' ? 'pin' : categoryIcon(g.key)} size={16} />
        <span className="group-title">{g.title}</span>
        <span className="group-meta">
          {g.rows.length} {g.rows.length === 1 ? 'tipo' : 'tipos'} · {g.unidades.toLocaleString('pt-BR')}{' '}
          {g.unidades === 1 ? 'unidade' : 'unidades'}
        </span>
        {p.selecting && (
          <button type="button" className="group-select" onClick={() => p.onSelectMany(ids, !all)}>
            {all ? 'Desmarcar' : 'Marcar todos'}
          </button>
        )}
      </div>
    );
  };

  const qtyPill = (it: Item, low: boolean) =>
    !podeAjustar ? (
      <div className="qty-pill ro" title={motivoAjuste}>
        <span className={`card-qty${low ? ' low' : ''}`}>
          <span className="qty-num">{it.qty}</span>
          <span className="qty-unit">{it.unit}</span>
        </span>
      </div>
    ) : (
    <div className="qty-pill">
      <button className="card-step" aria-label={`−1 ${it.name}`} onClick={() => p.onDec(it)}>−</button>
      <button className={`card-qty${low ? ' low' : ''}`} onClick={(e) => p.onOpenPop(it, e)}>
        <span key={`${it.id}-${it.qty}`} className="qty-num">{it.qty}</span>
        <span className="qty-unit">{it.unit}</span>
      </button>
      <button className="card-step" aria-label={`+1 ${it.name}`} onClick={() => p.onInc(it)}>+</button>
    </div>
    );

  const card = (it: Item) => {
    const low = isLow(it);
    const flag = low || it.reporFlag || hasDefect(it) || toDiscard(it) || it.qtyEmprestado > 0;
    const meta = [p.groupBy === 'categoria' ? '' : it.category, p.groupBy === 'local' ? '' : it.location, it.min == null ? '' : `mín. ${it.min}`]
      .filter(Boolean)
      .join(' · ');
    return (
      <div key={it.id} className={cls('card', it)} {...(p.selecting ? {} : longPress(it))}>
        <button type="button" className="card-thumb-btn" onClick={() => open(it)} aria-label={`Abrir ${it.name}`} tabIndex={-1}>
          <ItemThumb item={it} className="card-foto" />
          {check(it)}
        </button>
        <div className="card-info" onClick={() => open(it)}>
          <div className="card-name" title={it.name}>{it.name}</div>
          {meta && <div className="card-meta">{meta}</div>}
        </div>
        <div className="card-foot">
          <div className="card-badges">{flag && <ItemBadges item={it} />}</div>
          {!p.selecting && qtyPill(it, low)}
        </div>
      </div>
    );
  };

  const tile = (it: Item) => {
    const low = isLow(it);
    const flag = low || it.reporFlag || hasDefect(it) || toDiscard(it) || it.qtyEmprestado > 0;
    return (
      <div key={it.id} className={cls('tile', it)} {...(p.selecting ? {} : longPress(it))}>
        <button type="button" className={`tile-photo${it.fotoTs != null ? "" : " sem-foto"}`} onClick={() => open(it)} aria-label={`Abrir ${it.name}`}>
          {it.fotoTs != null ? (
            <img src={fotoUrl(it, 'mini')} alt="" loading="lazy" />
          ) : (
            <Icon name={categoryIcon(it.category)} size={34} />
          )}
          {check(it)}
          {flag && (
            <span className="tile-badges">
              <ItemBadges item={it} />
            </span>
          )}
        </button>
        <div className="tile-body" onClick={() => open(it)}>
          <div className="tile-name" title={it.name}>{it.name}</div>
          <div className="tile-meta">{p.groupBy === 'local' ? it.category : it.location || it.category}</div>
        </div>
        {!p.selecting && <div className="tile-foot">{qtyPill(it, low)}</div>}
      </div>
    );
  };

  if (p.layout === 'grade') {
    return (
      <>
        {lowBar}
        {groups.map((g) => (
          <section key={g.key} className="group">
            {groupHead(g)}
            <div className="tiles">{g.rows.map(tile)}</div>
          </section>
        ))}
      </>
    );
  }

  if (p.isMobile) {
    return (
      <>
        {lowBar}
        {groups.map((g) => (
          <section key={g.key} className="group">
            {groupHead(g)}
            <div className="cards">{g.rows.map(card)}</div>
          </section>
        ))}
      </>
    );
  }

  const row = (it: Item) => {
    const low = isLow(it);
    return (
      <div key={it.id} className={cls('table-row', it)}>
        <div className="cell-name">
          <button type="button" className="row-thumb-btn" onClick={() => open(it)} aria-label={`Abrir ${it.name}`} tabIndex={-1}>
            <ItemThumb item={it} className="row-foto" />
            {check(it)}
          </button>
          <div className="name-stack">
            <button className="item-name-btn" onClick={() => open(it)}>{it.name}</button>
            <ItemBadges item={it} />
          </div>
        </div>
        <div className="cell-category">
          <div className="cell-category-name">{it.category}</div>
          {it.location && <div className="cell-location" title={it.location}>{it.location}</div>}
        </div>
        {!podeAjustar ? (
          <div className="cell-qty ro" title={motivoAjuste}>
            <span className={`qty-value${low ? ' low' : ''}`}>
              <span className="qty-num">{it.qty}</span>
              <span className="qty-unit">{it.unit}</span>
            </span>
          </div>
        ) : (
        <div className="cell-qty">
          <button className="qty-step" title="−1" onClick={() => p.onDec(it)} disabled={p.selecting}>−</button>
          <button
            className={`qty-value${low ? ' low' : ''}`}
            title="Ajustar quantidade em condições de uso"
            onClick={(e) => p.onOpenPop(it, e)}
            disabled={p.selecting}
          >
            <span key={`${it.id}-${it.qty}`} className="qty-num">{it.qty}</span>
            <span className="qty-unit">{it.unit}</span>
          </button>
          <button className="qty-step" title="+1" onClick={() => p.onInc(it)} disabled={p.selecting}>+</button>
        </div>
        )}
        <div className="cell-min">{it.min == null ? '—' : it.min}</div>
        <div className="cell-updated">{fmtDate(it.updatedAt)}</div>
      </div>
    );
  };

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
        {groups.map((g) => [groupHead(g, true), ...g.rows.map(row)])}
      </div>
    </>
  );
}

/** Esqueleto enquanto a lista carrega (em vez de "Carregando…" ou da tela vazia piscando). */
export function EstoqueSkeleton({ isMobile }: { isMobile: boolean }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Carregando itens">
      <div className="summary">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`summary-card sk-card${i === 1 ? ' wide' : i === 0 ? ' summary-tipos' : ' summary-low'}`}>
            <span className="sk sk-line w40" />
            <span className="sk sk-line w25 tall" />
            <span className="sk sk-line w70" />
          </div>
        ))}
      </div>
      <div className="sk sk-search" />
      <div className={isMobile ? 'cards' : 'table'}>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="sk-row">
            <span className="sk sk-thumb" />
            <span className="sk-col">
              <span className="sk sk-line" style={{ width: `${45 + ((i * 37) % 35)}%` }} />
              <span className="sk sk-line w40 thin" />
            </span>
            <span className="sk sk-pill" />
          </div>
        ))}
      </div>
    </div>
  );
}
