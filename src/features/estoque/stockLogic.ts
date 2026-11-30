import type { Product, SaleItemPayload, StockMovementPayload, StockRow } from '@/lib/api/types';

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

/**
 * Insumos consumidos por uma venda, pela mesma regra do servidor (sales.service):
 * receita × quantidade (WEIGHT: receita 1×, gramas saem de weightSupplyId); linha com supplyId null
 * usa o sorvete base do sabor; quantidade do tamanho ou "default"; UNIT com trackStock baixa o próprio produto.
 */
export function saleConsumption(items: SaleItemPayload[], products: Map<string, Product>): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, q: number) => out.set(id, (out.get(id) ?? 0) + q);
  for (const it of items) {
    const p = products.get(it.productId);
    if (!p) continue;
    const variant = it.variantId ? p.variants.find((v) => v.id === it.variantId) : undefined;
    const sizeId = variant?.sizeId ?? null;
    const flavorId = variant?.flavorId ?? null;
    const isWeight = p.saleType === 'WEIGHT';
    const mult = isWeight ? 1 : it.quantity;
    for (const r of p.recipe) {
      const perUnit = (sizeId && r.quantities[sizeId] !== undefined ? r.quantities[sizeId] : r.quantities.default) ?? 0;
      const supplyId = r.supplyId ?? p.flavors.find((f) => f.id === flavorId)?.baseSupplyId ?? null;
      if (!supplyId || perUnit <= 0) continue;
      add(supplyId, perUnit * mult);
    }
    if (isWeight) {
      if (p.weightSupplyId) add(p.weightSupplyId, it.quantity);
    } else if (p.trackStock) {
      add(p.id, it.quantity);
    }
  }
  return out;
}

/** Evento pendente que mexe no saldo, em ordem de criação (seq da fila). */
export type PendingStockEvent =
  | { seq: number; productId: string; kind: 'delta'; quantity: number }
  | { seq: number; productId: string; kind: 'set'; quantity: number };

export interface PendingSaleOp {
  seq: number;
  type: 'sale.create' | 'sale.cancel';
  saleId: string;
  /** itens da venda (para cancelamento: itens da venda original, se conhecidos) */
  items: SaleItemPayload[] | null;
}

/**
 * Converte vendas/cancelamentos ainda não enviados em eventos de estoque.
 * Venda pendente: −consumo. Cancelamento pendente de venda já enviada: +consumo (estorno).
 * Venda e cancelamento ambos pendentes se anulam.
 */
export function saleEvents(ops: PendingSaleOp[], products: Map<string, Product>): PendingStockEvent[] {
  const pendingCreates = new Set(ops.filter((o) => o.type === 'sale.create').map((o) => o.saleId));
  const pendingCancels = new Set(ops.filter((o) => o.type === 'sale.cancel').map((o) => o.saleId));
  const events: PendingStockEvent[] = [];
  for (const o of ops) {
    if (pendingCreates.has(o.saleId) && pendingCancels.has(o.saleId)) continue;
    if (!o.items) continue;
    const sign = o.type === 'sale.create' ? -1 : 1;
    for (const [productId, q] of saleConsumption(o.items, products)) {
      events.push({ seq: o.seq, productId, kind: 'delta', quantity: sign * q });
    }
  }
  return events;
}

export function stockOpEvents(ops: (PendingStockOp & { seq?: number })[]): PendingStockEvent[] {
  return ops.map((op, i) => {
    const seq = op.seq ?? i;
    const { productId, type, quantity } = op.payload;
    return type === 'COUNT_ADJUST'
      ? { seq, productId, kind: 'set' as const, quantity }
      : { seq, productId, kind: 'delta' as const, quantity: type === 'LOSS' ? -quantity : quantity };
  });
}

/** Aplica os eventos pendentes ao saldo do servidor, em ordem; marca as linhas afetadas como estimadas. */
export function applyPendingEvents<T extends StockRow>(rows: T[], events: PendingStockEvent[]): (T & { estimated: boolean })[] {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  return rows.map((r) => {
    let q = r.quantity;
    let touched = false;
    for (const e of sorted) {
      if (e.productId !== r.productId) continue;
      touched = true;
      q = e.kind === 'set' ? e.quantity : q + e.quantity;
    }
    return { ...r, quantity: q, estimated: touched };
  });
}

export function isLow(r: Pick<StockRow, 'quantity' | 'minStock'>): boolean {
  return r.quantity < r.minStock;
}

/** Movimento com sinal para exibir no histórico (o servidor pode mandar perda/saída positiva). */
export function signedMovement(type: string, quantity: number): number {
  if ((type === 'SALE_OUT' || type === 'LOSS') && quantity > 0) return -quantity;
  return quantity;
}
