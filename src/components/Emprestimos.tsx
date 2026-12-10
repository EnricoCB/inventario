import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Emprestimo, EstadoEmprestimo, PendenciasContagem, Pessoa, TipoPessoa } from '../types';
import { ESTADO_EMPRESTIMO, TIPO_PESSOA, iniciais, normalizeName, prazoTexto, tipoPessoaLabel } from '../types';
import { Icon } from './Icons';
import { usePerm } from '../permissoes';

// Referências (Mobbin): Deel/Vanta/Twingate — dono do equipamento com avatar na linha e "Send bulk
// reminder"; Zillow — abas com contagem "All (1)"; Turo — pílula de status colorida por estado.

export function Avatar({ nome, tipo, size = 'md' }: { nome: string; tipo: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`p-avatar t-${tipo} ${size}`} aria-hidden="true">
      {iniciais(nome)}
    </span>
  );
}

export function TipoBadge({ tipo }: { tipo: string }) {
  return <span className={`tipo-badge t-${tipo}`}>{tipoPessoaLabel(tipo)}</span>;
}

export function EstadoPill({ e }: { e: Pick<Emprestimo, 'estado' | 'parcial'> }) {
  const info = ESTADO_EMPRESTIMO[e.estado];
  return (
    <span className={`estado-pill ${info.tone}`}>
      <span className="estado-dot" />
      {info.label}
      {e.parcial && <span className="estado-parcial"> · parcial</span>}
    </span>
  );
}

/** Selo discreto na busca de pessoas: "1 atrasado" (vermelho), senão "1 em aberto" / "1 ocorrência". */
export function SeloPendencia({ p }: { p?: PendenciasContagem | null }) {
  if (!p) return null;
  const selos: [string, string][] = [];
  if (p.atrasados) selos.push(['late', `${p.atrasados} ${p.atrasados === 1 ? 'atrasado' : 'atrasados'}`]);
  else if (p.abertos) selos.push(['open', `${p.abertos} em aberto`]);
  if (p.ocorrencias) selos.push(['issue', `${p.ocorrencias} ${p.ocorrencias === 1 ? 'ocorrência' : 'ocorrências'}`]);
  return (
    <>
      {selos.map(([tom, t]) => (
        <span key={tom} className={`selo-pend ${tom}`} title={tom === 'issue' ? 'Perda ou defeito nos últimos 12 meses' : undefined}>
          {t}
        </span>
      ))}
    </>
  );
}

/** "2 un Mouse USB · Webcam (tombo 7001)" */
export function itensResumo(e: Emprestimo, max = 2): string {
  const partes = e.itens
    .filter((l) => !e.ativo || l.pendente > 0)
    .map((l) => {
      const q = e.ativo ? l.pendente : l.qtd;
      // em aberto: só os tombos que ainda estão com a pessoa
      const tb = e.ativo ? l.tombosFora?.join(', ') : l.tombos.split('\n')[0];
      return `${q > 1 ? `${q}× ` : ''}${l.item}${tb ? ` (${tb})` : ''}`;
    });
  const vis = partes.slice(0, max).join(' · ');
  return partes.length > max ? `${vis} · +${partes.length - max}` : vis;
}

type Aba = 'abertos' | 'atrasados' | 'hoje' | 'devolvidos' | 'todos';
const ABAS: { v: Aba; l: string }[] = [
  { v: 'abertos', l: 'Em aberto' },
  { v: 'atrasados', l: 'Atrasados' },
  { v: 'hoje', l: 'Vencem hoje' },
  { v: 'devolvidos', l: 'Devolvidos' },
  { v: 'todos', l: 'Todos' },
];

const naAba = (e: Emprestimo, a: Aba) =>
  a === 'todos' ||
  (a === 'abertos' && e.ativo) ||
  (a === 'atrasados' && e.estado === 'atrasado') ||
  (a === 'hoje' && e.estado === 'vence_hoje') ||
  (a === 'devolvidos' && (e.estado === 'devolvido' || e.estado === 'devolvido_ocorrencia'));

const ORDEM: Record<EstadoEmprestimo, number> = { atrasado: 0, vence_hoje: 1, em_dia: 2, devolvido_ocorrencia: 3, devolvido: 4, cancelado: 5 };

