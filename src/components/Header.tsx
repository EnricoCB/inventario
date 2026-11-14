import { useEffect, useState } from 'react';
import type { User } from '../types';
import { downloads } from '../api';

export type View = 'estoque' | 'relatorios';

interface Props {
  view: View;
  onView: (v: View) => void;
  search: string;
  onSearch: (v: string) => void;
  searchRef: React.RefObject<HTMLInputElement>;
  category: string;
  onCategory: (v: string) => void;
  /** CATEGORIES ∪ categorias existentes no banco */
  categories: string[];
  lowOnly: boolean;
  onToggleLow: () => void;
  lowCount: number;
  onNewItem: () => void;
  onPrint: () => void;
  user: User;
  /** nome do setor (settings.orgName), mostrado no menu */
  orgName: string;
  onMembros: () => void;
  onTrocarSenha: () => void;
  onNomeSetor: () => void;
  onLogout: () => void;
}

export function Header(p: Props) {
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  // Esc fecha o menu do usuário (os outros overlays são fechados pelo App)
  useEffect(() => {
    if (!menuPos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuPos(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuPos]);

  const initials = p.user.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenuPos({ x: Math.max(8, Math.min(r.right - 232, window.innerWidth - 240)), y: r.bottom + 6 });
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
                placeholder="Buscar item, local, tombo…  ( / )"
              />
            </div>
            <select className="category-select" value={p.category} onChange={(e) => p.onCategory(e.target.value)}>
              {['Todas', ...p.categories].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <button
              className={`low-filter-btn${p.lowOnly ? ' active' : ''}`}
              title="Abaixo do estoque mínimo ou marcados para reposição"
              onClick={p.onToggleLow}
            >
              <span className="low-dot" />
              Somente em falta
              <span className="low-count">{p.lowCount}</span>
            </button>
            <button className="btn-primary" onClick={p.onNewItem}>+ Novo item</button>
          </>
        ) : (
          <>
            <div className="header-spacer" />
            <a
              className="btn-secondary btn-link hdr-btn"
              href={downloads.estoquePlanilha}
              download
              title="Planilha .xlsx com a posição atual do estoque"
            >
              <span className="only-desktop">Baixar planilha (.xlsx)</span>
              <span className="only-mobile">Planilha .xlsx</span>
            </a>
            <button className="btn-primary" onClick={p.onPrint}>
              Imprimir <span className="only-desktop">lista de </span>faltas
            </button>
          </>
        )}
        <button className="user-chip" title={p.user.name} onClick={openMenu}>{initials}</button>
      </div>
      {menuPos && (
        <>
          <div className="pop-backdrop" onClick={() => setMenuPos(null)} />
          <div className="user-menu" role="menu" style={{ left: menuPos.x, top: menuPos.y }}>
            <div className="user-menu-name">{p.user.name}</div>
            <div className="user-menu-sub">conectado{p.orgName ? ` · ${p.orgName}` : ''}</div>
            {(
              [
                ['Membros da equipe', p.onMembros],
                ['Trocar minha senha', p.onTrocarSenha],
                ['Nome do setor', p.onNomeSetor],
              ] as const
            ).map(([label, fn]) => (
              <button
                key={label}
                role="menuitem"
                className="user-menu-item"
                onClick={() => {
                  setMenuPos(null);
                  fn();
                }}
              >
                {label}
              </button>
            ))}
            <div className="user-menu-sep" />
            <button
              role="menuitem"
              className="user-menu-item"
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
