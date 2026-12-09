import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** true enquanto o conteúdo está saindo (sheet/drawer/menu animando o fechamento) */
export const Closing = createContext(false);
export const useClosing = () => useContext(Closing);

export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Mantém o conteúdo na tela por `ms` depois de `show` virar false, com Closing = true, para o CSS
 * animar a saída (.closing). Guarda o último conteúdo exibido: o estado do App já pode ter virado null.
 */
export function Exit({ show, children, ms = 200 }: { show: boolean; children: ReactNode; ms?: number }) {
  const last = useRef<ReactNode>(children);
  if (show) last.current = children;
  const [mounted, setMounted] = useState(show);

  useEffect(() => {
    if (show) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    if (reducedMotion()) {
      setMounted(false);
      return;
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [show, mounted, ms]);

  // sem animação ("reduzir movimento"): sai na mesma hora, junto com o show (um Esc fecha de verdade, já)
  if (!show && (!mounted || reducedMotion())) return null;
  return <Closing.Provider value={!show}>{show ? children : last.current}</Closing.Provider>;
}

/**
 * Arrastar para baixo para fechar (bottom sheet no celular). Devolve os handlers para a alça/cabeçalho
 * e o estilo do sheet durante o arraste. `canClose` false (dados digitados): volta para o lugar.
 */
export function useSwipeDown(onClose: () => void, canClose: boolean) {
  const [dy, setDy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ y: number; t: number } | null>(null);

  const end = () => {
    if (!start.current) return;
    const dt = Date.now() - start.current.t;
    const fast = dy > 40 && dy / Math.max(dt, 1) > 0.6; // "peteleco" rápido também fecha
    start.current = null;
    setDragging(false);
    if (canClose && (dy > 110 || fast)) {
      onClose();
    } else {
      setDy(0);
    }
  };

  return {
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' || window.innerWidth >= 700) return;
        if ((e.target as HTMLElement).closest('button, input, select, textarea, a')) return;
        start.current = { y: e.clientY, t: Date.now() };
        setDragging(true);
        try {
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        } catch {
          /* ponteiro já liberado: segue sem captura */
        }
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (!start.current) return;
        const d = e.clientY - start.current.y;
        // com dados digitados, resiste (só um pouco de folga)
        setDy(d <= 0 ? d / 4 : canClose ? d : Math.min(d / 3, 40));
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
    style:
      dragging || dy !== 0
        ? {
            transform: `translateY(${Math.max(dy, -12)}px)`,
            transition: dragging ? 'none' : 'transform .2s ease',
          }
        : undefined,
  };
}

/** <div> que ganha a classe "closing" quando está dentro de um <Exit> saindo. */
export function ClosingDiv(props: React.HTMLAttributes<HTMLDivElement>) {
  const closing = useClosing();
  return <div {...props} className={`${props.className ?? ''}${closing ? ' closing' : ''}`} />;
}
