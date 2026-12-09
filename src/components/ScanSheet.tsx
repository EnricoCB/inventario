import { useRef, useState } from 'react';
import { lerCodigoDaFoto } from '../codigos';
import { Icon } from './Icons';
import { Sheet } from './Sheet';

/**
 * "Ler código": tira foto da etiqueta (código de barras, QR, nº de série) e procura o item.
 * Foto e não câmera ao vivo: o app roda em http://IP da rede local, e o navegador só libera a
 * câmera ao vivo em HTTPS. A foto pelo <input capture> funciona em qualquer caso.
 */
export function ScanSheet({ onResult, onClose }: { onResult: (code: string) => void; onClose: () => void }) {
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [manual, setManual] = useState('');

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setMsg('');
    try {
      const code = await lerCodigoDaFoto(f);
      if (code) onResult(code);
      else setMsg('Não encontrei nenhum código na foto. Chegue mais perto, com a etiqueta reta e bem iluminada, ou digite o código abaixo.');
    } catch {
      setMsg('Não consegui abrir esta imagem. Tente outra foto ou digite o código.');
    } finally {
      setBusy(false);
    }
  };

  const fileInput = (ref: React.RefObject<HTMLInputElement>, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      {...(capture ? { capture: 'environment' as const } : {})}
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        void onFile(f);
      }}
    />
  );

  return (
    <Sheet
      title="Ler código"
      sub="Código de barras, QR da etiqueta do app ou nº de série"
      onClose={onClose}
      escClose
      footer={<button type="button" className="btn-cancel" onClick={onClose}>Fechar</button>}
    >
      <div className="scan-actions">
        <button type="button" className="scan-big" disabled={busy} onClick={() => camRef.current?.click()}>
          <Icon name="scan" size={28} />
          <span>{busy ? 'Lendo a foto…' : 'Fotografar o código'}</span>
        </button>
        <button type="button" className="btn-secondary scan-gal" disabled={busy} onClick={() => galRef.current?.click()}>
          Escolher uma foto da galeria
        </button>
        {fileInput(camRef, true)}
        {fileInput(galRef, false)}
      </div>
      {busy && <div className="scan-progress" aria-hidden="true" />}
      {msg && <div className="reg-notice" role="alert">{msg}</div>}
      <form
        className="scan-manual"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) onResult(manual.trim());
        }}
      >
        <label className="field-label" htmlFor="scan-manual">Ou digite o código / tombo</label>
        <div className="scan-manual-row">
          <input
            id="scan-manual"
            className="field-input mono"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Ex.: 4521 ou SN 8H2K9"
            autoComplete="off"
            enterKeyHint="search"
          />
          <button type="submit" className="btn-save" disabled={!manual.trim()}>Buscar</button>
        </div>
      </form>
      <div className="field-hint">
        Dica: o QR das etiquetas impressas pelo app também abre direto pela câmera comum do celular.
      </div>
    </Sheet>
  );
}
