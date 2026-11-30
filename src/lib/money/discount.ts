import { roundHalfUpDiv } from './money';

export type DiscountType = 'PERCENT' | 'AMOUNT';

export interface DiscountDraft {
  type: DiscountType;
  /** PERCENT: porcentagem inteira (0–100). AMOUNT: centavos. */
  value: number;
}

export interface DiscountResult {
  discountCents: number;
  /** porcentagem efetiva sobre o subtotal */
  pct: number;
  invalid: boolean;
}

export const MAX_PERCENT_DIGITS = 3;

/** Calcula o desconto do pedido. % arredonda meio-para-cima; R$ não pode passar do subtotal. */
export function computeDiscount(subtotalCents: number, draft: DiscountDraft | null): DiscountResult {
  if (!draft || draft.value <= 0 || subtotalCents <= 0) return { discountCents: 0, pct: 0, invalid: false };
  if (draft.type === 'PERCENT') {
    if (draft.value > 100) return { discountCents: 0, pct: 0, invalid: true };
    const discountCents = roundHalfUpDiv(subtotalCents * Math.trunc(draft.value), 100);
    return { discountCents, pct: (discountCents * 100) / subtotalCents, invalid: false };
  }
  if (draft.value > subtotalCents) return { discountCents: 0, pct: 0, invalid: true };
  const discountCents = Math.trunc(draft.value);
  return { discountCents, pct: (discountCents * 100) / subtotalCents, invalid: false };
}

/** Desconto ACIMA do limite (configuração discountApprovalPercent) exige PIN de gerente. */
export function discountNeedsApproval(discountCents: number, subtotalCents: number, limitPercent: number): boolean {
  if (discountCents <= 0 || subtotalCents <= 0) return false;
  // comparação em inteiros: desconto/subtotal > limite/100
  return discountCents * 100 > subtotalCents * limitPercent;
}
