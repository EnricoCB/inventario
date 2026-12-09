import { useEffect, useMemo, useRef, useState } from 'react';
import type { Andamento, Item, Lev, Movement, Resumo, Unidades } from '../types';
import { api, ApiError, downloads } from '../api';
import { naoEncontrados, resumoPreview, type NaoEncontrado } from '../lev';
import { REDUNDANT_NOTES, fmtDate, fmtDateTime, fmtNum, moveDelta, moveDetail } from '../format';
import { Sheet } from './Sheet';

/** Resultado do encerramento, para a tela "Levantamento encerrado". */
export interface EncerrarResult {
  levantamento: Lev;
  aviso: string | null;
  /** a planilha foi baixada automaticamente */
  baixou: boolean;
}

const plural = (n: number, um: string, varios: string) => `${fmtNum(n)} ${n === 1 ? um : varios}`;

/** Movimentos 'zerar' do levantamento (para listar os ainda não encontrados). */
function useZerar(levId: number, onAuthError: (err: unknown) => void): Movement[] | null {
  const [zerar, setZerar] = useState<Movement[] | null>(null);
  const onErr = useRef(onAuthError);
  onErr.current = onAuthError;
  useEffect(() => {
    let alive = true;
    api
      .movements({ levId, kind: 'zerar' })
      .then((m) => alive && setZerar(m))
      .catch((err) => {
        if (!alive) return;
        setZerar([]);
        if (err instanceof ApiError && err.status === 401) onErr.current(err);
      });
    return () => {
      alive = false;
    };
  }, [levId]);
  return zerar;
}

// ---------- blocos comuns ----------

/** Tipos · Bons · Com defeito · Para descarte · (Emprestado) · Total */
function StatCells({ tipos, u }: { tipos: number; u: Unidades }) {
  const emp = u.emprestado ?? 0;
  return (
    <div className={`lev-stats${emp > 0 ? ' com-emp' : ''}`}>
      <div className="sit-cell lev-stat-tipos">
        <div className="sit-label">Tipos de item</div>
        <div className="sit-value">{fmtNum(tipos)}</div>
      </div>
      <div className="sit-cell">
        <div className="sit-label">Bons</div>
        <div className="sit-value">{fmtNum(u.uso)}</div>
      </div>
      <div className={`sit-cell amber${u.defeito ? ' on' : ''}`}>
        <div className="sit-label">Com defeito</div>
        <div className="sit-value">{fmtNum(u.defeito)}</div>
      </div>
      <div className={`sit-cell neutral${u.descarte ? ' on' : ''}`}>
        <div className="sit-label">Para descarte</div>
        <div className="sit-value">{fmtNum(u.descarte)}</div>
      </div>
      {emp > 0 && (
        <div className="sit-cell emp on" title="Fora, com alguém (empréstimos em aberto): conta no total">
          <div className="sit-label">Emprestado</div>
          <div className="sit-value">{fmtNum(emp)}</div>
        </div>
      )}
      <div className="sit-cell lev-stat-total">
        <div className="sit-label">Total de unidades</div>
        <div className="sit-value">{fmtNum(u.total)}</div>
      </div>
    </div>
  );
}

interface GroupRow extends Unidades {
  key: string;
  name: string;
  sub?: string;
}

