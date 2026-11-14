import { useRef, useState } from 'react';
import { defaultLevTitulo } from '../types';
import { Sheet } from './Sheet';

interface Props {
  /** nº de itens com alguma quantidade registrada (serão zerados) */
  comSaldo: number;
  /** resolve true em caso de sucesso */
  onStart: (titulo: string) => Promise<boolean>;
  onClose: () => void;
}

/** Diálogo "Iniciar levantamento" (título + aviso de zerar quando há saldo). */
export function IniciarLevantamento({ comSaldo, onStart, onClose }: Props) {
  const [titulo, setTitulo] = useState(() => defaultLevTitulo());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const start = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const ok = await onStart(titulo.trim());
      if (ok) onClose();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Iniciar levantamento"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
          <div className="sheet-foot-spacer" />
          <button type="button" className="btn-save" disabled={busy} onClick={start}>
            {busy ? 'Iniciando…' : 'Iniciar levantamento'}
          </button>
        </>
      }
    >
      <div className="reg-fields">
        <div>
          <label className="field-label" htmlFor="lev-titulo">Título</label>
          <input
            id="lev-titulo"
            className="field-input"
            value={titulo}
            maxLength={120}
            onChange={(e) => setTitulo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') start();
            }}
          />
        </div>
        {comSaldo > 0 ? (
          <div className="reg-notice">
            {comSaldo} {comSaldo === 1 ? 'item tem' : 'itens têm'} quantidade registrada. Ao iniciar, as quantidades vão
            para zero e cada registro do levantamento soma de novo. Os valores anteriores ficam guardados para
            comparação.
          </div>
        ) : (
          <div className="field-hint top">
            Percorra os locais e registre cada tipo de material encontrado, separando os bons, os com defeito e os para
            descarte. Várias pessoas podem registrar ao mesmo tempo, cada uma no próprio celular.
          </div>
        )}
      </div>
    </Sheet>
  );
}
