import type { ApiClient } from '@/lib/api/client';
import type { Installment, PayableMethod } from '@/lib/api/types';
import type { MimoDB } from '@/lib/db/db';
import { newId } from '@/lib/util/id';

export const NO_CASH_SESSION_MESSAGE =
  'Para pagar com dinheiro do caixa é preciso ter um caixa aberto neste aparelho. Abra o caixa ou escolha outra forma de pagamento.';
export const CASH_SESSION_NOT_SYNCED_MESSAGE =
  'O caixa aberto neste aparelho ainda não chegou ao servidor. Aguarde a sincronização (ou escolha outra forma de pagamento) e tente de novo.';

export interface PayInstallmentInput {
  inst: Pick<Installment, 'id' | 'description' | 'number' | 'count'>;
  amountCents: number;
  feesCents: number;
  method: PayableMethod;
  userName: string;
  /** tenta enviar a outbox antes (ex.: abertura de caixa feita offline) */
  flush?: () => Promise<void>;
}

/** Motivo gravado no movimento da gaveta (o servidor usa o mesmo texto). */
export function payableCashReason(inst: PayInstallmentInput['inst']): string {
  return `Pagamento de conta: ${inst.description} — parcela ${inst.number}/${inst.count}`;
}

/**
 * Registra o pagamento de uma parcela. "Dinheiro do caixa" (CASH) sai da gaveta: exige o caixa aberto
 * deste aparelho, manda o `sessionId` e grava o movimento local para o esperado do fechamento bater.
 */
export async function payInstallment(api: ApiClient, d: MimoDB, input: PayInstallmentInput): Promise<Installment> {
  let sessionId: string | null = null;
  if (input.method === 'CASH') {
    const session = (await d.openSession.get('current'))?.session ?? null;
    if (!session || session.status !== 'OPEN') throw new Error(NO_CASH_SESSION_MESSAGE);
    sessionId = session.id;
    const pendingOpen = () =>
      d.outbox
        .where('status')
        .anyOf('pending', 'sending', 'failed')
        .filter((e) => e.type === 'cash.open' && (e.payload as { sessionId?: string }).sessionId === session.id)
        .count();
    if ((await pendingOpen()) > 0 && input.flush) await input.flush();
    if ((await pendingOpen()) > 0) throw new Error(CASH_SESSION_NOT_SYNCED_MESSAGE);
  }
  const res = await api.post<Installment>(`/payables/installments/${input.inst.id}/payments`, {
    paymentId: newId(),
    amountCents: input.amountCents,
    feesCents: input.feesCents,
    method: input.method,
    ...(sessionId ? { sessionId } : {}),
  });
  if (sessionId) {
    await d.cashMovements.put({
      movementId: newId(),
      sessionId,
      type: 'PAYABLE_PAYMENT',
      amountCents: input.amountCents,
      reason: payableCashReason(input.inst),
      userName: input.userName,
      createdAt: new Date().toISOString(),
    });
  }
  return res;
}
