import { useEffect, useRef, useState } from 'react';
import type { Conservacao, Item, Movement } from '../types';
import { CONSERVACAO, UNITS, isLow, kindLabel, mergePatrimonios3, parsePatrimonios, total } from '../types';
import type { ItemFields, ItemPatch } from '../api';
import { api, fotoUrl } from '../api';
import { REDUNDANT_NOTES, fmtDate, moveDelta, moveDetail } from '../format';
import { ConservacaoSeg, LocationInput } from './fields';
import { ItemBadges } from './EstoqueView';
import { CameraIcon, FotoPickButton, FotoViewer } from './Foto';
import { Icon } from './Icons';
import { Exit, useClosing } from './Motion';
import { SemPermissao, usePerm } from '../permissoes';

/** conflict: 409 'alterado' — outra pessoa mudou estes campos enquanto a pessoa editava. */
export type DrawerSaveResult = { ok: boolean; conflict?: { item: Item; campos: string[] } };

interface Props {
  item: Item;
  /** histórico deste item (vem do servidor por itemId, em páginas) */
  history: Movement[];
  /** ainda carregando a primeira página do histórico */
  historyLoading?: boolean;
  /** há movimentações mais antigas no servidor */
  historyMore?: boolean;
  onMoreHistory?: () => void;
  categories: string[];
  locations: string[];
  /** avisos de tombos deste item ("3 tombos para 4 un", "tombo X repetido em Y") */
  warnings: string[];
  /** só os campos alterados (+ expect: o valor de partida de cada um) */
  onSave: (patch: ItemPatch) => Promise<DrawerSaveResult>;
  onAlterarSituacao: () => void;
  onRegistrar: () => void;
  /** envia (File) ou remove (null) a foto; true se deu certo */
  onFoto: (file: File | null) => Promise<boolean>;
  /** imprimir a etiqueta QR deste item */
  onEtiqueta: () => void;
  onEmprestar: () => void;
  onAbrirEmprestimo: (id: number) => void;
  /**
   * Campos com alteração não salva (rótulos: "Nome", "Observação"…); [] = nada pendente. O App usa
   * para pedir confirmação antes de fechar ou trocar de item.
   */
  onDirty?: (labels: string[]) => void;
  /** ✕ / Esc: o App confirma se houver alteração pendente */
  onClose: () => void;
}

interface FormVals {
  name: string;
  category: string;
  min: string;
  unit: string;
  note: string;
  location: string;
  conservacao: Conservacao;
  patrimonios: string;
  reporFlag: boolean;
}

type Key = keyof FormVals;

const LABELS: Record<Key, string> = {
  name: 'Nome',
  category: 'Categoria',
  min: 'Estoque mínimo',
  unit: 'Unidade',
  note: 'Observação',
  location: 'Local',
  conservacao: 'Conservação',
  patrimonios: 'Patrimônios',
  reporFlag: 'Precisa de reposição',
};

/** Valor do formulário → valor da API (o mesmo que vai no PATCH). */
function apiValue(k: Key, f: FormVals): ItemFields[Key] {
  switch (k) {
    case 'name':
      return f.name.trim();
    case 'min':
      return f.min === '' ? null : Math.max(0, parseInt(f.min, 10) || 0);
    case 'location':
      return f.location.trim();
    default:
      return f[k];
  }
}

const fromItem = (it: Item): FormVals => ({
  name: it.name,
  category: it.category,
  min: it.min == null ? '' : String(it.min),
  unit: it.unit,
  note: it.note || '',
  location: it.location || '',
  conservacao: it.conservacao || '',
  patrimonios: it.patrimonios || '',
  reporFlag: !!it.reporFlag,
});

