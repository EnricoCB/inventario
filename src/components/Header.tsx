import { useState } from 'react';
import { CATEGORIES } from '../types';
import type { User } from '../types';

export type View = 'estoque' | 'relatorios';

interface Props {
  view: View;
  onView: (v: View) => void;
  search: string;
  onSearch: (v: string) => void;
  searchRef: React.RefObject<HTMLInputElement>;
  category: string;
  onCategory: (v: string) => void;
  lowOnly: boolean;
  onToggleLow: () => void;
  lowCount: number;
  onNewItem: () => void;
  onPrint: () => void;
  user: User;
  onLogout: () => void;
}

export function Header(p: Props) {
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const initials = p.user.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenuPos({ x: Math.max(8, Math.min(r.right - 200, window.innerWidth - 208)), y: r.bottom + 6 });
  };

  return (
    <header className="header">
      <div className="header-inner">
        <div className="brand">
          <div className="brand-logo">TI</div>
          <div className="brand-name">Estoque</div>
        </div>
        <nav className="tabs">
          <button className={`tab${p.view === 'estoque' ? ' active' : ''}`} onClick={() => p.onView('estoque')}>
            Estoque
          </button>
          <button className={`tab${p.view === 'relatorios' ? ' active' : ''}`} onClick={() => p.onView('relatorios')}>
            Relatórios
          </button>
        </nav>
        {p.view === 'estoque' ? (
          <>
            <div className="search-wrap">
              <input
                ref={p.searchRef}
                className="search-input"
                value={p.search}
                onChange={(e) => p.onSearch(e.target.value)}
                placeholder="Buscar item…  ( / )"
              />
            </div>
            <select className="category-select" value={p.category} onChange={(e) => p.onCategory(e.target.value)}>
              {['Todas', ...CATEGORIES].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <button className={`low-filter-btn${p.lowOnly ? ' active' : ''}`} onClick={p.onToggleLow}>
              <span className="low-dot" />
              Somente em falta
              <span className="low-count">{p.lowCount}</span>
            </button>
            <button className="btn-primary" onClick={p.onNewItem}>+ Novo item</button>
          </>
        ) : (
          <>
            <div className="header-spacer" />
            <button className="btn-primary" onClick={p.onPrint}>Imprimir lista de faltas</button>
          </>
        )}
        <button className="user-chip" title={p.user.name} onClick={openMenu}>{initials}</button>
      </div>
      {menuPos && (
        <>
          <div className="pop-backdrop" onClick={() => setMenuPos(null)} />
          <div className="user-menu" style={{ left: menuPos.x, top: menuPos.y }}>
            <div className="user-menu-name">{p.user.name}</div>
            <div className="user-menu-sub">conectado</div>
            <button
              className="btn-ghost"
              style={{ width: '100%' }}
              onClick={() => {
                setMenuPos(null);
                p.onLogout();
              }}
            >
              Sair
            </button>
          </div>
        </>
      )}
    </header>
  );
}
