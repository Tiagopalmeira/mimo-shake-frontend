// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { chartLayout } from '@/components/chartLayout';
import { createApiClient } from '@/lib/api/client';
import type { CashSession, Product } from '@/lib/api/types';
import { MimoDB, getMeta, setMeta } from '@/lib/db/db';
import { formatNumber, formatPct } from '@/lib/money/money';
import { SyncEngine } from '@/lib/sync/engine';
import { computeLocalSummary } from './caixa/summary';
import { NO_CASH_SESSION_MESSAGE, payInstallment } from './contas/payInstallment';
import { kpiFontPx, revenueComparison } from './dashboard/dashboardText';
import { ProductGrid } from './pdv/ProductGrid';
import ProdutosPage from './produtos/ProdutosPage';
import { coverageText } from './relatorio/coverage';
import { deviceState } from './sync/deviceState';
import { userFormRules } from './usuarios/userRules';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const session: CashSession = {
  id: 'sess-1',
  registerName: 'Caixa 01',
  deviceId: 'd',
  deviceCode: 'T01',
  openedById: 'u',
  openedByName: 'Ana',
  openedAt: '2026-11-30T12:00:00Z',
  openingCents: 20000,
  status: 'OPEN',
  closedAt: null,
  countedCashCents: null,
  expectedCashCents: null,
  differenceCents: null,
  justification: null,
};

let d: MimoDB;
beforeEach(async () => {
  d = new MimoDB(`fixes-${Math.random()}`);
  await d.open();
});
afterEach(async () => {
  cleanup();
  d.close();
  await d.delete();
  vi.unstubAllGlobals();
});

describe('1. Usuários: só ADMIN mexe em ADMIN (UI espelha o servidor)', () => {
  it('gerente não vê "Administrador" e não edita um ADMIN; ninguém muda o próprio perfil', () => {
    const mgr = { id: 'm', role: 'MANAGER' as const };
    const admin = { id: 'a', role: 'ADMIN' as const };
    expect(userFormRules(mgr, null).roles).toEqual(['MANAGER', 'CASHIER', 'STOCK']);
    expect(userFormRules(mgr, { id: 'x', role: 'CASHIER' }).readOnly).toBe(false);
    expect(userFormRules(mgr, admin)).toMatchObject({ readOnly: true, canChangeRole: false, canDeactivate: false });
    expect(userFormRules(mgr, mgr)).toMatchObject({ readOnly: false, canChangeRole: false, canDeactivate: false });
    expect(userFormRules(admin, null).roles).toContain('ADMIN');
    expect(userFormRules(admin, admin)).toMatchObject({ readOnly: false, canChangeRole: false, canDeactivate: false });
    expect(userFormRules(admin, { id: 'o', role: 'ADMIN' })).toMatchObject({ readOnly: false, canChangeRole: true });
  });
});

describe('2. Conta paga com "Dinheiro do caixa"', () => {
  it('o esperado na gaveta desconta o pagamento e ele aparece nos movimentos', () => {
    const s = computeLocalSummary(session, [], [
      { movementId: 'm1', sessionId: 'sess-1', type: 'PAYABLE_PAYMENT', amountCents: 5000, reason: 'Pagamento de conta: Gás — parcela 1/1', userName: 'Ana', createdAt: '2026-11-30T13:00:00Z' },
    ]);
    expect(s.expectedCashCents).toBe(15000);
    expect(s.lines.find((l) => l.cents === -5000)?.label).toBe('Pagamento de conta: Gás — parcela 1/1');
  });

  it('sem caixa aberto: recusa antes de chamar a API', async () => {
    const fetchMock = vi.fn();
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl: fetchMock as unknown as typeof fetch });
    await expect(
      payInstallment(api, d, { inst: { id: 'i1', description: 'Gás', number: 1, count: 1 }, amountCents: 5000, feesCents: 0, method: 'CASH', userName: 'Ana' }),
    ).rejects.toThrow(NO_CASH_SESSION_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('com caixa aberto: manda o sessionId e grava o movimento local da gaveta; PIX não mexe na gaveta', async () => {
    await d.openSession.put({ key: 'current', session });
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return json(201, { id: 'i1' });
    });
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl: fetchMock as unknown as typeof fetch });
    const inst = { id: 'i1', description: 'Gás', number: 1, count: 1 };
    await payInstallment(api, d, { inst, amountCents: 5000, feesCents: 0, method: 'CASH', userName: 'Ana' });
    await payInstallment(api, d, { inst, amountCents: 700, feesCents: 0, method: 'PIX', userName: 'Ana' });
    expect(bodies[0]).toMatchObject({ method: 'CASH', amountCents: 5000, sessionId: 'sess-1' });
    expect(bodies[1]).not.toHaveProperty('sessionId');
    const moves = await d.cashMovements.toArray();
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ type: 'PAYABLE_PAYMENT', amountCents: 5000, sessionId: 'sess-1', reason: 'Pagamento de conta: Gás — parcela 1/1' });
    expect(computeLocalSummary(session, [], moves).expectedCashCents).toBe(15000);
  });
});

