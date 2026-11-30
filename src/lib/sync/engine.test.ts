import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '@/lib/api/client';
import type { Operation, SyncPullResponse } from '@/lib/api/types';
import { createCommands } from '@/lib/commands/commands';
import { MimoDB, setMeta } from '@/lib/db/db';
import { SyncEngine, applyPull } from './engine';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let d: MimoDB;
let handler: Handler;
let fetchMock: ReturnType<typeof vi.fn>;
const actor = { id: 'u1', name: 'Ana Souza' };

function setup(now = 1_000_000) {
  fetchMock = vi.fn((url: string, init: RequestInit) => {
    if (init.signal?.aborted) throw new Error('aborted');
    return handler(url, init);
  });
  const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl: fetchMock as unknown as typeof fetch });
  api.setToken('tok');
  const engine = new SyncEngine({ db: d, api, now: () => now, random: () => 0.5, setState: () => {} });
  return { api, engine };
}

async function openSessionAndSell(n = 1) {
  const cmds = createCommands(d);
  await cmds.openCash({ registerName: 'Caixa 01', openingCents: 15000, actor });
  const sales = [];
  for (let i = 0; i < n; i++) {
    sales.push(
      await cmds.createSale({
        items: [{ itemId: `i${i}`, productId: 'p', variantId: 'v', quantity: 750, unitPriceCents: 2990, totalCents: 2243, description: 'Sorvete no peso' }],
        subtotalCents: 2243,
        discountCents: 0,
        totalCents: 2243,
        discount: null,
        payments: [{ paymentId: `pay${i}`, method: 'CASH', amountCents: 2243, receivedCents: 5000, changeCents: 2757 }],
        actor,
      }),
    );
  }
  return sales;
}

function pushedOps(call = 0): Operation[] {
  const init = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/sync/push'))[call]![1] as RequestInit;
  return JSON.parse(String(init.body)).operations as Operation[];
}

beforeEach(async () => {
  d = new MimoDB(`test-${Math.random()}`);
  await d.open();
  await setMeta(d, 'deviceId', 'dev-1');
  await setMeta(d, 'deviceCode', 'T02');
});
afterEach(async () => {
  d.close();
  await d.delete();
});

describe('comandos: estado local + outbox na mesma transação', () => {
  it('venda gera número local T02-000001 e operação pendente', async () => {
    const [sale] = await openSessionAndSell(1);
    expect(sale!.localNumber).toBe('T02-000001');
    const ops = await d.outbox.orderBy('seq').toArray();
    expect(ops.map((o) => o.type)).toEqual(['cash.open', 'sale.create']);
    expect(ops[1]!.payload).toMatchObject({ localNumber: 'T02-000001', totalCents: 2243 });
    expect(await d.localSales.count()).toBe(1);
  });

  it('venda com pagamentos que não fecham não grava nada', async () => {
    const cmds = createCommands(d);
    await cmds.openCash({ registerName: 'Caixa 01', openingCents: 0, actor });
    await expect(
      cmds.createSale({
        items: [{ itemId: 'i', productId: 'p', variantId: null, quantity: 1, unitPriceCents: 1500, totalCents: 1500, description: 'Shake' }],
        subtotalCents: 1500,
        discountCents: 0,
        totalCents: 1500,
        discount: null,
        payments: [{ paymentId: 'x', method: 'PIX', amountCents: 1000 }],
        actor,
      }),
    ).rejects.toThrow();
    expect(await d.localSales.count()).toBe(0);
    expect(await d.outbox.count()).toBe(1); // só a abertura
  });

  it('sangria sem aprovador é recusada localmente', async () => {
    const cmds = createCommands(d);
    await cmds.openCash({ registerName: 'Caixa 01', openingCents: 10000, actor });
    await expect(cmds.cashMovement({ type: 'SANGRIA', amountCents: 5000, reason: 'Excesso', actor })).rejects.toThrow();
    await cmds.cashMovement({ type: 'SANGRIA', amountCents: 5000, reason: 'Excesso', approver: { userId: 'm1', name: 'Carlos' }, actor });
    const op = (await d.outbox.orderBy('seq').last())!;
    expect(op.payload).toMatchObject({ type: 'SANGRIA', amountCents: 5000, approverId: 'm1' });
  });
});

