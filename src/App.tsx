import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, cursorDe, downloads, ouvirCarregando } from './api';
import type { EstadoPayload, ItemPatch, LinhaDevolucao, LoteAcao, NovoEmprestimo } from './api';
import type { Acao, BackupStatus, Emprestimo, Item, Kit, Lev, LevAtual, Movement, PerfilInfo, Pessoa, User } from './types';
import {
  categoryOptions,
  chaveDoBem,
  hasDefect,
  locationOptions,
  needsRepor,
  normalizeName,
  parsePatrimonios,
  respLabel,
  resumoKit,
  toDiscard,
  tomboWarnings,
  total,
} from './types';
import { triggerDownload } from './lev';
import { FotoError, prepararFoto } from './foto';
import { EstoqueToolbar, Header, PageHeader, type View } from './components/Header';
import { Icon } from './components/Icons';
import { EstoqueSkeleton, EstoqueSummary, EstoqueView, type GroupBy, type Layout, type SortKey, type StateFilter } from './components/EstoqueView';
import { BulkBar } from './components/BulkBar';
import { ScanSheet } from './components/ScanSheet';
import { EtiquetasPrint, EtiquetasSheet, type EtiquetasJob } from './components/Etiquetas';
import { EmprestimosView } from './components/Emprestimos';
import { PessoaSheet, RegrasEmprestimoSheet } from './components/Pessoas';
import { KitsSheet } from './components/Kits';
import {
  AdConfigSheet,
  DevolverSheet,
  EmprestimoDetalhe,
  NovoEmprestimoSheet,
  RenovarSheet,
  ResponsavelSheet,
  TermoPrint,
  TextoSheet,
} from './components/EmprestimoSheets';
import { resolverCodigo, vibrarLeitura } from './codigos';
import { Exit, useClosing } from './components/Motion';
import { Sheet } from './components/Sheet';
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
import { BackupSheet } from './components/BackupSheet';
import { PermContext, usePermDe } from './permissoes';
import { Balcao } from './components/Balcao';

const POLL_MS = 20_000;
/** movimentações do histórico do drawer por página */
const HIST_PAGE = 100;
const LS_LAST_LOCATION = 'estoque.ultimoLocal';
const LS_LAYOUT = 'estoque.visualizacao';
const LS_GROUP = 'estoque.agrupar';

type ToastAction = { label: string; run: () => void };
type ToastState = { msg: string; action?: ToastAction; key: number; ms: number };

function ToastView({ t }: { t: ToastState }) {
  const closing = useClosing();
  return (
    <div className={`toast${t.action ? ' has-action' : ''}${closing ? ' closing' : ''}`} role="status">
      <span className="toast-msg">{t.msg}</span>
      {t.action && (
        <button type="button" className="toast-action" onClick={t.action.run}>
          {t.action.label}
        </button>
      )}
      {/* quanto tempo ainda dá para desfazer */}
      {t.action && <span className="toast-bar" style={{ animationDuration: `${t.ms}ms` }} aria-hidden="true" />}
    </div>
  );
}

