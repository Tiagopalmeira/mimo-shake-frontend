import type { StockMovementPayload, StockRow } from '@/lib/api/types';

export interface PendingStockOp {
  payload: StockMovementPayload;
}

/** Aplica ao saldo do servidor os movimentos ainda não enviados (entrada +, perda −, contagem = valor contado). */
export function applyPendingStock<T extends StockRow>(rows: T[], ops: PendingStockOp[]): T[] {
  if (!ops.length) return rows;
  return rows.map((r) => {
    let q = r.quantity;
    for (const op of ops) {
      if (op.payload.productId !== r.productId) continue;
      if (op.payload.type === 'MANUAL_IN') q += op.payload.quantity;
      else if (op.payload.type === 'LOSS') q -= op.payload.quantity;
      else q = op.payload.quantity;
    }
    return q === r.quantity ? r : { ...r, quantity: q };
  });
}

/** Quantos dias o saldo dura no consumo médio (null quando não há consumo). */
export function daysLeft(quantity: number, avgDailyUse: number): number | null {
  if (!avgDailyUse || avgDailyUse <= 0) return null;
  return Math.max(0, quantity) / avgDailyUse;
}

export function isLow(r: Pick<StockRow, 'quantity' | 'minStock'>): boolean {
  return r.quantity < r.minStock;
}

/** Movimento com sinal para exibir no histórico (o servidor pode mandar perda/saída positiva). */
export function signedMovement(type: string, quantity: number): number {
  if ((type === 'SALE_OUT' || type === 'LOSS') && quantity > 0) return -quantity;
  return quantity;
}
