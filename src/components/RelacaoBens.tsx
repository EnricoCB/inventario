// Relação de bens (carga patrimonial do SUAP ou uma planilha) × o que está cadastrado no app.
// Painel em Relatórios: números que também são filtros, busca e lista (cartões no celular). Importar é
// em 2 passos num sheet: escolher o arquivo → conferir as colunas (prévia do servidor) → importar.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type {
  BemEncontrado,
  BemRelacao,
  BemSobrando,
  CampoRelacao,
  Conferencia,
  MapeamentoRelacao,
  OrigemRelacao,
  PreviaRelacao,
  RelacaoBens,
} from '../types';
import { normalizeName } from '../types';
import { api, ApiError, downloads } from '../api';
import { fmtDateTime, fmtNum } from '../format';
import { SemPermissao, usePerm } from '../permissoes';
import { Icon } from './Icons';
import { Sheet } from './Sheet';

const ARQUIVO_MAX = 15 * 1024 * 1024;
const PAGINA = 50;
/**
 * Linhas da lista no painel de Relatórios (no celular, cada linha vira um cartão alto: menos linhas); o
 * resto fica em "Ver todos". O relatório de movimentações vem logo abaixo e não pode ficar telas para baixo.
 */
export const NO_PAINEL = 10;
const NO_PAINEL_CELULAR = 5;
const CELULAR = '(max-width: 699px)';
function useCelular() {
  const [cel, setCel] = useState(() => !!window.matchMedia?.(CELULAR).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(CELULAR);
    if (!mq) return;
    const on = () => setCel(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return cel;
}
const plural = (n: number, um: string, varios: string) => `${fmtNum(n)} ${n === 1 ? um : varios}`;
const ORIGEM_LABEL: Record<OrigemRelacao, string> = { suap: 'SUAP', planilha: 'planilha' };

type Filtro = 'nao' | 'encontrados' | 'local' | 'sobrando' | 'emprestados' | 'naoContados';
const FILTRO_LABEL: Record<Filtro, string> = {
  nao: 'Não encontrados',
  encontrados: 'Encontrados',
  sobrando: 'Sobrando',
  local: 'Local diferente',
  emprestados: 'Emprestados agora',
  naoContados: 'Ainda não contados',
};

/** Linha da lista: um bem da relação (encontrado ou não) ou um tombo do app que sobra. */
type Linha =
  | { tipo: 'nao'; key: string; bem: BemRelacao }
  | { tipo: 'encontrado'; key: string; bem: BemEncontrado }
  | { tipo: 'sobrando'; key: string; bem: BemSobrando };

const textoBusca = (l: Linha) => {
  const b = l.bem as Partial<BemEncontrado> & Partial<BemSobrando>;
  return normalizeName(
    [b.tombo, b.descricao, b.local, b.estado, b.outros, b.item?.nome, b.item?.local, b.serie, b.obs, b.emprestado?.pessoa].filter(Boolean).join(' ')
  );
};

interface PainelProps {
  /** muda a cada mutação (Relatórios): relê a conferência */
  versao: number;
  onAbrirItem: (itemId: number) => void;
  onError: (err: unknown) => void;
  onAviso: (msg: string) => void;
}

/** Painel "Relação de bens" de Relatórios. */
export function RelacaoBensPainel({ versao, onAbrirItem, onError, onAviso }: PainelProps) {
  const { pode } = usePerm();
  const podeImportar = pode('patrimonio.importar');
  const [conf, setConf] = useState<Conferencia | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [filtro, setFiltro] = useState<Filtro | null>(null);
  const [busca, setBusca] = useState('');
  /** "Ver todos": a lista inteira do filtro num sheet largo */
  const [verTodos, setVerTodos] = useState(false);
  const [importar, setImportar] = useState(false);
  const onErr = useRef(onError);
  onErr.current = onError;

  useEffect(() => {
    let vivo = true;
    api
      .conferencia()
      .then((c) => vivo && setConf(c))
      .catch((err) => vivo && onErr.current(err));
    return () => {
      vivo = false;
    };
  }, [versao, recarga]);

  const r = conf?.resumo;
  // sem escolha: o que mais interessa (o que falta achar); sem nada faltando, os encontrados.
  // "Ainda não contados" só existe com levantamento aberto (encerrou: volta ao padrão)
  const valido = filtro && (filtro !== 'naoContados' || conf?.levantamento) ? filtro : null;
  const ativo: Filtro = valido ?? (r && r.naoEncontrados === 0 ? 'encontrados' : 'nao');

  const linhas = useMemo<Linha[]>(() => {
    if (!conf) return [];
    const enc = (f: (e: BemEncontrado) => boolean) =>
      conf.encontrados.filter(f).map((bem): Linha => ({ tipo: 'encontrado', key: `e${bem.id}`, bem }));
    switch (ativo) {
      case 'nao':
        return conf.naoEncontrados.map((bem): Linha => ({ tipo: 'nao', key: `n${bem.id}`, bem }));
      case 'encontrados':
        return enc(() => true);
      case 'local':
        return enc((e) => e.localDiferente);
      case 'emprestados':
        return enc((e) => !!e.emprestado);
      case 'naoContados':
        return enc((e) => e.contado === false);
      case 'sobrando':
        return conf.sobrando.map((bem, i): Linha => ({ tipo: 'sobrando', key: `s${bem.item.id}-${i}`, bem }));
    }
  }, [conf, ativo]);

  const termo = normalizeName(busca);
  const filtradas = useMemo(() => (termo ? linhas.filter((l) => textoBusca(l).includes(termo)) : linhas), [linhas, termo]);
  const celular = useCelular();
  const mostradas = filtradas.slice(0, celular ? NO_PAINEL_CELULAR : NO_PAINEL);

  const escolher = (f: Filtro) => setFiltro(f);

  const importado = (bens: number) => {
    setImportar(false);
    setFiltro(null);
    setBusca('');
    setRecarga((n) => n + 1);
    onAviso(`Relação de bens importada · ${plural(bens, 'bem', 'bens')}`);
  };

  const rel = conf?.relacao ?? null;
  const lev = conf?.levantamento ?? null;

  return (
    <section className="rb-card" aria-labelledby="rb-titulo">
      <div className="rb-head">
        <div className="rb-titulo" id="rb-titulo">Relação de bens</div>
        {rel && (
          <div className="rb-acoes">
            {podeImportar && (
              <button type="button" className="lev-btn" onClick={() => setImportar(true)}>
                <Icon name="upload" size={15} /> Importar nova relação
              </button>
            )}
            <a className="lev-btn" href={downloads.conferencia} download>
              <Icon name="download" size={15} /> Baixar conferência (.xlsx)
            </a>
          </div>
        )}
      </div>

      {!conf ? (
        <div className="rb-carregando" aria-busy="true" aria-label="Carregando a relação de bens">
          <span className="sk sk-line w40" />
          <span className="sk sk-line w70" />
        </div>
      ) : !rel ? (
        <div className="rb-vazio">
          <p className="rb-explica">
            Compare a relação de bens sob responsabilidade do setor (a carga patrimonial exportada do SUAP ou uma
            planilha) com o que está cadastrado no app: o que foi <b>encontrado</b>, o que <b>falta achar</b>, o que{' '}
            <b>sobra</b> e o que está em <b>outro local</b>.
          </p>
          {podeImportar ? (
            <button type="button" className="lev-btn primary rb-importar" onClick={() => setImportar(true)}>
              <Icon name="upload" size={16} /> Importar relação de bens (.xlsx ou .csv)
            </button>
          ) : (
            <SemPermissao acao="patrimonio.importar" />
          )}
          <p className="rb-dica">
            <b>Dica:</b> no SUAP, abra a lista de bens (inventário) sob responsabilidade do setor e exporte em
            planilha (.xlsx ou .csv). Arquivo .xls antigo: abra no Excel ou no LibreOffice e salve como .xlsx.
          </p>
        </div>
      ) : (
        <>
          <div className="rb-meta">
            <div>
              <Icon name="sheet" size={15} /> <span className="rb-arquivo">{rel.arquivo}</span> · {ORIGEM_LABEL[rel.origem] ?? rel.origem} ·
              importada em {fmtDateTime(rel.importadoEm)} por {rel.importadoPor} · <b>{fmtNum(rel.bens)}</b> {rel.bens === 1 ? 'bem' : 'bens'}
            </div>
            {(rel.ignoradas > 0 || rel.repetidos.total > 0) && (
              <div className="rb-avisos">
                {rel.ignoradas > 0 && <span>{plural(rel.ignoradas, 'linha sem tombo ficou de fora', 'linhas sem tombo ficaram de fora')}</span>}
                {rel.repetidos.total > 0 && (
                  <span>
                    {plural(rel.repetidos.total, 'tombo repetido', 'tombos repetidos')} no arquivo (
                    {rel.repetidos.lista.slice(0, 3).map((x) => x.tombo).join(', ')}
                    {rel.repetidos.total > 3 ? '…' : ''}): vale a 1ª linha
                  </span>
                )}
              </div>
            )}
            {lev && r && r.encontrados > 0 && (
              <div className="rb-lev">
                <span className="lev-dot" /> Levantamento em andamento: <b>{fmtNum(lev.contados)}</b> de{' '}
                <b>{fmtNum(lev.contados + lev.naoContados)}</b> bens encontrados já contados
                {r.emprestados > 0 && <> · {plural(r.emprestados, 'emprestado fica', 'emprestados ficam')} fora da contagem</>}
              </div>
            )}
          </div>

          {r && (
            <div className="rb-nums" role="tablist" aria-label="Filtrar a conferência">
              <NumFiltro f="nao" ativo={ativo} n={r.naoEncontrados} label="Não encontrados" sub="na relação, sem item no app" tom="red" onClick={escolher} />
              <NumFiltro f="encontrados" ativo={ativo} n={r.encontrados} label="Encontrados" sub="tombo cadastrado no app" tom="green" onClick={escolher} />
              <NumFiltro f="sobrando" ativo={ativo} n={r.sobrando} label="Sobrando" sub="no app, fora da relação" tom="amber" onClick={escolher} />
              <NumFiltro f="local" ativo={ativo} n={r.localDiferente} label="Local diferente" sub="relação × app" tom="amber" onClick={escolher} />
              <NumFiltro f="emprestados" ativo={ativo} n={r.emprestados} label="Emprestados agora" sub="encontrados que estão fora" tom="" onClick={escolher} />
              {lev && (
                <NumFiltro f="naoContados" ativo={ativo} n={lev.naoContados} label="Ainda não contados" sub="no levantamento aberto" tom="" onClick={escolher} />
              )}
            </div>
          )}

          <div className="rb-busca">
            <label className="search-wrap">
              <Icon name="search" />
              <input
                className="search-input"
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar tombo, descrição ou item"
                aria-label="Buscar na conferência"
                autoComplete="off"
              />
            </label>
            <div className="rb-contagem">
              {termo ? `${fmtNum(filtradas.length)} de ${fmtNum(linhas.length)}` : plural(linhas.length, 'linha', 'linhas')}
            </div>
          </div>

          {mostradas.length > 0 ? (
            <ListaBens linhas={mostradas} onAbrirItem={onAbrirItem} />
          ) : (
            <div className="rb-nada">{termo ? `Nada com “${busca.trim()}” nesta lista.` : textoVazio(ativo)}</div>
          )}
          {filtradas.length > mostradas.length && (
            <button type="button" className="rb-mais rb-ver-todos" onClick={() => setVerTodos(true)}>
              Ver todos ({fmtNum(filtradas.length)})
            </button>
          )}
        </>
      )}

      {verTodos && (
        <TodosSheet
          titulo={FILTRO_LABEL[ativo]}
          linhas={linhas}
          buscaInicial={busca}
          onAbrirItem={(id) => {
            setVerTodos(false);
            onAbrirItem(id);
          }}
          onClose={() => setVerTodos(false)}
        />
      )}

      {importar && (
        <ImportarRelacaoSheet
          relacaoAtual={rel}
          onClose={() => setImportar(false)}
          onImportado={importado}
          onError={onError}
        />
      )}
    </section>
  );
}

function ListaBens({ linhas, onAbrirItem }: { linhas: Linha[]; onAbrirItem: (id: number) => void }) {
  return (
    <div className="rb-lista">
      <div className="rb-row rb-row-head" aria-hidden="true">
        <span>Tombo</span>
        <span>Na relação</span>
        <span>No app</span>
        <span>Situação</span>
      </div>
      {linhas.map((l) => (
        <LinhaBem key={l.key} l={l} onAbrirItem={onAbrirItem} />
      ))}
    </div>
  );
}

/** A lista inteira de um filtro (com busca e "Mostrar mais"), num sheet largo. */
function TodosSheet({
  titulo,
  linhas,
  buscaInicial,
  onAbrirItem,
  onClose,
}: {
  titulo: string;
  linhas: Linha[];
  buscaInicial: string;
  onAbrirItem: (id: number) => void;
  onClose: () => void;
}) {
  const [busca, setBusca] = useState(buscaInicial);
  const [limite, setLimite] = useState(PAGINA);
  const termo = normalizeName(busca);
  const filtradas = useMemo(() => (termo ? linhas.filter((l) => textoBusca(l).includes(termo)) : linhas), [linhas, termo]);
  const mostradas = filtradas.slice(0, limite);
  return (
    <Sheet
      title={`${titulo} · ${fmtNum(linhas.length)}`}
      sub="Relação de bens × itens cadastrados no app"
      onClose={onClose}
      wide
      escClose
      footer={
        <>
          <a className="lev-btn" href={downloads.conferencia} download>
            <Icon name="download" size={15} /> Baixar conferência (.xlsx)
          </a>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
        </>
      }
    >
      <div className="rb-busca">
        <label className="search-wrap">
          <Icon name="search" />
          <input
            className="search-input"
            type="search"
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setLimite(PAGINA);
            }}
            placeholder="Buscar tombo, descrição ou item"
            aria-label="Buscar na lista"
            autoComplete="off"
          />
        </label>
        <div className="rb-contagem">
          {termo ? `${fmtNum(filtradas.length)} de ${fmtNum(linhas.length)}` : plural(linhas.length, 'linha', 'linhas')}
        </div>
      </div>
      {mostradas.length > 0 ? (
        <ListaBens linhas={mostradas} onAbrirItem={onAbrirItem} />
      ) : (
        <div className="rb-nada">{`Nada com “${busca.trim()}” nesta lista.`}</div>
      )}
      {filtradas.length > mostradas.length && (
        <button type="button" className="rb-mais" onClick={() => setLimite((n) => n + PAGINA)}>
          Mostrar mais ({fmtNum(filtradas.length - mostradas.length)} restantes)
        </button>
      )}
    </Sheet>
  );
}

