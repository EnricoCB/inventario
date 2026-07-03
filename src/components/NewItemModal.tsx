import { useRef, useState } from 'react';
import { CATEGORIES, UNITS } from '../types';

export interface NewItemData {
  name: string;
  category: string;
  qty: number;
  min: number | null;
  unit: string;
  note: string;
}

interface Props {
  /** Salva o item; resolve true em caso de sucesso. */
  onSave: (data: NewItemData, another: boolean) => Promise<boolean>;
  onClose: () => void;
}

const empty = { name: '', category: CATEGORIES[0] as string, qty: '0', min: '', unit: 'un', note: '' };

export function NewItemModal({ onSave, onClose }: Props) {
  const [form, setForm] = useState(empty);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<typeof empty>) => setForm((f) => ({ ...f, ...patch }));

  const save = async (another: boolean) => {
    if (busy) return; // evita duplo clique criar item duplicado
    if (!form.name.trim()) {
      setTried(true);
      return;
    }
    setBusy(true);
    try {
      const ok = await onSave(
        {
          name: form.name.trim(),
          category: form.category,
          qty: Math.max(0, parseInt(form.qty, 10) || 0),
          min: form.min === '' ? null : Math.max(0, parseInt(form.min, 10) || 0),
          unit: form.unit,
          note: form.note,
        },
        another
      );
      if (ok && another) {
        setForm(empty);
        setTried(false);
        nameRef.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">Novo item</div>
        <div className="modal-fields">
          <div>
            <label className="field-label">Nome *</label>
            <input
              ref={nameRef}
              autoFocus
              className={`field-input${tried && !form.name.trim() ? ' invalid' : ''}`}
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="Ex.: Cabo de rede Cat6 2m"
            />
          </div>
          <div className="field-grid-cat">
            <div>
              <label className="field-label">Categoria</label>
              <select className="field-select" value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Unidade</label>
              <select className="field-select" value={form.unit} onChange={(e) => set({ unit: e.target.value })}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field-grid-qty">
            <div>
              <label className="field-label">Quantidade inicial</label>
              <input
                type="number"
                className="field-input mono"
                value={form.qty}
                onChange={(e) => set({ qty: e.target.value })}
              />
            </div>
            <div>
              <label className="field-label">Estoque mínimo</label>
              <input
                type="number"
                className="field-input mono"
                value={form.min}
                onChange={(e) => set({ min: e.target.value })}
                placeholder="opcional"
              />
            </div>
          </div>
          <div>
            <label className="field-label">Observação</label>
            <input
              className="field-input"
              value={form.note}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="opcional"
            />
          </div>
        </div>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onClose}>Cancelar</button>
          <button className="btn-secondary" disabled={busy} onClick={() => save(true)}>Salvar e cadastrar outro</button>
          <button className="btn-save" disabled={busy} onClick={() => save(false)}>Salvar</button>
        </div>
      </div>
    </div>
  );
}
