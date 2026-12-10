import { useEffect, useLayoutEffect, useState } from 'react';
import type { User } from '../types';
import { LogoMark } from './Logo';
import { Icon } from './Icons';
import { Sheet } from './Sheet';
import { ClosingDiv, Exit } from './Motion';
import { usePerm } from '../permissoes';

export type View = 'estoque' | 'emprestimos' | 'relatorios';
export type Theme = 'auto' | 'light' | 'dark';

const THEME_LABEL: Record<Theme, string> = { auto: 'Automático', light: 'Claro', dark: 'Escuro' };

function readTheme(): Theme {
  try {
    const t = localStorage.getItem('tema');
    return t === 'light' || t === 'dark' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

/** Aplica o tema salvo neste aparelho (chamado já no carregamento, ver main.tsx). */
export function applyTheme(t: Theme = readTheme()) {
  const root = document.documentElement;
  if (t === 'auto') delete root.dataset.theme;
  else root.dataset.theme = t;
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0e141d' : '#f4f5f7');
}

interface Props {
  view: View;
  onView: (v: View) => void;
  onRegistrar: () => void;
  /** há levantamento aberto: mostra o selo no menu lateral */
  levOpen: boolean;
  lowCount: number;
  /** empréstimos atrasados (selo vermelho na aba) */
  atrasados: number;
  onNovoEmprestimo: () => void;
  onAd: () => void;
  onRegras: () => void;
  /** kits de empréstimo (no celular, o cabeçalho da tela Empréstimos some: o menu é o caminho) */
  onKits: () => void;
  user: User;
  /** nome do setor (settings.orgName) */
  orgName: string;
  onMembros: () => void;
  onTrocarSenha: () => void;
  /** computador: lista de atalhos do teclado */
  onAtalhos?: () => void;
  onNomeSetor: () => void;
  onBackup: () => void;
  /** backup falhou ou atrasado: marca o avatar e o item "Backup" do menu */
  backupAviso: string | null;
  onLogout: () => void;
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

/**
 * Casca do app: menu lateral (computador, ≥ 1000px) e, em telas menores, barra de topo
 * + barra de abas embaixo com o botão Registrar no meio (o polegar alcança).
 */
export function Header(p: Props) {
  const perm = usePerm();
  const [menuPos, setMenuPos] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const [theme, setTheme] = useState<Theme>(readTheme);

  // Esc fecha o menu do usuário (os outros overlays são fechados pelo App). useLayoutEffect: o ouvinte
  // entra junto com o menu na tela (um Esc logo depois de abrir não escapa)
  useLayoutEffect(() => {
    if (!menuPos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuPos(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuPos]);

  const cycleTheme = () => {
    const next: Theme = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto';
    setTheme(next);
    try {
      if (next === 'auto') localStorage.removeItem('tema');
      else localStorage.setItem('tema', next);
    } catch {
      /* sem armazenamento: vale só nesta visita */
    }
    applyTheme(next);
  };

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const up = r.top > window.innerHeight / 2; // botão no rodapé do menu lateral: abre para cima
    setMenuPos({
      x: Math.max(8, Math.min(up ? r.left : r.right - 240, window.innerWidth - 248)),
      y: up ? window.innerHeight - r.top + 6 : r.bottom + 6,
      up,
    });
  };

  // menu lateral recolhível (computador): lembra a escolha; sem escolha, recolhe em telas estreitas
  const [recolhido, setRecolhido] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('estoque.menuRecolhido');
      if (v === '1' || v === '0') return v === '1';
    } catch {
      /* sem armazenamento: usa a largura */
    }
    return window.innerWidth < 1280;
  });
  const alternarMenu = () =>
    setRecolhido((r) => {
      try {
        localStorage.setItem('estoque.menuRecolhido', r ? '0' : '1');
      } catch {
        /* ok */
      }
      return !r;
    });
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('menu-recolhido', recolhido);
  }, [recolhido]);
  // Ctrl+B (ou ⌘B) recolhe/abre o menu, fora de campos de texto
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'b' || e.altKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (window.innerWidth < 1000) return;
      e.preventDefault();
      alternarMenu();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const initials = initialsOf(p.user.name);
  const podeRegistrar = perm.pode('estoque.registrar');
  const podeEmprestar = perm.pode('emprestimo.criar');
  // botão do meio da barra de abas (celular): some para quem não registra nem empresta
  const fab = p.view === 'emprestimos' ? podeEmprestar : podeRegistrar;
  const nav = (v: View, label: string, icon: Parameters<typeof Icon>[0]['name'], extra?: React.ReactNode) => (
    <button
      type="button"
      className={`tab${p.view === v ? ' active' : ''}`}
      aria-current={p.view === v ? 'page' : undefined}
      data-tip={recolhido ? label : undefined}
      aria-label={recolhido ? label : undefined}
      onClick={() => p.onView(v)}
    >
      <Icon name={icon} />
      <span className="tab-label">{label}</span>
      {extra}
    </button>
  );

  return (
    <>
      {/* computador */}
      <aside className={`sidebar${recolhido ? ' recolhido' : ''}`}>
        <div className="brand">
          <LogoMark size={34} />
          <div className="brand-text">
            <div className="brand-name">Estoque TI</div>
            <div className="brand-org">{p.orgName || 'Setor de TI'}</div>
          </div>
        </div>
        <button
          type="button"
          className="menu-toggle"
          onClick={alternarMenu}
          aria-expanded={!recolhido}
          aria-label={recolhido ? 'Abrir menu' : 'Recolher menu'}
          data-tip={recolhido ? 'Abrir menu  Ctrl+B' : undefined}
          title={recolhido ? undefined : 'Recolher menu (Ctrl+B)'}
        >
          <Icon name="panel" size={16} />
          <span className="menu-toggle-txt">Recolher menu</span>
        </button>
        {p.view === 'emprestimos' ? (
          podeEmprestar && (
            <button type="button" className="btn-primary sidebar-cta" onClick={p.onNovoEmprestimo} aria-label={recolhido ? 'Novo empréstimo' : undefined} data-tip={recolhido ? 'Novo empréstimo  Alt+N' : undefined}>
              <Icon name="plus" /> <span className="cta-txt">Novo empréstimo</span>
            </button>
          )
        ) : (
          podeRegistrar && (
            <button type="button" className="btn-primary sidebar-cta" onClick={p.onRegistrar} aria-label={recolhido ? 'Registrar item' : undefined} data-tip={recolhido ? 'Registrar item  Alt+N' : undefined}>
              <Icon name="plus" /> <span className="cta-txt">Registrar item</span>
            </button>
          )
        )}
        {!podeRegistrar && !podeEmprestar && (
          <div className="sidebar-perfil" title={`Seu perfil: ${perm.perfil}`}>
            <Icon name="lock" size={14} />
            <span>
              <b>{perm.perfil}</b>
              <br />
              Você vê tudo, sem alterar.
            </span>
          </div>
        )}
        <nav className="side-nav" aria-label="Seções">
          {nav('estoque', 'Estoque', 'box', p.lowCount > 0 && <span className="tab-count red">{p.lowCount}</span>)}
          {nav('emprestimos', 'Empréstimos', 'loan', p.atrasados > 0 && <span className="tab-count red" title="Atrasados">{p.atrasados}</span>)}
          {nav('relatorios', 'Relatórios', 'chart', p.levOpen && <span className="tab-dot" title="Levantamento em andamento" />)}
        </nav>
        <div className="sidebar-spacer" />
        <button type="button" className="user-chip side-user" title={p.backupAviso ?? p.user.name} onClick={openMenu}>
          <span className="avatar-wrap">
            <span className="avatar">{initials}</span>
            {p.backupAviso && <span className="avatar-alert" aria-label="Backup precisa de atenção" />}
          </span>
          <span className="side-user-name">{p.user.name}</span>
          <Icon name="more" />
        </button>
      </aside>

      {/* celular e tablet */}
      <header className="topbar">
        <LogoMark size={30} className="on-brand" />
        <div className="topbar-title">{{ estoque: 'Estoque', emprestimos: 'Empréstimos', relatorios: 'Relatórios' }[p.view]}</div>
        <button type="button" className="user-chip" title={p.backupAviso ?? p.user.name} onClick={openMenu}>
          <span className="avatar-wrap">
            <span className="avatar">{initials}</span>
            {p.backupAviso && <span className="avatar-alert" aria-label="Backup precisa de atenção" />}
          </span>
        </button>
      </header>
      <nav className={`tabbar${fab ? '' : ' sem-fab'}`} aria-label="Seções">
        {nav('estoque', 'Estoque', 'box')}
        {nav('emprestimos', 'Empréstimos', 'loan', p.atrasados > 0 && <span className="tab-badge">{p.atrasados}</span>)}
        {fab &&
          (p.view === 'emprestimos' ? (
            <button type="button" className="fab" onClick={p.onNovoEmprestimo} aria-label="Novo empréstimo">
              <Icon name="plus" />
              <span>Emprestar</span>
            </button>
          ) : (
            <button type="button" className="fab" onClick={p.onRegistrar} aria-label="Registrar item">
              <Icon name="plus" />
              <span>Registrar</span>
            </button>
          ))}
        {nav('relatorios', 'Relatórios', 'chart')}
        <button type="button" className="tab" onClick={openMenu} aria-label="Mais opções">
          <Icon name="more" />
          <span className="tab-label">Mais</span>
        </button>
      </nav>

      <Exit show={!!menuPos} ms={140}>
      {menuPos && (
        <>
          <div className="pop-backdrop" onClick={() => setMenuPos(null)} />
          <ClosingDiv
            className={`user-menu${menuPos?.up ? ' up' : ''}`}
            role="menu"
            style={menuPos.up ? { left: menuPos.x, bottom: menuPos.y } : { left: menuPos.x, top: menuPos.y }}
          >
            <div className="user-menu-head">
              <span className="avatar lg">{initials}</span>
              <div className="user-menu-who">
                <div className="user-menu-name">{p.user.name}</div>
                <div className="user-menu-sub">
                  <span className={`perfil-badge perfil-${perm.role}`}>{perm.perfil}</span>
                  {p.orgName ? ` ${p.orgName}` : ''}
                </div>
              </div>
            </div>
            {(
              [
                // a lista da equipe e os kits todos veem (só quem pode muda); o resto aparece para quem pode usar
                ['Membros da equipe', p.onMembros, 'users', true],
                ['Trocar minha senha', p.onTrocarSenha, 'key', true],
                ['Nome do setor', p.onNomeSetor, 'tag', perm.pode('setor.renomear')],
                ['Active Directory', p.onAd, 'settings', perm.pode('ad.configurar')],
                // ver os kits é livre (Só consulta também; no celular não há outro caminho até eles)
                ['Kits de empréstimo', p.onKits, 'kit', true],
                ['Regras de empréstimo', p.onRegras, 'shield', perm.pode('emprestimo.regras')],
                ['Backup', p.onBackup, 'server', perm.pode('backup.ver')],
                ['Atalhos do teclado', p.onAtalhos ?? (() => {}), 'list', !!p.onAtalhos && window.matchMedia('(pointer: fine)').matches],
              ] as const
            ).filter((m) => m[3]).map(([label, fn, icon]) => (
              <button
                key={label}
                role="menuitem"
                className="user-menu-item"
                title={label === 'Backup' ? p.backupAviso ?? undefined : undefined}
                onClick={() => {
                  setMenuPos(null);
                  fn();
                }}
              >
                <Icon name={icon} /> {label}
                {label === 'Backup' && p.backupAviso && <span className="menu-alert">Atenção</span>}
              </button>
            ))}
            <button role="menuitem" className="user-menu-item" onClick={cycleTheme}>
              <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'contrast'} /> Tema:{' '}
              <b className="user-menu-value">{THEME_LABEL[theme]}</b>
            </button>
            <div className="user-menu-sep" />
            <button
              role="menuitem"
              className="user-menu-item"
              onClick={() => {
                setMenuPos(null);
                p.onLogout();
              }}
            >
              <Icon name="logout" /> Sair
            </button>
          </ClosingDiv>
        </>
      )}
      </Exit>
    </>
  );
}

