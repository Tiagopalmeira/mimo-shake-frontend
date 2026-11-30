import type { SaleItemPayload, SaleType } from '@/lib/api/types';
import { computeDiscount, discountNeedsApproval, type DiscountType } from '@/lib/money/discount';
import { weightPriceCents } from '@/lib/money/money';

export interface CartItem {
  itemId: string;
  productId: string;
  variantId: string | null;
  description: string;
  saleType: SaleType;
  /** UNIT: unidades; WEIGHT: gramas */
  quantity: number;
  /** UNIT: preço da unidade; WEIGHT: preço do kg */
  unitPriceCents: number;
}

export interface AppliedDiscount {
  type: DiscountType;
  value: number;
  reason: string;
  approverId?: string;
  approverName?: string;
  /** porcentagem efetiva no momento da aprovação */
  approvedPct?: number;
}

export function lineTotal(i: CartItem): number {
  return i.saleType === 'WEIGHT' ? weightPriceCents(i.quantity, i.unitPriceCents) : i.quantity * i.unitPriceCents;
}

export function cartSubtotal(items: CartItem[]): number {
  return items.reduce((t, i) => t + lineTotal(i), 0);
}

export interface CartTotals {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  discountPct: number;
  /** desconto aplicado ficou inválido (ex.: R$ maior que o pedido depois de remover itens) */
  discountInvalid: boolean;
  /** desconto acima do limite sem aprovação válida */
  discountNeedsApproval: boolean;
}

export function cartTotals(items: CartItem[], discount: AppliedDiscount | null, limitPercent: number): CartTotals {
  const subtotalCents = cartSubtotal(items);
  const d = computeDiscount(subtotalCents, discount ? { type: discount.type, value: discount.value } : null);
  const over = discountNeedsApproval(d.discountCents, subtotalCents, limitPercent);
  const approvedEnough = !!discount?.approverId && (discount.approvedPct ?? 0) + 1e-9 >= d.pct;
  return {
    subtotalCents,
    discountCents: d.discountCents,
    totalCents: subtotalCents - d.discountCents,
    discountPct: d.pct,
    discountInvalid: d.invalid,
    discountNeedsApproval: over && !approvedEnough,
  };
}

export function toSaleItems(items: CartItem[]): SaleItemPayload[] {
  return items.map((i) => ({
    itemId: i.itemId,
    productId: i.productId,
    variantId: i.variantId,
    quantity: i.quantity,
    unitPriceCents: i.unitPriceCents,
    totalCents: lineTotal(i),
    description: i.description,
  }));
}
