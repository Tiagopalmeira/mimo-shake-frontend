// Lógica do teclado numérico. Valores em dinheiro preenchem os centavos como na maquininha:
// 5, 0, 0, 0 → "5000" → R$ 50,00. Sem valores prontos: o operador sempre digita.

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | ',' | '⌫' | 'C';

export const MONEY_KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'];
export const INTEGER_KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
export const DECIMAL_KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'];

export const MAX_MONEY_DIGITS = 8; // até R$ 999.999,99

function stripLeadingZeros(d: string): string {
  return d.replace(/^0+/, '');
}

/** Aplica uma tecla a uma sequência de dígitos (dinheiro, gramas, porcentagem). */
export function pressDigitKey(digits: string, key: KeypadKey, maxLen = MAX_MONEY_DIGITS): string {
  if (key === 'C') return '';
  if (key === '⌫') return digits.slice(0, -1);
  if (key === ',') return digits;
  const next = stripLeadingZeros(digits + key);
  if (next.length > maxLen) return digits;
  return next;
}

/** Converte o que foi digitado num campo (inclusive já formatado "R$ 50,00") em dígitos. */
export function digitsFromInput(value: string, maxLen = MAX_MONEY_DIGITS): string {
  return stripLeadingZeros(value.replace(/\D/g, '')).slice(0, maxLen);
}

export function digitsToNumber(digits: string): number {
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : 0;
}

/** Dígitos digitados → centavos (mesma coisa, mas explícito). */
export const digitsToCents = digitsToNumber;

/** Teclado com vírgula (quantidades em kg/L): "18" + "," → "18," ; limite de 3 casas. */
export function pressDecimalKey(value: string, key: KeypadKey, maxLen = 9): string {
  if (key === 'C') return '';
  if (key === '⌫') return value.slice(0, -1);
  if (key === '00') return pressDecimalKey(pressDecimalKey(value, '0', maxLen), '0', maxLen);
  if (key === ',') {
    if (value.includes(',')) return value;
    return `${value || '0'},`;
  }
  const [, dec] = value.split(',');
  if (dec !== undefined && dec.length >= 3) return value;
  let next = value + key;
  if (!next.includes(',')) next = next.replace(/^0+(?=\d)/, '');
  return next.length > maxLen ? value : next;
}

/** Limpa texto digitado num campo decimal: só dígitos e uma vírgula, até 3 casas. */
export function sanitizeDecimalInput(value: string, maxLen = 9): string {
  let out = '';
  let seenComma = false;
  let decimals = 0;
  for (const ch of value.replace('.', ',')) {
    if (ch === ',' && !seenComma) {
      seenComma = true;
      out += out ? ',' : '0,';
    } else if (/\d/.test(ch)) {
      if (seenComma) {
        if (decimals >= 3) continue;
        decimals++;
      }
      out += ch;
    }
  }
  const [intPart = '', ...rest] = out.split(',');
  out = [intPart.replace(/^0+(?=\d)/, ''), ...rest].join(',');
  return out.slice(0, maxLen);
}
