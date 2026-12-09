import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, downloads } from './api';
import type { EstadoPayload, ItemPatch } from './api';
import type { Item, Lev, LevAtual, Movement, User } from './types';
import {
  categoryOptions,
  hasDefect,
  locationOptions,
  needsRepor,
  normalizeName,
  toDiscard,
  tomboWarnings,
  total,
} from './types';
import { triggerDownload } from './lev';
import { FotoError, prepararFoto } from './foto';
import { EstoqueToolbar, Header, PageHeader, type View } from './components/Header';
import { Icon } from './components/Icons';
import { EstoqueSummary, EstoqueView, type SortKey, type StateFilter } from './components/EstoqueView';
import { RelatoriosView, type ShowFilter } from './components/RelatoriosView';
import { QtyPopover } from './components/QtyPopover';
import { RegistrarSheet, type RegistroRequest, type RegistroResult } from './components/RegistrarSheet';
import { EstadoSheet, type EstadoResult } from './components/EstadoSheet';
import { IniciarLevantamento } from './components/IniciarLevantamento';
import { LevantamentoBar } from './components/LevantamentoBar';
import { ItemDrawer, type DrawerSaveResult } from './components/ItemDrawer';
import { Login } from './components/Login';
import { PrintDoc, type PrintMode } from './components/PrintDoc';
import { AndamentoModal, EncerrarLevantamento, ResumoModal, type EncerrarResult } from './components/LevModals';
import { MembrosModal, NomeSetorModal, TrocarSenhaModal } from './components/TeamModals';

const POLL_MS = 20_000;
const LS_LAST_LOCATION = 'estoque.ultimoLocal';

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

// localStorage pode não existir (janela privada, dados bloqueados): só conveniência por aparelho
function readLS(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function writeLS(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignora */
  }
}

/** Palavras para a busca (texto já normalizado): letras e números, sem pontuação. */
const searchWords = (normalized: string): string[] => normalized.split(/[^a-z0-9]+/).filter(Boolean);

interface PopState {
  itemId: number;
  x: number;
  y: number;
}

/**
 * Modais do levantamento. O Andamento é de um levantamento (some se ele for encerrado em outro
 * aparelho); o Encerrar guarda o levantamento (a faixa some ao encerrar).
 */
type LevModal = { kind: 'andamento'; levId: number } | { kind: 'encerrar'; lev: Lev };
type UserModal = 'membros' | 'senha' | 'setor';

/** "Cabo HDMI: +5 (Armário A) → 17 un" */
function registroToast(item: Item, d: { uso: number; defeito: number; descarte: number }, loc: string, novo: boolean) {
  const parts: string[] = [];
  if (d.uso) parts.push(`+${d.uso}`);
  if (d.defeito) parts.push(`+${d.defeito} defeito`);
  if (d.descarte) parts.push(`+${d.descarte} descarte`);
  if (!parts.length) return novo ? `Item cadastrado: ${item.name}` : `${item.name}: tombos anotados`;
  return `${novo ? 'Novo · ' : ''}${item.name}: ${parts.join(' · ')}${loc ? ` (${loc})` : ''} → ${total(item)} ${item.unit}`;
}