/** Título da página + ações (Registrar, planilha, impressão). */
export function PageHeader({
  title,
  sub,
  className = '',
  children,
}: {
  title: string;
  sub?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`header page-header ${className}`}>
      <div className="page-title-wrap">
        <h1 className="page-title">{title}</h1>
        {sub && <div className="page-sub">{sub}</div>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

type SortKey = 'name' | 'category' | 'qty';
type Layout = 'lista' | 'grade';
type GroupBy = 'nenhum' | 'local' | 'categoria';

const SORTS: [SortKey, 1 | -1, string][] = [
  ['name', 1, 'Nome (A → Z)'],
  ['name', -1, 'Nome (Z → A)'],
  ['qty', 1, 'Quantidade (menor primeiro)'],
  ['qty', -1, 'Quantidade (maior primeiro)'],
  ['category', 1, 'Categoria'],
];
const GROUPS: [GroupBy, string][] = [
  ['nenhum', 'Sem agrupar'],
  ['local', 'Por local'],
  ['categoria', 'Por categoria'],
];

export interface ViewProps {
  layout: Layout;
  onLayout: (l: Layout) => void;
  groupBy: GroupBy;
  onGroupBy: (g: GroupBy) => void;
  sortKey: SortKey;
  sortDir: 1 | -1;
  onSortSet: (k: SortKey, d: 1 | -1) => void;
  selecting: boolean;
  onSelecting: (on: boolean) => void;
  onScan: () => void;
  /** Enter na busca (leitor de código USB digita e aperta Enter) */
  onSearchEnter?: (text: string) => void;
}

/** Busca, categoria, filtros rápidos e modo de exibição da tela Estoque. */
export function EstoqueToolbar(p: ViewProps & {
  search: string;
  onSearch: (v: string) => void;
  searchRef: React.RefObject<HTMLInputElement>;
  category: string;
  onCategory: (v: string) => void;
  categories: string[];
  lowOnly: boolean;
  onToggleLow: () => void;
  lowCount: number;
  stateFilter: 'defeito' | 'descarte' | null;
  onStateFilter: (f: 'defeito' | 'descarte' | null) => void;
  defectCount: number;
  discardCount: number;
  onClearFilters: () => void;
}) {
  const [sheet, setSheet] = useState(false);
  const none = !p.lowOnly && !p.stateFilter;
  const custom = (p.category !== 'Todas' ? 1 : 0) + (p.groupBy !== 'nenhum' ? 1 : 0) + (p.layout !== 'lista' ? 1 : 0);
  return (
    <div className="toolbar">
      <div className="toolbar-row">
        <label className="search-wrap">
          <Icon name="search" />
          <input
            ref={p.searchRef}
            className="search-input"
            type="search"
            value={p.search}
            onChange={(e) => p.onSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') p.onSearchEnter?.(e.currentTarget.value);
            }}
            placeholder="Buscar item, local, tombo…"
            aria-label="Buscar"
          />
          <kbd className="search-kbd">/</kbd>
        </label>
        <button type="button" className="icon-btn" onClick={p.onScan} title="Ler código de barras ou QR (foto)" aria-label="Ler código">
          <Icon name="scan" />
        </button>
        <select
          className="category-select only-desktop-flex"
          value={p.category}
          onChange={(e) => p.onCategory(e.target.value)}
          aria-label="Categoria"
        >
          {['Todas', ...p.categories].map((c) => (
            <option key={c} value={c}>{c === 'Todas' ? 'Categorias' : c}</option>
          ))}
        </select>
        <select
          className="group-select-ctl only-desktop-flex"
          value={p.groupBy}
          onChange={(e) => p.onGroupBy(e.target.value as GroupBy)}
          aria-label="Agrupar"
        >
          {GROUPS.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <div className="seg-mini only-desktop-flex" role="group" aria-label="Visualização">
          <button type="button" className={p.layout === 'lista' ? 'active' : ''} aria-pressed={p.layout === 'lista'} onClick={() => p.onLayout('lista')} title="Lista">
            <Icon name="list" />
          </button>
          <button type="button" className={p.layout === 'grade' ? 'active' : ''} aria-pressed={p.layout === 'grade'} onClick={() => p.onLayout('grade')} title="Grade com fotos">
            <Icon name="grid" />
          </button>
        </div>
        <button
          type="button"
          className={`icon-btn select-btn only-desktop-flex${p.selecting ? ' active' : ''}`}
          onClick={() => p.onSelecting(!p.selecting)}
          title="Selecionar vários itens"
          aria-pressed={p.selecting}
        >
          <Icon name="checkSquare" /> <span>Selecionar</span>
        </button>
        <button type="button" className="icon-btn only-mobile-flex filters-btn" onClick={() => setSheet(true)} aria-label="Ordenar e filtrar">
          <Icon name="sliders" />
          {custom > 0 && <span className="icon-btn-badge">{custom}</span>}
        </button>
      </div>
      <div className="filter-pills" role="group" aria-label="Filtros">
        <button
          type="button"
          className={`pill${none ? ' active' : ''}`}
          aria-pressed={none}
          onClick={() => {
            if (p.lowOnly) p.onToggleLow();
            if (p.stateFilter) p.onStateFilter(null);
          }}
        >
          Todos
        </button>
        <button
          type="button"
          className={`pill low-filter-btn${p.lowOnly ? ' active' : ''}`}
          aria-pressed={p.lowOnly}
          title="Abaixo do estoque mínimo ou marcados para reposição"
          onClick={p.onToggleLow}
        >
          <span className="low-dot" />
          Em falta
          <span className="low-count">{p.lowCount}</span>
        </button>
        <button
          type="button"
          className={`pill state-chip amber${p.stateFilter === 'defeito' ? ' active' : ''}`}
          aria-pressed={p.stateFilter === 'defeito'}
          onClick={() => p.onStateFilter(p.stateFilter === 'defeito' ? null : 'defeito')}
        >
          Com defeito <span className="state-chip-count">{p.defectCount}</span>
        </button>
        <button
          type="button"
          className={`pill state-chip neutral${p.stateFilter === 'descarte' ? ' active' : ''}`}
          aria-pressed={p.stateFilter === 'descarte'}
          onClick={() => p.onStateFilter(p.stateFilter === 'descarte' ? null : 'descarte')}
        >
          Para descarte <span className="state-chip-count">{p.discardCount}</span>
        </button>
      </div>
      <Exit show={sheet}>{sheet && <FiltersSheet {...p} onClose={() => setSheet(false)} />}</Exit>
    </div>
  );
}

/** Celular: painel "Ordenar e filtrar" (como o da Shopify). Muda na hora; "Pronto" só fecha. */
function FiltersSheet(
  p: ViewProps & {
    category: string;
    onCategory: (v: string) => void;
    categories: string[];
    onClearFilters: () => void;
    onClose: () => void;
  }
) {
  const podeLote = usePerm().pode('estoque.lote');
  const opt = (active: boolean, label: string, onClick: () => void, key: string) => (
    <button key={key} type="button" className={`opt-row${active ? ' active' : ''}`} aria-pressed={active} onClick={onClick}>
      <span>{label}</span>
      {active && <Icon name="check" />}
    </button>
  );
  return (
    <Sheet
      title="Ordenar e filtrar"
      onClose={p.onClose}
      escClose
      footer={
        <>
          <button
            type="button"
            className="btn-cancel"
            onClick={() => {
              p.onClearFilters();
              p.onGroupBy('nenhum');
              p.onLayout('lista');
              p.onSortSet('name', 1);
            }}
          >
            Limpar
          </button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" onClick={p.onClose}>Pronto</button>
        </>
      }
    >
      <div className="opt-sec">
        <div className="opt-title">Visualização</div>
        <div className="seg-big">
          <button type="button" className={p.layout === 'lista' ? 'active' : ''} onClick={() => p.onLayout('lista')}>
            <Icon name="list" /> Lista
          </button>
          <button type="button" className={p.layout === 'grade' ? 'active' : ''} onClick={() => p.onLayout('grade')}>
            <Icon name="grid" /> Grade com fotos
          </button>
        </div>
      </div>
      <div className="opt-sec">
        <div className="opt-title">Ordenar por</div>
        {SORTS.map(([k, d, l]) => opt(p.sortKey === k && (k === 'category' || p.sortDir === d), l, () => p.onSortSet(k, d), `${k}${d}`))}
      </div>
      <div className="opt-sec">
        <div className="opt-title">Agrupar</div>
        {GROUPS.map(([g, l]) => opt(p.groupBy === g, l, () => p.onGroupBy(g), g))}
      </div>
      <div className="opt-sec">
        <div className="opt-title">Categoria</div>
        <select className="field-select" value={p.category} onChange={(e) => p.onCategory(e.target.value)} aria-label="Categoria">
          {['Todas', ...p.categories].map((c) => (
            <option key={c} value={c}>{c === 'Todas' ? 'Todas as categorias' : c}</option>
          ))}
        </select>
      </div>
      <div className="opt-sec">
        <button
          type="button"
          className="btn-secondary opt-select-btn"
          onClick={() => {
            p.onSelecting(true);
            p.onClose();
          }}
        >
          <Icon name="checkSquare" /> Selecionar vários itens
        </button>
        <div className="field-hint">
          {podeLote ? 'Para mudar local, categoria ou mandar para descarte de uma vez.' : 'Para imprimir etiquetas de vários itens.'} Dica:
          segure o dedo num item.
        </div>
      </div>
    </Sheet>
  );
}