describe('3. Comprar para amanhã', () => {
  it('"zerado" só com saldo ≤ 0; menos de 1 dia = "acaba hoje"; senão N dias', () => {
    expect(coverageText({ daysLeft: 0.9, stockQuantity: 1 })).toBe('acaba hoje');
    expect(coverageText({ daysLeft: 0, stockQuantity: 1 })).toBe('acaba hoje');
    expect(coverageText({ daysLeft: 0, stockQuantity: 0 })).toBe('zerado');
    expect(coverageText({ daysLeft: null, stockQuantity: -2 })).toBe('zerado');
    expect(coverageText({ daysLeft: 1.4, stockQuantity: 9 })).toBe('1 dia');
    expect(coverageText({ daysLeft: 3.7, stockQuantity: 9 })).toBe('3 dias');
    expect(coverageText({ daysLeft: null, stockQuantity: 9 })).toBe('');
  });
});

describe('4/5. Dashboard: comparação justa e números que cabem', () => {
  it('sem vendas no período anterior não mostra percentual absurdo', () => {
    expect(revenueComparison(100, 0, 'vs. 7 dias anteriores (17/11 a 23/11)')).toEqual({ text: 'sem vendas para comparar (7 dias anteriores (17/11 a 23/11))', tone: 0 });
    expect(revenueComparison(-12.5, 1000, 'vs. 7 dias anteriores (17/11 a 23/11)')).toEqual({ text: '▼ 12,5% vs. 7 dias anteriores (17/11 a 23/11)', tone: -1 });
    expect(revenueComparison(1348, 50, undefined).text).toBe('▲ 1.348,0% vs. período anterior');
  });

  it('KPIs longos encolhem em vez de quebrar "R$" numa linha sozinho', () => {
    expect(kpiFontPx('R$ 980,00')).toBe(28);
    expect(kpiFontPx('R$ 12.345,67')).toBe(24);
    expect(kpiFontPx('R$ 1.234.567,89')).toBe(20);
  });

  it('30 barras: sem valores em cima e rótulos espaçados (cabe na largura)', () => {
    expect(chartLayout(7)).toEqual({ showValues: true, labelEvery: 1, gapPx: 8 });
    const m = chartLayout(30);
    expect(m.showValues).toBe(false);
    expect(Math.ceil(30 / m.labelEvery)).toBeLessThanOrEqual(10);
  });
});

describe('6. Números em pt-BR', () => {
  it('vírgula decimal e ponto de milhar', () => {
    expect(formatPct(65.8)).toBe('65,8%');
    expect(formatPct(162.5)).toBe('162,5%');
    expect(formatPct(1348)).toBe('1.348,0%');
    expect(formatNumber(1234567.25, 2)).toBe('1.234.567,25');
    expect(formatNumber(-0.04, 1)).toBe('0');
  });
});

describe('7. PDV: nome do produto simples em 2 linhas e preço sem quebra', () => {
  it('o tile usa line-clamp-2 no nome e whitespace-nowrap no preço', async () => {
    const { db } = await import('@/lib/db/db');
    await db.products.clear();
    await db.categories.clear();
    await db.categories.put({ id: 'c', name: 'Bebidas', sort: 1 } as never);
    await db.products.put({
      id: 'agua',
      name: 'Água mineral 500 ml sem gás',
      categoryId: 'c',
      kind: 'SELLABLE',
      saleType: 'UNIT',
      unit: 'UN',
      priceCents: 400,
      costCents: 0,
      minStock: 0,
      trackStock: true,
      weightSupplyId: null,
      askFlavor: false,
      active: true,
      sort: 1,
      version: 1,
      updatedAt: '2026-11-30T00:00:00Z',
      sizes: [],
      flavors: [],
      variants: [{ id: 'v', sizeId: null, flavorId: null, active: true, priceCents: 400 }],
      recipe: [],
    } as Product);
    render(<ProductGrid locked={false} />);
    const tile = await screen.findByTitle('Água mineral 500 ml sem gás · R$ 4,00');
    expect(within(tile).getByText('Água mineral 500 ml sem gás').className).toMatch(/line-clamp-2/);
    expect(within(tile).getByText('R$ 4,00').className).toMatch(/whitespace-nowrap/);
    expect(tile.className.split(' ')).not.toContain('h-[76px]');
    await db.products.clear();
    await db.categories.clear();
  });
});

