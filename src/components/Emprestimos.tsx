import { useMemo, useState } from 'react';
import type { Emprestimo, EstadoEmprestimo, Pessoa, TipoPessoa } from '../types';
import { ESTADO_EMPRESTIMO, TIPO_PESSOA, iniciais, normalizeName, prazoTexto, tipoPessoaLabel } from '../types';
import { Icon } from './Icons';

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

/** "2 un Mouse USB · Webcam (tombo 7001)" */
export function itensResumo(e: Emprestimo, max = 2): string {
  const partes = e.itens.map((l) => {
    const q = e.ativo ? l.pendente : l.qtd;
    return `${q > 1 ? `${q}× ` : ''}${l.item}${l.tombos ? ` (${l.tombos.split('\n')[0]})` : ''}`;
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

export function EmprestimosView({
  emprestimos,
  loaded,
  isMobile,
  onNovo,
  onOpen,
  onDevolver,
  onCobrar,
}: {
  emprestimos: Emprestimo[];
  loaded: boolean;
  isMobile: boolean;
  onNovo: () => void;
  onOpen: (id: number) => void;
  onDevolver: (id: number) => void;
  onCobrar: (lista: Emprestimo[]) => void;
}) {
  const [aba, setAba] = useState<Aba>('abertos');
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState<TipoPessoa | 'todos'>('todos');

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
      .filter((e) => tipo === 'todos' || e.pessoa.tipo === tipo)
      .filter(
        (e) =>
          !k ||
          normalizeName(
            [e.pessoa.nome, e.pessoa.login, e.pessoa.setor, e.pessoa.matricula, e.pessoa.email, e.responsavel?.nome ?? '', `#${e.id}`, e.finalidade,
              ...e.itens.flatMap((l) => [l.item, l.tombos])].join(' ')
          ).includes(k)
      )
      .sort((a, b) => ORDEM[a.estado] - ORDEM[b.estado] || (a.ativo ? a.prazo - b.prazo : (b.fechadoEm ?? 0) - (a.fechadoEm ?? 0)));
  }, [emprestimos, aba, tipo, busca]);

  if (!loaded) {
    return <div className="skeleton"><div className="sk sk-search" /><div className="sk" style={{ height: 300, borderRadius: 12 }} /></div>;
  }

  return (
    <>
      <div className="summary emp-summary">
        <button type="button" className={`summary-card emp-card${aba === 'abertos' ? ' active' : ''}`} onClick={() => setAba('abertos')}>
          <div className="summary-label">Em aberto</div>
          <div className="summary-value">{cont.abertos}</div>
          <div className="summary-sub">{unidadesFora} {unidadesFora === 1 ? 'unidade fora' : 'unidades fora'}</div>
        </button>
        <button type="button" className={`summary-card emp-card late${cont.atrasados ? ' has' : ''}${aba === 'atrasados' ? ' active' : ''}`} onClick={() => setAba('atrasados')}>
          <div className="summary-label">Atrasados</div>
          <div className="summary-value">{cont.atrasados}</div>
          <div className="summary-sub">{cont.atrasados ? 'passaram do prazo' : 'nenhum atraso'}</div>
        </button>
        <button type="button" className={`summary-card emp-card warn${cont.hoje ? ' has' : ''}${aba === 'hoje' ? ' active' : ''}`} onClick={() => setAba('hoje')}>
          <div className="summary-label">Vencem hoje</div>
          <div className="summary-value">{cont.hoje}</div>
          <div className="summary-sub">devolver até o fim do dia</div>
        </button>
        <button type="button" className={`summary-card emp-card${aba === 'devolvidos' ? ' active' : ''}`} onClick={() => setAba('devolvidos')}>
          <div className="summary-label">Devolvidos</div>
          <div className="summary-value">{devolvidos30}</div>
          <div className="summary-sub">nos últimos 30 dias</div>
        </button>
      </div>

      <div className="toolbar">
        <div className="toolbar-row emp-toolbar">
          <label className="search-wrap">
            <Icon name="search" />
            <input
              className="search-input"
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar pessoa, turma, item, tombo…"
              aria-label="Buscar empréstimos"
            />
          </label>
          <select className="category-select" value={tipo} onChange={(e) => setTipo(e.target.value as TipoPessoa | 'todos')} aria-label="Tipo de pessoa">
            <option value="todos">Todas as pessoas</option>
            {TIPO_PESSOA.map((t) => (
              <option key={t.value} value={t.value}>{t.plural}</option>
            ))}
          </select>
          {atrasados.length > 0 && (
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
              onClick={() => setAba(a.v)}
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
          <div className="empty-actions">
            <button className="empty-new-btn" onClick={onNovo}>+ Novo empréstimo</button>
          </div>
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
                <Avatar nome={e.pessoa.nome} tipo={e.pessoa.tipo} />
                <div className="emp-pessoa-txt">
                  <div className="emp-nome">{e.pessoa.nome}</div>
                  <div className="emp-sub">
                    <TipoBadge tipo={e.pessoa.tipo} />
                    {e.pessoa.setor && <span>{e.pessoa.setor}</span>}
                  </div>
                  {e.responsavel && (
                    <div className="emp-resp" title="Professor(a) responsável">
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
                {e.ativo && (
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
export function PessoaChip({ p, onRemove }: { p: Partial<Pessoa> & { nome: string; tipo: string }; onRemove?: () => void }) {
  return (
    <div className="pessoa-chip">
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
    </div>
  );
}
