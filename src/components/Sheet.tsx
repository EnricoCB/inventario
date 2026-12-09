import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useClosing, useSwipeDown } from './Motion';

interface Props {
  title: string;
  sub?: ReactNode;
  onClose: () => void;
  /** com dados digitados, tocar fora não fecha (só Cancelar / ✕) */
  dirty?: boolean;
  /** modal mais largo no desktop (Andamento, resumo) */
  wide?: boolean;
  footer: ReactNode;
  children: ReactNode;
  /** sheet aberto fora do controle do App (filtros, lote, leitor): o próprio Esc fecha */
  escClose?: boolean;
}

// ---- teclado virtual ----
// No Chrome do Android o viewport do index.html pede interactive-widget=resizes-content (a página
// encolhe junto com o teclado). No Safari do iPhone isso não existe: o teclado só reduz a área
// visível (visualViewport) e um elemento fixo continua preso ao fundo da página, atrás do teclado.
// Enquanto há um sheet aberto, --kb-inset = quanto da base da página o teclado cobre, e o CSS sobe
// o sheet esse tanto (o rodapé com Salvar fica sempre à vista).
let openSheets = 0;
let detach: (() => void) | null = null;

function attachKeyboardInset() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  if (!vv) return () => {};
  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty('--kb-inset', `${inset}px`);
      root.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
      // o campo em foco continua visível dentro do corpo do sheet, que encolheu
      const el = document.activeElement as HTMLElement | null;
      if (inset > 0 && el?.closest?.('.sheet-body')) el.scrollIntoView({ block: 'nearest' });
    });
  };
  update();
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  return () => {
    cancelAnimationFrame(frame);
    vv.removeEventListener('resize', update);
    vv.removeEventListener('scroll', update);
    root.style.removeProperty('--kb-inset');
    root.style.removeProperty('--vv-height');
  };
}

function useKeyboardInset() {
  useEffect(() => {
    openSheets += 1;
    if (openSheets === 1) detach = attachKeyboardInset();
    return () => {
      openSheets -= 1;
      if (openSheets === 0) {
        detach?.();
        detach = null;
      }
    };
  }, []);
}

/** Bottom sheet no celular (< 700px), modal centralizado no desktop. */
export function Sheet({ title, sub, onClose, dirty, wide, footer, children, escClose }: Props) {
  useKeyboardInset();
  const closingNow = useClosing();
  useEffect(() => {
    // fechando (animação de saída): não segura mais o Esc, que é do que está embaixo
    if (!escClose || closingNow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // captura: o Esc do App não fecha também o que está embaixo
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [escClose, onClose, closingNow]);
  const closing = useClosing();
  const swipe = useSwipeDown(onClose, !dirty);
  // portal no <body>: um ancestral animado (transform) não pode "prender" o position: fixed do sheet
  return createPortal(
    <div
      className={`sheet-backdrop screen-only${closing ? ' closing' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !dirty) onClose();
      }}
    >
      <div className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} style={swipe.style}>
        <div className="sheet-grab-zone" {...swipe.handlers}>
          <div className="sheet-grab" aria-hidden="true" />
        </div>
        <div className="sheet-head" {...swipe.handlers}>
          <div className="sheet-head-info">
            <div className="sheet-title">{title}</div>
            {sub && <div className="sheet-sub">{sub}</div>}
          </div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <div className="sheet-body">{children}</div>
        <div className="sheet-foot">{footer}</div>
      </div>
    </div>,
    document.body
  );
}