function textoVazio(f: Filtro) {
  switch (f) {
    case 'nao':
      return 'Todos os bens da relação têm item no app.';
    case 'encontrados':
      return 'Nenhum bem da relação tem item no app ainda.';
    case 'local':
      return 'Nenhum bem encontrado em local diferente do da relação.';
    case 'sobrando':
      return 'Nenhum tombo do app fora da relação.';
    case 'emprestados':
      return 'Nenhum bem da relação está emprestado agora.';
    case 'naoContados':
      return 'Todos os bens encontrados já foram contados no levantamento.';
  }
}

function NumFiltro(p: { f: Filtro; ativo: Filtro; n: number; label: string; sub: string; tom: string; onClick: (f: Filtro) => void }) {
  const on = p.f === p.ativo;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      className={`rb-num${on ? ' active' : ''}`}
      data-filtro={p.f}
      onClick={() => p.onClick(p.f)}
    >
      <span className={`rb-num-v${p.n > 0 && p.tom ? ` ${p.tom}` : ''}`}>{fmtNum(p.n)}</span>
      <span className="rb-num-l">{p.label}</span>
      <span className="rb-num-s">{p.sub}</span>
    </button>
  );
}

function Selo({ tom, children, title }: { tom: string; children: React.ReactNode; title?: string }) {
  return (
    <span className={`rb-selo ${tom}`} title={title}>
      {children}
    </span>
  );
}

