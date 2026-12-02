// Dinheiro é sempre inteiro em centavos. Nada de float em valores monetários.

const MINUS = '−';

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 123456 → "R$ 1.234,56"; -190 → "− R$ 1,90" */
export function formatBRL(cents: number): string {
  const c = Math.trunc(cents);
  const abs = Math.abs(c);
  const intPart = groupThousands(String(Math.floor(abs / 100)));
  const dec = String(abs % 100).padStart(2, '0');
  return `${c < 0 ? `${MINUS} ` : ''}R$ ${intPart},${dec}`;
}

/** Como formatBRL, mas com sinal explícito de "+" para positivos (movimentos). */
export function formatSignedBRL(cents: number): string {
  return cents > 0 ? `+ ${formatBRL(cents)}` : formatBRL(cents);
}

/** 1200 → "12,00" (para campos de edição). */
export function centsToPlain(cents: number): string {
  const abs = Math.abs(Math.trunc(cents));
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Lê um valor digitado em reais ("12,5", "1.234,56", "12") e devolve centavos.
 * Feito por string, sem float. Retorna null se não for um número válido.
 */
export function parseBRLToCents(input: string): number | null {
  const s = input.trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return null;
  const negative = s.startsWith('-') || s.startsWith(MINUS);
  const body = negative ? s.slice(1) : s;
  if (!/^[\d.]*(,\d{0,2})?$/.test(body)) return null;
  const [intRaw, decRaw = ''] = body.split(',');
  const intDigits = (intRaw ?? '').replace(/\./g, '') || '0';
  if (!/^\d+$/.test(intDigits)) return null;
  const cents = Number(intDigits) * 100 + Number(decRaw.padEnd(2, '0') || '0');
  return negative ? -cents : cents;
}

/**
 * Divisão inteira com arredondamento meio-para-cima (ROUND_HALF_UP, afastando do zero).
 * roundHalfUpDiv(22425, 1000) === 22 ; roundHalfUpDiv(22500, 1000) === 23
 */
export function roundHalfUpDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator === 0) {
    throw new Error('roundHalfUpDiv exige inteiros e denominador diferente de zero');
  }
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const q = Math.floor(n / d);
  const r = n - q * d;
  return sign * (r * 2 >= d ? q + 1 : q);
}

/** Preço de um item vendido por peso: round_half_up(gramas × preçoKg / 1000). 750 g × 2990 → 2243 */
export function weightPriceCents(grams: number, pricePerKgCents: number): number {
  return roundHalfUpDiv(Math.trunc(grams) * Math.trunc(pricePerKgCents), 1000);
}

/**
 * Venda "por valor": quantos gramas dão o valor pedido pelo cliente. Escolhe os gramas cujo
 * preço (weightPriceCents) fica mais perto do valor; no empate, o menor (cliente nunca paga a mais).
 * R$ 10,00 a R$ 59,90/kg → 167 g (= R$ 10,00).
 */
export function gramsForPriceCents(targetCents: number, pricePerKgCents: number): number {
  if (targetCents <= 0 || pricePerKgCents <= 0) return 0;
  const guess = Math.round((targetCents * 1000) / pricePerKgCents);
  let best = 0;
  let bestDiff = Infinity;
  for (const g of [guess - 1, guess, guess + 1]) {
    if (g <= 0) continue;
    const diff = Math.abs(weightPriceCents(g, pricePerKgCents) - targetCents);
    if (diff < bestDiff) {
      best = g;
      bestDiff = diff;
    }
  }
  return best;
}

/** 750 → "0,750" */
export function formatKg(grams: number): string {
  const g = Math.trunc(grams);
  return `${Math.floor(g / 1000)},${String(g % 1000).padStart(3, '0')}`;
}

export function sumCents(values: number[]): number {
  return values.reduce((t, v) => t + v, 0);
}

/** Número em pt-BR: vírgula decimal e ponto de milhar. 1348.25 → "1.348,25"; 65.8 → "65,8". */
export function formatNumber(value: number, maxDigits = 1, minDigits = 0): string {
  const neg = value < 0;
  const fixed = Math.abs(value).toFixed(maxDigits);
  const [intPart = '0', decimals = ''] = fixed.split('.');
  let dec = decimals;
  while (dec.length > minDigits && dec.endsWith('0')) dec = dec.slice(0, -1);
  const out = `${groupThousands(intPart)}${dec ? `,${dec}` : ''}`;
  return neg && out !== '0' ? `-${out}` : out;
}

/** Percentual com uma casa, vírgula decimal e milhar: 12.345 → "12,3%"; 1348 → "1.348,0%" */
export function formatPct(pct: number, digits = 1): string {
  return `${formatNumber(pct, digits, digits)}%`;
}
