import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { MAX_MONEY_DIGITS, digitsFromInput, digitsToCents } from '@/lib/money/keypad';
import { formatBRL } from '@/lib/money/money';

interface MoneyFieldProps {
  label: ReactNode;
  digits: string;
  onDigits: (digits: string) => void;
  onEnter?: () => void;
  className?: string;
  inputClassName?: string;
  labelClassName?: string;
  /** "none" evita o teclado do sistema quando há teclado na tela */
  inputMode?: 'none' | 'numeric';
  autoFocus?: boolean;
  maxDigits?: number;
}

/**
 * Campo de dinheiro no estilo maquininha: os dígitos preenchem os centavos.
 * Funciona com o teclado físico (números, Backspace) e com o Keypad da tela.
 */
export function MoneyField({
  label,
  digits,
  onDigits,
  onEnter,
  className = '',
  inputClassName = 'money-input num h',
  labelClassName = 'font-bold',
  inputMode = 'numeric',
  autoFocus,
  maxDigits = MAX_MONEY_DIGITS,
}: MoneyFieldProps) {
  const id = useId();
  const cents = digitsToCents(digits);
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      <input
        id={id}
        className={inputClassName}
        value={digits ? formatBRL(cents) : ''}
        placeholder="R$ 0,00"
        inputMode={inputMode}
        autoComplete="off"
        autoFocus={autoFocus}
        onChange={(e) => onDigits(digitsFromInput(e.target.value, maxDigits))}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
    </div>
  );
}

interface PinFieldProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  onEnter?: () => void;
}

/** Caixa amarela de PIN do gerente (4 a 6 dígitos). */
export function PinField({ label = 'PIN do gerente', value, onChange, error, onEnter }: PinFieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-warn-soft p-3">
      <label htmlFor={id} className="text-sm font-bold text-warn-ink">
        {label}
      </label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        placeholder="••••"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
        className="h-12 rounded-[10px] border border-warn-line bg-white px-3 text-[22px] tracking-[.3em]"
      />
      {error ? (
        <span role="alert" className="text-sm font-semibold text-bad-ink">
          {error}
        </span>
      ) : null}
    </div>
  );
}

interface ChipProps {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  variant?: 'dark' | 'berry';
  className?: string;
}

export function Chip({ on, onClick, children, variant = 'dark', className = '' }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`chip ${variant === 'berry' ? 'chip-berry' : ''} ${className}`}
    >
      {children}
    </button>
  );
}
