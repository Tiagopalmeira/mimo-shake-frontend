// @vitest-environment jsdom
/**
 * Integração AO VIVO frontend ↔ backend. Só roda com E2E_API_URL definido (ver `npm run test:e2e`).
 *
 * Usa os módulos REAIS do app (cliente da API, login + verificador offline, motor de sync,
 * camada de comandos, carrinho/dinheiro/desconto/pagamento, serializador de produtos, telas)
 * contra a API real. Nada de payload escrito à mão para as operações de sync.
 *
 * O fetch do Node não guarda cookies: instalamos um fetch com "pote de cookies" mínimo
 * (respeita o path) para que o refresh por cookie httpOnly funcione como no navegador.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ComponentType } from 'react';
import { ApiError, api } from '@/lib/api/client';
import type {
  CashSession,
  CashSessionSummary,
  Category,
  Conflict,
  DailyReport,
  Dashboard,
  Installment,
  PayablesSummary,
  Product,
  Settings,
  StockMovementRow,
  StockRow,
  Supplier,
  SyncDevice,
  SyncPushResponse,
  User,
} from '@/lib/api/types';
import { tryOfflineLogin } from '@/lib/auth/offline';
import { checkManagerPin, resetPinLock } from '@/lib/auth/pin';
import { bootstrap, login, logout, useAuth } from '@/lib/auth/session';
import { createCommands } from '@/lib/commands/commands';
import { db, getMeta, getSettings } from '@/lib/db/db';
import { computeDiscount, discountNeedsApproval } from '@/lib/money/discount';
import { weightPriceCents } from '@/lib/money/money';
import { evaluatePayment, remainingCents, totalChange } from '@/lib/money/payment';
import { syncEngine } from '@/lib/sync';
import { closeChecks, computeLocalSummary } from '@/features/caixa/summary';
import { splitInstallments } from '@/features/contas/installments';
import { payInstallment } from '@/features/contas/payInstallment';
import { applyPendingStock, signedMovement } from '@/features/estoque/stockLogic';
import { cartTotals, lineTotal, toSaleItems } from '@/features/pdv/cartMath';
import { useCart } from '@/features/pdv/cartStore';
import { buildTiles, defaultVariant, findVariant, flavorsForSize, priceFor } from '@/features/pdv/catalog';
import { buildDailyCsv } from '@/features/relatorio/RelatorioDiaPage';
import { emptyDraft, fromProduct, toInput, validateDraft } from '@/features/produtos/productDraft';
import { addDaysYMD, todayYMD } from '@/lib/util/dates';
import { newId } from '@/lib/util/id';

const API = process.env.E2E_API_URL;
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.test';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'senha-e2e-123';
const ADMIN_PIN = process.env.E2E_ADMIN_PIN ?? '2468';
const RUN = `${Date.now().toString(36)}`;

// ---------------------------------------------------------------- fetch com cookies

const nativeFetch = globalThis.fetch;
const jar = new Map<string, { value: string; path: string }>();

const cookieFetch: typeof fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const headers = new Headers(init.headers);
  if (init.credentials === 'include') {
    const sent = [...jar].filter(([, c]) => url.pathname.startsWith(c.path)).map(([k, c]) => `${k}=${c.value}`);
    if (sent.length) headers.set('Cookie', sent.join('; '));
  }
  const res = await nativeFetch(input, { ...init, headers });
  for (const raw of res.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
    const eq = pair!.indexOf('=');
    const name = pair!.slice(0, eq);
    const value = pair!.slice(eq + 1);
    const path = attrs.find((a) => a.toLowerCase().startsWith('path='))?.slice(5) || '/';
    const expired = attrs.some((a) => /^expires=/i.test(a) && new Date(a.slice(8)).getTime() < Date.now()) || value === '';
    if (expired) jar.delete(name);
    else jar.set(name, { value, path });
  }
  return res;
};

// ---------------------------------------------------------------- helpers

const commands = createCommands(db);

async function waitEngineIdle(): Promise<void> {
  const eng = syncEngine as unknown as { running: boolean };
  for (let i = 0; i < 200 && eng.running; i++) await new Promise((r) => setTimeout(r, 25));
}

/** Envia toda a outbox pendente pelo motor real. */
async function pushAll(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await syncEngine.pushOnce();
    if (r === 'idle') return;
    expect(['pushed']).toContain(r);
  }
}

async function lastEntry() {
  const e = await db.outbox.orderBy('seq').last();
  if (!e) throw new Error('outbox vazia');
  return e;
}

async function stock(): Promise<Map<string, StockRow>> {
  const rows = await api.get<StockRow[]>('/stock');
  return new Map(rows.map((r) => [r.productId, r]));
}

async function products(): Promise<Product[]> {
  return db.products.toArray();
}

function byName(list: Product[], name: string): Product {
  const p = list.find((x) => x.name === name);
  if (!p) throw new Error(`produto "${name}" não está no catálogo local`);
  return p;
}

function me(): { id: string; name: string } {
  const u = useAuth.getState().user;
  if (!u) throw new Error('sem usuário');
  return { id: u.id, name: u.name };
}

