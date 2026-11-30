import { describe, expect, it } from 'vitest';
import { cartTotals, type CartItem } from '@/features/pdv/cartMath';
import { computeDiscount, discountNeedsApproval } from './discount';
import { evaluatePayment, netCash, paidCents, remainingCents, totalChange, type PaymentLine } from './payment';

describe('desconto', () => {
  it('porcentagem arredonda meio-para-cima', () => {
    expect(computeDiscount(3450, { type: 'PERCENT', value: 10 })).toMatchObject({ discountCents: 345, invalid: false });
    expect(computeDiscount(1005, { type: 'PERCENT', value: 10 }).discountCents).toBe(101); // 100,5 → 101
    expect(computeDiscount(1000, { type: 'PERCENT', value: 101 }).invalid).toBe(true);
    expect(computeDiscount(1000, { type: 'PERCENT', value: 100 }).discountCents).toBe(1000);
  });

  it('valor em R$ não pode passar do subtotal', () => {
    expect(computeDiscount(2000, { type: 'AMOUNT', value: 500 })).toMatchObject({ discountCents: 500, pct: 25, invalid: false });
    expect(computeDiscount(2000, { type: 'AMOUNT', value: 2001 }).invalid).toBe(true);
    expect(computeDiscount(2000, null).discountCents).toBe(0);
  });

  it('exige PIN só ACIMA do limite', () => {
    expect(discountNeedsApproval(100, 1000, 10)).toBe(false); // exatamente 10%
    expect(discountNeedsApproval(101, 1000, 10)).toBe(true);
    expect(discountNeedsApproval(0, 1000, 10)).toBe(false);
    expect(discountNeedsApproval(1, 1000, 0)).toBe(true);
  });

  it('no carrinho: aprovação cobre o desconto aprovado, mas não um maior', () => {
    const items: CartItem[] = [
      { itemId: 'a', productId: 'p', variantId: null, description: 'Sorvete', saleType: 'WEIGHT', quantity: 750, unitPriceCents: 2990 },
      { itemId: 'b', productId: 'q', variantId: 'v', description: 'Shake', saleType: 'UNIT', quantity: 2, unitPriceCents: 1500 },
    ];
    const noApproval = cartTotals(items, { type: 'PERCENT', value: 20, reason: 'Cortesia' }, 10);
    expect(noApproval.subtotalCents).toBe(2243 + 3000);
    expect(noApproval.discountCents).toBe(1049); // 20% de 5243 = 1048,6
    expect(noApproval.totalCents).toBe(5243 - 1049);
    expect(noApproval.discountNeedsApproval).toBe(true);
    const approved = cartTotals(items, { type: 'PERCENT', value: 20, reason: 'Cortesia', approverId: 'm', approvedPct: 20.01 }, 10);
    expect(approved.discountNeedsApproval).toBe(false);
    // removeu um item: R$ 10,00 fixos viram % maior que o aprovado
    const amount = cartTotals(items.slice(0, 1), { type: 'AMOUNT', value: 1000, reason: 'x', approverId: 'm', approvedPct: 19.07 }, 10);
    expect(amount.discountNeedsApproval).toBe(true);
  });
});

describe('pagamento: troco, parcial e dividido', () => {
  it('dinheiro com troco: abate só o que falta', () => {
    expect(evaluatePayment('CASH', 5000, 3450)).toEqual({ kind: 'change', ok: true, amountCents: 3450, receivedCents: 5000, changeCents: 1550 });
  });
  it('valor exato', () => {
    expect(evaluatePayment('PIX', 3450, 3450)).toEqual({ kind: 'exact', ok: true, amountCents: 3450 });
    expect(evaluatePayment('CASH', 3450, 3450)).toMatchObject({ kind: 'exact', changeCents: 0, receivedCents: 3450 });
  });
  it('cartão/PIX acima do que falta é bloqueado', () => {
    expect(evaluatePayment('DEBIT', 4000, 3450)).toMatchObject({ kind: 'over', ok: false });
  });
  it('parcial e vazio', () => {
    expect(evaluatePayment('CREDIT', 2000, 3450)).toEqual({ kind: 'partial', ok: true, amountCents: 2000 });
    expect(evaluatePayment('CASH', 0, 3450)).toMatchObject({ kind: 'empty', ok: false });
  });
  it('venda dividida fecha exatamente no total', () => {
    const total = 5675;
    const pays: PaymentLine[] = [];
    const add = (m: PaymentLine['method'], typed: number) => {
      const ev = evaluatePayment(m, typed, remainingCents(total, pays));
      expect(ev.ok).toBe(true);
      pays.push({ paymentId: String(pays.length), method: m, amountCents: ev.amountCents, receivedCents: ev.receivedCents, changeCents: ev.changeCents });
    };
    add('PIX', 2000);
    add('DEBIT', 1000);
    add('CASH', 5000);
    expect(paidCents(pays)).toBe(total);
    expect(remainingCents(total, pays)).toBe(0);
    expect(totalChange(pays)).toBe(5000 - 2675);
    expect(netCash(pays)).toBe(2675);
  });
});
