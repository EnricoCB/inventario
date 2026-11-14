import { useState } from 'react';
import type { Conservacao, Item } from '../types';
import { conservacaoLabel, total } from '../types';
import type { EstadoPayload } from '../api';
import { Sheet } from './Sheet';
import { ConservacaoSeg, Stepper, toCount } from './fields';

/** conflict: o servidor respondeu 409 'alterado' (outra pessoa mudou o item) com o item atual. */
export type EstadoResult = { ok: true } | { ok: false; conflict?: Item };

interface Props {
  item: Item;
  onSave: (data: EstadoPayload) => Promise<EstadoResult>;
  onClose: () => void;
}

const snapshot = (it: Item) => ({
  qty: it.qty,
  qtyDefeito: it.qtyDefeito,
  qtyDescarte: it.qtyDescarte,
  conservacao: (it.conservacao || '') as Conservacao,
});

/**
 * "Alterar situação": define as três quantidades em valores ABSOLUTOS
 * (ex.: 2 mouses quebraram → Bons 10 → 8, Com defeito 0 → 2). Usado no dia a dia
 * e para corrigir erro de registro.
 */
export function EstadoSheet({ item, onSave, onClose }: Props) {
  // retrato do item na abertura: as diferenças são contra ele, e ele vai junto no POST (base) para o
  // servidor recusar (409) se outra pessoa mudou o item enquanto se edita
  const [base, setBase] = useState(() => snapshot(item));
  const [conflict, setConflict] = useState(false);
  const [uso, setUso] = useState(String(item.qty));
  const [defeito, setDefeito] = useState(String(item.qtyDefeito));
  const [descarte, setDescarte] = useState(String(item.qtyDescarte));
  const [conservacao, setConservacao] = useState<Conservacao>(item.conservacao || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const next = { uso: toCount(uso), defeito: toCount(defeito), descarte: toCount(descarte) };
  const diffs: string[] = [];
  if (next.uso !== base.qty) diffs.push(`Bons ${base.qty} → ${next.uso}`);
  if (next.defeito !== base.qtyDefeito) diffs.push(`Defeito ${base.qtyDefeito} → ${next.defeito}`);
  if (next.descarte !== base.qtyDescarte) diffs.push(`Descarte ${base.qtyDescarte} → ${next.descarte}`);
  const consChanged = conservacao !== base.conservacao;
  if (consChanged) {
    diffs.push(`Conservação ${conservacaoLabel(base.conservacao) || '—'} → ${conservacaoLabel(conservacao) || '—'}`);
  }
  const changed = diffs.length > 0;
  const nextTotal = next.uso + next.defeito + next.descarte;
  const changedMeanwhile =
    item.qty !== base.qty ||
    item.qtyDefeito !== base.qtyDefeito ||
    item.qtyDescarte !== base.qtyDescarte ||
    (item.conservacao || '') !== base.conservacao;

  const save = async () => {
    if (busy || !changed) return;
    setBusy(true);
    const data: EstadoPayload = {};
    if (next.uso !== base.qty) data.uso = next.uso;
    if (next.defeito !== base.qtyDefeito) data.defeito = next.defeito;
    if (next.descarte !== base.qtyDescarte) data.descarte = next.descarte;
    if (consChanged) data.conservacao = conservacao;
    if (note.trim()) data.note = note.trim();
    data.base = { uso: base.qty, defeito: base.qtyDefeito, descarte: base.qtyDescarte, conservacao: base.conservacao };
    try {
      const res = await onSave(data);
      if (res.ok) onClose();
      else if (res.conflict) {
        // passa a comparar com o que está gravado agora; o que foi digitado fica, para conferir
        setBase(snapshot(res.conflict));
        setConflict(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Alterar situação"
      sub={item.name}
      dirty={changed || note.trim() !== ''}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy || !changed} onClick={save}>
            {busy ? 'Salvando…' : 'Salvar situação'}
          </button>
        </>
      }
    >
      <div className="reg-fields">
        <div className="field-hint top">
          Informe como estão <b>todas</b> as unidades agora. Ex.: 2 mouses quebraram → Bons 10 → 8 e Com defeito 0 → 2.
        </div>
        <div className="reg-section">
          <Stepper label="Em condições de uso" value={uso} onChange={setUso} hint={item.unit} />
          <Stepper label="Com defeito" tone="amber" value={defeito} onChange={setDefeito} hint="não funciona" />
          <Stepper label="Para descarte" tone="neutral" value={descarte} onChange={setDescarte} hint="sem conserto / inservível" />
          <div className="estado-total">
            Total{' '}
            <span className="mono">
              {total(base)} → {nextTotal} {item.unit}
            </span>
          </div>
        </div>

        {(changedMeanwhile || conflict) && (
          <div className="reg-notice" role="alert">
            {conflict && !changedMeanwhile ? 'Não foi salvo: outra pessoa' : 'Alguém'} alterou este item enquanto você
            editava. Agora: {item.qty} bons · {item.qtyDefeito} defeito · {item.qtyDescarte} descarte
            {item.conservacao ? ` · ${conservacaoLabel(item.conservacao)}` : ''}. Confira os valores
            {conflict && !changedMeanwhile ? ' e salve de novo.' : ' antes de salvar.'}
          </div>
        )}

        <div>
          <label className="field-label">Conservação</label>
          <ConservacaoSeg value={conservacao} onChange={setConservacao} />
        </div>

        <div>
          <label className="field-label">Observação</label>
          <input
            className="field-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            placeholder="Ex.: 2 com scroll falhando / erro de registro"
          />
        </div>

        <div className={`estado-diff${changed ? '' : ' empty'}`}>{changed ? diffs.join(' · ') : 'Nada alterado ainda.'}</div>
      </div>
    </Sheet>
  );
}