describe('push: resultados por operação', () => {
  it('ACCEPTED (com e sem duplicate) → synced e guarda o número global', async () => {
    const [sale] = await openSessionAndSell(1);
    const { engine } = setup();
    handler = (_u, init) => {
      const ops = JSON.parse(String(init.body)).operations as Operation[];
      return json(200, {
        results: ops.map((o, i) =>
          o.type === 'sale.create'
            ? { opId: o.opId, status: 'ACCEPTED', data: { saleId: sale!.saleId, number: '2026-000184', conflicts: [] } }
            : { opId: o.opId, status: 'ACCEPTED', duplicate: i === 0 },
        ),
      });
    };
    expect(await engine.pushOnce()).toBe('pushed');
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    expect(body.deviceId).toBe('dev-1');
    expect(pushedOps().map((o) => o.type)).toEqual(['cash.open', 'sale.create']); // FIFO
    const ops = await d.outbox.orderBy('seq').toArray();
    expect(ops.map((o) => o.status)).toEqual(['synced', 'synced']);
    expect(ops[0]!.duplicate).toBe(true);
    expect((await d.localSales.get(sale!.saleId))!.serverNumber).toBe('2026-000184');
    expect(await engine.pushOnce()).toBe('idle');
  });

  it('CONFLICT → conflict; REJECTED → failed (não reenviado)', async () => {
    await openSessionAndSell(2);
    const { engine } = setup();
    handler = (_u, init) => {
      const ops = JSON.parse(String(init.body)).operations as Operation[];
      return json(200, {
        results: [
          { opId: ops[0]!.opId, status: 'ACCEPTED' },
          { opId: ops[1]!.opId, status: 'CONFLICT', error: 'Estoque negativo' },
          { opId: ops[2]!.opId, status: 'REJECTED', error: 'Divergência de cálculo', code: 'TOTAL_MISMATCH' },
        ],
      });
    };
    await engine.pushOnce();
    const ops = await d.outbox.orderBy('seq').toArray();
    expect(ops.map((o) => o.status)).toEqual(['synced', 'conflict', 'failed']);
    expect(ops[2]!.lastError).toContain('TOTAL_MISMATCH');
    fetchMock.mockClear();
    expect(await engine.pushOnce()).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('erro de rede → pending com backoff; não envia antes da hora', async () => {
    await openSessionAndSell(1);
    const now = 1_000_000;
    const { engine } = setup(now);
    handler = () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await engine.pushOnce()).toBe('offline');
    let ops = await d.outbox.orderBy('seq').toArray();
    expect(ops.every((o) => o.status === 'pending' && o.attempts === 1 && o.nextAttemptAt === now + 2000)).toBe(true);
    fetchMock.mockClear();
    expect(await engine.pushOnce()).toBe('idle'); // ainda em espera
    expect(fetchMock).not.toHaveBeenCalled();

    // 5xx também é tratado como temporário
    const later = setup(now + 2000).engine;
    handler = () => json(503, { statusCode: 503, message: 'indisponível' });
    expect(await later.pushOnce()).toBe('error');
    ops = await d.outbox.orderBy('seq').toArray();
    expect(ops.every((o) => o.status === 'pending' && o.attempts === 2 && o.nextAttemptAt === now + 2000 + 4000)).toBe(true);
  });

  it('lotes de no máximo 50 operações, em ordem', async () => {
    await openSessionAndSell(60);
    const { engine } = setup();
    handler = (_u, init) =>
      json(200, { results: (JSON.parse(String(init.body)).operations as Operation[]).map((o) => ({ opId: o.opId, status: 'ACCEPTED' })) });
    await engine.pushOnce();
    expect(pushedOps(0)).toHaveLength(50);
    await engine.pushOnce();
    expect(pushedOps(1)).toHaveLength(11);
    expect(pushedOps(1).at(-1)!.payload).toMatchObject({ localNumber: 'T02-000060' });
    expect(await d.outbox.where('status').equals('synced').count()).toBe(61);
  });

  it('401 → tenta refresh uma vez e repete', async () => {
    await openSessionAndSell(1);
    const { engine, api } = setup();
    let pushes = 0;
    handler = (url, init) => {
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'novo', user: { id: 'u1' } });
      pushes++;
      if (pushes === 1) return json(401, { statusCode: 401, message: 'expirado' });
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer novo');
      return json(200, { results: (JSON.parse(String(init.body)).operations as Operation[]).map((o) => ({ opId: o.opId, status: 'ACCEPTED' })) });
    };
    expect(await engine.pushOnce()).toBe('pushed');
    expect(api.getToken()).toBe('novo');
    expect(await d.outbox.where('status').equals('synced').count()).toBe(2);
  });

  it('403 DEVICE_REVOKED → mantém na fila e bloqueia novos envios', async () => {
    await openSessionAndSell(1);
    const { engine } = setup();
    handler = () => json(403, { statusCode: 403, message: 'Aparelho bloqueado', code: 'DEVICE_REVOKED' });
    expect(await engine.pushOnce()).toBe('revoked');
    expect(await d.outbox.where('status').equals('pending').count()).toBe(2);
    fetchMock.mockClear();
    expect(await engine.pushOnce()).toBe('auth');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reenvio manual de uma recusada usa opId novo', async () => {
    await openSessionAndSell(1);
    const { engine } = setup();
    handler = (_u, init) =>
      json(200, { results: (JSON.parse(String(init.body)).operations as Operation[]).map((o) => ({ opId: o.opId, status: 'REJECTED', error: 'x' })) });
    await engine.pushOnce();
    const { retryFailed } = await import('./actions');
    const failed = await d.outbox.where('status').equals('failed').toArray();
    const oldIds = failed.map((f) => f.opId);
    expect(await retryFailed(failed.map((f) => f.seq!), d)).toBe(2);
    const again = await d.outbox.orderBy('seq').toArray();
    expect(again.every((e) => e.status === 'pending' && !oldIds.includes(e.opId))).toBe(true);
  });
});

describe('pull', () => {
  const snapshot = (openSession: SyncPullResponse['openSession']): SyncPullResponse => ({
    serverTime: new Date().toISOString(),
    settings: { storeName: 'Mimo', negativeStockPolicy: 'HOLD_FOR_REVIEW', discountApprovalPercent: 15, offlineSessionHours: 48 },
    categories: [{ id: 'c1', name: 'Sorvetes', sort: 1 }],
    products: [],
    approvers: [],
    openSession,
  });

  it('não troca a sessão de caixa local enquanto há operações de caixa pendentes', async () => {
    await createCommands(d).openCash({ registerName: 'Caixa 01', openingCents: 100, actor });
    await applyPull(d, snapshot(null), Date.now());
    expect(await d.openSession.get('current')).toBeTruthy();
    expect((await d.settings.get('current'))!.discountApprovalPercent).toBe(15);

    await d.outbox.toCollection().modify({ status: 'synced' });
    await applyPull(d, snapshot(null), Date.now());
    expect(await d.openSession.get('current')).toBeUndefined();
  });
});