describe('8. Produtos: confirmação "Salvo" aparece depois de salvar', () => {
  it('o editor é remontado com a nova versão e mantém a confirmação', async () => {
    const product: Product = {
      id: 'p1',
      name: 'Água',
      categoryId: 'c1',
      kind: 'SELLABLE',
      saleType: 'UNIT',
      unit: 'UN',
      priceCents: 400,
      costCents: 0,
      minStock: 0,
      trackStock: true,
      weightSupplyId: null,
      askFlavor: false,
      active: true,
      sort: 1,
      version: 3,
      updatedAt: '2026-11-30T00:00:00Z',
      sizes: [],
      flavors: [],
      variants: [{ id: 'v1', sizeId: null, flavorId: null, active: true, priceCents: 400 }],
      recipe: [],
    };
    let current = product;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit = {}) => {
        const url = new URL(input);
        if (url.pathname === '/products' && url.searchParams.get('kind') === 'SELLABLE') return json(200, [current]);
        if (url.pathname === '/products') return json(200, []);
        if (url.pathname === '/categories') return json(200, [{ id: 'c1', name: 'Bebidas', sort: 1 }]);
        if (url.pathname === '/products/p1' && init.method === 'PUT') {
          const body = JSON.parse(String(init.body));
          current = { ...current, ...body, variants: current.variants, version: current.version + 1 };
          return json(200, current);
        }
        if (url.pathname === '/health') return json(200, { ok: true });
        return json(404, { statusCode: 404, message: 'x' });
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ProdutosPage />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Água/ }));
    const name = await screen.findByDisplayValue('Água');
    fireEvent.change(name, { target: { value: 'Água 500 ml' } });
    expect(screen.getByText('Alterações não salvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Salvo · os PDVs recebem na próxima sincronização')).toBeTruthy();
    await waitFor(() => expect(current.version).toBe(4));
    // continua visível depois da remontagem pela nova versão
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('Salvo · os PDVs recebem na próxima sincronização')).toBeTruthy();
    // editar de novo volta a "não salvas"
    fireEvent.change(screen.getByDisplayValue('Água 500 ml'), { target: { value: 'Água 510 ml' } });
    expect(screen.getByText('Alterações não salvas')).toBeTruthy();
  });
});

describe('9. Sincronização', () => {
  it('(a) o cartão "este aparelho" usa a conectividade local, não o lastSeen do servidor', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    const seen = { status: 'ACTIVE' as const, lastSeenAt: '2026-11-30T11:59:00Z' };
    expect(deviceState(seen, { isThis: true, localOnline: false, now }).label).toBe('Sem internet agora');
    expect(deviceState(seen, { isThis: false, localOnline: false, now }).label).toBe('Online');
    expect(deviceState(seen, { isThis: true, localOnline: true, now }).label).toBe('Online');
    expect(deviceState({ status: 'REVOKED', lastSeenAt: null }, { isThis: true, localOnline: true, now }).label).toBe('Bloqueado');
  });

  it('(b) o último envio aceito fica gravado no Dexie (sobrevive a recarregar)', async () => {
    await setMeta(d, 'deviceId', 'dev-1');
    await setMeta(d, 'deviceCode', 'T01');
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { operations } = JSON.parse(String(init.body)) as { operations: { opId: string }[] };
      return json(200, { results: operations.map((o) => ({ opId: o.opId, status: 'ACCEPTED' })) });
    });
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl: fetchMock as unknown as typeof fetch });
    api.setToken('tok');
    const engine = new SyncEngine({ db: d, api, now: () => Date.parse('2026-11-30T15:00:00Z'), setState: () => {} });
    await d.outbox.add({
      opId: 'op-1',
      type: 'cash.open',
      payload: { sessionId: 's', registerName: 'Caixa', openingCents: 0 },
      userId: 'u',
      createdAt: '2026-11-30T14:00:00Z',
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      label: 'Abertura',
    });
    expect(await engine.pushOnce()).toBe('pushed');
    expect(await getMeta<string>(d, 'lastPushAt')).toBe('2026-11-30T15:00:00.000Z');
  });
});
