import type { PaymentMethod } from '@/lib/api/types';

export interface PaymentLine {
  paymentId: string;
  method: PaymentMethod;
  amountCents: number;
  receivedCents?: number;
  changeCents?: number;
}

export function paidCents(payments: Pick<PaymentLine, 'amountCents'>[]): number {
  return payments.reduce((t, p) => t + p.amountCents, 0);
}

export function remainingCents(totalCents: number, payments: Pick<PaymentLine, 'amountCents'>[]): number {
  return Math.max(0, totalCents - paidCents(payments));
}

export type PaymentInfoKind = 'empty' | 'exact' | 'change' | 'over' | 'partial';

export interface PaymentEvaluation {
  kind: PaymentInfoKind;
  /** pode confirmar? */
  ok: boolean;
  /** quanto entra para abater o total */
  amountCents: number;
  /** só dinheiro: quanto o cliente entregou */
  receivedCents?: number;
  /** só dinheiro: troco */
  changeCents?: number;
}

/**
 * Avalia o valor digitado para uma forma de pagamento.
 * - Dinheiro: pode receber mais que o que falta → troco.
 * - PIX/cartão: nunca acima do que falta (confira o valor).
 * - Menos que o que falta: pagamento parcial, o resto em outra forma.
 */
export function evaluatePayment(method: PaymentMethod, typedCents: number, remaining: number): PaymentEvaluation {
  const v = Math.max(0, Math.trunc(typedCents));
  if (v === 0 || remaining <= 0) return { kind: 'empty', ok: false, amountCents: 0 };
  if (v === remaining) {
    return method === 'CASH'
      ? { kind: 'exact', ok: true, amountCents: v, receivedCents: v, changeCents: 0 }
      : { kind: 'exact', ok: true, amountCents: v };
  }
  if (v > remaining) {
    if (method === 'CASH') {
      return { kind: 'change', ok: true, amountCents: remaining, receivedCents: v, changeCents: v - remaining };
    }
    return { kind: 'over', ok: false, amountCents: 0 };
  }
  return method === 'CASH'
    ? { kind: 'partial', ok: true, amountCents: v, receivedCents: v, changeCents: 0 }
    : { kind: 'partial', ok: true, amountCents: v };
}

/** Troco total entregue numa venda (somente dinheiro). */
export function totalChange(payments: PaymentLine[]): number {
  return payments.reduce((t, p) => t + (p.changeCents ?? 0), 0);
}

/** Dinheiro líquido que fica na gaveta (recebido − troco = amountCents dos pagamentos em dinheiro). */
export function netCash(payments: PaymentLine[]): number {
  return payments.filter((p) => p.method === 'CASH').reduce((t, p) => t + p.amountCents, 0);
}

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Dinheiro',
  PIX: 'PIX',
  DEBIT: 'Débito',
  CREDIT: 'Crédito',
};
