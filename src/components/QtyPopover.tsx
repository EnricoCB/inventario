import { useState } from 'react';
import type { Item } from '../types';
import { useClosing } from './Motion';

interface Props {
  item: Item;
  x: number;
  y: number;
  onConfirm: (delta: number, note: string) => void;
  onClose: () => void;
}

/** Aceita "+50", "-5" ou valor absoluto ("20"), como o protótipo. */
function parseValue(value: string, qty: number): { delta: number; next: number } | null {
  const m = value.trim().match(/^([+-])?\s*(\d+)$/);
  if (!m) return null;
  const n = parseInt(m[2], 10);
  const delta = m[1] === '+' ? n : m[1] === '-' ? -n : n - qty;
  return { delta, next: Math.max(0, qty + delta) };
}

export function QtyPopover({ item, x, y, onConfirm, onClose }: Props) {
  const closing = useClosing();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');

  const parsed = parseValue(value, item.qty);

  let preview: string;
  let previewClass = '';
  if (parsed) {
    preview = `${item.qty} → ${parsed.next} ${item.unit}`;
    previewClass = parsed.next < item.qty ? 'down' : 'up';
  } else if (value.trim()) {
    preview = 'valor inválido';
    previewClass = 'invalid';
  } else {
    preview = `atual: ${item.qty} ${item.unit}`;
  }

  const confirm = () => {
    if (!parsed) return;
    onConfirm(parsed.delta, note);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') confirm();
  };

  return (
    <>
      <div className="pop-backdrop" onClick={onClose} />
      <div className={`popover${closing ? ' closing' : ''}`} style={{ left: x, top: y }}>
        <div className="pop-label">Ajustar quantidade</div>
        <div className="pop-name">{item.name}</div>
        <input
          autoFocus
          className="pop-value-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="+50, -5 ou 20"
        />
        <div className={`pop-preview ${previewClass}`}>{preview}</div>
        <input
          className="pop-note-input"
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Observação (opcional)"
        />
        <div className="pop-actions">
          <button className="btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn-confirm" onClick={confirm}>Confirmar</button>
        </div>
      </div>
    </>
  );
}