function LinhaBem({ l, onAbrirItem }: { l: Linha; onAbrirItem: (id: number) => void }) {
  const tombo = <span className="rb-tombo">{l.bem.tombo}</span>;
  let relacao: React.ReactNode;
  let app: React.ReactNode;
  const selos: React.ReactNode[] = [];
  let itemId: number | null = null;

  if (l.tipo === 'sobrando') {
    const b = l.bem;
    itemId = b.item.id;
    relacao = <span className="rb-falta">Não está na relação</span>;
    app = (
      <>
        <span className="rb-desc">{b.item.nome}</span>
        <span className="rb-sub">{[b.item.local || 'sem local', b.serie].filter(Boolean).join(' · ')}</span>
      </>
    );
    selos.push(<Selo key="s" tom="amber">Sobrando</Selo>);
  } else {
    const b = l.bem;
    relacao = (
      <>
        <span className="rb-desc">{b.descricao || <span className="rb-falta">sem descrição</span>}</span>
        <span className="rb-sub">
          <span className={l.tipo === 'encontrado' && l.bem.localDiferente ? 'dif' : ''}>{b.local || 'sem local'}</span>
          {b.estado && <> · {b.estado}</>}
        </span>
        {l.tipo === 'nao' && b.outros && <span className="rb-outros">{b.outros}</span>}
      </>
    );
    if (l.tipo === 'nao') {
      app = <span className="rb-falta">Nenhum item com este tombo</span>;
      selos.push(<Selo key="n" tom="red">Não encontrado</Selo>);
    } else {
      const e = l.bem;
      itemId = e.item.id;
      app = (
        <>
          <span className="rb-desc">{e.item.nome}</span>
          <span className={`rb-sub${e.localDiferente ? ' dif' : ''}`}>{e.item.local || 'sem local'}</span>
          {e.tambemEm.length > 0 && <span className="rb-outros">também em: {e.tambemEm.join(', ')}</span>}
        </>
      );
      if (e.localDiferente) selos.push(<Selo key="l" tom="amber">Local diferente</Selo>);
      if (e.emprestado) {
        selos.push(
          <Selo key="e" tom="violet" title={`Empréstimo #${e.emprestado.emprestimoId}`}>
            Com {e.emprestado.pessoa} (#{e.emprestado.emprestimoId})
          </Selo>
        );
      }
      if (e.contado === true) selos.push(<Selo key="c" tom="green">Contado</Selo>);
      if (e.contado === false) selos.push(<Selo key="c" tom="neutral">Não contado</Selo>);
      if (!selos.length) selos.push(<Selo key="ok" tom="green">Encontrado</Selo>);
    }
  }
  const p = (l.tipo !== 'nao' && (l.bem as BemEncontrado | BemSobrando).problema) || null;
  if (p) {
    const obs = (l.bem as BemEncontrado | BemSobrando).obs;
    selos.push(
      <Selo key="p" tom={p === 'perdido' ? 'red' : 'amber'} title={obs}>
        {p === 'perdido' ? 'Extraviado' : 'Com defeito'}
      </Selo>
    );
  }

  const corpo = (
    <>
      <span className="rb-c rb-c-tombo">{tombo}</span>
      <span className="rb-c rb-c-rel">
        <span className="rb-lbl">Na relação</span>
        {relacao}
      </span>
      <span className="rb-c rb-c-app">
        <span className="rb-lbl">No app</span>
        {app}
      </span>
      <span className="rb-c rb-c-selos">{selos}</span>
    </>
  );
  return itemId != null ? (
    <button type="button" className={`rb-row rb-${l.tipo} clicavel`} onClick={() => onAbrirItem(itemId as number)} title="Abrir o item">
      {corpo}
    </button>
  ) : (
    <div className={`rb-row rb-${l.tipo}`}>{corpo}</div>
  );
}

// ---------------------------------------------------------------- importar (2 passos)

const CAMPOS: { campo: CampoRelacao; label: string; hint: string }[] = [
  { campo: 'tombo', label: 'Tombo', hint: 'número do patrimônio (obrigatório)' },
  { campo: 'descricao', label: 'Descrição', hint: 'o que é o bem' },
  { campo: 'local', label: 'Local', hint: 'sala ou ambiente' },
  { campo: 'estado', label: 'Estado', hint: 'conservação ou situação' },
];

const letra = (i: number) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

const SEPARADOR: Record<string, string> = { ';': 'ponto e vírgula', ',': 'vírgula', '\t': 'tabulação', '|': 'barra vertical' };

interface ImportarProps {
  relacaoAtual: RelacaoBens | null;
  onClose: () => void;
  onImportado: (bens: number) => void;
  onError: (err: unknown) => void;
}

export function ImportarRelacaoSheet({ relacaoAtual, onClose, onImportado, onError }: ImportarProps) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [previa, setPrevia] = useState<PreviaRelacao | null>(null);
  const [map, setMap] = useState<MapeamentoRelacao>({ tombo: null, descricao: null, local: null, estado: null });
  const [origem, setOrigem] = useState<OrigemRelacao>('suap');
  const [busy, setBusy] = useState<'' | 'lendo' | 'importando'>('');
  const [erro, setErro] = useState('');
  const [arrastando, setArrastando] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const ler = async (f: File, aba: string | null = null) => {
    setErro('');
    if (f.size > ARQUIVO_MAX) {
      setErro('Arquivo grande demais (máx. 15 MB). Exporte só os bens do setor.');
      return;
    }
    const s = ++seq.current;
    setBusy('lendo');
    try {
      const p = await api.previaRelacao(f, f.name, aba);
      if (s !== seq.current) return;
      setArquivo(f);
      setPrevia(p);
      setMap(p.mapeamento);
      setOrigem(p.origem);
    } catch (err) {
      if (s !== seq.current) return;
      if (err instanceof ApiError && err.status < 500 && err.status !== 401 && err.code !== 'sem_permissao') setErro(err.message);
      else onError(err);
    } finally {
      if (s === seq.current) setBusy('');
    }
  };

  const escolhido = (files: FileList | null) => {
    const f = files?.[0];
    if (f) ler(f);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setArrastando(false);
    escolhido(e.dataTransfer.files);
  };

  const trocarArquivo = () => {
    seq.current += 1;
    setPrevia(null);
    setArquivo(null);
    setErro('');
    setBusy('');
  };

  const col = previa && map.tombo != null ? previa.colunas[map.tombo] : null;
  const unicos = col ? col.tombos - col.repetidas : 0;
  const semTombo = previa && col ? previa.totalLinhas - col.tombos : 0;

  const importar = async () => {
    if (!arquivo || !previa || busy) return;
    if (map.tombo == null) {
      setErro('Escolha a coluna do tombo.');
      return;
    }
    if (!unicos) {
      setErro(`A coluna “${previa.cabecalhos[map.tombo]}” não tem nenhum tombo. Escolha a coluna com o número do patrimônio.`);
      return;
    }
    setErro('');
    setBusy('importando');
    try {
      const r = await api.importarRelacao(arquivo, arquivo.name, { mapeamento: map, origem, aba: previa.aba });
      onImportado(r.importacao.bens);
    } catch (err) {
      if (err instanceof ApiError && err.status < 500 && err.status !== 401 && err.code !== 'sem_permissao') setErro(err.message);
      else onError(err);
    } finally {
      setBusy('');
    }
  };

  const trocarCampo = (campo: CampoRelacao, v: string) => {
    const n = v === '' ? null : Number(v);
    setMap((m) => {
      const novo = { ...m, [campo]: n };
      // uma coluna, um campo: quem estava com ela fica sem
      if (n != null) for (const c of CAMPOS) if (c.campo !== campo && novo[c.campo] === n) novo[c.campo] = null;
      return novo;
    });
  };

  const usada = new Map<number, string>();
  for (const c of CAMPOS) if (map[c.campo] != null) usada.set(map[c.campo] as number, c.label);

  const formatoTexto = previa
    ? previa.formato === 'xlsx'
      ? `Planilha .xlsx${previa.aba ? ` · aba “${previa.aba}”` : ''}`
      : `Texto .csv · ${previa.codificacao ?? ''}${previa.separador ? ` · separado por ${SEPARADOR[previa.separador] ?? previa.separador}` : ''}`
    : '';

  return (
    <Sheet
      title="Importar relação de bens"
      sub={previa ? 'Confira as colunas antes de importar' : 'Carga patrimonial do SUAP ou uma planilha (.xlsx ou .csv)'}
      onClose={onClose}
      dirty={!!previa}
      escClose
      wide
      footer={
        previa ? (
          <>
            <button type="button" className="btn-cancel" onClick={trocarArquivo} disabled={busy === 'importando'}>
              Trocar arquivo
            </button>
            <div className="sheet-foot-spacer" />
            <button type="button" className="btn-save com-icone" onClick={importar} disabled={!!busy || map.tombo == null}>
              {busy === 'importando' ? 'Importando…' : `Importar ${plural(unicos, 'bem', 'bens')}`}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
            <div className="sheet-foot-spacer" />
          </>
        )
      }
    >
      {!previa ? (
        <div className="rb-passo1">
          <label
            className={`rb-drop${arrastando ? ' arrastando' : ''}${busy ? ' lendo' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setArrastando(true);
            }}
            onDragLeave={() => setArrastando(false)}
            onDrop={onDrop}
          >
            <input
              ref={input}
              type="file"
              className="rb-file"
              accept=".xlsx,.csv,.txt,text/csv,text/plain,text/comma-separated-values,application/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                escolhido(e.target.files);
                e.target.value = '';
              }}
              disabled={!!busy}
              aria-label="Arquivo da relação de bens"
            />
            <Icon name="sheet" size={30} />
            <span className="rb-drop-t">{busy ? 'Lendo o arquivo…' : 'Escolher arquivo'}</span>
            <span className="rb-drop-s only-desktop">ou arraste o arquivo para cá</span>
            <span className="rb-drop-s">.xlsx (Excel) ou .csv · até 15 MB e {fmtNum(50000)} linhas</span>
          </label>
          {erro && (
            <div className="reg-error" role="alert">
              {erro}
            </div>
          )}
          <p className="field-hint top">
            <b>No SUAP:</b> abra a lista de bens (inventário) sob responsabilidade do setor e exporte em planilha. O app
            acha sozinho as colunas de número (tombo), descrição, sala e estado de conservação; dá para trocar no passo
            seguinte.
          </p>
          <p className="field-hint top">
            <b>Planilha própria:</b> uma linha por bem, com uma coluna para o tombo. Linhas sem tombo ficam de fora; tombo
            repetido vale a 1ª linha.
          </p>
          {relacaoAtual && (
            <p className="field-hint warn">
              A relação atual ({relacaoAtual.arquivo}, importada em {fmtDateTime(relacaoAtual.importadoEm)} por{' '}
              {relacaoAtual.importadoPor}) será substituída.
            </p>
          )}
        </div>
      ) : (
        <div className="rb-passo2">
          <div className="rb-arq">
            <Icon name="sheet" size={18} />
            <div className="rb-arq-info">
              <div className="rb-arq-nome">{previa.arquivo}</div>
              <div className="rb-arq-sub">
                {formatoTexto} · {plural(previa.totalLinhas, 'linha', 'linhas')} · cabeçalho na linha {previa.linhaCabecalho}
              </div>
            </div>
          </div>

          {previa.abas.length > 1 && (
            <div>
              <label className="field-label" htmlFor="rb-aba">Aba da planilha</label>
              <select
                id="rb-aba"
                className="field-input"
                value={previa.aba ?? ''}
                disabled={!!busy}
                onChange={(e) => arquivo && ler(arquivo, e.target.value)}
              >
                {previa.abas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="field-label">De onde veio</div>
            <div className="seg-big rb-origem" role="radiogroup" aria-label="Origem da relação">
              {(['suap', 'planilha'] as OrigemRelacao[]).map((o) => (
                <button key={o} type="button" role="radio" aria-checked={origem === o} className={origem === o ? 'active' : ''} onClick={() => setOrigem(o)}>
                  {o === 'suap' ? 'Exportada do SUAP' : 'Outra planilha'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">Colunas</div>
            <div className="rb-map">
              {CAMPOS.map((c) => (
                <div key={c.campo} className="rb-map-campo">
                  <label className="rb-map-l" htmlFor={`rb-map-${c.campo}`}>
                    {c.label} <span className="rb-map-h">{c.hint}</span>
                  </label>
                  <select
                    id={`rb-map-${c.campo}`}
                    className={`field-input${c.campo === 'tombo' && map.tombo == null ? ' invalid' : ''}`}
                    value={map[c.campo] ?? ''}
                    onChange={(e) => trocarCampo(c.campo, e.target.value)}
                    data-campo={c.campo}
                  >
                    <option value="">{c.campo === 'tombo' ? '— escolha a coluna —' : '— não usar —'}</option>
                    {previa.cabecalhos.map((h, i) => (
                      <option key={i} value={i}>
                        {letra(i)} · {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            {col && (
              <div className={`rb-col-info${unicos ? '' : ' err'}`} role="status">
                {unicos ? (
                  <>
                    <b>{plural(unicos, 'bem', 'bens')}</b> com tombo
                    {semTombo > 0 && <> · {plural(semTombo, 'linha sem tombo fica', 'linhas sem tombo ficam')} de fora</>}
                    {col.repetidas > 0 && (
                      <>
                        {' '}· <span className="warn">{plural(col.repetidas, 'linha repete', 'linhas repetem')} tombo</span> (
                        {col.exemplosRepetidos.join(', ')}): vale a 1ª
                      </>
                    )}
                  </>
                ) : (
                  <>Esta coluna não tem nenhum tombo (número). Escolha a coluna com o número do patrimônio.</>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="field-label">
              Primeiras linhas <span className="opcional">{Math.min(previa.amostra.length, previa.totalLinhas)} de {fmtNum(previa.totalLinhas)}</span>
            </div>
            <div className="rb-amostra" tabIndex={0} aria-label="Primeiras linhas do arquivo">
              <table>
                <thead>
                  <tr>
                    {previa.cabecalhos.map((h, i) => (
                      <th key={i} className={usada.has(i) ? 'usada' : ''}>
                        {usada.has(i) && <span className="rb-tag">{usada.get(i)}</span>}
                        <span className="rb-th">{letra(i)} · {h}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previa.amostra.map((row, r) => (
                    <tr key={r}>
                      {row.map((v, i) => (
                        <td key={i} className={usada.has(i) ? 'usada' : ''}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {previa.relacaoAtual && (
            <p className="field-hint warn">
              Substitui a relação atual: {previa.relacaoAtual.arquivo} ({plural(previa.relacaoAtual.bens, 'bem', 'bens')}, importada
              em {fmtDateTime(previa.relacaoAtual.importadoEm)} por {previa.relacaoAtual.importadoPor}).
            </p>
          )}
          {erro && (
            <div className="reg-error" role="alert">
              {erro}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
