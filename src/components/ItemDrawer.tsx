import { useState } from 'react';
import type { Item, Movement } from '../types';
import { CATEGORIES, UNITS, isLow } from '../types';
import { fmtDate, fmtDelta } from '../format';

export interface DrawerData {
  name: string;
  category: string;
  min: number | null;
  unit: string;
  note: string;
}

interface Props {
  item: Item;
  history: Movement[];
  onSave: (data: DrawerData) => void;
  onClose: () => void;
}

export function ItemDrawer({ item, history, onSave, onClose }: Props) {
  const [form, setForm] = useState({
    name: item.name,
    category: item.category,
    min: item.min == null ? '' : String(item.min),
    unit: item.unit,
    note: item.note || '',
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const save = () => {
    if (!form.name.trim()) return;
    onSave({
      name: form.name.trim(),
      category: form.category,
      min: form.min === '' ? null : Math.max(0, parseInt(form.min, 10) || 0),
      unit: form.unit,
      note: form.note,
    });
  };

  const low = isLow(item);

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer">
        <div className="drawer-head">
          <div className="drawer-head-info">
            <div className="drawer-title">{item.name}</div>
            <div className="drawer-sub">
              {item.category} ·{' '}
              <span className={`drawer-sub-qty ${low ? 'low' : 'ok'}`}>
                {item.qty} {item.unit}
              </span>{' '}
              em estoque
            </div>
          </div>
          <button className="drawer-close" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-body">
          <div className="drawer-section-title">Dados cadastrais</div>
          <div className="drawer-form">
            <input className="drawer-input" value={form.name} onChange={(e) => set({ name: e.target.value })} />
            <div className="drawer-grid">
              <select className="drawer-select" value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="number"
                className="drawer-min-input"
                value={form.min}
                onChange={(e) => set({ min: e.target.value })}
                placeholder="mín."
                title="Estoque mínimo"
              />
              <select className="drawer-select" value={form.unit} onChange={(e) => set({ unit: e.target.value })}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <input
              className="drawer-note-input"
              value={form.note}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="Observação"
            />
            <div className="drawer-save-row">
              <button className="drawer-save-btn" onClick={save}>Salvar alterações</button>
            </div>
          </div>
          <div className="drawer-section-title hist">Histórico</div>
          <div className="hist-list">
            {history.map((h) => (
              <div key={h.id} className="hist-row">
                <div className={`hist-delta ${h.delta > 0 ? 'in' : h.delta < 0 ? 'out' : 'zero'}`}>
                  {fmtDelta(h.delta)}
                </div>
                <div className="hist-body">
                  <div className="hist-label">{h.delta > 0 ? 'Entrada' : h.delta < 0 ? 'Saída' : 'Ajuste'}</div>
                  {h.note && <div className="hist-note">“{h.note}”</div>}
                </div>
                <div className="hist-meta">{fmtDate(h.ts)} · {h.who}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