export default function App() {
  const [boot, setBoot] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [hasUsers, setHasUsers] = useState(false);

  const [items, setItems] = useState<Item[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [levAtual, setLevAtual] = useState<LevAtual>({ levantamento: null, andamento: null });
  const [levs, setLevs] = useState<Lev[]>([]);
  const [orgName, setOrgName] = useState('');

  const [view, setView] = useState<View>('estoque');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Todas');
  const [lowOnly, setLowOnly] = useState(false);
  const [stateFilter, setStateFilter] = useState<StateFilter>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [reportPeriod, setReportPeriod] = useState(30);

  const [pop, setPop] = useState<PopState | null>(null);
  const [registrar, setRegistrar] = useState<{ initialName?: string; initialItemId?: number } | null>(null);
  const [estadoId, setEstadoId] = useState<number | null>(null);
  const [iniciarOpen, setIniciarOpen] = useState(false);
  const [levModal, setLevModal] = useState<LevModal | null>(null);
  const [resumoLev, setResumoLev] = useState<Lev | null>(null);
  const [userModal, setUserModal] = useState<UserModal | null>(null);
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [lastLocation, setLastLocation] = useState(() => readLS(LS_LAST_LOCATION));

  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef(new Map<number, number>()); // ajustes em voo por item
  const freshest = useRef(new Map<number, Item>()); // snapshot mais novo do servidor por item
  const tempId = useRef(-1); // ids locais p/ movimentações sintetizadas
  // Muda a cada mutação própria (início e fim): uma recarga que começou antes é descartada,
  // para uma resposta velha não sobrescrever o que acabou de ser gravado.
  const epoch = useRef(0);
  const [printDate, setPrintDate] = useState(() => new Date());
  const [printMode, setPrintMode] = useState<PrintMode>('faltas');

  const isMobile = useIsMobile();
  const lev: Lev | null = levAtual.levantamento;

  const toast = useCallback((msg: string, ms = 2400) => {
    clearTimeout(toastTimer.current);
    setToastMsg(msg);
    toastTimer.current = setTimeout(() => setToastMsg(null), ms);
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

  /** Erros de recarga em segundo plano: só a sessão expirada aparece (sem toast a cada 20 s). */
  const quietError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) handleApiError(err);
    },
    [handleApiError]
  );

  const hasPending = () => [...pending.current.values()].some((n) => n > 0);

  /** Recarga leve: /items e /levantamentos/atual (polling, visibilitychange). */
  const reloadLight = useCallback(async () => {
    // não sobrescreve o estado otimista enquanto há ajustes em voo
    if (hasPending()) return;
    const e = epoch.current;
    const [its, atual] = await Promise.all([api.items(), api.levAtual()]);
    if (e !== epoch.current || hasPending()) return;
    freshest.current.clear();
    setItems(its);
    setLevAtual(atual);
  }, []);

  const reloadMovements = useCallback(async () => {
    const e = epoch.current;
    const movs = await api.movements();
    if (e !== epoch.current) return;
    setMovements(movs);
  }, []);

  const reload = useCallback(
    () => Promise.all([reloadLight(), reloadMovements()]).then(() => undefined),
    [reloadLight, reloadMovements]
  );

  /** Lista de levantamentos (Relatórios) e nome do setor (impressões): mudam pouco. */
  const reloadLevs = useCallback(() => api.levantamentos().then(setLevs), []);
  const reloadSettings = useCallback(() => api.settings().then((st) => setOrgName(st.orgName)), []);

  /** Envolve uma mutação própria (ver epoch). */
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    epoch.current += 1;
    try {
      return await fn();
    } finally {
      epoch.current += 1;
    }
  }, []);

  /** Atualiza (ou acrescenta) um item com o snapshot do servidor. */
  const upsertItem = useCallback((item: Item) => {
    const known = freshest.current.get(item.id);
    if (!known || item.updatedAt >= known.updatedAt) freshest.current.set(item.id, item);
    setItems((prev) =>
      prev.some((i) => i.id === item.id) ? prev.map((i) => (i.id === item.id ? item : i)) : [item, ...prev]
    );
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

  // Dados quando logado + recarga completa ao focar a janela (uso compartilhado)
  useEffect(() => {
    if (!user) return;
    reload().catch(handleApiError);
    reloadSettings().catch(quietError);
    const onFocus = () => {
      reload().catch(quietError);
      reloadLevs().catch(quietError);
      reloadSettings().catch(quietError);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user, reload, reloadLevs, reloadSettings, handleApiError, quietError]);

  // Lista de levantamentos (Relatórios): ao entrar e sempre que o levantamento aberto muda — também
  // quando outro aparelho inicia ou encerra (a recarga de 20 s traz /levantamentos/atual)
  const openLevId = lev?.id ?? null;
  useEffect(() => {
    if (!user) return;
    reloadLevs().catch(quietError);
  }, [user, openLevId, reloadLevs, quietError]);

  // o Andamento é do levantamento em que foi aberto: se ele foi encerrado (aqui ou em outro aparelho),
  // o modal fecha de vez — não fica guardado para reaparecer sozinho no próximo levantamento
  useEffect(() => {
    setLevModal((m) => (m?.kind === 'andamento' && m.levId !== openLevId ? null : m));
  }, [openLevId]);

  // depois de imprimir a folha em branco, o Ctrl+P volta a imprimir a lista de faltas
  useEffect(() => {
    const onAfter = () => setPrintMode('faltas');
    window.addEventListener('afterprint', onAfter);
    return () => window.removeEventListener('afterprint', onAfter);
  }, []);

  // Atualização entre aparelhos: a cada 20 s com a aba visível, e ao voltar para a aba
  useEffect(() => {
    if (!user) return;
    const tick = () => {
      if (document.visibilityState === 'visible') reloadLight().catch(quietError);
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [user, reloadLight, quietError]);

  // Atalhos: "/" foca a busca, Esc fecha o overlay de cima
  const closeTop = useRef<() => void>(() => {});
  closeTop.current = () => {
    if (pop) setPop(null);
    else if (estadoId != null) setEstadoId(null);
    else if (iniciarOpen) setIniciarOpen(false);
    else if (levModal) setLevModal(null);
    else if (resumoLev) setResumoLev(null);
    else if (userModal) setUserModal(null);
    else if (registrar) setRegistrar(null);
    else if (drawerId != null) setDrawerId(null);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = ((e.target as HTMLElement)?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') closeTop.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- mutações ----

  const synthMove = (item: Item, delta: number, note: string, who: string, ts: number): Movement => ({
    id: tempId.current--,
    itemId: item.id,
    kind: 'mov',
    delta,
    dDefeito: 0,
    dDescarte: 0,
    location: '',
    levId: lev?.id ?? null,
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

      epoch.current += 1;
      pending.current.set(item.id, (pending.current.get(item.id) ?? 0) + 1);
      api
        .adjust(item.id, delta, note)
        .then(({ item: serverItem, realDelta }) => {
          epoch.current += 1;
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
          epoch.current += 1;
          pending.current.set(item.id, (pending.current.get(item.id) ?? 1) - 1);
          handleApiError(err);
          reload().catch(() => {});
        });
    },
    [toast, user, handleApiError, reload, lev] // lev: synthMove grava o levId atual
  );

  const rememberLocation = useCallback((loc: string) => {
    if (!loc) return;
    setLastLocation(loc);
    writeLS(LS_LAST_LOCATION, loc);
  }, []);

  /** Registrar item: cria (POST /items) ou soma ao existente (POST /items/:id/registrar). */
  const submitRegistro = useCallback(
    async (req: RegistroRequest): Promise<RegistroResult> => {
      try {
        if (req.mode === 'somar') {
          const { item, movement } = await run(() => api.registrar(req.item.id, req.data));
          upsertItem(item);
          setMovements((prev) => [movement, ...prev]);
          rememberLocation(req.data.location);
          toast(registroToast(item, req.data, movement.location || req.data.location, false), 3200);
          return { ok: true, item };
        }
        const item = await run(() => api.createItem(req.data));
        upsertItem(item);
        rememberLocation(req.data.location);
        const d = { uso: req.data.qty, defeito: req.data.qtyDefeito, descarte: req.data.qtyDescarte };
        toast(registroToast(item, d, req.data.location, true), 3200);
        reloadMovements().catch(quietError);
        return { ok: true, item };
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.code === 'duplicado' && err.data?.item) {
          // alguém cadastrou o mesmo nome (ou a lista estava velha): o sheet passa para "somar"
          const dup = err.data.item as Item;
          upsertItem(dup);
          return { ok: false, duplicate: dup };
        }
        handleApiError(err);
        return { ok: false };
      }
    },
    [run, upsertItem, rememberLocation, toast, reloadMovements, quietError, handleApiError]
  );

  /** Envia (file) ou remove (null) a foto do item. Mini primeiro; a grande publica a foto. */
  const saveFoto = useCallback(
    async (itemId: number, file: File | null): Promise<boolean> => {
      try {
        if (!file) {
          const { item, movement } = await run(() => api.deleteFoto(itemId));
          upsertItem(item);
          if (movement) setMovements((prev) => [movement, ...prev]);
          toast('Foto removida');
          return true;
        }
        const { grande, mini } = await prepararFoto(file);
        const { item, movement } = await run(async () => {
          await api.uploadFoto(itemId, mini, 'mini');
          return api.uploadFoto(itemId, grande, 'grande');
        });
        upsertItem(item);
        setMovements((prev) => [movement, ...prev]);
        toast(`Foto salva · ${item.name}`);
        return true;
      } catch (err) {
        if (err instanceof FotoError) toast(err.message, 4000);
        else handleApiError(err);
        return false;
      }
    },
    [run, upsertItem, toast, handleApiError]
  );

  const saveDrawer = useCallback(
    async (patch: ItemPatch): Promise<DrawerSaveResult> => {
      if (drawerId == null) return { ok: false };
      try {
        const item = await run(() => api.updateItem(drawerId, patch));
        upsertItem(item);
        // mantém o nome/categoria desnormalizados das movimentações em dia
        setMovements((prev) =>
          prev.map((m) =>
            m.itemId === item.id ? { ...m, item: item.name, category: item.category, unit: item.unit } : m
          )
        );
        toast('Alterações salvas');
        reloadMovements().catch(quietError); // traz o movimento 'edicao'
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError && err.code === 'duplicado') {
          toast(err.message, 3600);
          return { ok: false };
        }
        if (err instanceof ApiError && err.code === 'alterado' && err.data?.item) {
          // outra pessoa mudou o item: o drawer passa a mostrar o atual e pede para conferir
          const current = err.data.item as Item;
          upsertItem(current);
          reloadMovements().catch(quietError);
          const campos = Array.isArray(err.data.campos) ? (err.data.campos as string[]) : [];
          return { ok: false, conflict: { item: current, campos } };
        }
        handleApiError(err);
        return { ok: false };
      }
    },
    [drawerId, run, upsertItem, toast, reloadMovements, quietError, handleApiError]
  );

  const saveEstado = useCallback(
    async (data: EstadoPayload): Promise<EstadoResult> => {
      if (estadoId == null) return { ok: false };
      try {
        const { item, movement } = await run(() => api.estado(estadoId, data));
        upsertItem(item);
        if (movement) setMovements((prev) => [movement, ...prev]);
        toast(
          movement
            ? `${item.name}: ${item.qty} bons · ${item.qtyDefeito} defeito · ${item.qtyDescarte} descarte`
            : `${item.name}: nada mudou`,
          3200
        );
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError && err.code === 'alterado' && err.data?.item) {
          const current = err.data.item as Item;
          upsertItem(current);
          reloadMovements().catch(quietError);
          return { ok: false, conflict: current };
        }
        handleApiError(err);
        return { ok: false };
      }
    },
    [estadoId, run, upsertItem, toast, handleApiError, reloadMovements, quietError]
  );

  const startLev = useCallback(
    async (titulo: string): Promise<boolean> => {
      try {
        const { levantamento, zerados } = await run(() => api.levStart(titulo));
        setLevAtual({ levantamento, andamento: null });
        toast(
          zerados
            ? `Levantamento iniciado · ${zerados} ${zerados === 1 ? 'item zerado' : 'itens zerados'}`
            : 'Levantamento iniciado',
          3200
        );
        reload().catch(handleApiError);
        reloadLevs().catch(quietError);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ja_aberto') {
          toast('Já existe um levantamento em andamento', 3200);
          reload().catch(quietError);
          reloadLevs().catch(quietError);
          return true;
        }
        handleApiError(err);
        return false;
      }
    },
    [run, toast, reload, reloadLevs, handleApiError, quietError]
  );

  /** Andamento/Encerrar: abre já pedindo os números mais novos (a recarga de 20 s continua). */
  const openAndamento = useCallback(() => {
    if (!lev) return;
    setLevModal({ kind: 'andamento', levId: lev.id });
    reloadLight().catch(quietError);
  }, [lev, reloadLight, quietError]);

  const openEncerrar = useCallback(() => {
    if (!lev) return;
    setLevModal({ kind: 'encerrar', lev });
    reloadLight().catch(quietError);
  }, [lev, reloadLight, quietError]);

  /** Encerra (POST /levantamentos/:id/encerrar) e baixa a planilha congelada. */
  const encerrarLev = useCallback(
    async (levId: number): Promise<EncerrarResult | null> => {
      try {
        const r = await run(() => api.levEncerrar(levId));
        triggerDownload(downloads.levPlanilha(levId));
        setLevAtual({ levantamento: null, andamento: null });
        setLevs((prev) => [r.levantamento, ...prev.filter((l) => l.id !== levId)]);
        toast('Levantamento encerrado · planilha baixada', 3200);
        reload().catch(quietError);
        reloadLevs().catch(quietError);
        return { levantamento: r.levantamento, aviso: r.aviso, baixou: true };
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ja_encerrado' && err.data?.levantamento) {
          // outra pessoa encerrou antes: mostra o resumo dela, sem baixar de novo sozinho
          const l = err.data.levantamento as Lev;
          reload().catch(quietError);
          reloadLevs().catch(quietError);
          return {
            levantamento: l,
            aviso: `Este levantamento já tinha sido encerrado${l.closedBy ? ` por ${l.closedBy}` : ''}.`,
            baixou: false,
          };
        }
        handleApiError(err);
        return null;
      }
    },
    [run, toast, reload, reloadLevs, quietError, handleApiError]
  );

  /** initialItemId: "+ Registrar mais" do drawer soma neste item (não no primeiro com o mesmo nome). */
  const openRegistrar = useCallback((initialName?: string, initialItemId?: number) => {
    setPop(null);
    setRegistrar({ initialName, initialItemId });
  }, []);

  const openDrawer = useCallback(
    (it: Item) => {
      setDrawerId(it.id);
      reloadMovements().catch(quietError);
    },
    [reloadMovements, quietError]
  );

  const goView = useCallback(
    (v: View) => {
      setView(v);
      if (v === 'relatorios') {
        reloadMovements().catch(quietError);
        reloadLevs().catch(quietError);
      }
    },
    [reloadMovements, reloadLevs, quietError]
  );

  /** Cards de Relatórios → Estoque já filtrado. */
  const showFromReport = useCallback((f: ShowFilter) => {
    setView('estoque');
    setSearch('');
    setCategory('Todas');
    setLowOnly(f === 'falta');
    setStateFilter(f === 'falta' ? null : f);
  }, []);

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
    setLevAtual({ levantamento: null, andamento: null });
    setPop(null);
    setRegistrar(null);
    setEstadoId(null);
    setIniciarOpen(false);
    setLevModal(null);
    setResumoLev(null);
    setUserModal(null);
    setDrawerId(null);
    setLevs([]);
  }, []);

  // ---- derivados ----

  const lowCount = useMemo(() => items.filter(needsRepor).length, [items]);
  const defectCount = useMemo(() => items.filter(hasDefect).length, [items]);
  const discardCount = useMemo(() => items.filter(toDiscard).length, [items]);
  const categories = useMemo(() => categoryOptions(items), [items]);
  const locations = useMemo(() => locationOptions(items, movements), [items, movements]);
  const warnings = useMemo(() => tomboWarnings(items), [items]);
  const levStats = useMemo(() => {
    let tipos = 0;
    let unidades = 0;
    for (const it of items) {
      const t = total(it);
      if (t > 0) {
        tipos += 1;
        unidades += t;
      }
    }
    return { tipos, unidades };
  }, [items]);

  // texto de busca por item: nome, observação, local e patrimônios (sem acentos)
  const haystack = useMemo(() => {
    const m = new Map<number, { text: string; words: string[] }>();
    for (const it of items) {
      const text = normalizeName(`${it.name} \n ${it.note} \n ${it.location} \n ${it.patrimonios}`);
      m.set(it.id, { text, words: searchWords(text) });
    }
    return m;
  }, [items]);

  const rows = useMemo(() => {
    const q = normalizeName(search);
    const words = searchWords(q);
    const filtered = items.filter((it) => {
      if (q) {
        // o texto digitado aparece inteiro (ex.: "2k9", "armario b") ou cada palavra começa uma palavra
        // do item ("mouse armario" acha Mouse USB no Armário A). Só "includes" por palavra faria
        // "armario b" achar tudo do Armário A que tem um "b" no nome (caBo, usB…).
        const h = haystack.get(it.id);
        if (!h) return false;
        if (!h.text.includes(q) && !(words.length > 0 && words.every((w) => h.words.some((hw) => hw.startsWith(w))))) {
          return false;
        }
      }
      if (category !== 'Todas' && it.category !== category) return false;
      if (lowOnly && !needsRepor(it)) return false;
      if (stateFilter === 'defeito' && !hasDefect(it)) return false;
      if (stateFilter === 'descarte' && !toDiscard(it)) return false;
      return true;
    });
    return filtered.sort((a, b) => {
      if (sortKey === 'qty') return (a.qty - b.qty) * sortDir;
      if (sortKey === 'category')
        return (a.category.localeCompare(b.category) || a.name.localeCompare(b.name)) * sortDir;
      return a.name.localeCompare(b.name) * sortDir;
    });
  }, [items, haystack, search, category, lowOnly, stateFilter, sortKey, sortDir]);

  /** Impressão: lista de faltas (needsRepor) ou folha de levantamento em branco. */
  const doPrint = useCallback((mode: PrintMode) => {
    if (mode === 'faltas' && !items.some(needsRepor)) {
      toast('Nenhum item em falta para imprimir');
      return;
    }
    setPrintMode(mode);
    setPrintDate(new Date()); // garante "Emitido em" atual (e força re-render antes do print)
    setPop(null);
    setRegistrar(null);
    setEstadoId(null);
    setDrawerId(null);
    setTimeout(() => window.print(), 60);
  }, [items, toast]);

  // ---- render ----

  // Andamento/Encerrar mostram números do servidor: ao abrir, busca na hora em vez de esperar o
  // polling de 20 s (senão uma mudança de situação recém-feita ainda não aparecia)
  const levModalKind = levModal?.kind;
  useEffect(() => {
    if (levModalKind === 'andamento' || levModalKind === 'encerrar') reloadLight().catch(quietError);
  }, [levModalKind, reloadLight, quietError]);

  if (boot) {
    return <div className="boot screen-only">Carregando…</div>;
  }

  if (!user) {
    return (
      <div className="screen-only">
        <Login hasUsers={hasUsers} onLogin={(u) => setUser(u)} />
        {/* ex.: "Sessão expirada — entre novamente" (senha redefinida por outra pessoa) */}
        {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      </div>
    );
  }

  const popItem = pop ? items.find((i) => i.id === pop.itemId) : undefined;
  const drawerItem = drawerId != null ? items.find((i) => i.id === drawerId) : undefined;
  const drawerHistory = drawerId != null ? movements.filter((m) => m.itemId === drawerId) : [];
  const estadoItem = estadoId != null ? items.find((i) => i.id === estadoId) : undefined;
  const andamentoOpen = levModal?.kind === 'andamento' && !!lev && lev.id === levModal.levId;
  const overlayOpen = andamentoOpen || levModal?.kind === 'encerrar' || !!resumoLev || !!userModal || iniciarOpen;
  const sheetOpen = !!registrar || estadoId != null || overlayOpen;
  // o Encerrar mostra o levantamento que foi aberto nele (o andamento só enquanto ele seguir aberto)
  const encerrarTarget = levModal?.kind === 'encerrar' ? levModal.lev : null;
  const encerrarAndamento = encerrarTarget && lev?.id === encerrarTarget.id ? levAtual.andamento : null;

  return (
    <>
      <div className={`app screen-only${sheetOpen ? ' sheet-open' : ''}`}>
        <Header
          view={view}
          onView={goView}
          onRegistrar={() => openRegistrar()}
          levOpen={!!lev}
          lowCount={lowCount}
          user={user}
          orgName={orgName}
          onMembros={() => setUserModal('membros')}
          onTrocarSenha={() => setUserModal('senha')}
          onNomeSetor={() => setUserModal('setor')}
          onLogout={logout}
        />
        <main className="main">
          {view === 'estoque' ? (
            <>
              <PageHeader
                title="Estoque"
                className="ph-estoque"
                sub={`${items.length.toLocaleString('pt-BR')} ${items.length === 1 ? 'item cadastrado' : 'itens cadastrados'}${orgName ? ` · ${orgName}` : ''}`}
              >
                <button className="btn-secondary page-btn only-desktop-flex" onClick={() => doPrint('faltas')}>
                  <Icon name="printer" /> Imprimir faltas
                </button>
                <button className="btn-primary page-btn" onClick={() => openRegistrar()}>
                  <Icon name="plus" /> Registrar item
                </button>
              </PageHeader>
              {lev && (
                <LevantamentoBar
                  lev={lev}
                  tipos={levStats.tipos}
                  unidades={levStats.unidades}
                  onRegistrar={() => openRegistrar()}
                  onAndamento={openAndamento}
                  onEncerrar={openEncerrar}
                  onFolha={() => doPrint('folha')}
                />
              )}
              {items.length > 0 && (
                <>
                  <EstoqueSummary items={items} lowCount={lowCount} lowOnly={lowOnly} onLow={() => setLowOnly((v) => !v)} />
                  <EstoqueToolbar
                    search={search}
                    onSearch={setSearch}
                    searchRef={searchRef}
                    category={category}
                    onCategory={setCategory}
                    categories={categories}
                    lowOnly={lowOnly}
                    onToggleLow={() => setLowOnly((v) => !v)}
                    lowCount={lowCount}
                    stateFilter={stateFilter}
                    onStateFilter={setStateFilter}
                    defectCount={defectCount}
                    discardCount={discardCount}
                    onClearFilters={() => {
                      setSearch('');
                      setCategory('Todas');
                      setLowOnly(false);
                      setStateFilter(null);
                    }}
                  />
                </>
              )}
              <EstoqueView
                rows={rows}
                totalItems={items.length}
                isMobile={isMobile}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={setSort}
                search={search}
                hasActiveFilters={category !== 'Todas' || lowOnly || stateFilter != null}
                onClearFilters={() => {
                  setSearch('');
                  setCategory('Todas');
                  setLowOnly(false);
                  setStateFilter(null);
                }}
                levOpen={!!lev}
                onNewItem={() => openRegistrar()}
                onStartLev={() => setIniciarOpen(true)}
                showLowBar={lowOnly && lowCount > 0}
                lowCount={lowCount}
                onPrint={() => doPrint('faltas')}
                defectCount={defectCount}
                discardCount={discardCount}
                stateFilter={stateFilter}
                onStateFilter={setStateFilter}
                onInc={(it) => adjust(it, 1)}
                onDec={(it) => adjust(it, -1)}
                onOpenPop={openPop}
                onOpenDrawer={openDrawer}
              />
            </>
          ) : (
            <>
              <PageHeader title="Relatórios" sub="Movimentações, levantamentos e planilhas">
                <a
                  className="btn-secondary btn-link page-btn hdr-btn"
                  href={downloads.estoquePlanilha}
                  download
                  title="Planilha .xlsx com a posição atual do estoque"
                >
                  <Icon name="download" />
                  <span className="only-desktop">Baixar planilha (.xlsx)</span>
                  <span className="only-mobile">Planilha .xlsx</span>
                </a>
                <button className="btn-primary page-btn" onClick={() => doPrint('faltas')}>
                  <Icon name="printer" />
                  <span>
                    Imprimir <span className="only-desktop">lista de </span>faltas
                  </span>
                </button>
              </PageHeader>
              <RelatoriosView
                items={items}
                movements={movements}
                period={reportPeriod}
                onPeriod={setReportPeriod}
                lev={lev}
                andamento={levAtual.andamento}
                levs={levs}
                onStartLev={() => setIniciarOpen(true)}
                onAndamento={openAndamento}
                onEncerrar={openEncerrar}
                onPrintFolha={() => doPrint('folha')}
                onResumo={setResumoLev}
                onShow={showFromReport}
              />
            </>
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

        {drawerItem && (
          <ItemDrawer
            key={`drawer-${drawerItem.id}`}
            item={drawerItem}
            history={drawerHistory}
            categories={categories}
            locations={locations}
            warnings={warnings.get(drawerItem.id) ?? []}
            onSave={saveDrawer}
            onAlterarSituacao={() => setEstadoId(drawerItem.id)}
            onRegistrar={() => openRegistrar(drawerItem.name, drawerItem.id)}
            onFoto={(file) => saveFoto(drawerItem.id, file)}
            onClose={() => setDrawerId(null)}
          />
        )}

        {registrar && (
          <RegistrarSheet
            items={items}
            categories={categories}
            locations={locations}
            lev={lev}
            initialName={registrar.initialName}
            initialItemId={registrar.initialItemId}
            initialLocation={lastLocation}
            onSubmit={submitRegistro}
            onFoto={saveFoto}
            onClose={() => setRegistrar(null)}
          />
        )}

        {estadoItem && (
          <EstadoSheet key={`estado-${estadoItem.id}`} item={estadoItem} onSave={saveEstado} onClose={() => setEstadoId(null)} />
        )}

        {iniciarOpen && (
          <IniciarLevantamento
            comSaldo={levStats.tipos}
            onStart={startLev}
            onClose={() => setIniciarOpen(false)}
          />
        )}

        {andamentoOpen && lev && (
          <AndamentoModal
            lev={lev}
            andamento={levAtual.andamento}
            items={items}
            onEncerrar={openEncerrar}
            onClose={() => setLevModal(null)}
            onAuthError={handleApiError}
          />
        )}

        {encerrarTarget && (
          <EncerrarLevantamento
            key={`encerrar-${encerrarTarget.id}`}
            lev={encerrarTarget}
            andamento={encerrarAndamento}
            items={items}
            stillOpen={lev?.id === encerrarTarget.id}
            onConfirm={encerrarLev}
            onClose={() => setLevModal(null)}
            onAuthError={handleApiError}
          />
        )}

        {resumoLev && <ResumoModal lev={resumoLev} onClose={() => setResumoLev(null)} />}

        {userModal === 'membros' && (
          <MembrosModal me={user} onClose={() => setUserModal(null)} onAuthError={handleApiError} />
        )}
        {userModal === 'senha' && (
          <TrocarSenhaModal
            onDone={() => {
              setUserModal(null);
              toast('Senha alterada', 2800);
            }}
            onClose={() => setUserModal(null)}
            onAuthError={handleApiError}
          />
        )}
        {userModal === 'setor' && (
          <NomeSetorModal
            orgName={orgName}
            onSaved={(v) => {
              setOrgName(v);
              setUserModal(null);
              toast(`Nome do setor: ${v}`, 2800);
            }}
            onClose={() => setUserModal(null)}
            onAuthError={handleApiError}
          />
        )}

        {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      </div>

      <PrintDoc mode={printMode} items={items} orgName={orgName} lev={lev} date={printDate} />
    </>
  );
}
