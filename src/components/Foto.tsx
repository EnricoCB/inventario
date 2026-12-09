import { useEffect, useRef } from 'react';
import { useClosing } from './Motion';

/**
 * Botão que abre o seletor de imagem. Sem `capture`: o celular oferece câmera E galeria
 * (Android: "Câmera / Arquivos"; iPhone: "Tirar foto / Fototeca").
 */
export function FotoPickButton({
  children,
  className = 'btn-secondary',
  disabled,
  onFile,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => ref.current?.click()}>
        {children}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ''; // permite escolher a mesma foto de novo
          if (f) onFile(f);
        }}
      />
    </>
  );
}

/** Foto em tela cheia. Toque/clique ou Esc fecha (sem fechar o drawer de baixo). */
export function FotoViewer({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const closing = useClosing();
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true); // captura: antes do Esc global do app
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, closing]);
  return (
    <div className={`foto-viewer${closing ? ' closing' : ''}`} role="dialog" aria-label={`Foto: ${alt}`} onClick={onClose}>
      <img src={src} alt={alt} />
      <button type="button" className="foto-viewer-close" aria-label="Fechar foto">✕</button>
    </div>
  );
}

export const CameraIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
    <circle cx="12" cy="13.5" r="3.5" />
  </svg>
);