/** Mesma montagem do OrderPanel.finish(), a partir do carrinho real (useCart). */
async function checkout(limitPercent: number) {
  const st = useCart.getState();
  const totals = cartTotals(st.items, st.discount, limitPercent);
  expect(totals.discountNeedsApproval).toBe(false);
  expect(totals.discountInvalid).toBe(false);
  return commands.createSale({
    items: toSaleItems(st.items),
    subtotalCents: totals.subtotalCents,
    discountCents: totals.discountCents,
    totalCents: totals.totalCents,
    discount:
      st.discount && totals.discountCents > 0
        ? {
            type: st.discount.type,
            value: st.discount.value,
            reason: st.discount.reason,
            ...(st.discount.approverId ? { approverId: st.discount.approverId } : {}),
          }
        : null,
    discountApproverName: st.discount?.approverName ?? null,
    payments: st.payments.map((p) => ({
      paymentId: p.paymentId,
      method: p.method,
      amountCents: p.amountCents,
      ...(p.method === 'CASH' ? { receivedCents: p.receivedCents ?? p.amountCents, changeCents: p.changeCents ?? 0 } : {}),
    })),
    actor: me(),
  });
}

function pay(method: 'CASH' | 'PIX' | 'DEBIT' | 'CREDIT', typedCents: number, limitPercent: number) {
  const st = useCart.getState();
  const totals = cartTotals(st.items, st.discount, limitPercent);
  const ev = evaluatePayment(method, typedCents, remainingCents(totals.totalCents, st.payments));
  expect(ev.ok).toBe(true);
  st.addPayment({ method, amountCents: ev.amountCents, receivedCents: ev.receivedCents, changeCents: ev.changeCents });
  return ev;
}

async function renderPage(Page: ComponentType, expectText: RegExp | string) {
  const errors: unknown[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => {
    const msg = String(a[0] ?? '');
    if (!/not wrapped in act|ReactDOMTestUtils\.act/.test(msg)) errors.push(a);
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } });
  try {
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByText(expectText).length).toBeGreaterThan(0), { timeout: 15_000 });
    await waitFor(() => expect(screen.queryByText('Carregando…')).toBeNull(), { timeout: 15_000 });
    expect(screen.queryByText('Não foi possível carregar.')).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    console.error = origError;
    cleanup();
    qc.clear();
  }
}

// ---------------------------------------------------------------- estado compartilhado entre os passos

const S: {
  user?: User;
  limit: number;
  session?: CashSession;
  firstSaleId?: string;
  firstSaleNumber?: string;
  supplies: Record<string, string>;
  /** linha de base dos relatórios (a API pode já ter dados se o banco for reaproveitado com --serve) */
  base: Record<'today' | 'week' | 'month', Dashboard['kpis']> | null;
  dailyBase: DailyReport | null;
} = { limit: 10, supplies: {}, base: null, dailyBase: null };