// ---------------------------------------------------------------- agenda de devoluções

const DIAS_AGENDA = 7;
const dia0 = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const isoDe = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** dia do prazo, ou 'depois' quando passa da janela da agenda */
function chaveDia(prazo: number) {
  const hoje = dia0(Date.now());
  const n = Math.round((dia0(prazo) - hoje) / 86400000);
  return n >= DIAS_AGENDA ? 'depois' : isoDe(prazo);
}
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/**
 * Agenda das devoluções: uma coluna por dia (atrasados, hoje, amanhã… e "depois"), com quantos voltam e
 * quem traz. Clicar num dia filtra a lista. Substitui os cartões de número (que só repetiam as abas).
 */
function Agenda({
  emprestimos,
  dia,
  onDia,
  unidadesFora,
  devolvidos30,
  abaAtrasados,
}: {
  emprestimos: Emprestimo[];
  dia: string | null;
  onDia: (d: string) => void;
  unidadesFora: number;
  devolvidos30: number;
  abaAtrasados: boolean;
}) {
  const ativos = emprestimos.filter((e) => e.ativo);
  const hoje = dia0(Date.now());
  const colunas: { key: string; titulo: string; sub: string; tom: string; lista: Emprestimo[] }[] = [];
  const atrasados = ativos.filter((e) => e.estado === 'atrasado');
  colunas.push({
    key: 'atrasados',
    titulo: 'Atrasados',
    sub: atrasados.length ? `há até ${Math.max(...atrasados.map((e) => e.diasAtraso))} d` : 'nenhum',
    tom: atrasados.length ? 'late' : 'zero',
    lista: atrasados,
  });
  for (let i = 0; i < DIAS_AGENDA; i++) {
    const ms = hoje + i * 86400000 + 12 * 3600000;
    const d = new Date(ms);
    const key = isoDe(ms);
    const lista = ativos.filter((e) => e.estado !== 'atrasado' && chaveDia(e.prazo) === key);
    colunas.push({
      key,
      titulo: i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : SEMANA[d.getDay()],
      sub: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
      tom: i === 0 ? (lista.length ? 'today' : 'zero') : lista.length ? 'ok' : 'zero',
      lista,
    });
  }
  const depois = ativos.filter((e) => e.estado !== 'atrasado' && chaveDia(e.prazo) === 'depois');
  colunas.push({ key: 'depois', titulo: 'Depois', sub: depois.length ? 'mais de 1 semana' : '—', tom: depois.length ? 'ok' : 'zero', lista: depois });

  return (
    <section className="agenda" aria-label="Agenda de devoluções">
      <div className="agenda-head">
        <div>
          <h2 className="agenda-title">Devoluções</h2>
          <div className="agenda-sub">
            <b>{ativos.length}</b> {ativos.length === 1 ? 'empréstimo aberto' : 'empréstimos abertos'} · <b>{unidadesFora}</b>{' '}
            {unidadesFora === 1 ? 'unidade fora' : 'unidades fora'}
            <span className="so-desk"> · {devolvidos30} {devolvidos30 === 1 ? 'devolvido' : 'devolvidos'} em 30 dias</span>
          </div>
        </div>
        {dia && (
          <button type="button" className="link-btn" onClick={() => onDia(dia)}>
            Ver todos os dias
          </button>
        )}
      </div>
      <div className="agenda-dias" role="list">
        {colunas.map((c) => {
          const ativo = c.key === 'atrasados' ? abaAtrasados : dia === c.key;
          const qtd = c.lista.length;
          return (
            <button
              key={c.key}
              type="button"
              role="listitem"
              className={`agenda-dia ${c.tom}${ativo ? ' active' : ''}${c.key === 'atrasados' ? ' sep' : ''}`}
              onClick={() => onDia(c.key)}
              disabled={!qtd && !ativo}
              aria-pressed={ativo}
              aria-label={`${c.titulo} ${c.sub}: ${qtd} ${qtd === 1 ? 'devolução' : 'devoluções'}`}
            >
              <span className="agenda-dia-t">{c.titulo}</span>
              <span className="agenda-dia-s">{c.sub}</span>
              <span className="agenda-dia-n">{qtd || '·'}</span>
              <span className="agenda-rostos">
                {c.lista.slice(0, 3).map((e) => (
                  <Avatar key={e.id} nome={e.pessoa.nome} tipo={e.pessoa.tipo} size="sm" />
                ))}
                {qtd > 3 && <span className="agenda-mais">+{qtd - 3}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function EmprestimosView({
  emprestimos,
  loaded,
  isMobile,
  onNovo,
  onOpen,
  onDevolver,
  onCobrar,
  onPessoa,
  onCodigo,
  onScan,
  filtro,
}: {
  emprestimos: Emprestimo[];
  loaded: boolean;
  isMobile: boolean;
  onNovo: () => void;
  onOpen: (id: number) => void;
  onDevolver: (id: number) => void;
  onCobrar: (lista: Emprestimo[]) => void;
  /** histórico da pessoa (toque no avatar ou, no computador, no nome) */
  onPessoa: (pessoaId: number) => void;
  /**
   * Enter na busca (o leitor USB digita o código e aperta Enter): tombo ou etiqueta de um empréstimo em
   * aberto abre a devolução. false = não era código: o texto fica como filtro.
   */
  onCodigo: (texto: string) => boolean;
  /** Ler código por foto */
  onScan: () => void;
  /**
   * filtro pedido pelo leitor (vários empréstimos com o mesmo item; '' limpa a busca); n muda a cada
   * pedido; focar: a busca volta a ter o foco (computador), pronta para a próxima leitura
   */
  filtro: { texto: string; n: number; focar?: boolean };
}) {
  const perm = usePerm();
  const [aba, setAba] = useState<Aba>('abertos');
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState<TipoPessoa | 'todos'>('todos');
  /** dia escolhido na agenda (chave yyyy-mm-dd ou 'depois') */
  const [dia, setDia] = useState<string | null>(null);
  const buscaRef = useRef<HTMLInputElement>(null);
  /** o filtro do leitor fica selecionado: a próxima leitura da pistola o substitui (não emenda no texto) */
  const selecionar = useRef(false);
  useEffect(() => {
    if (!filtro.n) return;
    setBusca(filtro.texto);
    if (filtro.texto) {
      setAba('abertos');
      setDia(null);
      setTipo('todos');
      selecionar.current = document.activeElement === buscaRef.current;
    }
    if (filtro.focar && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
      requestAnimationFrame(() => buscaRef.current?.focus());
    }
  }, [filtro]);
  useLayoutEffect(() => {
    if (!selecionar.current) return;
    selecionar.current = false;
    buscaRef.current?.select();
  }, [busca]);

  const cont = useMemo(() => {
    const c: Record<Aba, number> = { abertos: 0, atrasados: 0, hoje: 0, devolvidos: 0, todos: emprestimos.length };
    for (const e of emprestimos) for (const a of ['abertos', 'atrasados', 'hoje', 'devolvidos'] as Aba[]) if (naAba(e, a)) c[a] += 1;
    return c;
  }, [emprestimos]);
  const unidadesFora = emprestimos.reduce((n, e) => n + (e.ativo ? e.pendente : 0), 0);
  const trintaDias = Date.now() - 30 * 86400000;
  const devolvidos30 = emprestimos.filter((e) => e.fechadoEm && !e.cancelado && e.fechadoEm >= trintaDias).length;
  const atrasados = emprestimos.filter((e) => e.estado === 'atrasado');

  const lista = useMemo(() => {
    const k = normalizeName(busca);
    return emprestimos
      .filter((e) => naAba(e, aba))
      .filter((e) => !dia || (e.ativo && e.estado !== 'atrasado' && chaveDia(e.prazo) === dia))
      .filter((e) => tipo === 'todos' || e.pessoa.tipo === tipo)
      .filter(
        (e) =>
          !k ||
          normalizeName(
            [e.pessoa.nome, e.pessoa.login, e.pessoa.setor, e.pessoa.matricula, e.pessoa.email, e.responsavel?.nome ?? '', `#${e.id}`, e.finalidade, e.kitNome ?? '',
              ...e.itens.flatMap((l) => [l.item, l.tombos])].join(' ')
          ).includes(k)
      )
      .sort((a, b) => ORDEM[a.estado] - ORDEM[b.estado] || (a.ativo ? a.prazo - b.prazo : (b.fechadoEm ?? 0) - (a.fechadoEm ?? 0)));
  }, [emprestimos, aba, tipo, busca, dia]);

  if (!loaded) {
    return <div className="skeleton"><div className="sk sk-search" /><div className="sk" style={{ height: 300, borderRadius: 12 }} /></div>;
  }

  return (
    <>
      <Agenda
        emprestimos={emprestimos}
        dia={dia}
        onDia={(d) => {
          if (d === 'atrasados') { setDia(null); setAba(aba === 'atrasados' ? 'abertos' : 'atrasados'); return; }
          setAba('abertos');
          setDia(dia === d ? null : d);
        }}
        unidadesFora={unidadesFora}
        devolvidos30={devolvidos30}
        abaAtrasados={aba === 'atrasados'}
      />

      <div className="toolbar">
        <div className="toolbar-row emp-toolbar">
          <label className="search-wrap">
            <Icon name="search" />
            <input
              ref={buscaRef}
              className="search-input"
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && onCodigo(e.currentTarget.value)) e.preventDefault();
              }}
              placeholder={
                isMobile
                  ? 'Buscar pessoa, item, tombo…'
                  : perm.pode('emprestimo.devolver')
                    ? 'Buscar pessoa, turma, item ou bipe o tombo para devolver'
                    : 'Buscar pessoa, turma, item ou tombo'
              }
              aria-label="Buscar empréstimos"
              enterKeyHint="search"
            />
          </label>
          <button
            type="button"
            className="icon-btn"
            onClick={onScan}
            title={perm.pode('emprestimo.devolver') ? 'Ler código para devolver (foto da etiqueta ou do tombo)' : 'Ler código (foto da etiqueta ou do tombo)'}
            aria-label="Ler código"
          >
            <Icon name="scan" />
          </button>
          <select className="category-select" value={tipo} onChange={(e) => setTipo(e.target.value as TipoPessoa | 'todos')} aria-label="Tipo de pessoa">
            <option value="todos">Todas as pessoas</option>
            {TIPO_PESSOA.map((t) => (
              <option key={t.value} value={t.value}>{t.plural}</option>
            ))}
          </select>
          {atrasados.length > 0 && perm.pode('emprestimo.anotar') && (
            <button type="button" className="icon-btn cobrar-btn" onClick={() => onCobrar(atrasados)} title="E-mail para todos os atrasados">
              <Icon name="mail" /> <span>Cobrar atrasados</span>
            </button>
          )}
        </div>
        <div className="filter-pills" role="tablist" aria-label="Situação">
          {ABAS.map((a) => (
            <button
              key={a.v}
              type="button"
              role="tab"
              aria-selected={aba === a.v}
              className={`pill emp-tab${aba === a.v ? ' active' : ''}${a.v === 'atrasados' && cont.atrasados ? ' late' : ''}`}
              onClick={() => { setAba(a.v); setDia(null); }}
            >
              {a.l} <span className="state-chip-count">{cont[a.v]}</span>
            </button>
          ))}
        </div>
      </div>

      {emprestimos.length === 0 ? (
        <div className="empty-state all">
          <div className="empty-illu"><Icon name="loan" size={30} /></div>
          <div className="empty-title">Nenhum empréstimo ainda</div>
          <div className="empty-text">Registre aqui quando um notebook, projetor ou cabo sair com alguém — e quando voltar.</div>
          {perm.pode('emprestimo.criar') && (
            <div className="empty-actions">
              <button className="empty-new-btn" onClick={onNovo}>+ Novo empréstimo</button>
            </div>
          )}
        </div>
      ) : lista.length === 0 ? (
        <div className="empty-state">
          <div className="empty-title">Nada por aqui</div>
          <div className="empty-text">
            {busca ? `Nenhum empréstimo com "${busca}" nesta aba.` : aba === 'atrasados' ? 'Nenhum empréstimo atrasado. 🎉' : 'Nenhum empréstimo nesta aba.'}
          </div>
        </div>
      ) : (
        <div className={`emp-list${isMobile ? ' mobile' : ''}`}>
          {!isMobile && (
            <div className="emp-head">
              <span>Pessoa</span>
              <span>Itens</span>
              <span>Saída</span>
              <span>Situação</span>
              <span />
            </div>
          )}
          {lista.map((e) => (
            <div key={e.id} className={`emp-row est-${e.estado}`} onClick={() => onOpen(e.id)} role="button" tabIndex={0} onKeyDown={(ev) => ev.key === 'Enter' && onOpen(e.id)}>
              <div className="emp-pessoa">
                <button
                  type="button"
                  className="emp-avatar-btn"
                  aria-label={`Histórico de ${e.pessoa.nome}`}
                  title="Histórico da pessoa"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onPessoa(e.pessoa.id);
                  }}
                  onKeyDown={(ev) => ev.stopPropagation()}
                >
                  <Avatar nome={e.pessoa.nome} tipo={e.pessoa.tipo} />
                </button>
                <div className="emp-pessoa-txt">
                  {isMobile ? (
                    <div className="emp-nome">{e.pessoa.nome}</div>
                  ) : (
                    <button
                      type="button"
                      className="emp-nome emp-nome-btn"
                      title="Histórico da pessoa"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onPessoa(e.pessoa.id);
                      }}
                      onKeyDown={(ev) => ev.stopPropagation()}
                    >
                      {e.pessoa.nome}
                    </button>
                  )}
                  <div className="emp-sub">
                    <TipoBadge tipo={e.pessoa.tipo} />
                    {e.pessoa.setor && <span>{e.pessoa.setor}</span>}
                  </div>
                  {e.responsavel && (
                    <div className="emp-resp" title={e.responsavel.tipo === 'funcionario' ? 'Servidor(a) responsável' : 'Professor(a) responsável'}>
                      Resp.: {e.responsavel.nome}
                    </div>
                  )}
                </div>
              </div>
              <div className="emp-itens" title={itensResumo(e, 99)}>
                {itensResumo(e)}
                <span className="emp-num">#{e.id}</span>
              </div>
              <div className="emp-saida">
                {new Date(e.saiuEm).toLocaleDateString('pt-BR')}
                <span className="emp-por">por {e.criadoPor}</span>
              </div>
              <div className="emp-status">
                <EstadoPill e={e} />
                <span className="emp-prazo">{prazoTexto(e)}</span>
              </div>
              <div className="emp-acao">
                {e.ativo && perm.pode('emprestimo.devolver') && (
                  <button
                    type="button"
                    className="btn-secondary emp-devolver"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onDevolver(e.id);
                    }}
                  >
                    <Icon name="undo" size={16} /> Devolver
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Cartão da pessoa escolhida (chip removível, como o "Send to" do Lyft). */
export function PessoaChip({
  p,
  onRemove,
  onAbrir,
}: {
  p: Partial<Pessoa> & { nome: string; tipo: string };
  onRemove?: () => void;
  /** tocar no cartão abre o histórico da pessoa */
  onAbrir?: () => void;
}) {
  const Tag = onAbrir ? 'button' : 'div';
  return (
    <Tag
      className={`pessoa-chip${onAbrir ? ' clicavel' : ''}`}
      {...(onAbrir ? { type: 'button' as const, onClick: onAbrir, title: 'Ver o histórico da pessoa' } : {})}
    >
      <Avatar nome={p.nome} tipo={p.tipo} size="lg" />
      <div className="pessoa-chip-txt">
        <div className="pessoa-chip-nome">
          {p.nome} {p.fonte === 'ad' && <span className="ad-tag" title="Dados do Active Directory">AD</span>}
        </div>
        <div className="pessoa-chip-sub">
          <TipoBadge tipo={p.tipo} />
          {[p.setor, p.login, p.matricula && `mat. ${p.matricula}`].filter(Boolean).join(' · ')}
        </div>
        {p.email && <div className="pessoa-chip-mail">{p.email}</div>}
      </div>
      {onRemove && (
        <button type="button" className="pessoa-chip-x" onClick={onRemove} aria-label="Trocar pessoa">
          <Icon name="x" size={16} />
        </button>
      )}
      {onAbrir && (
        <span className="pessoa-chip-hist">
          <Icon name="history" size={15} /> <span>Histórico</span>
          <Icon name="chevron" size={14} />
        </span>
      )}
    </Tag>
  );
}
