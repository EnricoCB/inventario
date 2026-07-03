import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import type { Item, Movement, User } from './types';
import { isLow } from './types';
import { Header, type View } from './components/Header';
import { EstoqueView, type SortKey } from './components/EstoqueView';
import { RelatoriosView } from './components/RelatoriosView';
import { QtyPopover } from './components/QtyPopover';
import { NewItemModal, type NewItemData } from './components/NewItemModal';
import { ItemDrawer, type DrawerData } from './components/ItemDrawer';
import { Login } from './components/Login';
import { PrintDoc } from './components/PrintDoc';

function useIsMobile() {
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 699px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 699px)');
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

interface PopState {
  itemId: number;
  x: number;
  y: number;
}

export default function App() {
  const [boot, setBoot] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [hasUsers, setHasUsers] = useState(false);

  const [items, setItems] = useState<Item[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);

  const [view, setView] = useState<View>('estoque');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Todas');
  const [lowOnly, setLowOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [reportPeriod, setReportPeriod] = useState(30);

  const [pop, setPop] = useState<PopState | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef(new Map<number, number>()); // ajustes em voo por item
  const freshest = useRef(new Map<number, Item>()); // snapshot mais novo do servidor por item
  const tempId = useRef(-1); // ids locais p/ movimentações sintetizadas
  const [printDate, setPrintDate] = useState(() => new Date());

  const isMobile = useIsMobile();

  const toast = useCallback((msg: string) => {
    clearTimeout(toastTimer.current);
    setToastMsg(msg);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        toast('Sessão expirada — entre novamente');
        return;
      }
      toast(err instanceof Error ? err.message : 'Erro inesperado');
    },
    [toast]
  );

  const reload = useCallback(async () => {
    // não sobrescreve o estado otimista enquanto há ajustes em voo
    if ([...pending.current.values()].some((n) => n > 0)) return;
    const [its, movs] = await Promise.all([api.items(), api.movements()]);
    freshest.current.clear();
    setItems(its);
    setMovements(movs);
  }, []);

  // Sessão inicial
  useEffect(() => {
    api
      .me()
      .then(({ user, hasUsers }) => {
        setUser(user);
        setHasUsers(hasUsers);
      })
      .finally(() => setBoot(false));
  }, []);

  // Dados quando logado + recarga ao focar a janela (uso compartilhado)
  useEffect(() => {
    if (!user) return;
    reload().catch(handleApiError);
    const onFocus = () => reload().catch(handleApiError);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user, reload, handleApiError]);

  // Atalhos: "/" foca a busca, Esc fecha overlays
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = ((e.target as HTMLElement)?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setPop(null);
        setModalOpen(false);
        setDrawerId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- mutações ----

  const synthMove = (item: Item, delta: number, note: string, who: string, ts: number): Movement => ({
    id: tempId.current--,
    itemId: item.id,
    delta,
    note,
    who,
    ts,
    item: item.name,
    category: item.category,
    unit: item.unit,
  });

  const adjust = useCallback(
    (item: Item, delta: number, note = '') => {
      const next = Math.max(0, item.qty + delta);
      const real = next - item.qty;
      if (real === 0) {
        toast(`${item.name}: já está em 0`);
        return;
      }
      // Otimista: atualiza na hora (feedback imediato do briefing)
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, qty: next, updatedAt: Date.now() } : it)));
      toast(`${item.name}: ${real > 0 ? '+' : ''}${real} → ${next} ${item.unit}`);

      pending.current.set(item.id, (pending.current.get(item.id) ?? 0) + 1);
      api
        .adjust(item.id, delta, note)
        .then(({ item: serverItem, realDelta }) => {
          // guarda o snapshot mais novo do servidor (respostas podem chegar fora de ordem)
          const known = freshest.current.get(serverItem.id);
          if (!known || serverItem.updatedAt >= known.updatedAt) {
            freshest.current.set(serverItem.id, serverItem);
          }
          const left = (pending.current.get(item.id) ?? 1) - 1;
          pending.current.set(item.id, left);
          if (left === 0) {
            // só reconcilia quando não há mais ajustes em voo para o item
            const latest = freshest.current.get(serverItem.id) ?? serverItem;
            setItems((prev) => prev.map((it) => (it.id === latest.id ? latest : it)));
          }
          if (realDelta !== 0) {
            setMovements((prev) => [
              synthMove(serverItem, realDelta, note, user?.name ?? 'você', serverItem.updatedAt),
              ...prev,
            ]);
          }
        })
        .catch((err) => {
          pending.current.set(item.id, (pending.current.get(item.id) ?? 1) - 1);
          handleApiError(err);
          reload().catch(() => {});
        });
    },
    [toast, user, handleApiError, reload]
  );

  const createItem = useCallback(
    async (data: NewItemData, another: boolean): Promise<boolean> => {
      try {
        const item = await api.createItem(data);
        setItems((prev) => [item, ...prev]);
        setMovements((prev) => [
          synthMove(item, item.qty, 'Cadastro inicial', user?.name ?? 'você', item.updatedAt),
          ...prev,
        ]);
        toast(`Item cadastrado: ${item.name}`);
        if (!another) setModalOpen(false);
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [toast, user, handleApiError]
  );

  const saveDrawer = useCallback(
    async (data: DrawerData) => {
      if (drawerId == null) return;
      try {
        const item = await api.updateItem(drawerId, data);
        setItems((prev) => prev.map((it) => (it.id === item.id ? item : it)));
        // mantém o nome/categoria desnormalizados das movimentações em dia
        setMovements((prev) =>
          prev.map((m) =>
            m.itemId === item.id ? { ...m, item: item.name, category: item.category, unit: item.unit } : m
          )
        );
        toast('Alterações salvas');
      } catch (err) {
        handleApiError(err);
      }
    },
    [drawerId, toast, handleApiError]
  );

  const openPop = useCallback((item: Item, e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(8, r.left + r.width / 2 - 132), window.innerWidth - 272);
    const y = Math.min(r.bottom + 6, window.innerHeight - 230);
    setPop({ itemId: item.id, x, y });
  }, []);

  const setSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) {
        setSortDir((d) => (d === 1 ? -1 : 1));
      } else {
        setSortKey(key);
        setSortDir(1);
      }
    },
    [sortKey]
  );

  const logout = useCallback(() => {
    api.logout().catch(() => {});
    setUser(null);
    setHasUsers(true);
    setItems([]);
    setMovements([]);
    setPop(null);
    setModalOpen(false);
    setDrawerId(null);
  }, []);

  // ---- derivados ----

  const lowCount = useMemo(() => items.filter(isLow).length, [items]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = items.filter(
      (it) =>
        (!q || it.name.toLowerCase().includes(q)) &&
        (category === 'Todas' || it.category === category) &&
        (!lowOnly || isLow(it))
    );
    return filtered.sort((a, b) => {
      if (sortKey === 'qty') return (a.qty - b.qty) * sortDir;
      if (sortKey === 'category')
        return (a.category.localeCompare(b.category) || a.name.localeCompare(b.name)) * sortDir;
      return a.name.localeCompare(b.name) * sortDir;
    });
  }, [items, search, category, lowOnly, sortKey, sortDir]);

  const doPrint = useCallback(() => {
    if (!items.some(isLow)) {
      toast('Nenhum item em falta para imprimir');
      return;
    }
    setPrintDate(new Date()); // garante "Emitido em" atual (e força re-render antes do print)
    setPop(null);
    setModalOpen(false);
    setDrawerId(null);
    setTimeout(() => window.print(), 60);
  }, [items, toast]);

  // ---- render ----

  if (boot) {
    return <div className="boot screen-only">Carregando…</div>;
  }

  if (!user) {
    return (
      <div className="screen-only">
        <Login hasUsers={hasUsers} onLogin={(u) => setUser(u)} />
      </div>
    );
  }

  const popItem = pop ? items.find((i) => i.id === pop.itemId) : undefined;
  const drawerItem = drawerId != null ? items.find((i) => i.id === drawerId) : undefined;
  const drawerHistory = drawerId != null ? movements.filter((m) => m.itemId === drawerId) : [];

  return (
    <>
      <div className="app screen-only">
        <Header
          view={view}
          onView={setView}
          search={search}
          onSearch={setSearch}
          searchRef={searchRef}
          category={category}
          onCategory={setCategory}
          lowOnly={lowOnly}
          onToggleLow={() => setLowOnly((v) => !v)}
          lowCount={lowCount}
          onNewItem={() => setModalOpen(true)}
          onPrint={doPrint}
          user={user}
          onLogout={logout}
        />
        <main className="main">
          {view === 'estoque' ? (
            <EstoqueView
              rows={rows}
              totalItems={items.length}
              isMobile={isMobile}
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={setSort}
              search={search}
              hasActiveFilters={category !== 'Todas' || lowOnly}
              onClearFilters={() => {
                setSearch('');
                setCategory('Todas');
                setLowOnly(false);
              }}
              onNewItem={() => setModalOpen(true)}
              showLowBar={lowOnly && lowCount > 0}
              lowCount={lowCount}
              onPrint={doPrint}
              onInc={(it) => adjust(it, 1)}
              onDec={(it) => adjust(it, -1)}
              onOpenPop={openPop}
              onOpenDrawer={(it) => setDrawerId(it.id)}
            />
          ) : (
            <RelatoriosView items={items} movements={movements} period={reportPeriod} onPeriod={setReportPeriod} />
          )}
        </main>

        {popItem && pop && (
          <QtyPopover
            item={popItem}
            x={pop.x}
            y={pop.y}
            onConfirm={(delta, note) => {
              setPop(null);
              if (delta !== 0) adjust(popItem, delta, note);
            }}
            onClose={() => setPop(null)}
          />
        )}

        {modalOpen && <NewItemModal onSave={createItem} onClose={() => setModalOpen(false)} />}

        {drawerItem && (
          <ItemDrawer
            key={drawerItem.id}
            item={drawerItem}
            history={drawerHistory}
            onSave={saveDrawer}
            onClose={() => setDrawerId(null)}
          />
        )}

        {toastMsg && <div className="toast">{toastMsg}</div>}
      </div>

      <PrintDoc items={items} date={printDate} />
    </>
  );
}