/** Tabela compacta: nome (+ linha de apoio) | Bons | Defeito | Descarte | (Emprest.) | Total */
function GroupTable({ title, nameLabel, rows, empty }: { title: string; nameLabel: string; rows: GroupRow[]; empty: string }) {
  const comEmp = rows.some((r) => (r.emprestado ?? 0) > 0);
  return (
    <section className="lev-sec">
      <div className="lev-sec-title">{title}</div>
      {rows.length === 0 ? (
        <div className="lev-empty">{empty}</div>
      ) : (
        <div className={`grp-table${comEmp ? ' com-emp' : ''}`} role="table" aria-label={title}>
          <div className="grp-row head" role="row">
            <span role="columnheader">{nameLabel}</span>
            <span role="columnheader">Bons</span>
            {comEmp ? (
              // 5 colunas no celular: rótulos curtos (o inteiro fica no title / leitor de tela)
              <>
                <span role="columnheader" title="Com defeito" aria-label="Com defeito">
                  <span className="only-desktop">Defeito</span><span className="only-mobile">Def.</span>
                </span>
                <span role="columnheader" title="Para descarte" aria-label="Para descarte">
                  <span className="only-desktop">Descarte</span><span className="only-mobile">Desc.</span>
                </span>
                <span role="columnheader" title="Emprestado" aria-label="Emprestado">
                  <span className="only-desktop">Emprest.</span><span className="only-mobile">Emp.</span>
                </span>
              </>
            ) : (
              <>
                <span role="columnheader">Defeito</span>
                <span role="columnheader">Descarte</span>
              </>
            )}
            <span role="columnheader">Total</span>
          </div>
          {rows.map((r) => (
            <div key={r.key} className="grp-row" role="row">
              <div className="grp-name" role="cell">
                <div className="grp-name-text" title={r.name}>{r.name}</div>
                {r.sub && <div className="grp-sub">{r.sub}</div>}
              </div>
              <span role="cell" className="grp-num">{fmtNum(r.uso)}</span>
              <span role="cell" className={`grp-num${r.defeito ? ' amber' : ' dim'}`}>{fmtNum(r.defeito)}</span>
              <span role="cell" className={`grp-num${r.descarte ? ' neutral' : ' dim'}`}>{fmtNum(r.descarte)}</span>
              {comEmp && (
                <span role="cell" className={`grp-num${r.emprestado ? ' emp' : ' dim'}`}>{fmtNum(r.emprestado ?? 0)}</span>
              )}
              <span role="cell" className="grp-num total">{fmtNum(r.total)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const NF_LIMIT = 8;

function NaoEncontradosList({ list, title, hint }: { list: NaoEncontrado[]; title: string; hint: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, NF_LIMIT);
  return (
    <section className="lev-sec">
      <div className="lev-sec-title">
        {title} <span className="pat-count">{list.length}</span>
      </div>
      <div className="lev-sec-hint">{hint}</div>
      <div className="nf-list">
        {shown.map((n) => (
          <div key={n.id} className="nf-row">
            <span className="nf-name">{n.name}</span>
            <span className="nf-cat">{n.category}</span>
            <span className="nf-antes">
              antes: {fmtNum(n.antes)}
              {(n.emprestadoAntes ?? 0) > 0 && <> ({fmtNum(n.emprestadoAntes ?? 0)} emprestado)</>}
            </span>
          </div>
        ))}
      </div>
      {list.length > NF_LIMIT && !all && (
        <button type="button" className="link-btn" onClick={() => setAll(true)}>
          Mostrar todos ({list.length})
        </button>
      )}
    </section>
  );
}

function UltimosList({ moves }: { moves: Movement[] }) {
  return (
    <section className="lev-sec">
      <div className="lev-sec-title">Últimos registros</div>
      {moves.length === 0 ? (
        <div className="lev-empty">Nenhum registro ainda.</div>
      ) : (
        <div className="hist-list">
          {moves.map((m) => {
            const d = moveDelta(m);
            const detail = moveDetail(m);
            return (
              <div key={m.id} className="hist-row">
                <div className={`hist-delta ${d.cls}`}>{d.text}</div>
                <div className="hist-body">
                  <div className="hist-label lev-move-item">{m.item}</div>
                  {detail && <div className="hist-detail">{detail}</div>}
                  {m.note && !REDUNDANT_NOTES.has(m.note) && <div className="hist-note">“{m.note}”</div>}
                </div>
                <div className="hist-meta">
                  {fmtDate(m.ts)} · {m.who}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Resumo do levantamento (prévia ao encerrar, tela de encerrado e histórico). */
export function ResumoView({ resumo }: { resumo: Resumo }) {
  const pessoas = resumo.porPessoa.length;
  return (
    <div className="lev-body">
      <StatCells tipos={resumo.tipos} u={resumo.unidades} />
      <div className="lev-line">
        {plural(resumo.registros, 'registro', 'registros')}
        {pessoas > 0 && <> de {plural(pessoas, 'pessoa', 'pessoas')}</>} ·{' '}
        {plural(resumo.tiposRegistrados, 'tipo registrado', 'tipos registrados')}
        {resumo.zerados > 0 && <> · {plural(resumo.zerados, 'item zerado', 'itens zerados')} ao iniciar</>}
      </div>
      {resumo.naoEncontrados.length > 0 && (
        <NaoEncontradosList
          list={resumo.naoEncontrados}
          title="Não encontrados"
          hint="Tinham quantidade antes do levantamento e não foram registrados (ficam com 0)."
        />
      )}
      <GroupTable
        title="Por categoria"
        nameLabel="Categoria"
        empty="Nenhum item com quantidade."
        rows={resumo.porCategoria.map((g) => ({ key: g.categoria, name: g.categoria, sub: plural(g.tipos, 'tipo', 'tipos'), ...g }))}
      />
      <GroupTable
        title="Por local"
        nameLabel="Local"
        empty="Nenhum item com quantidade."
        rows={resumo.porLocal.map((g) => ({ key: g.local, name: g.local, sub: plural(g.tipos, 'tipo', 'tipos'), ...g }))}
      />
      <GroupTable
        title="Registrado por pessoa"
        nameLabel="Pessoa"
        empty="Ninguém registrou material neste levantamento."
        rows={resumo.porPessoa.map((g) => ({
          key: g.who,
          name: g.who,
          sub: `${plural(g.registros, 'registro', 'registros')} · ${plural(g.tipos, 'tipo', 'tipos')}`,
          ...g,
        }))}
      />
    </div>
  );
}

// ---------- Andamento ----------

interface AndamentoProps {
  lev: Lev;
  andamento: Andamento | null;
  items: Item[];
  /** ausente: o perfil não pode encerrar (o botão some) */
  onEncerrar?: () => void;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function AndamentoModal({ lev, andamento, items, onEncerrar, onClose, onAuthError }: AndamentoProps) {
  const zerar = useZerar(lev.id, onAuthError);
  const nf = useMemo(() => (zerar ? naoEncontrados(zerar, items) : null), [zerar, items]);
  const a = andamento;

  return (
    <Sheet
      wide
      title="Andamento do levantamento"
      sub={lev.titulo}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
          <div className="sheet-foot-spacer" />
          <a className="btn-secondary btn-link" href={downloads.levPlanilha(lev.id)} download>Baixar planilha</a>
          {onEncerrar && (
            <button type="button" className="btn-save" onClick={onEncerrar}>
              Encerrar<span className="only-desktop"> levantamento</span>
            </button>
          )}
        </>
      }
    >
      {!a ? (
        <div className="lev-empty">Carregando…</div>
      ) : (
        <div className="lev-body">
          <div className="lev-line">
            Aberto em {fmtDateTime(lev.startedAt)} por {lev.startedBy}
          </div>
          <div className="lev-cap">Posição atual</div>
          <StatCells tipos={a.estoque.tipos} u={a.estoque} />
          <div className="lev-line">
            {plural(a.registros, 'registro', 'registros')}
            {a.porPessoa.length > 0 && <> de {plural(a.porPessoa.length, 'pessoa', 'pessoas')}</>} ·{' '}
            {plural(a.tipos, 'tipo registrado', 'tipos registrados')}
            {a.zerados > 0 && (
              <>
                {' '}· {plural(a.zerados, 'item zerado', 'itens zerados')} ao iniciar,{' '}
                <b className={a.aindaNaoEncontrados ? 'amber-text' : ''}>{fmtNum(a.aindaNaoEncontrados)}</b> ainda não{' '}
                {a.aindaNaoEncontrados === 1 ? 'encontrado' : 'encontrados'}
              </>
            )}
          </div>
          {(a.unidades.uso !== a.estoque.uso ||
            a.unidades.defeito !== a.estoque.defeito ||
            a.unidades.descarte !== a.estoque.descarte) && (
            <div className="field-hint">
              “Por local” e “Por pessoa” somam só os registros ({fmtNum(a.unidades.uso)} bons ·{' '}
              {fmtNum(a.unidades.defeito)} defeito · {fmtNum(a.unidades.descarte)} descarte). A posição atual também
              inclui mudanças de situação e entradas/saídas feitas durante o levantamento.
            </div>
          )}
          <GroupTable
            title="Por categoria"
            nameLabel="Categoria"
            empty="Nenhum registro ainda."
            rows={a.porCategoria.map((g) => ({
              key: g.categoria,
              name: g.categoria,
              sub: `${plural(g.tipos, 'tipo', 'tipos')} · ${plural(g.registros, 'registro', 'registros')}`,
              ...g,
            }))}
          />
          <GroupTable
            title="Por local"
            nameLabel="Local"
            empty="Nenhum registro ainda."
            rows={a.porLocal.map((g) => ({
              key: g.local,
              name: g.local,
              sub: `${plural(g.tipos, 'tipo', 'tipos')} · ${plural(g.registros, 'registro', 'registros')}`,
              ...g,
            }))}
          />
          <GroupTable
            title="Por pessoa"
            nameLabel="Pessoa"
            empty="Nenhum registro ainda."
            rows={a.porPessoa.map((g) => ({
              key: g.who,
              name: g.who,
              sub: `${plural(g.registros, 'registro', 'registros')} · ${plural(g.tipos, 'tipo', 'tipos')}`,
              ...g,
            }))}
          />
          <UltimosList moves={a.ultimos} />
          {nf && nf.length > 0 && (
            <NaoEncontradosList
              list={nf}
              title="Ainda não encontrados"
              hint="Tinham quantidade antes do levantamento e ainda não foram registrados."
            />
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---------- Encerrar ----------

interface EncerrarProps {
  lev: Lev;
  andamento: Andamento | null;
  items: Item[];
  /** o levantamento segue aberto (false: alguém encerrou em outro aparelho) */
  stillOpen: boolean;
  /** encerra e baixa a planilha; null em caso de erro (já avisado) */
  onConfirm: (levId: number) => Promise<EncerrarResult | null>;
  onClose: () => void;
  onAuthError: (err: unknown) => void;
}

export function EncerrarLevantamento({ lev, andamento, items, stillOpen, onConfirm, onClose, onAuthError }: EncerrarProps) {
  const zerar = useZerar(lev.id, onAuthError);
  const nf = useMemo(() => (zerar ? naoEncontrados(zerar, items) : null), [zerar, items]);
  const preview = useMemo(
    () => (andamento && nf ? resumoPreview(items, andamento, nf) : null),
    [andamento, nf, items]
  );
  const [done, setDone] = useState<EncerrarResult | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await onConfirm(lev.id);
      if (r) setDone(r);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (done) {
    const l = done.levantamento;
    return (
      <Sheet
        wide
        title="Levantamento encerrado"
        sub={l.titulo}
        onClose={onClose}
        footer={
          <>
            <a className="btn-secondary btn-link" href={downloads.levPlanilha(l.id)} download>
              Baixar planilha{done.baixou ? ' de novo' : ''}
            </a>
            <div className="sheet-foot-spacer" />
            <button type="button" className="btn-save" onClick={onClose}>Fechar</button>
          </>
        }
      >
        <div className="lev-body">
          <div className="lev-done">
            Encerrado {l.closedAt != null && <>em {fmtDateTime(l.closedAt)}</>}
            {l.closedBy && <> por {l.closedBy}</>}.{' '}
            {done.baixou ? 'A planilha foi baixada' : 'A planilha está disponível'} e fica guardada em Relatórios ›
            Levantamentos. As quantidades continuam valendo para o controle do dia a dia.
          </div>
          {done.aviso && <div className="reg-notice">{done.aviso}</div>}
          {l.resumo && <ResumoView resumo={l.resumo} />}
        </div>
      </Sheet>
    );
  }

  const gone = !stillOpen && !busy;

  return (
    <Sheet
      wide
      title="Encerrar levantamento"
      sub={lev.titulo}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy || !preview || gone} onClick={confirm}>
            {busy ? 'Encerrando…' : 'Encerrar e baixar planilha'}
          </button>
        </>
      }
    >
      <div className="lev-body">
        {gone && (
          <div className="reg-error">
            Este levantamento já foi encerrado em outro aparelho. O resumo e a planilha estão em Relatórios ›
            Levantamentos.
          </div>
        )}
        <div className="lev-line">
          Aberto em {fmtDateTime(lev.startedAt)} por {lev.startedBy}
        </div>
        <div className="reg-notice">
          Ao encerrar, este resumo e a planilha ficam guardados como estão agora e o levantamento não pode ser
          reaberto. As quantidades continuam valendo para o controle do dia a dia.
          {nf && nf.length > 0 && (
            <>
              {' '}
              <b>{plural(nf.length, 'item que tinha', 'itens que tinham')} quantidade não {nf.length === 1 ? 'foi encontrado' : 'foram encontrados'}</b>{' '}
              e {nf.length === 1 ? 'fica' : 'ficam'} com 0.
            </>
          )}
        </div>
        {preview ? (
          <ResumoView resumo={preview} />
        ) : (
          !gone && <div className="lev-empty">Carregando o resumo…</div>
        )}
      </div>
    </Sheet>
  );
}

// ---------- Resumo de um levantamento encerrado (histórico) ----------

export function ResumoModal({ lev, onClose }: { lev: Lev; onClose: () => void }) {
  return (
    <Sheet
      wide
      title="Resumo do levantamento"
      sub={lev.titulo}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>
          <div className="sheet-foot-spacer" />
          <a className="btn-secondary btn-link" href={downloads.levPlanilha(lev.id)} download>Baixar planilha</a>
        </>
      }
    >
      <div className="lev-body">
        <div className="lev-line">
          Início {fmtDateTime(lev.startedAt)} por {lev.startedBy}
          {lev.closedAt != null && (
            <>
              {' '}· fim {fmtDateTime(lev.closedAt)}
              {lev.closedBy && <> por {lev.closedBy}</>}
            </>
          )}
        </div>
        {lev.resumo ? <ResumoView resumo={lev.resumo} /> : <div className="lev-empty">Resumo indisponível.</div>}
      </div>
    </Sheet>
  );
}
