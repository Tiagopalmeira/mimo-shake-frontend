import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from '@/lib/db/db';
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  applyFatalFailure,
  applyNetworkFailure,
  applyOpResult,
  backoffDelay,
  prepareManualRetry,
  selectBatch,
} from './outbox';
import { computeIndicator } from './status';

function entry(seq: number, over: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    seq,
    opId: `op-${seq}`,
    type: 'sale.create',
    payload: {} as OutboxEntry['payload'],
    userId: 'u1',
    createdAt: new Date(seq).toISOString(),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    label: `op ${seq}`,
    ...over,
  };
}

describe('backoff exponencial com jitter', () => {
  it('cresce 2 s, 4 s, 8 s… até 5 min', () => {
    const mid = () => 0.5; // jitter neutro
    expect(backoffDelay(1, mid)).toBe(2000);
    expect(backoffDelay(2, mid)).toBe(4000);
    expect(backoffDelay(3, mid)).toBe(8000);
    expect(backoffDelay(20, mid)).toBe(BACKOFF_MAX_MS);
  });
  it('jitter fica em ±20% e dentro dos limites', () => {
    expect(backoffDelay(3, () => 0)).toBe(6400);
    expect(backoffDelay(3, () => 1)).toBe(9600);
    expect(backoffDelay(1, () => 0)).toBe(BACKOFF_BASE_MS); // nunca abaixo de 2 s
    expect(backoffDelay(30, () => 1)).toBe(BACKOFF_MAX_MS); // nunca acima de 5 min
  });
});

describe('máquina de estados da outbox', () => {
  it('ACCEPTED (inclusive reenvio duplicado) → synced', () => {
    const a = applyOpResult(entry(1), { opId: 'op-1', status: 'ACCEPTED', data: { number: '2026-000010' } }, 1000);
    expect(a).toMatchObject({ status: 'synced', attempts: 1, duplicate: false, lastError: null });
    expect(a.resultData).toEqual({ number: '2026-000010' });
    const d = applyOpResult(entry(1), { opId: 'op-1', status: 'ACCEPTED', duplicate: true }, 1000);
    expect(d).toMatchObject({ status: 'synced', duplicate: true });
  });
  it('ACCEPTED com data.conflicts (venda aceita com pendência, como o servidor responde) → conflict', () => {
    const data = { saleId: 's', number: '2026-000011', conflicts: ['NEGATIVE_STOCK'] };
    const c = applyOpResult(entry(1), { opId: 'op-1', status: 'ACCEPTED', data }, 1000);
    expect(c).toMatchObject({ status: 'conflict', attempts: 1, resultData: data });
    expect(c.lastError).toContain('NEGATIVE_STOCK');
    expect(c.syncedAt).toBeTruthy();
    expect(selectBatch([c], 2000)).toEqual([]);
    // sem pendências continua "synced"
    expect(applyOpResult(entry(1), { opId: 'op-1', status: 'ACCEPTED', data: { ...data, conflicts: [] } }, 1000).status).toBe('synced');
  });
  it('CONFLICT → entregue, mas sinalizado (não reenvia)', () => {
    const c = applyOpResult(entry(1), { opId: 'op-1', status: 'CONFLICT', error: 'Estoque negativo' }, 1000);
    expect(c.status).toBe('conflict');
    expect(c.syncedAt).toBeTruthy();
    expect(selectBatch([c], 2000)).toEqual([]);
  });
  it('REJECTED → failed visível, sem nova tentativa automática', () => {
    const r = applyOpResult(entry(1), { opId: 'op-1', status: 'REJECTED', error: 'Divergência de cálculo', code: 'TOTAL_MISMATCH' }, 1000);
    expect(r.status).toBe('failed');
    expect(r.lastError).toContain('Divergência');
    expect(r.lastError).toContain('TOTAL_MISMATCH');
    expect(selectBatch([r], 10 ** 12)).toEqual([]);
  });
  it('sem resultado para a operação → volta para pending com backoff', () => {
    const p = applyOpResult(entry(1), undefined, 1000, () => 0.5);
    expect(p).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: 1000 + 2000 });
  });
  it('falha de rede incrementa tentativas e agenda', () => {
    let e = entry(1);
    e = applyNetworkFailure(e, 'rede', 0, () => 0.5);
    e = applyNetworkFailure(e, 'rede', 0, () => 0.5);
    expect(e).toMatchObject({ status: 'pending', attempts: 2, nextAttemptAt: 4000, lastError: 'rede' });
  });
  it('falha fatal (4xx do lote) → failed', () => {
    expect(applyFatalFailure(entry(1), 'HTTP 400').status).toBe('failed');
  });
  it('reenvio manual ganha opId novo e zera tentativas', () => {
    const f = applyOpResult(entry(1), { opId: 'op-1', status: 'REJECTED' }, 0);
    const r = prepareManualRetry(f, 'op-novo');
    expect(r).toMatchObject({ opId: 'op-novo', status: 'pending', attempts: 0, nextAttemptAt: 0, previousOpIds: ['op-1'] });
  });
});

describe('seleção de lote FIFO', () => {
  it('ordena por seq e limita a 50', () => {
    const list = Array.from({ length: 60 }, (_, i) => entry(60 - i));
    const batch = selectBatch(list, 0);
    expect(batch).toHaveLength(50);
    expect(batch[0]!.seq).toBe(1);
    expect(batch[49]!.seq).toBe(50);
  });
  it('a primeira em espera segura a fila (ninguém fura)', () => {
    const list = [entry(1, { nextAttemptAt: 5000, attempts: 1 }), entry(2)];
    expect(selectBatch(list, 1000)).toEqual([]);
    expect(selectBatch(list, 5000).map((e) => e.seq)).toEqual([1, 2]);
  });
  it('ignora synced/failed/conflict', () => {
    const list = [entry(1, { status: 'synced' }), entry(2, { status: 'failed' }), entry(3, { status: 'conflict' }), entry(4)];
    expect(selectBatch(list, 0).map((e) => e.seq)).toEqual([4]);
  });
});

describe('indicador de sincronização (6 estados)', () => {
  const base = { online: true, syncing: false, pending: 0, failed: 0, conflict: 0 };
  it('mapeia cada condição', () => {
    expect(computeIndicator(base)).toBe('synced');
    expect(computeIndicator({ ...base, pending: 2 })).toBe('pending');
    expect(computeIndicator({ ...base, syncing: true, pending: 2 })).toBe('syncing');
    expect(computeIndicator({ ...base, online: false, pending: 2 })).toBe('offline');
    expect(computeIndicator({ ...base, failed: 1, conflict: 1 })).toBe('failure');
    expect(computeIndicator({ ...base, conflict: 1, pending: 1 })).toBe('conflict');
  });
});
