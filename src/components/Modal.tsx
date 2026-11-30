import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { initialFocusTarget } from './focus';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/**
 * Diálogo simples e acessível (Esc fecha, foco no primeiro campo).
 * Renderizado num portal em <body>: não herda `pointer-events: none`, z-index ou overflow de quem o abriu
 * (ex.: a faixa de avisos globais) — senão o campo de senha fica impossível de tocar/digitar.
 */
export function Modal({ title, onClose, children, wide }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  // Só na montagem: re-renderizações do pai (ex.: status de conexão mudando) não podem roubar o foco do campo.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (ref.current) initialFocusTarget(ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, []);
  return createPortal(
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onCloseRef.current()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`max-h-[92vh] w-full overflow-auto rounded-[20px] bg-white p-5 shadow-xl ${wide ? 'max-w-3xl' : 'max-w-md'}`}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="h m-0 text-[22px] font-extrabold">{title}</h2>
          <button type="button" className="xbtn" aria-label="Fechar" onClick={() => onCloseRef.current()}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function CloseIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function BackIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M12 4l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