describe.skipIf(!API)('integração ao vivo com a API', { timeout: 30_000 }, () => {
  beforeAll(() => {
    globalThis.fetch = cookieFetch;
    expect(api.baseUrl).toBe(API!.replace(/\/+$/, ''));
  });

  afterAll(async () => {
    syncEngine.stop();
    await waitEngineIdle();
    globalThis.fetch = nativeFetch;
  });

  // ------------------------------------------------------------ auth
  it('login online (admin): token, aparelho, verificador offline e pull do catálogo', async () => {
    const r = await login(ADMIN_EMAIL, ADMIN_PASSWORD, 'Caixa E2E');
    expect(r).toEqual({ ok: true, mode: 'online' });
    syncEngine.stop();
    await waitEngineIdle();

    const st = useAuth.getState();
    expect(st.status).toBe('authenticated');
    expect(st.user?.role).toBe('ADMIN');
    expect(st.user?.permissions).toContain('settings.manage');
    S.user = st.user!;
    expect(jar.has('rt')).toBe(true);

    expect(await getMeta<string>(db, 'deviceId')).toMatch(/^[0-9a-f-]{36}$/);
    expect(await getMeta<string>(db, 'deviceCode')).toMatch(/^T\d+/);

    // verificador PBKDF2 guardado para login offline
    expect((await tryOfflineLogin(db, ADMIN_EMAIL.toUpperCase(), ADMIN_PASSWORD)).ok).toBe(true);
    expect(await tryOfflineLogin(db, ADMIN_EMAIL, 'senha-errada')).toEqual({ ok: false, reason: 'wrong' });

    // pull: catálogo, aprovadores com PIN, configurações
    const settings = await getSettings(db);
    expect(settings.discountApprovalPercent).toBe(10);
    expect(settings.negativeStockPolicy).toBe('HOLD_FOR_REVIEW');
    S.limit = settings.discountApprovalPercent;
    S.base = {
      today: (await api.get<Dashboard>('/reports/dashboard?period=today')).kpis,
      week: (await api.get<Dashboard>('/reports/dashboard?period=week')).kpis,
      month: (await api.get<Dashboard>('/reports/dashboard?period=month')).kpis,
    };
    S.dailyBase = await api.get<DailyReport>(`/reports/daily?date=${todayYMD()}`);
    const list = await products();
    expect(list.length).toBeGreaterThan(10);
    expect(byName(list, 'Sorvete no peso').saleType).toBe('WEIGHT');
    const approvers = await db.approvers.toArray();
    const admin = approvers.find((a) => a.userId === S.user!.id);
    expect(admin?.pin).toMatchObject({ iterations: expect.any(Number) });
    expect(await db.categories.count()).toBeGreaterThan(0);

    // o PDV monta os botões a partir do catálogo puxado
    const tiles = buildTiles(list, await db.categories.toArray());
    expect(tiles.big.map((t) => t.product.name)).toContain('Sorvete no peso');
    expect(tiles.sizes.some((t) => t.kind === 'size' && t.size.name === '500 ml' && t.priceCents === 2000)).toBe(true);
    expect(tiles.simple.map((t) => t.product.name)).toContain('Refrigerante lata');
  });

  it('refresh por cookie: bootstrap() recupera a sessão e 401 renova o token sozinho', async () => {
    api.setToken(null);
    useAuth.setState({ status: 'booting', user: null });
    await bootstrap();
    syncEngine.stop();
    await waitEngineIdle();
    expect(useAuth.getState().status).toBe('authenticated');
    expect(useAuth.getState().user?.id).toBe(S.user!.id);
    expect(api.hasToken()).toBe(true);

    api.setToken('token-invalido');
    const u = await api.get<User>('/auth/me');
    expect(u.email).toBe(ADMIN_EMAIL);
    expect(api.getToken()).not.toBe('token-invalido');
  });

  // ------------------------------------------------------------ caixa + estoque inicial
  it('abre o caixa e dá entrada (MANUAL_IN) nos insumos pela camada de comandos', async () => {
    S.session = await commands.openCash({ registerName: 'Caixa E2E', openingCents: 10_000, actor: me() });
    const list = await products();
    const names = ['Copo 500 ml', 'Tampa', 'Canudo', 'Leite integral', 'Sorvete base Morango', 'Sorvete self-service', 'Granulado'];
    const amounts = [100, 100, 100, 10_000, 5_000, 10_000, 1_000];
    for (const [i, name] of names.entries()) {
      const p = byName(list, name);
      S.supplies[name] = p.id;
      await commands.stockMovement({ productId: p.id, productName: p.name, unit: p.unit, type: 'MANUAL_IN', quantity: amounts[i]!, reason: 'Compra E2E', actor: me() });
    }
    const before = await stock();
    // a tela de estoque mostra saldo do servidor + operações ainda não enviadas
    const pending = (await db.outbox.where('status').equals('pending').toArray()).filter((e) => e.type === 'stock.movement');
    const predicted = new Map(applyPendingStock([...before.values()], pending as never).map((r) => [r.productId, r.quantity]));

    await pushAll();
    const all = await db.outbox.toArray();
    expect(all.filter((e) => e.status !== 'synced').map((e) => [e.label, e.status, e.lastError])).toEqual([]);

    const after = await stock();
    for (const name of names) expect(after.get(S.supplies[name]!)!.quantity).toBe(predicted.get(S.supplies[name]!));
    const sessions = await api.get<CashSession[]>('/cash/sessions?status=OPEN&limit=20');
    expect(sessions.find((s) => s.id === S.session!.id)).toMatchObject({ openingCents: 10_000, status: 'OPEN', registerName: 'Caixa E2E' });
  });

  // ------------------------------------------------------------ venda principal
  it('venda: 750 g no peso (R$ 22,43) + milkshake 500 ml com sabor, desconto >10% com PIN, PIX + dinheiro com troco', async () => {
    const list = await products();
    const weight = byName(list, 'Sorvete no peso');
    const shake = byName(list, 'Milkshake');
    const size = shake.sizes.find((s) => s.name === '500 ml')!;
    const flavor = flavorsForSize(shake, size.id).find((f) => f.name === 'Morango')!;
    expect(flavor).toBeTruthy();
    expect(weightPriceCents(750, weight.priceCents)).toBe(2243);

    const stockBefore = await stock();
    const cart = useCart.getState();
    cart.clear();
    cart.addItem({ productId: weight.id, variantId: defaultVariant(weight)?.id ?? null, description: weight.name, saleType: 'WEIGHT', quantity: 750, unitPriceCents: weight.priceCents });
    cart.addItem({
      productId: shake.id,
      variantId: findVariant(shake, size.id, flavor.id)!.id,
      description: `${shake.name} ${flavor.name} ${size.name}`,
      saleType: 'UNIT',
      quantity: 1,
      unitPriceCents: priceFor(shake, size, flavor),
    });
    const items = useCart.getState().items;
    expect(items.map(lineTotal)).toEqual([2243, 2000]);

    // desconto de 15% (acima do limite de 10%) → exige PIN de gerente
    const subtotal = cartTotals(items, null, S.limit).subtotalCents;
    const d = computeDiscount(subtotal, { type: 'PERCENT', value: 15 });
    expect(discountNeedsApproval(d.discountCents, subtotal, S.limit)).toBe(true);
    resetPinLock();
    const wrong = await checkManagerPin(await db.approvers.toArray(), '0000', 'sale.discount.approve');
    expect(wrong.ok).toBe(false);
    const ok = await checkManagerPin(await db.approvers.toArray(), ADMIN_PIN, 'sale.discount.approve');
    if (!ok.ok) throw new Error(ok.message);
    useCart.getState().setDiscount({ type: 'PERCENT', value: 15, reason: 'Cliente fiel', approverId: ok.approver.userId, approverName: ok.approver.name, approvedPct: d.pct });

    const totals = cartTotals(useCart.getState().items, useCart.getState().discount, S.limit);
    expect(totals).toMatchObject({ subtotalCents: 4243, discountCents: 636, totalCents: 3607, discountNeedsApproval: false });

    pay('PIX', 2000, S.limit);
    const cash = pay('CASH', 2000, S.limit); // falta 16,07 → troco 3,93
    expect(cash).toMatchObject({ kind: 'change', amountCents: 1607, receivedCents: 2000, changeCents: 393 });

    const sale = await checkout(S.limit);
    useCart.getState().clear();
    expect(totalChange(sale.payments)).toBe(393);
    S.firstSaleId = sale.saleId;

    await pushAll();
    const e = await db.outbox.where('opId').equals(sale.opId).first();
    expect([e!.status, e!.lastError]).toEqual(['synced', null]);
    expect(e!.resultData).toMatchObject({ saleId: sale.saleId, number: expect.stringMatching(/^\d{4}-\d{6}$/), conflicts: [] });
    S.firstSaleNumber = e!.resultData!.number as string;
    expect((await db.localSales.get(sale.saleId))!.serverNumber).toBe(S.firstSaleNumber);

    // baixa da ficha técnica do milkshake 500 ml (copo, tampa, canudo, 200 ml de leite, 250 g do sorvete do sabor) + 750 g do self-service
    const after = await stock();
    const delta = (name: string) => after.get(S.supplies[name]!)!.quantity - stockBefore.get(S.supplies[name]!)!.quantity;
    expect(delta('Copo 500 ml')).toBe(-1);
    expect(delta('Tampa')).toBe(-1);
    expect(delta('Canudo')).toBe(-1);
    expect(delta('Leite integral')).toBe(-200);
    expect(delta('Sorvete base Morango')).toBe(-250);
    expect(delta('Sorvete self-service')).toBe(-750);

    const hist = await api.get<StockMovementRow[]>(`/stock/${S.supplies['Copo 500 ml']}/movements?limit=50`);
    const out = hist.find((m) => m.type === 'SALE_OUT')!;
    expect(out).toMatchObject({ status: 'APPLIED', reference: S.firstSaleNumber });
    expect(signedMovement(out.type, out.quantity)).toBe(-1);
  });

  // ------------------------------------------------------------ sangria
  it('sangria com PIN de gerente (cash.approve) e suprimento', async () => {
    const pin = await checkManagerPin(await db.approvers.toArray(), ADMIN_PIN, 'cash.approve');
    if (!pin.ok) throw new Error(pin.message);
    await commands.cashMovement({ type: 'SANGRIA', amountCents: 5_000, reason: 'Depósito no banco', approver: { userId: pin.approver.userId, name: pin.approver.name }, actor: me() });
    await commands.cashMovement({ type: 'SUPRIMENTO', amountCents: 1_000, reason: 'Troco extra', actor: me() });
    await pushAll();
    const last2 = (await db.outbox.orderBy('seq').reverse().limit(2).toArray()).map((e) => [e.type, e.status, e.lastError]);
    expect(last2).toEqual([
      ['cash.movement', 'synced', null],
      ['cash.movement', 'synced', null],
    ]);
    const summary = await api.get<CashSessionSummary>(`/cash/sessions/${S.session!.id}/summary`);
    expect(summary.movements.map((m) => [m.type, m.amountCents])).toEqual(
      expect.arrayContaining([
        ['OPENING', 10_000],
        ['SANGRIA', 5_000],
        ['SUPRIMENTO', 1_000],
      ]),
    );
    expect(summary.salesByMethod).toEqual({ CASH: 1607, PIX: 2000, DEBIT: 0, CREDIT: 0 });
    expect(summary.discountsCents).toBe(636);
    expect(summary.expectedCashCents).toBe(10_000 + 1607 - 5_000 + 1_000);
  });

  // ------------------------------------------------------------ estoque: perda e contagem
  it('estoque: LOSS e COUNT_ADJUST pela camada de comandos', async () => {
    const id = S.supplies['Granulado']!;
    const p = (await db.products.get(id))!;
    const before = (await stock()).get(id)!.quantity;
    await commands.stockMovement({ productId: id, productName: p.name, unit: p.unit, type: 'LOSS', quantity: 120, reason: 'Venceu', actor: me() });
    await commands.stockMovement({ productId: id, productName: p.name, unit: p.unit, type: 'COUNT_ADJUST', quantity: 700, reason: 'Contagem semanal', actor: me() });
    const pending = (await db.outbox.where('status').equals('pending').toArray()).filter((e) => e.type === 'stock.movement');
    const predicted = applyPendingStock([(await stock()).get(id)!], pending as never)[0]!.quantity;
    expect(predicted).toBe(700);
    await pushAll();
    expect((await stock()).get(id)!.quantity).toBe(700);
    const hist = await api.get<StockMovementRow[]>(`/stock/${id}/movements?limit=50`);
    const loss = hist.find((m) => m.type === 'LOSS')!;
    const count = hist.find((m) => m.type === 'COUNT_ADJUST')!;
    expect(signedMovement(loss.type, loss.quantity)).toBe(-120);
    expect(count.quantity).toBe(700 - (before - 120));
    expect(loss.userName).toBe(S.user!.name);
  });

  // ------------------------------------------------------------ estoque insuficiente → conflito
  it('venda sem estoque suficiente: aceita, fica com aviso na fila e gera conflito NEGATIVE_STOCK resolvível', async () => {
    const list = await products();
    const soda = byName(list, 'Refrigerante lata');
    // contagem deixa só 1 lata (funciona também com o banco reaproveitado)
    await commands.stockMovement({ productId: soda.id, productName: soda.name, unit: soda.unit, type: 'COUNT_ADJUST', quantity: 1, actor: me() });
    await pushAll();
    expect((await stock()).get(soda.id)!.quantity).toBe(1);
    const cart = useCart.getState();
    cart.clear();
    cart.addItem({ productId: soda.id, variantId: defaultVariant(soda)?.id ?? null, description: soda.name, saleType: 'UNIT', quantity: 2, unitPriceCents: soda.priceCents });
    pay('PIX', 1200, S.limit);
    const sale = await checkout(S.limit);
    useCart.getState().clear();
    await pushAll();

    const e = (await db.outbox.where('opId').equals(sale.opId).first())!;
    expect(e.resultData).toMatchObject({ saleId: sale.saleId, number: expect.stringMatching(/^\d{4}-\d{6}$/), conflicts: ['NEGATIVE_STOCK'] });
    // aceita pelo servidor, mas sinalizada para revisão na tela de sincronização
    expect(e.status).toBe('conflict');
    expect((await db.localSales.get(sale.saleId))!.serverNumber).toBe(e.resultData!.number);

    const open = await api.get<Conflict[]>('/conflicts?status=OPEN');
    const c = open.find((x) => x.type === 'NEGATIVE_STOCK' && x.data?.saleId === sale.saleId)!;
    expect(c).toBeTruthy();
    expect(c.options.map((o) => o.key)).toEqual(['ADD_ENTRY', 'ACCEPT']);
    expect(c.data).toMatchObject({ unit: 'UN', required: 2, available: 1, missing: 1, held: true });
    expect((await stock()).get(soda.id)!.quantity).toBe(1); // baixa retida aguardando revisão
    expect(typeof c.deviceCode).toBe('string');

    // corpo exatamente como o ConflictCard envia
    await api.post(`/conflicts/${c.id}/resolve`, { option: 'ADD_ENTRY', quantity: 12 });
    expect((await stock()).get(soda.id)!.quantity).toBe(1 + 12 - 2);
    const still = await api.get<Conflict[]>('/conflicts?status=OPEN');
    expect(still.some((x) => x.id === c.id)).toBe(false);
  });

  // ------------------------------------------------------------ idempotência
  it('mesma operação enviada duas vezes (app fechou durante o envio) → duplicate, mesmo número', async () => {
    const e = (await db.outbox.toArray()).find((x) => x.type === 'sale.create' && (x.payload as { saleId: string }).saleId === S.firstSaleId)!;
    await db.outbox.update(e.seq!, { status: 'sending' });
    await syncEngine.recover(); // sending → pending
    await pushAll();
    const again = (await db.outbox.get(e.seq!))!;
    expect(again.status).toBe('synced');
    expect(again.duplicate).toBe(true);
    expect(again.resultData?.number).toBe(S.firstSaleNumber);

    // e direto no endpoint, com o mesmo envelope
    const deviceId = await getMeta<string>(db, 'deviceId');
    const res = await api.post<SyncPushResponse>('/sync/push', {
      deviceId,
      operations: [{ opId: e.opId, type: e.type, createdAt: e.createdAt, userId: e.userId, payload: e.payload }],
    });
    expect(res.results[0]).toMatchObject({ opId: e.opId, status: 'ACCEPTED', duplicate: true, data: { number: S.firstSaleNumber } });
  });

  // ------------------------------------------------------------ cancelamento
  it('cancelamento de venda com PIN (sale.cancel)', async () => {
    const list = await products();
    const cone = byName(list, 'Casquinha');
    const cart = useCart.getState();
    cart.clear();
    cart.addItem({ productId: cone.id, variantId: defaultVariant(cone)?.id ?? null, description: cone.name, saleType: 'UNIT', quantity: 2, unitPriceCents: cone.priceCents });
    // desconto em R$ (AMOUNT = centavos) dentro do limite: não pede PIN
    useCart.getState().setDiscount({ type: 'AMOUNT', value: 50, reason: 'Arredondamento' });
    const t = cartTotals(useCart.getState().items, useCart.getState().discount, S.limit);
    expect(t).toMatchObject({ subtotalCents: 600, discountCents: 50, totalCents: 550, discountNeedsApproval: false });
    pay('CASH', 1000, S.limit);
    const sale = await checkout(S.limit);
    useCart.getState().clear();
    const pin = await checkManagerPin(await db.approvers.toArray(), ADMIN_PIN, 'sale.cancel');
    if (!pin.ok) throw new Error(pin.message);
    await commands.cancelSale({ saleId: sale.saleId, reason: 'Cliente desistiu', approver: { userId: pin.approver.userId, name: pin.approver.name }, actor: me() });
    await pushAll();
    const last2 = (await db.outbox.orderBy('seq').reverse().limit(2).toArray()).map((e) => [e.type, e.status, e.lastError]);
    expect(last2).toEqual([
      ['sale.cancel', 'synced', null],
      ['sale.create', 'synced', null],
    ]);
    expect((await db.localSales.get(sale.saleId))!.status).toBe('CANCELLED');
  });

  // ------------------------------------------------------------ fechamento com diferença
  it('fecha o caixa com diferença: justificativa + PIN de gerente', async () => {
    const session = (await db.openSession.get('current'))!.session;
    const sales = await db.localSales.where('sessionId').equals(session.id).toArray();
    const moves = await db.cashMovements.where('sessionId').equals(session.id).toArray();
    const local = computeLocalSummary(session, sales, moves);
    const server = await api.get<CashSessionSummary>(`/cash/sessions/${session.id}/summary`);
    expect(local.expectedCashCents).toBe(server.expectedCashCents);
    expect(local.byMethod).toEqual(server.salesByMethod);
    expect(local.salesCount).toBe(server.salesCount);

    const pin = await checkManagerPin(await db.approvers.toArray(), ADMIN_PIN, 'cash.approve');
    if (!pin.ok) throw new Error(pin.message);
    const counted = local.expectedCashCents - 150;
    await commands.closeCash({
      countedCashCents: counted,
      expectedCashCents: local.expectedCashCents,
      checks: closeChecks(local.byMethod), // como a tela de fechamento envia
      justification: 'Faltou moeda de troco',
      approver: { userId: pin.approver.userId, name: pin.approver.name },
      actor: me(),
    });
    await pushAll();
    const e = await lastEntry();
    expect([e.type, e.status, e.lastError]).toEqual(['cash.close', 'synced', null]);
    const closed = await api.get<CashSession[]>('/cash/sessions?status=CLOSED&limit=20');
    expect(closed.find((s) => s.id === session.id)).toMatchObject({
      status: 'CLOSED',
      countedCashCents: counted,
      expectedCashCents: local.expectedCashCents,
      differenceCents: -150,
      justification: 'Faltou moeda de troco',
    });

    // pull depois do fechamento: sem caixa aberto neste aparelho
    expect(await syncEngine.pull()).toBe(true);
    expect(await db.openSession.get('current')).toBeUndefined();
  });

  // ------------------------------------------------------------ produtos
  it('produtos: edição pelo rascunho (PUT com version) preserva a ficha técnica; versão velha → 409', async () => {
    const all = await api.get<Product[]>('/products?kind=SELLABLE');
    const shake = all.find((p) => p.name === 'Milkshake')!;
    const draft = fromProduct(shake);
    const s200 = draft.sizes.find((s) => s.name === '200 ml')!;
    s200.price = '12,50';
    expect(validateDraft(draft)).toBeNull();
    const saved = await api.put<Product>(`/products/${shake.id}`, { ...toInput(draft), version: draft.version });
    expect(saved.version).toBe(shake.version + 1);
    expect(saved.sizes.find((s) => s.name === '200 ml')!.priceCents).toBe(1250);
    expect(saved.variants.find((v) => v.sizeId === s200.id && v.flavorId === shake.flavors[0]!.id)!.priceCents).toBe(1250);

    // o consumo por tamanho continua o mesmo (inclusive linhas "default", como tampa e canudo)
    const perSize = (p: Product) =>
      p.sizes.map((s) =>
        p.recipe
          .map((r) => [r.supplyId ?? 'sabor', r.quantities[s.id] ?? r.quantities.default ?? 0] as const)
          .filter(([, q]) => q > 0)
          .sort(([a], [b]) => a.localeCompare(b)),
      );
    expect(perSize(saved)).toEqual(perSize(shake));

    // salvar de novo com a versão antiga (outra pessoa editou) → 409 VERSION_CONFLICT com o atual
    const err = await api.put(`/products/${shake.id}`, { ...toInput(draft), version: draft.version }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe('VERSION_CONFLICT');
    expect(((err as ApiError).body?.current as Product).version).toBe(saved.version);

    // criação: insumo + produto simples a partir de rascunhos vazios
    const supply = emptyDraft('SUPPLY');
    Object.assign(supply, { name: `Calda E2E ${RUN}`, unit: 'ML', cost: '18,00', minStock: '2' });
    expect(validateDraft(supply)).toBeNull();
    const createdSupply = await api.post<Product>('/products', toInput(supply));
    expect(createdSupply).toMatchObject({ kind: 'SUPPLY', unit: 'ML', costCents: 1800, minStock: 2000, version: 1 });

    const cats = await api.get<Category[]>('/categories');
    const simple = emptyDraft('SELLABLE', cats[0]!.id);
    Object.assign(simple, { name: `Picolé E2E ${RUN}`, price: '7,50', trackStock: true });
    const createdSimple = await api.post<Product>('/products', toInput(simple));
    expect(createdSimple).toMatchObject({ priceCents: 750, trackStock: true, askFlavor: false });
    expect(createdSimple.variants).toHaveLength(1);
    expect(fromProduct(createdSimple).price).toBe('7,50');
  });

  // ------------------------------------------------------------ contas a pagar
  it('contas a pagar: 3 parcelas (centavo residual na última) e pagamento parcial com juros', async () => {
    const id = newId();
    const due = todayYMD();
    const preview = splitInstallments(100_001, 3, due);
    // corpo igual ao do NewPayable
    await api.post('/payables', { id, supplierName: `Fornecedor E2E ${RUN}`, description: `Leite E2E ${RUN}`, totalCents: 100_001, firstDueDate: due, installments: 3 });
    const open = await api.get<Installment[]>('/payables?filter=open');
    const mine = open.filter((i) => i.payableId === id).sort((a, b) => a.number - b.number);
    expect(mine.map((i) => [i.number, i.count, i.dueDate, i.amountCents])).toEqual(preview.map((p) => [p.number, 3, p.dueDate, p.amountCents]));
    expect(mine[0]).toMatchObject({ status: 'OPEN', daysToDue: 0, openCents: 33_333, feesCents: 0, paidCents: 0, supplierName: `Fornecedor E2E ${RUN}` });

    const suppliers = await api.get<Supplier[]>('/suppliers');
    expect(suppliers.some((s) => s.name === `Fornecedor E2E ${RUN}`)).toBe(true);

    const first = mine[0]!;
    await api.post(`/payables/installments/${first.id}/payments`, { paymentId: newId(), amountCents: 20_000, feesCents: 500, method: 'PIX' });
    const after = (await api.get<Installment[]>('/payables?filter=open')).find((i) => i.id === first.id)!;
    expect(after).toMatchObject({ status: 'PARTIAL', feesCents: 500, paidCents: 20_000, openCents: 33_333 + 500 - 20_000 });
    expect(after.payments).toHaveLength(1);
    expect(after.payments[0]).toMatchObject({ amountCents: 20_000, method: 'PIX', userName: S.user!.name });

    const sum = await api.get<PayablesSummary>('/payables/summary');
    expect(sum.open.count).toBeGreaterThanOrEqual(3);
    expect(sum.week.count).toBeGreaterThanOrEqual(1);
    expect(typeof sum.paid.count).toBe('number');
  });

  // ------------------------------------------------------------ relatórios
  it('relatórios: dashboard (hoje/semana/mês) e relatório do dia nos tipos do frontend', async () => {
    for (const period of ['today', 'week', 'month'] as const) {
      const d = await api.get<Dashboard>(`/reports/dashboard?period=${period}`);
      expect(d.period).toBe(period);
      expect(typeof d.label).toBe('string');
      const base = S.base![period];
      expect(d.kpis.revenueCents - base.revenueCents).toBe(3607 + 1200);
      expect(d.kpis.salesCount - base.salesCount).toBe(2);
      expect(Number.isInteger(d.kpis.avgTicketCents)).toBe(true);
      expect(d.kpis.cashDiffCents - base.cashDiffCents).toBe(-150);
      expect(['count', 'cents']).toContain(d.chart.unit);
      for (const pt of d.chart.points) expect(typeof pt.value).toBe('number');
      expect(d.paymentMix.filter((m) => m.cents > 0).map((m) => m.method).sort()).toEqual(['CASH', 'PIX']);
      for (const m of d.paymentMix) expect(['CASH', 'PIX', 'DEBIT', 'CREDIT']).toContain(m.method);
      expect(d.paymentMix.reduce((t, m) => t + m.cents, 0)).toBe(d.kpis.revenueCents);
      expect(d.topProducts.length).toBeGreaterThan(0);
      for (const t of d.topProducts) expect(typeof t.qtyLabel).toBe('string');
      expect(Object.keys(d.result).sort()).toEqual(['cogsCents', 'expensesPaidCents', 'grossProfitCents', 'netCents', 'revenueCents']);
      expect(d.attention.latePayables).toMatchObject({ count: expect.any(Number), cents: expect.any(Number) });
    }
    const today = todayYMD();
    const r = await api.get<DailyReport>(`/reports/daily?date=${today}`);
    expect(r.date).toBe(today);
    expect(r.summary.revenueCents - S.dailyBase!.summary.revenueCents).toBe(3607 + 1200);
    expect(r.summary.cashDiffCents - S.dailyBase!.summary.cashDiffCents).toBe(-150);
    expect(r.byHour.every((h) => Number.isInteger(h.hour))).toBe(true);
    expect(r.byProduct.length).toBeGreaterThan(0);
    const op = r.byOperator.find((o) => o.name === S.user!.name)!;
    const opBase = S.dailyBase!.byOperator.find((o) => o.name === S.user!.name);
    expect(op.salesCount - (opBase?.salesCount ?? 0)).toBe(2);
    expect(op.cancellations - (opBase?.cancellations ?? 0)).toBe(1);
    for (const i of r.insights) expect(['URGENT', 'HIGH', 'MEDIUM']).toContain(i.severity);
    for (const t of r.toBuy) expect(t.daysLeft === null || typeof t.daysLeft === 'number').toBe(true);
    const csv = buildDailyCsv(r);
    expect(csv.split('\n').length).toBeGreaterThan(3);

    const empty = await api.get<DailyReport>(`/reports/daily?date=${addDaysYMD(today, -400)}`);
    expect(empty.summary.salesCount).toBe(0);
    expect(() => buildDailyCsv(empty)).not.toThrow();
  });

  // ------------------------------------------------------------ usuários, configurações, aparelhos
  it('usuários (criar/alterar), configurações (ler/salvar) e aparelhos', async () => {
    const email = `caixa.${RUN}@e2e.test`;
    // corpo igual ao do UserForm (novo)
    const created = await api.post<User>('/users', { name: 'Caixa E2E', email, password: 'senha-caixa-123', role: 'CASHIER', pin: '1357' });
    expect(created).toMatchObject({ email, role: 'CASHIER', active: true });
    expect(created.permissions).toContain('sale.create');
    const patched = await api.patch<User>(`/users/${created.id}`, { name: 'Caixa E2E 2', role: 'MANAGER', active: false });
    expect(patched).toMatchObject({ name: 'Caixa E2E 2', role: 'MANAGER', active: false });
    const users = await api.get<User[]>('/users');
    expect(users.find((u) => u.id === created.id)?.active).toBe(false);

    const s = await api.get<Settings>('/settings');
    expect(s).toEqual({ storeName: 'Mimo Shake', negativeStockPolicy: 'HOLD_FOR_REVIEW', discountApprovalPercent: 10, offlineSessionHours: 72 });
    const saved = await api.put<Settings>('/settings', { ...s, storeName: `  Mimo Shake E2E ${RUN} `.trim() });
    expect(saved.storeName).toBe(`Mimo Shake E2E ${RUN}`);
    await api.put<Settings>('/settings', s);

    const devices = await api.get<SyncDevice[]>('/sync/devices');
    const deviceId = await getMeta<string>(db, 'deviceId');
    const mine = devices.find((d) => d.id === deviceId)!;
    expect(mine).toMatchObject({ status: 'ACTIVE', name: 'Caixa E2E' });
    expect(typeof mine.lastPushAt).toBe('string');
  });

  // ------------------------------------------------------------ telas (busca + mapeamento real)
  describe('telas renderizadas com respostas reais', { timeout: 30_000 }, () => {
    it('Dashboard', async () => {
      const { default: Page } = await import('@/features/dashboard/DashboardPage');
      await renderPage(Page, /Hoje/);
    });
    it('Relatório do dia', async () => {
      const { default: Page } = await import('@/features/relatorio/RelatorioDiaPage');
      await renderPage(Page, /Refrigerante lata|Sorvete no peso/);
    });
    it('Caixa (sem caixa aberto + histórico)', async () => {
      const { default: Page } = await import('@/features/caixa/CaixaPage');
      await renderPage(Page, /Caixa E2E/);
    });
    it('Produtos', async () => {
      const { default: Page } = await import('@/features/produtos/ProdutosPage');
      await renderPage(Page, /Milkshake/);
    });
    it('Estoque', async () => {
      const { default: Page } = await import('@/features/estoque/EstoquePage');
      await renderPage(Page, /Granulado/);
    });
    it('Contas a pagar', async () => {
      const { default: Page } = await import('@/features/contas/ContasPagarPage');
      // filtro inicial "atrasadas": os blocos de resumo mostram as contagens vindas do servidor
      await renderPage(Page, /\d+ contas? *$/);
    });
    it('Sincronização', async () => {
      const { default: Page } = await import('@/features/sync/SyncPage');
      await renderPage(Page, /Caixa E2E/);
    });
    it('Usuários', async () => {
      const { default: Page } = await import('@/features/usuarios/UsuariosPage');
      await renderPage(Page, /Caixa E2E 2/);
    });
    it('Configurações', async () => {
      const { default: Page } = await import('@/features/configuracoes/ConfiguracoesPage');
      await renderPage(Page, /Configura/);
    });
    it('PDV (catálogo local, com caixa aberto)', async () => {
      await commands.openCash({ registerName: 'Caixa E2E 2', openingCents: 0, actor: me() });
      await pushAll();
      expect((await lastEntry()).status).toBe('synced');
      const { PdvPage } = await import('@/features/pdv/PdvPage');
      await renderPage(PdvPage, /Sorvete no peso/);
    });
  });

  it('conta paga com "Dinheiro do caixa": sai da gaveta do caixa aberto (servidor e resumo local batem)', async () => {
    const open = (await db.openSession.get('current'))?.session;
    expect(open?.status).toBe('OPEN');
    const before = await api.get<CashSessionSummary>(`/cash/sessions/${open!.id}/summary`);
    const id = newId();
    await api.post('/payables', { id, supplierName: `Gás E2E ${RUN}`, description: `Botijão E2E ${RUN}`, totalCents: 12_000, firstDueDate: todayYMD(), installments: 1 });
    const inst = (await api.get<Installment[]>('/payables?filter=open')).find((i) => i.payableId === id)!;

    // sessão inexistente/fechada → recusado com mensagem clara, nada sai
    await expect(
      api.post(`/payables/installments/${inst.id}/payments`, { paymentId: newId(), amountCents: 100, feesCents: 0, method: 'CASH', sessionId: newId() }),
    ).rejects.toMatchObject({ status: 400, code: 'NO_OPEN_CASH_SESSION' });

    const paid = await payInstallment(api, db, { inst, amountCents: 5_000, feesCents: 0, method: 'CASH', userName: S.user!.name });
    expect(paid).toMatchObject({ status: 'PARTIAL', paidCents: 5_000 });
    const after = await api.get<CashSessionSummary>(`/cash/sessions/${open!.id}/summary`);
    expect(after.expectedCashCents).toBe(before.expectedCashCents! - 5_000);
    expect(after.movements.find((m) => m.type === 'PAYABLE_PAYMENT')).toMatchObject({ amountCents: 5_000, reason: expect.stringContaining(`Botijão E2E ${RUN}`) });

    // o resumo local (fechamento offline) desconta igual ao servidor
    const local = computeLocalSummary(open!, await db.localSales.where('sessionId').equals(open!.id).toArray(), await db.cashMovements.where('sessionId').equals(open!.id).toArray());
    expect(local.expectedCashCents).toBe(after.expectedCashCents);

    // relatórios: "7 dias" = últimos 7 dias; "comprar para amanhã" traz o saldo
    const week = await api.get<Dashboard>('/reports/dashboard?period=week');
    expect(week.label).toMatch(/^Últimos 7 dias/);
    expect(week.chart.points).toHaveLength(7);
    const daily = await api.get<DailyReport>(`/reports/daily?date=${todayYMD()}`);
    for (const t of daily.toBuy) expect(typeof t.stockQuantity).toBe('number');
  });

  it('usuário: senha com menos de 8 caracteres é recusada pela API (mesma regra da tela)', async () => {
    await expect(
      api.post('/users', { name: 'Curta', email: `curta.${RUN}@e2e.test`, password: '1234567', role: 'CASHIER' }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('8 caracteres') });
  });

  it('logout encerra a sessão online; novo login reaproveita o aparelho', async () => {
    const deviceId = await getMeta<string>(db, 'deviceId');
    const deviceCode = await getMeta<string>(db, 'deviceCode');
    await logout();
    expect(useAuth.getState().status).toBe('anonymous');
    expect(api.hasToken()).toBe(false);
    expect(await api.refresh()).toBe(false); // cookie revogado no servidor

    expect(await login(ADMIN_EMAIL, 'senha-errada')).toEqual({ ok: false, message: 'E-mail ou senha incorretos.' });
    expect((await login(ADMIN_EMAIL, ADMIN_PASSWORD)).ok).toBe(true);
    syncEngine.stop();
    await waitEngineIdle();
    expect(await getMeta<string>(db, 'deviceId')).toBe(deviceId);
    expect(await getMeta<string>(db, 'deviceCode')).toBe(deviceCode);
    await logout();
  });
});