export function ItemDrawer({
  item,
  history,
  historyLoading = false,
  historyMore = false,
  onMoreHistory,
  categories,
  locations,
  warnings,
  onSave,
  onAlterarSituacao,
  onRegistrar,
  onFoto,
  onEtiqueta,
  onEmprestar,
  onAbrirEmprestimo,
  onDirty,
  onClose,
}: Props) {
  const closing = useClosing();
  const perm = usePerm();
  // o que este perfil pode mexer aqui (o servidor confere de novo)
  const podeCadastro = perm.pode('estoque.cadastro');
  const podeLocalObs = perm.pode('estoque.localObs');
  const podeFoto = perm.pode('estoque.foto');
  const podeAlgo = perm.pode('estoque.registrar') || perm.pode('estoque.situacao') || perm.pode('emprestimo.criar');
  const [fotoBusy, setFotoBusy] = useState(false);
  // com quem estão as unidades emprestadas (busca quando há algo fora)
  const [comQuem, setComQuem] = useState<Awaited<ReturnType<typeof api.comQuemEsta>>>([]);
  useEffect(() => {
    if (!item.qtyEmprestado) {
      setComQuem([]);
      return;
    }
    let vivo = true;
    api.comQuemEsta(item.id).then((r) => vivo && setComQuem(r)).catch(() => {});
    return () => {
      vivo = false;
    };
  }, [item.id, item.qtyEmprestado]);
  const [fotoOpen, setFotoOpen] = useState(false);
  const foto = async (file: File | null) => {
    if (fotoBusy) return;
    if (!file && !window.confirm('Remover a foto deste item?')) return;
    setFotoBusy(true);
    try {
      await onFoto(file);
    } finally {
      setFotoBusy(false);
    }
  };
  // Só o que foi editado fica no estado; o resto acompanha o item mais recente (recarga a cada 20 s).
  // Assim o PATCH manda só os campos alterados e não apaga o que outra pessoa registrou.
  // `origins` guarda, por campo editado, o valor do item quando a pessoa começou a editar: vai no
  // PATCH (expect) para o servidor recusar se outra pessoa mudou aquele campo nesse meio tempo.
  const [edits, setEdits] = useState<Partial<FormVals>>({});
  const [origins, setOrigins] = useState<Partial<FormVals>>({});
  const [conflictMsg, setConflictMsg] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = fromItem(item);
  const form: FormVals = { ...base, ...edits };
  const set = (patch: Partial<FormVals>) => {
    setOrigins((o) => {
      const add = (Object.keys(patch) as Key[]).filter((k) => !(k in o));
      return add.length ? { ...o, ...Object.fromEntries(add.map((k) => [k, base[k]])) } : o;
    });
    setEdits((e) => ({ ...e, ...patch }));
  };
  // na ordem do formulário (Nome, Categoria, …), não na ordem em que foram editados
  const dirtyKeys = (Object.keys(LABELS) as Key[]).filter((k) => k in edits && edits[k] !== base[k]);
  // campos que estou editando e que outra pessoa mudou depois que comecei (a recarga trouxe)
  const movedKeys = dirtyKeys.filter((k) => k in origins && origins[k] !== base[k]);
  const dirty = dirtyKeys.length > 0;

  // avisa o App do que está pendente (e limpa ao sair)
  const onDirtyRef = useRef(onDirty);
  onDirtyRef.current = onDirty;
  const dirtyLabels = dirtyKeys.map((k) => LABELS[k]).join(', ');
  useEffect(() => {
    onDirtyRef.current?.(dirtyLabels ? dirtyLabels.split(', ') : []);
  }, [dirtyLabels]);
  useEffect(() => () => onDirtyRef.current?.([]), []);

  const discard = () => {
    setEdits({});
    setOrigins({});
    setConflictMsg('');
  };

  const save = async () => {
    if (busy || dirtyKeys.length === 0) return;
    if (!form.name.trim()) {
      setTried(true);
      return;
    }
    const patch: ItemPatch = {};
    const expect: ItemFields = {};
    const put = <K extends Key>(obj: ItemFields, k: K, v: ItemFields[K]) => {
      (obj as Record<Key, unknown>)[k] = v;
    };
    for (const k of dirtyKeys) {
      put(patch, k, apiValue(k, form));
      put(expect, k, apiValue(k, { ...base, ...origins } as FormVals));
    }
    patch.expect = expect;
    setBusy(true);
    try {
      const res = await onSave(patch);
      if (res.ok) {
        discard();
        setTried(false);
      } else if (res.conflict) {
        // o item mudou no servidor: as minhas edições ficam; os patrimônios juntam as linhas que a
        // outra pessoa anexou; o próximo Salvar compara com o que está gravado agora
        const now = fromItem(res.conflict.item);
        const campos = res.conflict.campos.filter((k): k is Key => k in LABELS);
        if (campos.includes('patrimonios') && edits.patrimonios !== undefined) {
          const merged = mergePatrimonios3(origins.patrimonios ?? base.patrimonios, edits.patrimonios, now.patrimonios);
          setEdits((e) => ({ ...e, patrimonios: merged }));
        }
        setOrigins((o) => ({ ...o, ...Object.fromEntries(campos.map((k) => [k, now[k]])) }));
        const nomes = campos.map((k) => LABELS[k]).join(', ') || 'este item';
        setConflictMsg(
          `Não foi salvo: outra pessoa alterou ${nomes} enquanto você editava.` +
            (campos.includes('patrimonios') ? ' As linhas de patrimônio que ela anexou foram juntadas ao seu texto.' : '') +
            ' Confira e salve de novo.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  // sem alteração: botão (desabilitado) no fim do formulário; com alteração: barra fixa no rodapé do
  // drawer, sempre à vista (num item com muitos patrimônios o formulário passa de uma tela)
  const saveRow = (
    <div className={`drawer-save-row${dirty ? ' fixa' : ''}`}>
      {dirty && (
        <span className="drawer-save-info" title={dirtyLabels}>
          Alterado: {dirtyLabels}
        </span>
      )}
      {dirty && (
        <button className="btn-cancel sm" onClick={discard}>Desfazer</button>
      )}
      <button className="drawer-save-btn" disabled={busy || !dirty} onClick={save}>
        Salvar alterações
      </button>
    </div>
  );

  const low = isLow(item);
  const pats = parsePatrimonios(item.patrimonios);
  const cons = CONSERVACAO.find((c) => c.value === item.conservacao);
  const sub = [item.category, item.location].filter(Boolean).join(' · ');

  return (
    <>
      {/* com alteração não salva, tocar fora não fecha (só ✕ / Esc, que pedem confirmação) */}
      <div className={`drawer-backdrop${closing ? ' closing' : ''}`} onClick={dirty ? undefined : onClose} />
      <div className={`drawer${closing ? ' closing' : ''}`} role="dialog" aria-label={item.name}>
        <div className="drawer-head">
          <div className="drawer-head-info">
            <div className="drawer-title">{item.name}</div>
            <div className="drawer-sub">{sub}</div>
            {(low || item.reporFlag || item.qtyDefeito > 0 || item.qtyDescarte > 0) && (
              <div className="drawer-badges">
                <ItemBadges item={item} />
              </div>
            )}
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <div className="drawer-body">
          {item.fotoTs != null ? (
            <div className="drawer-foto">
              <button type="button" className="drawer-foto-img" onClick={() => setFotoOpen(true)} aria-label="Ampliar foto">
                <img src={fotoUrl(item)} alt={item.name} />
              </button>
              {podeFoto && (
                <div className="drawer-foto-actions">
                  <FotoPickButton className="link-btn" disabled={fotoBusy} onFile={(f) => foto(f)}>
                    {fotoBusy ? 'Enviando…' : 'Trocar foto'}
                  </FotoPickButton>
                  <button type="button" className="link-btn danger" disabled={fotoBusy} onClick={() => foto(null)}>
                    Remover foto
                  </button>
                </div>
              )}
            </div>
          ) : (
            podeFoto && (
              <FotoPickButton className="drawer-foto-add" disabled={fotoBusy} onFile={(f) => foto(f)}>
                <CameraIcon /> {fotoBusy ? 'Enviando foto…' : 'Adicionar foto'}
              </FotoPickButton>
            )
          )}
          <Exit show={fotoOpen && item.fotoTs != null}>
            <FotoViewer src={fotoUrl(item)} alt={item.name} onClose={() => setFotoOpen(false)} />
          </Exit>
          <div className="drawer-section-title">Situação</div>
          <div className="sit-grid">
            <div className="sit-cell">
              <div className="sit-label">Bons</div>
              <div className={`sit-value${low ? ' low' : ''}`}>{item.qty}</div>
            </div>
            <div className={`sit-cell amber${item.qtyDefeito > 0 ? ' on' : ''}`}>
              <div className="sit-label">Defeito</div>
              <div className="sit-value">{item.qtyDefeito}</div>
            </div>
            <div className={`sit-cell neutral${item.qtyDescarte > 0 ? ' on' : ''}`}>
              <div className="sit-label">Descarte</div>
              <div className="sit-value">{item.qtyDescarte}</div>
            </div>
            {item.qtyEmprestado > 0 && (
              <div className="sit-cell emp on">
                <div className="sit-label">Emprestado</div>
                <div className="sit-value">{item.qtyEmprestado}</div>
              </div>
            )}
            <div className="sit-cell total">
              <div className="sit-label">Total</div>
              <div className="sit-value">
                {total(item)} <small>{item.unit}</small>
              </div>
            </div>
          </div>
          <div className="sit-line">
            <span className="sit-line-label">Conservação</span>
            {cons ? (
              <span>
                <b>{cons.label}</b> <span className="sit-line-hint">· {cons.hint}</span>
              </span>
            ) : (
              <span className="sit-line-hint">não informada</span>
            )}
          </div>
          {item.min != null && (
            <div className="sit-line">
              <span className="sit-line-label">Estoque mínimo</span>
              <span className="mono">
                {item.min} {item.unit}
              </span>
            </div>
          )}

          {pats.length > 0 && (
            <div className="pat-block">
              <div className="pat-title">
                Patrimônios <span className="pat-count">{pats.length}</span>
              </div>
              <div className="pat-list">
                {pats.map((pt, i) => (
                  <div key={i} className="pat-row">
                    <span className="pat-tombo">{pt.tombo || '—'}</span>
                    <span className="pat-serie">{pt.serie}</span>
                    {pt.obs && <span className="pat-obs">{pt.obs}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="warn-box" role="note">
              {warnings.map((w) => (
                <div key={w} className="warn-line">⚠ {w}</div>
              ))}
            </div>
          )}

          {comQuem.length > 0 && (
            <div className="comquem">
              <div className="pat-title">Com quem está</div>
              {comQuem.map((c) => (
                <button key={`${c.emprestimoId}`} type="button" className={`comquem-row est-${c.estado}`} onClick={() => onAbrirEmprestimo(c.emprestimoId)}>
                  <span className="comquem-nome">{c.pessoa}</span>
                  <span className="comquem-sub">
                    {c.qtd} {item.unit}
                    {c.tombos ? ` · ${c.tombos}` : ''} · até {new Date(c.prazo).toLocaleDateString('pt-BR')}
                  </span>
                  {c.estado === 'atrasado' && <span className="estado-pill late">Atrasado</span>}
                </button>
              ))}
            </div>
          )}

          <div className={`acoes-item${podeAlgo ? '' : ' so-etiqueta'}`} role="group" aria-label="Ações do item">
            {perm.pode('estoque.registrar') && (
              <button type="button" className="acao" onClick={onRegistrar}>
                <Icon name="plus" size={18} /> <span>Registrar mais</span>
              </button>
            )}
            {perm.pode('estoque.situacao') && (
              <button type="button" className="acao" onClick={onAlterarSituacao}>
                <Icon name="sliders" size={18} /> <span>Alterar situação</span>
              </button>
            )}
            {perm.pode('emprestimo.criar') && (
              <button type="button" className="acao" onClick={onEmprestar} disabled={item.qty < 1} title={item.qty < 1 ? 'Nenhuma unidade em uso para emprestar' : 'Emprestar este item'}>
                <Icon name="loan" size={18} /> <span>Emprestar</span>
              </button>
            )}
            <button type="button" className="acao etq-btn" onClick={onEtiqueta} title="Imprimir etiqueta com QR">
              <Icon name="qr" size={18} /> <span>Etiqueta</span>
            </button>
          </div>
          {!podeAlgo && <SemPermissao texto={`Seu perfil (${perm.perfil}) não pode alterar itens: só consultar e imprimir a etiqueta.`} />}

          <div className="drawer-section-title hist">Dados cadastrais</div>
          {/* bolsista: edita só local, conservação e observação (só consulta: o aviso de cima já explica) */}
          {podeLocalObs && !podeCadastro && (
            <SemPermissao
              className="drawer-perm"
              texto={`${perm.motivo('estoque.cadastro')} Local, conservação e observação você pode mudar.`}
            />
          )}
          <div className={`drawer-form${podeLocalObs ? '' : ' so-leitura'}`}>
            <input
              className={`drawer-input${tried && !form.name.trim() ? ' invalid' : ''}`}
              value={form.name}
              disabled={!podeCadastro}
              onChange={(e) => set({ name: e.target.value })}
              aria-label="Nome"
            />
            <div className="drawer-grid">
              <select
                className="drawer-select"
                value={form.category}
                disabled={!podeCadastro}
                onChange={(e) => set({ category: e.target.value })}
                aria-label="Categoria"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                className="drawer-min-input"
                inputMode="numeric"
                pattern="[0-9]*"
                value={form.min}
                disabled={!podeCadastro}
                onChange={(e) => set({ min: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                placeholder="mín."
                title="Estoque mínimo"
                aria-label="Estoque mínimo"
              />
              <select className="drawer-select" value={form.unit} disabled={!podeCadastro} onChange={(e) => set({ unit: e.target.value })} aria-label="Unidade">
                {UNITS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Local</label>
              <LocationInput
                className="drawer-input"
                value={form.location}
                disabled={!podeLocalObs}
                onChange={(v) => set({ location: v })}
                options={locations}
              />
            </div>
            <div>
              <label className="field-label">Conservação</label>
              <ConservacaoSeg value={form.conservacao} disabled={!podeLocalObs} onChange={(v) => set({ conservacao: v })} />
            </div>
            <div>
              <label className="field-label">
                Patrimônios <span className="field-label-hint">tombo | nº de série | observação</span>
              </label>
              <textarea
                className="drawer-textarea mono"
                rows={Math.min(8, Math.max(2, pats.length + 1))}
                value={form.patrimonios}
                disabled={!podeCadastro}
                maxLength={30000}
                onChange={(e) => set({ patrimonios: e.target.value })}
                placeholder={'4521 | SN 8H2K9 | não liga\ns/plaqueta | SN 7GQ1X'}
              />
            </div>
            <input
              className="drawer-note-input"
              value={form.note}
              disabled={!podeLocalObs}
              maxLength={2000}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="Observação"
              aria-label="Observação"
            />
            <label className="check-row">
              <input type="checkbox" checked={form.reporFlag} disabled={!podeCadastro} onChange={(e) => set({ reporFlag: e.target.checked })} />
              Precisa de reposição/substituição
            </label>
            {conflictMsg ? (
              <div className="reg-notice" role="alert">{conflictMsg}</div>
            ) : (
              movedKeys.length > 0 && (
                <div className="reg-notice" role="note">
                  Outra pessoa alterou {movedKeys.map((k) => LABELS[k]).join(', ')} enquanto você editava. Ao salvar,
                  você poderá conferir antes de gravar.
                </div>
              )
            )}
            {!dirty && podeLocalObs && saveRow}
          </div>

          <div className="drawer-section-title hist">Histórico</div>
          <div className="hist-list">
            {history.length === 0 && <div className="hist-empty">{historyLoading ? 'Carregando…' : 'Sem movimentações.'}</div>}
            {history.map((h) => {
              const d = moveDelta(h);
              const detail = moveDetail(h);
              const showNote = h.note && !REDUNDANT_NOTES.has(h.note);
              return (
                <div key={h.id} className="hist-row">
                  <div className={`hist-delta ${d.cls}`}>{d.text}</div>
                  <div className="hist-body">
                    <div className="hist-label">{kindLabel(h)}</div>
                    {detail && <div className="hist-detail">{detail}</div>}
                    {showNote && (
                      <div className="hist-note">{h.kind === 'edicao' ? h.note : `“${h.note}”`}</div>
                    )}
                  </div>
                  <div className="hist-meta">
                    {fmtDate(h.ts)} · {h.who}
                  </div>
                </div>
              );
            })}
            {historyMore && history.length > 0 && (
              <button type="button" className="hist-more" disabled={historyLoading} onClick={onMoreHistory}>
                {historyLoading ? 'Carregando…' : 'Ver movimentações mais antigas'}
              </button>
            )}
          </div>
        </div>
        {dirty && saveRow}
      </div>
    </>
  );
}