/** Barrinha no topo enquanto o servidor responde (só aparece se demorar mais que 250 ms). */
function BarraCarregando() {
  const [vis, setVis] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = ouvirCarregando((n) => {
      clearTimeout(t);
      if (n > 0) t = setTimeout(() => setVis(true), 250);
      else setVis(false);
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, []);
  return <div className={`barra-carregando${vis ? ' on' : ''}`} aria-hidden="true" />;
}

const ATALHOS: [string, string][] = [
  ['/', 'Buscar'],
  ['Alt + 1', 'Estoque'],
  ['Alt + 2', 'Empréstimos'],
  ['Alt + 3', 'Relatórios'],
  ['Alt + N', 'Registrar item / Novo empréstimo'],
  ['Ctrl + B', 'Recolher ou abrir o menu'],
  ['Esc', 'Fechar o painel de cima'],
  ['?', 'Ver estes atalhos'],
];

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
type UserModal = 'membros' | 'senha' | 'setor' | 'backup';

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
  /** perfis com a explicação curta (vêm do servidor com o usuário) */
  const [perfis, setPerfis] = useState<PerfilInfo[]>([]);
  /** o que o perfil pode (o servidor decide; aqui só esconde/desabilita e explica) */
  const perm = usePermDe(user, perfis);
  const permRef = useRef(perm);
  permRef.current = perm;
  /**
   * Os efeitos de carga dependem de quem está logado, não do objeto (que muda se o perfil mudar). O balcão
   * (autoatendimento) não carrega nada daqui: a tela dele (Balcao) lê só itens e kits.
   */
  const userId = user && user.role !== 'balcao' ? user.id : null;
  const [hasUsers, setHasUsers] = useState(false);
  const [precisaCodigo, setPrecisaCodigo] = useState(false);

  const [items, setItems] = useState<Item[]>([]);
  /**
   * Histórico do item aberto no drawer: só dele, em páginas (o app não baixa o histórico inteiro).
   * mais = há movimentações mais antigas no servidor.
   */
  const [hist, setHist] = useState<{ itemId: number; moves: Movement[]; mais: boolean; carregando: boolean } | null>(null);
  /** locais já usados em registros (GET /locais), para as sugestões do campo Local */
  const [locaisExtra, setLocaisExtra] = useState<string[]>([]);
  /** muda a cada mutação ou foco: Relatórios recarrega os números e a lista do período */
  const [movVer, setMovVer] = useState(0);
  /** situação do backup (menu do usuário → Backup); aviso aparece no menu */
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [levAtual, setLevAtual] = useState<LevAtual>({ levantamento: null, andamento: null });
  const [levs, setLevs] = useState<Lev[]>([]);
  const [orgName, setOrgName] = useState('');

  const [view, setView] = useState<View>('estoque');
  const [atalhos, setAtalhos] = useState(false);
  const atalhoRef = useRef<{ ir: (v: View) => void; novo: () => void }>({ ir: () => {}, novo: () => {} });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Todas');
  const [lowOnly, setLowOnly] = useState(false);
  const [stateFilter, setStateFilter] = useState<StateFilter>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [layout, setLayoutState] = useState<Layout>(() => (readLS(LS_LAYOUT) === 'grade' ? 'grade' : 'lista'));
  const [groupBy, setGroupByState] = useState<GroupBy>(() => {
    const v = readLS(LS_GROUP);
    return v === 'local' || v === 'categoria' ? v : 'nenhum';
  });
  const [selecting, setSelectingState] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [flash, setFlash] = useState<Map<number, number>>(() => new Map());
  const [scanOpen, setScanOpen] = useState(false);
  /** a primeira carga de itens já chegou (antes disso: esqueleto da lista) */
  const [loaded, setLoaded] = useState(false);
  // empréstimos
  const [emprestimos, setEmprestimos] = useState<Emprestimo[]>([]);
  const [empLoaded, setEmpLoaded] = useState(false);
  const [empOpen, setEmpOpen] = useState<Emprestimo | null>(null);
  /** itemId: emprestar a partir do item; pessoa/linhas: "Novo empréstimo para esta pessoa" / "Repetir último" */
  const [novoEmp, setNovoEmp] = useState<{
    itemId?: number;
    /** tombo lido que abriu o item (vem marcado) */
    tombo?: string;
    pessoa?: Partial<Pessoa>;
    linhas?: { itemId: number; qtd: number }[];
    /** kit (etiqueta KIT-n, QR ou "Emprestar" na tela de kits): já entra na lista */
    kitId?: number;
  } | null>(null);
  /** kits de empréstimo (atalhos do Novo empréstimo; vêm com a recarga leve) */
  const [kits, setKits] = useState<Kit[]>([]);
  /** tela de kits aberta; deNovo = por cima do Novo empréstimo (sem "Emprestar") */
  const [kitsOpen, setKitsOpen] = useState<{ deNovo: boolean } | null>(null);
  /** Etiquetas abertas pela tela de kits: começa na aba Kits com estes marcados */
  const [etqKits, setEtqKits] = useState<number[] | undefined>(undefined);
  /** histórico da pessoa aberto (PessoaSheet) */
  const [pessoaAberta, setPessoaAberta] = useState<number | null>(null);
  /** sobe a cada mudança em empréstimo: o Novo empréstimo e o histórico da pessoa releem as pendências */
  const [empVer, setEmpVer] = useState(0);
  const [regrasOpen, setRegrasOpen] = useState(false);
  const [devolverEmp, setDevolverEmp] = useState<Emprestimo | null>(null);
  /** devolução aberta pelo leitor: a linha (e o tombo) lidos já vêm marcados como bons */
  const [devolverIni, setDevolverIni] = useState<{ linhaId: number; tombo?: string } | null>(null);
  /** filtro pedido à lista de Empréstimos pelo leitor (n muda a cada pedido; focar: o campo volta a ter o foco) */
  const [empFiltro, setEmpFiltro] = useState<{ texto: string; n: number; focar?: boolean }>({ texto: '', n: 0 });
  const [renovarEmp, setRenovarEmp] = useState<Emprestimo | null>(null);
  const [respEmp, setRespEmp] = useState<Emprestimo | null>(null);
  const [textoEmp, setTextoEmp] = useState<{ kind: 'nota' | 'cancelar'; emp: Emprestimo } | null>(null);
  const [adOpen, setAdOpen] = useState(false);
  const [termoEmp, setTermoEmp] = useState<Emprestimo | null>(null);
  /** painel de etiquetas: itens pré-escolhidos ([] = lista atual) */
  const [etqOpen, setEtqOpen] = useState<Item[] | null>(null);
  const [etqJob, setEtqJob] = useState<EtiquetasJob | null>(null);
  const [reportPeriod, setReportPeriod] = useState(30);

  const [pop, setPop] = useState<PopState | null>(null);
  const [registrar, setRegistrar] = useState<{ initialName?: string; initialItemId?: number } | null>(null);
  const [estadoId, setEstadoId] = useState<number | null>(null);
  const [iniciarOpen, setIniciarOpen] = useState(false);
  const [levModal, setLevModal] = useState<LevModal | null>(null);
  const [resumoLev, setResumoLev] = useState<Lev | null>(null);
  const [userModal, setUserModal] = useState<UserModal | null>(null);
  const [drawerId, setDrawerId] = useState<number | null>(null);
  /** campos com alteração não salva no drawer (rótulos), para confirmar antes de fechar/trocar */
  const drawerDirty = useRef<string[]>([]);
  const drawerIdRef = useRef<number | null>(null);
  drawerIdRef.current = drawerId;
  const [toastMsg, setToastMsg] = useState<ToastState | null>(null);
  const [lastLocation, setLastLocation] = useState(() => readLS(LS_LAST_LOCATION));

  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef(new Map<number, number>()); // ajustes em voo por item
  const freshest = useRef(new Map<number, Item>()); // snapshot mais novo do servidor por item
  const histRef = useRef(hist);
  histRef.current = hist;
  const histSeq = useRef(0); // descarta respostas velhas do histórico do drawer
  // Muda a cada mutação própria (início e fim): uma recarga que começou antes é descartada,
  // para uma resposta velha não sobrescrever o que acabou de ser gravado.
  const epoch = useRef(0);
  const [printDate, setPrintDate] = useState(() => new Date());
  const [printMode, setPrintMode] = useState<PrintMode>('faltas');

  const isMobile = useIsMobile();
  const lev: Lev | null = levAtual.levantamento;

  /** Aviso rápido embaixo. Com `action` (ex.: Desfazer), fica mais tempo e ganha um botão. */
  const toast = useCallback((msg: string, ms = 2400, action?: ToastAction) => {
    clearTimeout(toastTimer.current);
    const dura = action ? Math.max(ms, 6000) : ms;
    setToastMsg({ msg, action, key: Date.now(), ms: dura });
    toastTimer.current = setTimeout(() => setToastMsg(null), dura);
  }, []);

  /** Pode fechar (ou trocar) o drawer? Com alteração não salva, pergunta antes de descartar. */
  const podeFecharDrawer = useCallback(() => {
    const campos = drawerDirty.current;
    if (drawerIdRef.current == null || campos.length === 0) return true;
    if (!window.confirm(`Descartar alterações em ${campos.join(', ')}?`)) return false;
    drawerDirty.current = [];
    return true;
  }, []);
  const closeDrawer = useCallback(() => {
    if (podeFecharDrawer()) setDrawerId(null);
  }, [podeFecharDrawer]);

  const setLayout = useCallback((l: Layout) => {
    setLayoutState(l);
    writeLS(LS_LAYOUT, l);
  }, []);
  const setGroupBy = useCallback((g: GroupBy) => {
    setGroupByState(g);
    writeLS(LS_GROUP, g);
  }, []);
  const setSelecting = useCallback((on: boolean) => {
    setSelectingState(on);
    if (!on) setSelected(new Set());
  }, []);
  const toggleSelect = useCallback((id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const selectMany = useCallback((ids: number[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  /**
   * Relê o usuário (perfil e permissões): o administrador pode ter mudado o perfil desta pessoa.
   * Só troca o objeto se algo mudou (evita recarregar a tela à toa).
   */
  const userIdRef = useRef(user?.id ?? null);
  userIdRef.current = user?.id ?? null;
  const refreshMe = useCallback(async () => {
    const r = await api.me();
    if (r.perfis) setPerfis((prev) => (JSON.stringify(prev) === JSON.stringify(r.perfis) ? prev : r.perfis));
    if (!r.user) {
      // sessão encerrada por fora (acesso desativado, senha redefinida, expirou)
      if (userIdRef.current != null) {
        setUser(null);
        toast('Sua sessão foi encerrada — entre novamente', 4000);
      }
      return;
    }
    const u = r.user;
    setUser((prev) => (prev && JSON.stringify(prev) === JSON.stringify(u) ? prev : u));
  }, [toast]);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        toast('Sessão expirada — entre novamente');
        return;
      }
      // perfil mudou enquanto a tela estava aberta: atualiza o que aparece
      if (err instanceof ApiError && err.status === 403 && err.code === 'sem_permissao') refreshMe().catch(() => {});
      toast(err instanceof Error ? err.message : 'Erro inesperado', 4000);
    },
    [toast, refreshMe]
  );

  /** Guarda de botão: sem permissão, explica em vez de agir (o servidor recusaria do mesmo jeito). */
  const permite = useCallback(
    (acao: Acao) => {
      if (permRef.current.pode(acao)) return true;
      toast(permRef.current.motivo(acao), 4000);
      return false;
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
    const [its, atual, emps, ks] = await Promise.all([api.items(), api.levAtual(), api.emprestimos(), api.kits()]);
    if (e !== epoch.current || hasPending()) return;
    freshest.current.clear();
    setItems(its);
    setLevAtual(atual);
    setEmprestimos(emps);
    setKits(ks);
    setEmpLoaded(true);
    setLoaded(true);
  }, []);

  /**
   * (Re)carrega o histórico do item do drawer. mais=true: acrescenta a página seguinte (mais antiga).
   * Numa recarga, traz de novo pelo menos o tanto que já aparecia.
   */
  const carregarHistorico = useCallback(async (itemId: number, mais = false) => {
    const seq = ++histSeq.current;
    const atual = histRef.current?.itemId === itemId ? histRef.current : null;
    const ultimo = atual?.moves[atual.moves.length - 1];
    if (mais && !ultimo) return;
    const limit = mais ? HIST_PAGE : Math.min(5000, Math.max(HIST_PAGE, atual?.moves.length ?? 0));
    setHist(atual ? { ...atual, carregando: true } : { itemId, moves: [], mais: false, carregando: true });
    try {
      const moves = await api.movements(mais && ultimo ? { itemId, antes: cursorDe(ultimo), limit } : { itemId, limit });
      if (seq !== histSeq.current) return;
      setHist((cur) => {
        const base = mais && cur?.itemId === itemId ? cur.moves : [];
        const ids = new Set(base.map((m) => m.id));
        return { itemId, moves: [...base, ...moves.filter((m) => !ids.has(m.id))], mais: moves.length === limit, carregando: false };
      });
    } catch (err) {
      if (seq === histSeq.current) setHist((cur) => (cur && cur.itemId === itemId ? { ...cur, carregando: false } : cur));
      throw err;
    }
  }, []);

  /**
   * Depois de uma mutação que devolve a movimentação gravada: entra no histórico do drawer (se for do
   * item aberto) sem recarregar nada; Relatórios recarrega os números.
   */
  const addMove = useCallback(
    (m: Movement | null | undefined) => {
      setMovVer((v) => v + 1);
      if (!m) return;
      const loc = m.location?.trim();
      if (loc) setLocaisExtra((prev) => (prev.includes(loc) ? prev : [...prev, loc]));
      const h = histRef.current;
      if (!h || h.itemId !== m.itemId) return;
      if (h.carregando) {
        // a primeira página ainda vem: pede de novo (já com esta movimentação)
        carregarHistorico(m.itemId).catch(quietError);
        return;
      }
      histSeq.current += 1; // uma recarga em voo (de antes desta mutação) não apaga a movimentação nova
      setHist((cur) =>
        cur && cur.itemId === m.itemId ? { ...cur, moves: [m, ...cur.moves.filter((x) => x.id !== m.id)] } : cur
      );
    },
    [carregarHistorico, quietError]
  );

  /** Mutação sem a movimentação na resposta (edição, lote, desfazer, empréstimo…): recarrega só o necessário. */
  const refreshMoves = useCallback(() => {
    setMovVer((v) => v + 1);
    const id = drawerIdRef.current;
    if (id != null) carregarHistorico(id).catch(quietError);
  }, [carregarHistorico, quietError]);

  const reloadLocais = useCallback(() => api.locais().then(setLocaisExtra), []);
  // a situação do backup só interessa (e só é liberada) a quem pode fazer backup
  const reloadBackup = useCallback(
    () => (permRef.current.pode('backup.ver') ? api.backupStatus().then(setBackup) : Promise.resolve(setBackup(null))),
    []
  );

  /** Recarga completa (ao entrar e ao focar a janela). */
  const reload = useCallback(() => {
    refreshMoves();
    reloadLocais().catch(quietError);
    reloadBackup().catch(quietError);
    return reloadLight();
  }, [reloadLight, refreshMoves, reloadLocais, reloadBackup, quietError]);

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
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();
  /** destaque rápido no item que acabou de mudar por ação própria */
  const flashItem = useCallback((id: number) => {
    setFlash((m) => new Map(m).set(id, Date.now()));
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(new Map()), 1400);
  }, []);

  const upsertItem = useCallback((item: Item) => {
    flashItem(item.id);
    const known = freshest.current.get(item.id);
    if (!known || item.updatedAt >= known.updatedAt) freshest.current.set(item.id, item);
    setItems((prev) =>
      prev.some((i) => i.id === item.id) ? prev.map((i) => (i.id === item.id ? item : i)) : [item, ...prev]
    );
  }, [flashItem]);

  /** último +/− em voo por item: o Desfazer espera ele chegar ao servidor antes de desfazer */
  const adjustChain = useRef(new Map<number, Promise<unknown>>());

  /** Desfaz a última mudança do item (ver POST /items/:id/desfazer). */
  const undoLast = useCallback(
    async (itemIds: number[]) => {
      setToastMsg(null);
      let removed = 0;
      let undone = 0;
      try {
        for (const id of itemIds) {
          await adjustChain.current.get(id);
          const r = await run(() => api.desfazer(id));
          if (r.deletedId != null) {
            const del = r.deletedId;
            freshest.current.delete(del);
            setItems((prev) => prev.filter((i) => i.id !== del));
            setDrawerId((d) => (d === del ? null : d));
            removed += 1;
          } else if (r.item) {
            upsertItem(r.item);
            undone += 1;
          }
        }
        toast(removed && !undone ? 'Desfeito · item removido' : `Desfeito${itemIds.length > 1 ? ` (${undone + removed} itens)` : ''}`);
      } catch (err) {
        handleApiError(err);
      } finally {
        refreshMoves();
      }
    },
    [run, upsertItem, toast, handleApiError, refreshMoves]
  );
  const undoAction = useCallback(
    (ids: number[]): ToastAction => ({ label: 'Desfazer', run: () => undoLast(ids) }),
    [undoLast]
  );

  // Histórico do drawer: carrega ao abrir (ou trocar de item) e some ao fechar
  useEffect(() => {
    if (drawerId == null) {
      histSeq.current += 1;
      setHist(null);
    } else if (histRef.current?.itemId !== drawerId) {
      carregarHistorico(drawerId).catch(quietError);
    }
  }, [drawerId, carregarHistorico, quietError]);

  // Sessão inicial
  useEffect(() => {
    api
      .me()
      .then(({ user, hasUsers, precisaCodigo, perfis }) => {
        setUser(user);
        setPerfis(perfis ?? []);
        setHasUsers(hasUsers);
        setPrecisaCodigo(!!precisaCodigo);
      })
      .finally(() => setBoot(false));
  }, []);

  // Dados quando logado + recarga completa ao focar a janela (uso compartilhado)
  useEffect(() => {
    if (userId == null) return;
    reload().catch(handleApiError);
    reloadSettings().catch(quietError);
    const onFocus = () => {
      refreshMe().catch(quietError);
      reload().catch(quietError);
      reloadLevs().catch(quietError);
      reloadSettings().catch(quietError);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [userId, reload, reloadLevs, reloadSettings, refreshMe, handleApiError, quietError]);

  // perfil mudou (ex.: virou técnico): a situação do backup aparece ou some
  const podeVerBackup = perm.pode('backup.ver');
  useEffect(() => {
    if (userId != null) reloadBackup().catch(quietError);
  }, [userId, podeVerBackup, reloadBackup, quietError]);

  // Lista de levantamentos (Relatórios): ao entrar e sempre que o levantamento aberto muda — também
  // quando outro aparelho inicia ou encerra (a recarga de 20 s traz /levantamentos/atual)
  const openLevId = lev?.id ?? null;
  useEffect(() => {
    if (userId == null) return;
    reloadLevs().catch(quietError);
  }, [userId, openLevId, reloadLevs, quietError]);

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
    if (userId == null) return;
    const tick = () => {
      if (document.visibilityState === 'visible') reloadLight().catch(quietError);
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [userId, reloadLight, quietError]);

  // Atalhos: "/" foca a busca, Esc fecha o overlay de cima
  const closeTop = useRef<() => void>(() => {});
  /** "fechar" do Novo empréstimo aberto (pergunta antes de descartar o que foi preenchido) */
  const novoEmpFechar = useRef<(() => void) | null>(null);
  closeTop.current = () => {
    if (pop) setPop(null);
    else if (estadoId != null) setEstadoId(null);
    else if (iniciarOpen) setIniciarOpen(false);
    else if (levModal) setLevModal(null);
    else if (resumoLev) setResumoLev(null);
    else if (userModal) setUserModal(null);
    else if (registrar) setRegistrar(null);
    else if (novoEmp) (novoEmpFechar.current ?? (() => setNovoEmp(null)))();
    else if (drawerId != null) closeDrawer();
    else if (selecting) setSelecting(false);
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
      if (typing || e.ctrlKey || e.metaKey) return;
      if (e.key === '?' && !document.querySelector('.sheet-backdrop')) {
        e.preventDefault();
        setAtalhos(true);
      }
      if (e.altKey && !e.shiftKey) {
        // e.code: Alt+1 no teclado ABNT também chega como Digit1
        const alvo = ({ Digit1: 'estoque', Digit2: 'emprestimos', Digit3: 'relatorios' } as Record<string, View>)[e.code];
        if (alvo && !document.querySelector('.sheet-backdrop')) {
          e.preventDefault();
          atalhoRef.current.ir(alvo);
        } else if (e.code === 'KeyN' && !document.querySelector('.sheet-backdrop')) {
          e.preventDefault();
          atalhoRef.current.novo();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- mutações ----

  const adjust = useCallback(
    (item: Item, delta: number, note = '') => {
      if (!permite('estoque.ajustar')) return;
      const next = Math.max(0, item.qty + delta);
      const real = next - item.qty;
      if (real === 0) {
        toast(`${item.name}: já está em 0`);
        return;
      }
      // Otimista: atualiza na hora (feedback imediato do briefing)
      flashItem(item.id);
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, qty: next, updatedAt: Date.now() } : it)));
      toast(`${item.name}: ${real > 0 ? '+' : ''}${real} → ${next} ${item.unit}`, 2400, undoAction([item.id]));

      epoch.current += 1;
      pending.current.set(item.id, (pending.current.get(item.id) ?? 0) + 1);
      const req = api.adjust(item.id, delta, note);
      adjustChain.current.set(item.id, req.catch(() => {}));
      req
        .then(({ item: serverItem, movement }) => {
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
          // a movimentação gravada (com o id real: o Desfazer e o histórico batem com o servidor)
          if (movement) addMove(movement);
        })
        .catch((err) => {
          epoch.current += 1;
          pending.current.set(item.id, (pending.current.get(item.id) ?? 1) - 1);
          handleApiError(err);
          reload().catch(() => {});
        });
    },
    [toast, handleApiError, reload, undoAction, flashItem, addMove, permite]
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
          addMove(movement);
          rememberLocation(req.data.location);
          toast(registroToast(item, req.data, movement.location || req.data.location, false), 3200, undoAction([item.id]));
          return { ok: true, item };
        }
        const item = await run(() => api.createItem(req.data));
        upsertItem(item);
        rememberLocation(req.data.location);
        const d = { uso: req.data.qty, defeito: req.data.qtyDefeito, descarte: req.data.qtyDescarte };
        toast(registroToast(item, d, req.data.location, true), 3200, undoAction([item.id]));
        refreshMoves();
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
    [run, upsertItem, rememberLocation, toast, addMove, refreshMoves, handleApiError, undoAction]
  );

  /** Envia (file) ou remove (null) a foto do item. Mini primeiro; a grande publica a foto. */
  const saveFoto = useCallback(
    async (itemId: number, file: File | null): Promise<boolean> => {
      try {
        if (!file) {
          const { item, movement } = await run(() => api.deleteFoto(itemId));
          upsertItem(item);
          addMove(movement);
          toast('Foto removida');
          return true;
        }
        const { grande, mini } = await prepararFoto(file);
        const { item, movement } = await run(async () => {
          await api.uploadFoto(itemId, mini, 'mini');
          return api.uploadFoto(itemId, grande, 'grande');
        });
        upsertItem(item);
        addMove(movement);
        toast(`Foto salva · ${item.name}`);
        return true;
      } catch (err) {
        if (err instanceof FotoError) toast(err.message, 4000);
        else handleApiError(err);
        return false;
      }
    },
    [run, upsertItem, toast, handleApiError, addMove]
  );

  const saveDrawer = useCallback(
    async (patch: ItemPatch): Promise<DrawerSaveResult> => {
      if (drawerId == null) return { ok: false };
      try {
        const item = await run(() => api.updateItem(drawerId, patch));
        upsertItem(item);
        toast('Alterações salvas');
        refreshMoves(); // traz o movimento 'edicao' (o PATCH devolve só o item)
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
          refreshMoves();
          const campos = Array.isArray(err.data.campos) ? (err.data.campos as string[]) : [];
          return { ok: false, conflict: { item: current, campos } };
        }
        handleApiError(err);
        return { ok: false };
      }
    },
    [drawerId, run, upsertItem, toast, refreshMoves, handleApiError]
  );

  // ---- empréstimos ----

  /** Depois de mexer num empréstimo: lista, itens (quantidades) e o detalhe aberto. */
  const aposEmprestimo = useCallback(
    (emp: Emprestimo) => {
      setEmprestimos((prev) => (prev.some((x) => x.id === emp.id) ? prev.map((x) => (x.id === emp.id ? emp : x)) : [emp, ...prev]));
      setEmpOpen((cur) => (cur && cur.id === emp.id ? emp : cur));
      setEmpVer((v) => v + 1);
      epoch.current += 1;
      reloadLight().catch(quietError);
      refreshMoves();
    },
    [reloadLight, refreshMoves, quietError]
  );

  const criarEmprestimo = useCallback(
    async (data: NovoEmprestimo): Promise<boolean> => {
      try {
        const emp = await run(() => api.criarEmprestimo(data));
        aposEmprestimo(emp);
        setNovoEmp(null);
        setEmpOpen(emp);
        toast(`Empréstimo #${emp.id} · ${emp.pessoa.nome}`, 6000, {
          label: 'Desfazer',
          run: () => {
            setToastMsg(null);
            api
              .cancelarEmprestimo(emp.id, 'Desfeito logo após o registro')
              .then((e2) => {
                aposEmprestimo(e2);
                setEmpOpen((cur) => (cur && cur.id === e2.id ? null : cur));
                toast('Empréstimo desfeito · itens de volta ao estoque');
              })
              .catch(handleApiError);
          },
        });
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'sem_saldo' && err.data?.item) upsertItem(err.data.item as Item);
        // pendência (atraso) e motivo da liberação: o próprio sheet mostra e pede a confirmação
        if (err instanceof ApiError && ['pessoa_com_pendencia', 'pendencia_bloqueada', 'justificativa_obrigatoria'].includes(err.code ?? '')) throw err;
        // tombo que outra pessoa acabou de emprestar (ou que não existe / a mais): o sheet mostra qual, e a
        // lista é relida para o chip aparecer como "com fulano"
        if (err instanceof ApiError && ['tombo_emprestado', 'tombo_inexistente', 'tombo_perdido', 'tombos_demais', 'tombo_repetido'].includes(err.code ?? '')) {
          if (['tombo_emprestado', 'tombo_inexistente', 'tombo_perdido'].includes(err.code ?? '')) reloadLight().catch(quietError);
          throw err;
        }
        handleApiError(err);
        return false;
      }
    },
    [run, aposEmprestimo, toast, handleApiError, upsertItem, reloadLight, quietError]
  );

  /** Abre o detalhe do empréstimo (da lista na hora; o histórico de eventos chega em seguida). */
  const abrirEmprestimo = useCallback(
    (id: number) => {
      const e = emprestimos.find((x) => x.id === id);
      if (e) setEmpOpen(e);
      api
        .emprestimo(id)
        .then((d) => setEmpOpen((cur) => (!cur || cur.id === id ? d : cur)))
        .catch(handleApiError);
    },
    [emprestimos, handleApiError]
  );

  const devolverEmprestimo = useCallback(
    async (linhas: LinhaDevolucao[], obs: string): Promise<boolean> => {
      if (!devolverEmp) return false;
      try {
        const emp = await run(() => api.devolver(devolverEmp.id, linhas, obs));
        aposEmprestimo(emp);
        setDevolverEmp(null);
        if (devolverIni && viewRef.current === 'emprestimos') setEmpFiltro((f) => ({ texto: '', n: f.n + 1, focar: true }));
        toast(emp.ativo ? `Devolução parcial · ${emp.pendente} ainda com ${emp.pessoa.nome}` : `Devolvido · ${emp.pessoa.nome}`, 3600);
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [devolverEmp, devolverIni, run, aposEmprestimo, toast, handleApiError]
  );

  const renovarEmprestimo = useCallback(
    async (prazo: number): Promise<boolean> => {
      if (!renovarEmp) return false;
      try {
        const emp = await run(() => api.renovar(renovarEmp.id, prazo));
        aposEmprestimo(emp);
        setRenovarEmp(null);
        toast(`Prazo renovado até ${new Date(emp.prazo).toLocaleDateString('pt-BR')}`, 3200);
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [renovarEmp, run, aposEmprestimo, toast, handleApiError]
  );

  const salvarResponsavel = useCallback(
    async (r: Partial<Pessoa> | null): Promise<boolean> => {
      if (!respEmp) return false;
      try {
        const emp = await run(() => api.definirResponsavel(respEmp.id, r));
        aposEmprestimo(emp);
        setRespEmp(null);
        toast(emp.responsavel ? `Responsável: ${emp.responsavel.nome}` : 'Responsável removido', 3200);
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [respEmp, run, aposEmprestimo, toast, handleApiError]
  );

  const textoEmprestimo = useCallback(
    async (texto: string): Promise<boolean> => {
      if (!textoEmp) return false;
      try {
        const emp =
          textoEmp.kind === 'nota'
            ? await api.eventoEmprestimo(textoEmp.emp.id, 'nota', texto)
            : await run(() => api.cancelarEmprestimo(textoEmp.emp.id, texto));
        aposEmprestimo(emp);
        setTextoEmp(null);
        toast(textoEmp.kind === 'nota' ? 'Anotação registrada' : 'Empréstimo cancelado · itens de volta ao estoque', 3200);
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [textoEmp, run, aposEmprestimo, toast, handleApiError]
  );

  /** E-mail de cobrança (abre o programa de e-mail) e registra a cobrança no histórico. */
  const cobrar = useCallback(
    (lista: Emprestimo[]) => {
      if (!permite('emprestimo.anotar')) return;
      // estudante sem e-mail mas com professor(a) responsável: a cobrança vai para o(a) professor(a)
      const comEmail = lista.filter((e) => e.pessoa.email || e.responsavel?.email);
      const cc = (e: Emprestimo) => (e.responsavel?.email && e.pessoa.email ? e.responsavel.email : '');
      const para = (e: Emprestimo) => e.pessoa.email || e.responsavel?.email || '';
      if (!comEmail.length) {
        toast('Ninguém da lista tem e-mail cadastrado', 3200);
        return;
      }
      const org = orgName || 'Setor de TI';
      // só os tombos que ainda estão com a pessoa (os que já voltaram não são cobrados)
      const itens = (e: Emprestimo) =>
        e.itens
          .filter((l) => l.pendente > 0)
          .map((l) => `- ${l.pendente} ${l.unidade} ${l.item}${l.tombosFora.length ? ` (${l.tombosFora.length === 1 ? 'tombo' : 'tombos'} ${l.tombosFora.join(', ')})` : ''}`)
          .join('\n');
      let href: string;
      if (comEmail.length === 1) {
        const e = comEmail[0];
        const prazo = new Date(e.prazo).toLocaleDateString('pt-BR');
        // estudante sem e-mail: a mensagem vai para o(a) professor(a) responsável e fala do(a) estudante
        const aoProfessor = !e.pessoa.email && !!e.responsavel?.email;
        const resp = e.responsavel && !aoProfessor ? `\n\n${respLabel(e.responsavel)}: ${e.responsavel.nome}` : '';
        const quem = aoProfessor ? `do(a) estudante ${e.pessoa.nome}${e.pessoa.setor ? ` (${e.pessoa.setor})` : ''} ` : '';
        const corpo =
          `Olá, ${(aoProfessor ? e.responsavel!.nome : e.pessoa.nome).split(' ')[0]}!\n\n` +
          (e.estado === 'atrasado'
            ? `O prazo de devolução do empréstimo nº ${e.id} ${quem}venceu em ${prazo}. Por favor, ${aoProfessor ? 'peça a devolução' : 'devolva'} ao ${org} o quanto antes:\n\n`
            : `Lembrete: o empréstimo nº ${e.id} ${quem}deve ser devolvido ao ${org} até ${prazo}:\n\n`) +
          `${itens(e)}${resp}\n\nSe já devolveu, desconsidere esta mensagem.\n\n${org}`;
        href =
          `mailto:${encodeURIComponent(para(e))}?` +
          (cc(e) ? `cc=${encodeURIComponent(cc(e))}&` : '') +
          `subject=${encodeURIComponent(`Devolução de equipamento — empréstimo nº ${e.id}`)}&body=${encodeURIComponent(corpo)}`;
      } else {
        const corpo =
          `Olá!\n\nConsta em nosso controle um empréstimo de equipamento do ${org} com o prazo de devolução vencido em seu nome. ` +
          `Por favor, procure o ${org} para devolver ou renovar o empréstimo.\n\nSe já devolveu, desconsidere esta mensagem.\n\n${org}`;
        const todos = [...new Set(comEmail.flatMap((e) => [para(e), cc(e)]).filter(Boolean))];
        href = `mailto:?bcc=${encodeURIComponent(todos.join(','))}&subject=${encodeURIComponent('Equipamento emprestado com prazo vencido')}&body=${encodeURIComponent(corpo)}`;
      }
      window.location.href = href;
      Promise.all(
        comEmail.map((e) =>
          api.eventoEmprestimo(e.id, 'cobranca', `E-mail para ${para(e)}${cc(e) ? ` (cópia: ${cc(e)})` : ''}`)
        )
      )
        .then((emps) => emps.forEach(aposEmprestimo))
        .catch(quietError);
      toast(comEmail.length === 1 ? `E-mail para ${para(comEmail[0])}${cc(comEmail[0]) ? ' (cópia ao professor)' : ''}` : `E-mail para ${comEmail.length} pessoas (em cópia oculta)`, 3600);
    },
    [orgName, toast, aposEmprestimo, quietError, permite]
  );

  const imprimirTermo = useCallback((emp: Emprestimo) => {
    setTermoEmp(emp);
    setEmpOpen(null);
    setTimeout(() => window.print(), 150);
  }, []);
  useEffect(() => {
    const onAfter = () => setTermoEmp(null);
    window.addEventListener('afterprint', onAfter);
    return () => window.removeEventListener('afterprint', onAfter);
  }, []);

  const applyLote = useCallback(
    async (acao: LoteAcao, valor: string | boolean): Promise<boolean> => {
      const ids = [...selected];
      if (!ids.length) return false;
      try {
        const r = await run(() => api.lote(ids, acao, valor));
        r.items.forEach(upsertItem);
        setSelecting(false);
        toast(
          r.alterados === 0
            ? 'Nada mudou nos itens selecionados'
            : `${r.alterados} ${r.alterados === 1 ? 'item alterado' : 'itens alterados'}`,
          3600,
          r.alterados ? undoAction(r.items.map((i) => i.id)) : undefined
        );
        refreshMoves();
        return true;
      } catch (err) {
        handleApiError(err);
        return false;
      }
    },
    [selected, run, upsertItem, setSelecting, toast, undoAction, refreshMoves, handleApiError]
  );

  const saveEstado = useCallback(
    async (data: EstadoPayload): Promise<EstadoResult> => {
      if (estadoId == null) return { ok: false };
      try {
        const { item, movement } = await run(() => api.estado(estadoId, data));
        upsertItem(item);
        addMove(movement);
        toast(
          movement
            ? `${item.name}: ${item.qty} bons · ${item.qtyDefeito} defeito · ${item.qtyDescarte} descarte`
            : `${item.name}: nada mudou`,
          3200,
          movement ? undoAction([item.id]) : undefined
        );
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError && err.code === 'alterado' && err.data?.item) {
          const current = err.data.item as Item;
          upsertItem(current);
          refreshMoves();
          return { ok: false, conflict: current };
        }
        handleApiError(err);
        return { ok: false };
      }
    },
    [estadoId, run, upsertItem, toast, handleApiError, addMove, refreshMoves, undoAction]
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
    if (!lev || !permite('levantamento.gerenciar')) return;
    setLevModal({ kind: 'encerrar', lev });
    reloadLight().catch(quietError);
  }, [lev, reloadLight, quietError, permite]);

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
  const openRegistrar = useCallback(
    (initialName?: string, initialItemId?: number) => {
      if (!permite('estoque.registrar')) return;
      setPop(null);
      setRegistrar({ initialName, initialItemId });
    },
    [permite]
  );
  /** item aberto pela leitura de um tombo: o "Emprestar" do detalhe já vem com aquele tombo marcado */
  const tomboLido = useRef<{ itemId: number; tombo: string } | null>(null);
  const openNovoEmp = useCallback(
    (itemId?: number) => {
      if (!permite('emprestimo.criar')) return;
      const tombo = itemId != null && tomboLido.current?.itemId === itemId ? tomboLido.current.tombo : undefined;
      setNovoEmp(itemId != null ? { itemId, tombo } : {});
    },
    [permite]
  );
  /** Novo empréstimo já com o kit (etiqueta KIT-n, QR ou "Emprestar" na tela de kits). Se já está aberto, fica como está. */
  const emprestarKit = useCallback(
    (kit: Kit) => {
      if (!permite('emprestimo.criar')) return;
      setKitsOpen(null);
      setNovoEmp((cur) => cur ?? { kitId: kit.id });
    },
    [permite]
  );
  /** Mudança de kit feita aqui: atualiza a lista na hora (e uma recarga velha em voo não a desfaz). */
  const kitSalvo = useCallback((k: Kit) => {
    epoch.current += 1;
    setKits((prev) => [...prev.filter((x) => x.id !== k.id), k].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')));
  }, []);
  const openIniciarLev = useCallback(() => {
    if (permite('levantamento.gerenciar')) setIniciarOpen(true);
  }, [permite]);

  /** Abre o drawer do item (outro item com alteração não salva no drawer: confirma antes). */
  const openDrawer = useCallback(
    (it: Item) => {
      if (drawerIdRef.current !== it.id && !podeFecharDrawer()) return false;
      tomboLido.current = null;
      setDrawerId(it.id); // o histórico do item vem pelo efeito do drawerId
      return true;
    },
    [podeFecharDrawer]
  );

  // cada seção lembra onde estava a rolagem; ao voltar, a página aparece no mesmo ponto
  const rolagem = useRef<Partial<Record<View, number>>>({});
  const goView = useCallback(
    (v: View) => {
      if (v !== viewRef.current) {
        rolagem.current[viewRef.current] = window.scrollY;
        const y = rolagem.current[v] ?? 0;
        requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: y })));
      }
      setView(v);
      if (v === 'emprestimos') reloadLight().catch(quietError);
      // Relatórios busca o próprio período ao abrir
      if (v === 'relatorios') reloadLevs().catch(quietError);
    },
    [reloadLevs, reloadLight, quietError]
  );
  atalhoRef.current = {
    ir: goView,
    novo: () => (viewRef.current === 'emprestimos' ? openNovoEmp() : openRegistrar()),
  };

  /** Código lido na tela Estoque (foto, digitado, QR do app ou pistola): abre o item ou filtra a lista. */
  const abrirCodigoNoEstoque = useCallback(
    (raw: string) => {
      setScanOpen(false);
      const r = resolverCodigo(raw, items, kits);
      // etiqueta/QR de kit: o Novo empréstimo já com o kit (quem não empresta vê o que ele tem)
      if (r?.kit) {
        // a pistola digitou "KIT-3" na busca do Estoque: não fica filtrando a lista por isso
        setSearch((s) => (s.trim() === raw.trim() ? '' : s));
        if (permRef.current.pode('emprestimo.criar')) emprestarKit(r.kit);
        else toast(`Kit ${r.kit.nome}: ${resumoKit(r.kit, items)}`, 5000);
        return;
      }
      setView('estoque');
      if (r?.inexistente === 'kit') {
        toast(`${r.codigo}: este kit não existe mais (foi excluído?)`, 3600);
        return;
      }
      if (r?.inexistente === 'item') {
        toast('Este item não existe mais (foi apagado?)', 3600);
        return;
      }
      if (r?.inexistente === 'local') {
        toast(`Local ${r.codigo.slice(6)} não encontrado nos itens`, 3600);
        return;
      }
      if (r?.local) {
        setSearch(r.local);
        rememberLocation(r.local);
        toast(`Local: ${r.local} · o próximo registro já vem com este local`, 3600);
        return;
      }
      if (r?.item) {
        if (openDrawer(r.item) && r.tombo) {
          tomboLido.current = { itemId: r.item.id, tombo: r.tombo };
          toast(`Código ${raw} → ${r.item.name}`, 3200);
        }
        return;
      }
      // não é um tombo exato: procura o trecho nos patrimônios (ou o nome inteiro)
      const code = normalizeName(raw);
      const hits = items.filter(
        (it) => normalizeName(it.patrimonios).includes(code) || normalizeName(it.name) === code
      );
      if (hits.length === 1) {
        openDrawer(hits[0]);
        toast(`Código ${raw} → ${hits[0].name}`, 3200);
      } else {
        setSearch(raw);
        toast(hits.length ? `${hits.length} itens com o código ${raw}` : `Nenhum item com o código ${raw}`, 3600);
      }
    },
    [items, kits, openDrawer, toast, rememberLocation, emprestarKit]
  );

  /**
   * Código lido na tela Empréstimos (pistola na busca, Ler código): acha o empréstimo em aberto com
   * aquele tombo (ou item) e abre a devolução já com ele marcado como bom. Vários empréstimos com o
   * mesmo item: filtra a lista e pede para escolher. origem 'busca': texto que não é código nem tombo
   * emprestado fica só como filtro (devolve false).
   */
  const devolverPorCodigo = useCallback(
    (raw: string, origem: 'busca' | 'leitor'): boolean => {
      setScanOpen(false);
      const texto = raw.trim();
      if (!texto) return false;
      const r = resolverCodigo(texto, items, kits);
      const verNoEstoque = r?.item || r?.local ? { label: 'Ver no estoque', run: () => abrirCodigoNoEstoque(texto) } : undefined;
      if (r?.inexistente) {
        vibrarLeitura(false);
        toast(
          r.inexistente === 'item'
            ? 'Este item não existe mais (foi apagado?)'
            : r.inexistente === 'kit'
              ? `${r.codigo}: este kit não existe mais (foi excluído?)`
              : `Local ${r.codigo.slice(6)} não encontrado nos itens`,
          3600
        );
        return true;
      }
      // etiqueta do kit: o empréstimo em aberto que saiu com ele (o kit voltou inteiro → "Tudo voltou em ordem")
      if (r?.kit) {
        const kit = r.kit;
        // pelo id do kit (vale com "+" no nome e com o kit renomeado depois); empréstimos de antes do
        // kit_ids: pelo nome gravado, inteiro e depois cada parte de "Kit A + Kit B"
        const mesmoNome = (n: string) => normalizeName(n) === normalizeName(kit.nome);
        const comKit = emprestimos.filter(
          (e) => e.ativo && (e.kitIds?.length ? e.kitIds.includes(kit.id) : !!e.kitNome && (mesmoNome(e.kitNome) || e.kitNome.split(' + ').some(mesmoNome)))
        );
        if (comKit.length === 1) {
          vibrarLeitura();
          setEmpFiltro((f) => ({ texto: '', n: f.n + 1 }));
          if (!permRef.current.pode('emprestimo.devolver')) {
            abrirEmprestimo(comKit[0].id);
            return true;
          }
          setDevolverEmp(comKit[0]);
          setDevolverIni(null);
          return true;
        }
        vibrarLeitura(false);
        if (comKit.length > 1) {
          // a busca da lista procura no nome gravado no empréstimo (o kit pode ter sido renomeado)
          const gravados = new Set(comKit.map((e) => e.kitNome));
          const texto = gravados.size === 1 ? [...gravados][0] : kit.nome;
          setEmpFiltro((f) => ({ texto, n: f.n + 1 }));
          toast(`${comKit.length} empréstimos com o kit ${kit.nome} — escolha`, 4200);
        } else {
          setEmpFiltro((f) => ({ texto: '', n: f.n + 1 }));
          toast(
            `Nenhum empréstimo em aberto com o kit ${kit.nome}`,
            4200,
            permRef.current.pode('emprestimo.criar') ? { label: 'Emprestar', run: () => emprestarKit(kit) } : undefined
          );
        }
        return true;
      }
      if (r?.local) {
        vibrarLeitura(false);
        toast(`Etiqueta de local (${r.local}): para devolver, leia o tombo ou a etiqueta do item`, 5000, verNoEstoque);
        return true;
      }
      const ativos = emprestimos.filter((e) => e.ativo);
      type Alvo = { emp: Emprestimo; linhaId: number; tombo?: string };
      let alvos: Alvo[] = [];
      let rotulo = texto;
      // tombo: a linha onde ele ainda está fora (comparando o bem, não o texto: "SN 8H2L1" = 4522)
      const comTombo = (itemId: number | null, t: string) =>
        ativos.flatMap((e) =>
          e.itens
            .filter((l) => itemId == null || l.itemId === itemId)
            .flatMap((l) => {
              const rows = parsePatrimonios(items.find((i) => i.id === l.itemId)?.patrimonios ?? '');
              const k = chaveDoBem(rows, t);
              const fora = l.tombosFora.find((x) => chaveDoBem(rows, x) === k);
              return fora ? [{ emp: e, linhaId: l.id, tombo: fora }] : [];
            })
        );
      // unidades da linha que saíram sem tombo marcado (empréstimos de antes do controle por tombo)
      const semTomboDoItem = (itemId: number) =>
        ativos.flatMap((e) => e.itens.filter((l) => l.itemId === itemId && l.pendente > l.tombosFora.length).map((l) => ({ emp: e, linhaId: l.id })));
      if (r?.item && r.tombo) {
        alvos = comTombo(r.item.id, r.tombo);
        rotulo = r.tombo;
        // o tombo não foi marcado ao emprestar: vale a linha do item com unidade sem tombo
        if (!alvos.length) alvos = semTomboDoItem(r.item.id);
      } else if (r?.item) {
        alvos = ativos.flatMap((e) => e.itens.filter((l) => l.itemId === r.item!.id && l.pendente > 0).map((l) => ({ emp: e, linhaId: l.id })));
        rotulo = r.item.name;
      } else {
        // tombo digitado à mão no empréstimo (item sem patrimônios): procura nos tombos que estão fora
        alvos = comTombo(null, texto);
        if (!alvos.length && origem === 'busca') return false;
      }
      const emps = [...new Map(alvos.map((a) => [a.emp.id, a.emp])).values()];
      if (emps.length === 1) {
        const a = alvos[0];
        vibrarLeitura();
        setEmpFiltro((f) => ({ texto: '', n: f.n + 1 }));
        if (!permRef.current.pode('emprestimo.devolver')) {
          abrirEmprestimo(a.emp.id);
          toast(`#${a.emp.id} · ${a.emp.pessoa.nome} — ${permRef.current.motivo('emprestimo.devolver')}`, 4000);
          return true;
        }
        setDevolverEmp(a.emp);
        setDevolverIni({ linhaId: a.linhaId, tombo: a.tombo });
        return true;
      }
      vibrarLeitura(false);
      if (emps.length > 1) {
        setEmpFiltro((f) => ({ texto: rotulo, n: f.n + 1 }));
        toast(`${emps.length} empréstimos com ${rotulo} — escolha`, 4200);
        return true;
      }
      setEmpFiltro((f) => ({ texto: '', n: f.n + 1 }));
      toast(`Nenhum empréstimo em aberto com ${rotulo}`, 4200, verNoEstoque);
      return true;
    },
    [items, kits, emprestimos, toast, abrirCodigoNoEstoque, abrirEmprestimo, emprestarKit]
  );

  /** Código lido pelo leitor (foto, QR): na tela Empréstimos acha o empréstimo; nas outras, o item. */
  const handleCode = useCallback(
    (raw: string) => {
      if (viewRef.current === 'emprestimos') devolverPorCodigo(raw, 'leitor');
      else abrirCodigoNoEstoque(raw);
    },
    [devolverPorCodigo, abrirCodigoNoEstoque]
  );

  // Link do QR (?item= / ?local=): abre assim que os itens carregam (também depois do login)
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (deepLinkDone.current || userId == null || items.length === 0) return;
    deepLinkDone.current = true;
    const q = new URLSearchParams(window.location.search);
    if (!q.has('item') && !q.has('local') && !q.has('kit')) return;
    handleCode(window.location.href);
    window.history.replaceState(null, '', window.location.pathname);
  }, [userId, items, handleCode]);

  const printEtiquetas = useCallback((job: EtiquetasJob) => {
    if (!podeFecharDrawer()) return;
    setEtqOpen(null);
    setEtqKits(undefined);
    setEtqJob(job);
    setDrawerId(null);
    setTimeout(() => window.print(), 150);
  }, [podeFecharDrawer]);
  useEffect(() => {
    const onAfter = () => setEtqJob(null);
    window.addEventListener('afterprint', onAfter);
    return () => window.removeEventListener('afterprint', onAfter);
  }, []);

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
    if (!podeFecharDrawer()) return;
    api.logout().catch(() => {});
    setUser(null);
    setHasUsers(true);
    setItems([]);
    setLoaded(false);
    setHist(null);
    setLocaisExtra([]);
    setBackup(null);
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
    setPessoaAberta(null);
    setRegrasOpen(false);
    setKits([]);
    setKitsOpen(null);
  }, [podeFecharDrawer]);

  // ---- derivados ----

  const lowCount = useMemo(() => items.filter(needsRepor).length, [items]);
  const defectCount = useMemo(() => items.filter(hasDefect).length, [items]);
  const discardCount = useMemo(() => items.filter(toDiscard).length, [items]);
  const categories = useMemo(() => categoryOptions(items), [items]);
  const locations = useMemo(() => locationOptions(items, locaisExtra), [items, locaisExtra]);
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
    if (!podeFecharDrawer()) return;
    setPrintMode(mode);
    setPrintDate(new Date()); // garante "Emitido em" atual (e força re-render antes do print)
    setPop(null);
    setRegistrar(null);
    setEstadoId(null);
    setDrawerId(null);
    setTimeout(() => window.print(), 60);
  }, [items, toast, podeFecharDrawer]);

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
        <Login
          hasUsers={hasUsers}
          precisaCodigo={precisaCodigo}
          onLogin={(u, aviso, pf) => {
            setUser(u);
            setPerfis(pf);
            if (aviso) {
              const quando = new Date(aviso.em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
              toast(`Sua senha foi redefinida por ${aviso.por || 'outra pessoa'} em ${quando}. Se não foi combinado, avise a equipe.`, 12000);
            }
          }}
        />
        {/* ex.: "Sessão expirada — entre novamente" (senha redefinida por outra pessoa) */}
        <Exit show={!!toastMsg} ms={160}>
          {toastMsg && <ToastView key={toastMsg.key} t={toastMsg} />}
        </Exit>
      </div>
    );
  }

  // computador de autoatendimento: só a tela de novo empréstimo
  if (user.role === 'balcao') {
    return (
      <PermContext.Provider value={perm}>
        <Balcao
          user={user}
          onSair={logout}
          onSessaoEncerrada={() => {
            // sessão caiu (401) ou o perfil mudou (403): relê quem está logado
            refreshMe().catch(() => {
              setUser(null);
            });
          }}
        />
      </PermContext.Provider>
    );
  }

  const popItem = pop ? items.find((i) => i.id === pop.itemId) : undefined;
  const drawerItem = drawerId != null ? items.find((i) => i.id === drawerId) : undefined;
  const drawerHist = drawerId != null && hist?.itemId === drawerId ? hist : null;
  const estadoItem = estadoId != null ? items.find((i) => i.id === estadoId) : undefined;
  const andamentoOpen = levModal?.kind === 'andamento' && !!lev && lev.id === levModal.levId;
  const overlayOpen = andamentoOpen || levModal?.kind === 'encerrar' || !!resumoLev || !!userModal || iniciarOpen;
  const sheetOpen =
    !!registrar || estadoId != null || overlayOpen || !!novoEmp || !!empOpen || !!devolverEmp || !!renovarEmp || !!respEmp || adOpen || !!kitsOpen;
  // o Encerrar mostra o levantamento que foi aberto nele (o andamento só enquanto ele seguir aberto)
  const encerrarTarget = levModal?.kind === 'encerrar' ? levModal.lev : null;
  const encerrarAndamento = encerrarTarget && lev?.id === encerrarTarget.id ? levAtual.andamento : null;

  return (
    <PermContext.Provider value={perm}>
      <div className={`app screen-only${sheetOpen ? ' sheet-open' : ''}${selecting && view === 'estoque' ? ' selecting' : ''}`}>
        <Header
          view={view}
          onView={goView}
          onRegistrar={() => openRegistrar()}
          levOpen={!!lev}
          lowCount={lowCount}
          atrasados={emprestimos.filter((e) => e.estado === 'atrasado').length}
          onNovoEmprestimo={() => openNovoEmp()}
          onAd={() => setAdOpen(true)}
          onRegras={() => setRegrasOpen(true)}
          onKits={() => setKitsOpen({ deNovo: false })}
          user={user}
          orgName={orgName}
          onMembros={() => setUserModal('membros')}
          onTrocarSenha={() => setUserModal('senha')}
          onAtalhos={() => setAtalhos(true)}
          onNomeSetor={() => setUserModal('setor')}
          onBackup={() => setUserModal('backup')}
          backupAviso={backup?.aviso ?? null}
          onLogout={logout}
        />
        <main className="main" key={view}>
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
                {perm.pode('estoque.registrar') && (
                  <button className="btn-primary page-btn" onClick={() => openRegistrar()}>
                    <Icon name="plus" /> Registrar item
                  </button>
                )}
              </PageHeader>
              {lev && (
                <LevantamentoBar
                  lev={lev}
                  tipos={levStats.tipos}
                  unidades={levStats.unidades}
                  onRegistrar={() => openRegistrar()}
                  onAndamento={openAndamento}
                  onEncerrar={perm.pode('levantamento.gerenciar') ? openEncerrar : undefined}
                  onFolha={() => doPrint('folha')}
                />
              )}
              {!loaded && <EstoqueSkeleton isMobile={isMobile} />}
              {loaded && items.length > 0 && (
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
                    layout={layout}
                    onLayout={setLayout}
                    groupBy={groupBy}
                    onGroupBy={setGroupBy}
                    sortKey={sortKey}
                    sortDir={sortDir}
                    onSortSet={(k, d) => {
                      setSortKey(k);
                      setSortDir(d);
                    }}
                    selecting={selecting}
                    onSelecting={setSelecting}
                    onScan={() => setScanOpen(true)}
                    onSearchEnter={(text) => {
                      // leitor USB ("pistola") digita o código e aperta Enter na busca: só "atira" se for
                      // código do app ou tombo/nº de série inteiro de exatamente um item (senão, é filtro)
                      if (resolverCodigo(text, items, kits)) abrirCodigoNoEstoque(text);
                    }}
                  />
                </>
              )}
              {loaded && (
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
                onStartLev={openIniciarLev}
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
                layout={layout}
                groupBy={groupBy}
                selecting={selecting}
                selected={selected}
                onToggleSelect={toggleSelect}
                onSelectMany={selectMany}
                onLongPress={(it) => {
                  setSelectingState(true);
                  setSelected(new Set([it.id]));
                  navigator.vibrate?.(15);
                }}
                flash={flash}
              />
              )}
              <Exit show={selecting} ms={180}>
              {selecting && (
                <BulkBar
                  count={selected.size}
                  allVisible={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                  onSelectAll={() => selectMany(rows.map((r) => r.id), true)}
                  onClear={() => setSelected(new Set())}
                  onCancel={() => setSelecting(false)}
                  categories={categories}
                  locations={locations}
                  onApply={applyLote}
                  onEtiquetas={() => setEtqOpen(items.filter((i) => selected.has(i.id)))}
                />
              )}
              </Exit>
            </>
          ) : view === 'emprestimos' ? (
            <>
              <PageHeader
                title="Empréstimos"
                sub="Equipamentos com estudantes, professores e funcionários"
                className="ph-estoque"
              >
                <button className="btn-secondary page-btn" onClick={() => setKitsOpen({ deNovo: false })} title="Kits de empréstimo (itens que saem juntos)">
                  <Icon name="kit" /> <span>Kits</span>
                </button>
                {perm.pode('emprestimo.regras') && (
                  <button className="btn-secondary page-btn" onClick={() => setRegrasOpen(true)} title="Regras de empréstimo (quem tem atraso)">
                    <Icon name="shield" /> <span>Regras</span>
                  </button>
                )}
                {perm.pode('ad.configurar') && (
                  <button className="btn-secondary page-btn" onClick={() => setAdOpen(true)}>
                    <Icon name="settings" /> <span>Active Directory</span>
                  </button>
                )}
                {perm.pode('emprestimo.criar') && (
                  <button className="btn-primary page-btn" onClick={() => openNovoEmp()}>
                    <Icon name="plus" /> Novo empréstimo
                  </button>
                )}
              </PageHeader>
              <EmprestimosView
                emprestimos={emprestimos}
                loaded={empLoaded}
                isMobile={isMobile}
                onNovo={() => openNovoEmp()}
                onOpen={(id) => {
                  const e = emprestimos.find((x) => x.id === id);
                  if (e) setEmpOpen(e);
                  api.emprestimo(id).then((d) => setEmpOpen((cur) => (cur && cur.id === id ? d : cur))).catch(quietError);
                }}
                onPessoa={setPessoaAberta}
                onDevolver={(id) => {
                  const e = emprestimos.find((x) => x.id === id);
                  if (e && permite('emprestimo.devolver')) {
                    setDevolverEmp(e);
                    setDevolverIni(null);
                  }
                }}
                onCobrar={cobrar}
                onCodigo={(t) => devolverPorCodigo(t, 'busca')}
                onScan={() => setScanOpen(true)}
                filtro={empFiltro}
              />
            </>
          ) : (
            <>
              <PageHeader title="Relatórios" sub="Movimentações, levantamentos, relação de bens e planilhas">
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
                <button className="btn-secondary page-btn" onClick={() => setEtqOpen([])}>
                  <Icon name="qr" /> <span>Etiquetas</span>
                </button>
                <button className="btn-primary page-btn" onClick={() => doPrint('faltas')}>
                  <Icon name="printer" />
                  <span>
                    Imprimir <span className="only-desktop">lista de </span>faltas
                  </span>
                </button>
              </PageHeader>
              <RelatoriosView
                items={items}
                versao={movVer}
                onError={handleApiError}
                period={reportPeriod}
                onPeriod={setReportPeriod}
                lev={lev}
                andamento={levAtual.andamento}
                levs={levs}
                onStartLev={openIniciarLev}
                onAndamento={openAndamento}
                onEncerrar={openEncerrar}
                onPrintFolha={() => doPrint('folha')}
                onResumo={setResumoLev}
                onShow={showFromReport}
                onAbrirItem={(id) => {
                  const it = items.find((x) => x.id === id);
                  if (it) openDrawer(it);
                  else toast('Este item não existe mais', 3000);
                }}
                onAviso={(msg) => toast(msg, 3600)}
              />
            </>
          )}
        </main>

        <Exit show={!!(popItem && pop)}>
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
        </Exit>

        <Exit show={!!(drawerItem)}>
        {drawerItem && (
          <ItemDrawer
            key={`drawer-${drawerItem.id}`}
            item={drawerItem}
            history={drawerHist?.moves ?? []}
            historyLoading={drawerHist ? drawerHist.carregando : true}
            historyMore={!!drawerHist?.mais}
            onMoreHistory={() => carregarHistorico(drawerItem.id, true).catch(handleApiError)}
            categories={categories}
            locations={locations}
            warnings={warnings.get(drawerItem.id) ?? []}
            onSave={saveDrawer}
            onAlterarSituacao={() => permite('estoque.situacao') && setEstadoId(drawerItem.id)}
            onRegistrar={() => openRegistrar(drawerItem.name, drawerItem.id)}
            onFoto={(file) => saveFoto(drawerItem.id, file)}
            onEtiqueta={() => setEtqOpen([drawerItem])}
            onEmprestar={() => openNovoEmp(drawerItem.id)}
            onAbrirEmprestimo={(id) => {
              api.emprestimo(id).then(setEmpOpen).catch(handleApiError);
            }}
            onDirty={(labels) => {
              drawerDirty.current = labels;
            }}
            onClose={closeDrawer}
          />
        )}
        </Exit>

        <Exit show={!!novoEmp}>
          {novoEmp && (
            <NovoEmprestimoSheet
              fecharRef={novoEmpFechar}
              items={items}
              emprestimos={emprestimos}
              kits={kits}
              initialItemId={novoEmp.itemId}
              initialTombo={novoEmp.tombo}
              initialPessoa={novoEmp.pessoa}
              initialLinhas={novoEmp.linhas}
              initialKitId={novoEmp.kitId}
              onKits={() => setKitsOpen({ deNovo: true })}
              onKitSalvo={kitSalvo}
              versao={empVer}
              onSubmit={criarEmprestimo}
              onAdConfig={() => setAdOpen(true)}
              onAuthError={handleApiError}
              onVerEmprestimo={abrirEmprestimo}
              onVerPessoa={setPessoaAberta}
              onClose={() => setNovoEmp(null)}
            />
          )}
        </Exit>
        <Exit show={!!kitsOpen}>
          {kitsOpen && (
            <KitsSheet
              kits={kits}
              items={items}
              onSalvo={(k, novo) => {
                kitSalvo(k);
                toast(novo ? `Kit "${k.nome}" criado` : `Kit "${k.nome}" salvo`, 3200);
              }}
              onExcluido={(k) => {
                epoch.current += 1;
                setKits((prev) => prev.filter((x) => x.id !== k.id));
                toast(`Kit "${k.nome}" excluído · os empréstimos feitos com ele não mudam`, 4200);
              }}
              onEtiquetas={(ids) => {
                setKitsOpen(null);
                setEtqKits(ids);
                setEtqOpen([]);
              }}
              onEmprestar={kitsOpen.deNovo ? undefined : emprestarKit}
              onAuthError={handleApiError}
              onClose={() => setKitsOpen(null)}
            />
          )}
        </Exit>
        <Exit show={!!empOpen}>
          {empOpen && (
            <EmprestimoDetalhe
              emp={empOpen}
              onDevolver={() => {
                if (!permite('emprestimo.devolver')) return;
                setDevolverEmp(empOpen);
                setDevolverIni(null);
              }}
              onRenovar={() => permite('emprestimo.renovar') && setRenovarEmp(empOpen)}
              onCancelar={() => permite('emprestimo.cancelar') && setTextoEmp({ kind: 'cancelar', emp: empOpen })}
              onNota={() => permite('emprestimo.anotar') && setTextoEmp({ kind: 'nota', emp: empOpen })}
              onResponsavel={() => permite('emprestimo.responsavel') && setRespEmp(empOpen)}
              onTermo={() => imprimirTermo(empOpen)}
              onCobrar={() => cobrar([empOpen])}
              onAbrirItem={(itemId) => {
                const it = items.find((i) => i.id === itemId);
                if (it && openDrawer(it)) {
                  setEmpOpen(null);
                  setView('estoque');
                }
              }}
              onPessoa={() => setPessoaAberta(empOpen.pessoa.id)}
              onClose={() => setEmpOpen(null)}
            />
          )}
        </Exit>
        <Exit show={pessoaAberta != null}>
          {pessoaAberta != null && (
            <PessoaSheet
              pessoaId={pessoaAberta}
              versao={empVer}
              items={items}
              podeNovo={!novoEmp}
              onClose={() => setPessoaAberta(null)}
              onAbrirEmprestimo={(id) => {
                // o detalhe vem por cima (fecha o histórico, que pode estar sobre o próprio detalhe)
                setPessoaAberta(null);
                abrirEmprestimo(id);
              }}
              onNovo={(pessoa, linhas) => {
                if (!permite('emprestimo.criar')) return;
                setPessoaAberta(null);
                setEmpOpen(null);
                setNovoEmp({ pessoa, linhas });
              }}
              onJuntado={(destinoId, msg) => {
                setPessoaAberta(destinoId);
                setEmpVer((v) => v + 1);
                toast(msg, 4200);
                reloadLight().catch(quietError);
                // o detalhe aberto embaixo ganhou o evento "Cadastro da pessoa"
                if (empOpen) api.emprestimo(empOpen.id).then((d) => setEmpOpen((c) => (c && c.id === d.id ? d : c))).catch(quietError);
              }}
              onAuthError={handleApiError}
            />
          )}
        </Exit>
        <Exit show={!!devolverEmp}>
          {devolverEmp && (
            <DevolverSheet
              key={`dev-${devolverEmp.id}-${devolverIni?.linhaId ?? 0}-${devolverIni?.tombo ?? ''}`}
              emp={devolverEmp}
              items={items}
              inicial={devolverIni}
              onSubmit={devolverEmprestimo}
              onClose={() => {
                setDevolverEmp(null);
                // aberto pela leitura na lista: o campo de busca volta a receber a próxima leitura
                if (devolverIni && viewRef.current === 'emprestimos') setEmpFiltro((f) => ({ texto: '', n: f.n + 1, focar: true }));
              }}
            />
          )}
        </Exit>
        <Exit show={!!respEmp}>
          {respEmp && (
            <ResponsavelSheet emp={respEmp} onSubmit={salvarResponsavel} onAuthError={handleApiError} onClose={() => setRespEmp(null)} />
          )}
        </Exit>
        <Exit show={!!renovarEmp}>
          {renovarEmp && <RenovarSheet emp={renovarEmp} onSubmit={renovarEmprestimo} onClose={() => setRenovarEmp(null)} />}
        </Exit>
        <Exit show={!!textoEmp}>
          {textoEmp && (
            <TextoSheet
              title={textoEmp.kind === 'nota' ? 'Anotação' : 'Cancelar empréstimo'}
              sub={`#${textoEmp.emp.id} · ${textoEmp.emp.pessoa.nome}`}
              label={textoEmp.kind === 'nota' ? 'O que aconteceu' : 'Motivo (opcional)'}
              placeholder={textoEmp.kind === 'nota' ? 'Ex.: pediu para renovar até sexta' : 'Ex.: registrado na pessoa errada'}
              confirmLabel={textoEmp.kind === 'nota' ? 'Salvar anotação' : 'Cancelar e devolver ao estoque'}
              danger={textoEmp.kind === 'cancelar'}
              obrigatorio={textoEmp.kind === 'nota'}
              onSubmit={textoEmprestimo}
              onClose={() => setTextoEmp(null)}
            />
          )}
        </Exit>
        <Exit show={adOpen}>{adOpen && <AdConfigSheet onClose={() => setAdOpen(false)} onAuthError={handleApiError} />}</Exit>
        <Exit show={regrasOpen}>
          {regrasOpen && (
            <RegrasEmprestimoSheet
              onClose={() => setRegrasOpen(false)}
              onSalvo={(r) => {
                setRegrasOpen(false);
                setEmpVer((v) => v + 1);
                toast(r.modo === 'bloquear' ? 'Regra: bloquear quem tem empréstimo atrasado' : 'Regra: avisar quando a pessoa tem atraso', 3600);
              }}
              onAuthError={handleApiError}
            />
          )}
        </Exit>

        <Exit show={!!(scanOpen)}>
        {scanOpen && <ScanSheet onResult={handleCode} onClose={() => setScanOpen(false)} />}
        </Exit>
        <Exit show={!!(etqOpen)}>
        {etqOpen && (
          <EtiquetasSheet
            itens={etqOpen}
            todosItens={rows}
            locais={[...new Set(items.map((i) => i.location.trim()).filter(Boolean))].sort((a, b) =>
              a.localeCompare(b, 'pt-BR', { numeric: true })
            )}
            kits={kits}
            kitsIniciais={etqKits}
            onPrint={printEtiquetas}
            onClose={() => {
              setEtqOpen(null);
              setEtqKits(undefined);
            }}
          />
        )}
        </Exit>

        <Exit show={!!(registrar)}>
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
        </Exit>

        <Exit show={!!(estadoItem)}>
        {estadoItem && (
          <EstadoSheet key={`estado-${estadoItem.id}`} item={estadoItem} onSave={saveEstado} onClose={() => setEstadoId(null)} />
        )}
        </Exit>

        <Exit show={!!(iniciarOpen)}>
        {iniciarOpen && (
          <IniciarLevantamento
            comSaldo={levStats.tipos}
            onStart={startLev}
            onClose={() => setIniciarOpen(false)}
          />
        )}
        </Exit>

        <Exit show={!!(andamentoOpen && lev)}>
        {andamentoOpen && lev && (
          <AndamentoModal
            lev={lev}
            andamento={levAtual.andamento}
            items={items}
            onEncerrar={perm.pode('levantamento.gerenciar') ? openEncerrar : undefined}
            onClose={() => setLevModal(null)}
            onAuthError={handleApiError}
          />
        )}
        </Exit>

        <Exit show={!!(encerrarTarget)}>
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
        </Exit>

        <Exit show={!!(resumoLev)}>
        {resumoLev && <ResumoModal lev={resumoLev} onClose={() => setResumoLev(null)} />}
        </Exit>

        <Exit show={!!(userModal === 'membros')}>
        {userModal === 'membros' && (
          <MembrosModal me={user} onClose={() => setUserModal(null)} onAuthError={handleApiError} />
        )}
        </Exit>
        <Exit show={!!(userModal === 'senha')}>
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
        </Exit>
        <Exit show={!!(userModal === 'setor')}>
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
        </Exit>
        <Exit show={!!(userModal === 'backup')}>
        {userModal === 'backup' && (
          <BackupSheet
            status={backup}
            onStatus={setBackup}
            onDone={(msg) => toast(msg, 3200)}
            onClose={() => setUserModal(null)}
            onAuthError={handleApiError}
          />
        )}
        </Exit>

        <Exit show={!!toastMsg} ms={160}>
          {toastMsg && <ToastView key={toastMsg.key} t={toastMsg} />}
        </Exit>
        <BarraCarregando />
        <Exit show={atalhos}>
          <Sheet
            title="Atalhos do teclado"
            sub="No computador, fora dos campos de texto"
            onClose={() => setAtalhos(false)}
            escClose
            footer={
              <button type="button" className="btn-cancel" onClick={() => setAtalhos(false)}>
                Fechar
              </button>
            }
          >
            <dl className="atalhos">
              {ATALHOS.map(([k, d]) => (
                <div key={k} className="atalho">
                  <dt>{k.split(' + ').map((x, n) => <kbd key={n}>{x}</kbd>)}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </Sheet>
        </Exit>
      </div>

      {termoEmp ? (
        <TermoPrint emp={termoEmp} org={orgName || 'Setor de TI'} usuario={user.name} items={items} />
      ) : etqJob ? (
        <EtiquetasPrint job={etqJob} org={orgName || 'Setor de TI'} />
      ) : (
        <PrintDoc mode={printMode} items={items} orgName={orgName} lev={lev} date={printDate} />
      )}
    </PermContext.Provider>
  );
}
