import type { KeypadKey } from '@/lib/money/keypad';

const ARIA: Partial<Record<KeypadKey, string>> = { '⌫': 'Apagar', C: 'Limpar', ',': 'Vírgula', '00': 'Zero zero' };

interface KeypadProps {
  keys: KeypadKey[];
  onKey: (k: KeypadKey) => void;
  /** classe dos botões (tamanho) */
  keyClassName?: string;
  className?: string;
  disabled?: boolean;
}

/** Teclado numérico na tela (toque). O teclado físico também funciona nos campos. */
export function Keypad({ keys, onKey, keyClassName = 'key', className = '', disabled }: KeypadProps) {
  return (
    <div className={`grid grid-cols-3 content-start gap-2 ${className}`}>
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          className={`${keyClassName} num`}
          aria-label={ARIA[k] ?? k}
          disabled={disabled}
          onClick={() => onKey(k)}
        >
          {k}
        </button>
      ))}
    </div>
  );
}
