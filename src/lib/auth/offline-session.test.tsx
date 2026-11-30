// @vitest-environment jsdom
/**
 * Regressão do "pede a senha de novo depois de ficar offline e não dá para digitar" (reclamação nº 1 do dono).
 *
 * Usa os módulos REAIS do app (cliente da API, sessão, motor de sync, comandos, carrinho, faixa de avisos)
 * contra um servidor falso via fetch. O relógio (Date) é falso para passar da validade do token de 15 min.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RequireAuth } from '@/app/guards';
import { useCart } from '@/features/pdv/cartStore';
import { createCommands } from '@/lib/commands/commands';
import { db } from '@/lib/db/db';
import { syncEngine } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/status';
import { bootstrap, login, logout, useAuth } from './session';

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, () => undefined], updateServiceWorker: async () => undefined }),
}));
const { GlobalBanners } = await import('@/app/GlobalBanners');

// ------------------------------------------------------------------ servidor falso

const EMAIL = 'dona@mimo.test';
const PASSWORD = 'senha-dona-123';
const USER = { id: 'u-dona', name: 'Dona Mimo', email: EMAIL, role: 'ADMIN' as const, permissions: ['sale.create', 'cash.open', 'reports.view'], active: true };
const TOKEN_TTL_MS = 15 * 60_000;

const server = {
  /** offline = fetch falha (sem rede); down = servidor responde 503 */
  net: 'online' as 'online' | 'offline' | 'down',
  /** 503 = só o /auth/refresh falha (servidor acordando / proxy), o resto responde */
  refresh: 'ok' as 'ok' | '401' | '503',
  tokens: new Map<string, number>(),
  pushed: [] as string[],
  calls: [] as string[],
};
let tokenSeq = 0;
const issue = () => {
  const t = `tok-${++tokenSeq}`;
  server.tokens.set(t, Date.now());
  return t;
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  server.calls.push(`${init.method ?? 'GET'} ${path}`);
  if (server.net === 'offline') throw new TypeError('Failed to fetch');
  if (server.net === 'down') return json(503, { statusCode: 503, message: 'Service Unavailable' });
  if (path === '/health') return json(200, { ok: true, time: new Date().toISOString() });
  if (path === '/auth/login') {
    const body = JSON.parse(String(init.body));
    if (body.password !== PASSWORD) return json(401, { statusCode: 401, message: 'E-mail ou senha incorretos.', code: 'INVALID_CREDENTIALS' });
    return json(200, { accessToken: issue(), user: USER, device: { id: 'dev-1', code: 'T01', name: 'Caixa', status: 'ACTIVE', lastSeenAt: null } });
  }
  if (path === '/auth/refresh') {
    if (server.refresh === '503') return json(503, { statusCode: 503, message: 'Service Unavailable' });
    if (server.refresh === '401') return json(401, { statusCode: 401, message: 'Sessão expirada.', code: 'REFRESH_EXPIRED' });
    return json(200, { accessToken: issue(), user: USER });
  }
  const auth = new Headers(init.headers).get('Authorization')?.replace('Bearer ', '');
  const issuedAt = auth ? server.tokens.get(auth) : undefined;
  if (issuedAt === undefined || Date.now() - issuedAt > TOKEN_TTL_MS) return json(401, { statusCode: 401, message: 'Token expirado.' });
  if (path === '/auth/me') return json(200, USER);
  if (path === '/sync/pull') {
    return json(200, {
      serverTime: new Date().toISOString(),
      settings: { storeName: 'Mimo', negativeStockPolicy: 'HOLD_FOR_REVIEW', discountApprovalPercent: 10, offlineSessionHours: 72 },
      categories: [],
      products: [],
      approvers: [],
      openSession: null,
    });
  }
  if (path === '/sync/push') {
    const { operations } = JSON.parse(String(init.body)) as { operations: { opId: string; type: string }[] };
    server.pushed.push(...operations.map((o) => o.type));
    return json(200, { results: operations.map((o) => ({ opId: o.opId, status: 'ACCEPTED', data: o.type === 'sale.create' ? { number: '2026-000001' } : {} })) });
  }
  return json(404, { statusCode: 404, message: 'Recurso não encontrado.' });
}

// ------------------------------------------------------------------ app mínimo (rota protegida + avisos globais)

function Where() {
  return <span data-testid="route">{useLocation().pathname}</span>;
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/pdv']}>
      <Routes>
        <Route
          path="/pdv"
          element={
            <RequireAuth>
              <main>
                <h1>PDV</h1>
                <button type="button" onClick={() => useCart.getState().addItem({ productId: 'p', variantId: null, description: 'Água', saleType: 'UNIT', quantity: 1, unitPriceCents: 400 })}>
                  Adicionar água
                </button>
              </main>
            </RequireAuth>
          }
        />
        <Route path="/login" element={<h1>Tela de entrada</h1>} />
      </Routes>
      <Where />
      <GlobalBanners />
    </MemoryRouter>,
  );
}

const pendingOps = () => db.outbox.where('status').anyOf('pending', 'sending').count();
const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

async function sellSomethingLocally() {
  const cmds = createCommands(db);
  const actor = { id: USER.id, name: USER.name };
  await cmds.openCash({ registerName: 'Caixa 1', openingCents: 10000, actor });
  await cmds.createSale({
    items: [{ itemId: 'i1', productId: 'p', variantId: null, quantity: 1, unitPriceCents: 400, totalCents: 400, description: 'Água' }],
    subtotalCents: 400,
    discountCents: 0,
    totalCents: 400,
    discount: null,
    payments: [{ paymentId: 'pay-1', method: 'CASH', amountCents: 400, receivedCents: 400, changeCents: 0 }],
    actor,
  });
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
});
afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  Object.assign(server, { net: 'online', refresh: 'ok', pushed: [], calls: [] });
  server.tokens.clear();
  await Promise.all(db.tables.map((t) => t.clear()));
  useCart.getState().clear();
  useAuth.setState({ status: 'booting', user: null, mode: 'online' });
  useSyncStatus.setState({ online: null, syncing: false, authNeeded: false, deviceRevoked: false, lastSyncAt: null, lastPullAt: null, lastError: null });
  // login online real (grava o verificador PBKDF2 e a sessão local)
  const r = await login(EMAIL, PASSWORD, 'Caixa');
  expect(r).toEqual({ ok: true, mode: 'online' });
  syncEngine.stop();
  await waitFor(async () => expect(await pendingOps()).toBe(0));
});

afterEach(async () => {
  cleanup();
  syncEngine.stop();
  vi.useRealTimers();
});

describe('offline por muito tempo NUNCA força nova entrada', () => {
  it('sem rede e com o token vencido: continua autenticado, PDV usável, fila e carrinho intactos', async () => {
    renderApp();
    expect(screen.getByRole('heading', { name: 'PDV' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar água' }));

    server.net = 'offline';
    await sellSomethingLocally();
    vi.setSystemTime(Date.now() + 3 * 3_600_000); // 3 h offline: token de 15 min venceu há muito
    for (let i = 0; i < 3; i++) {
      syncEngine.online = null;
      await act(() => syncEngine.syncNow({ pull: true }));
      await act(() => syncEngine.pushOnce());
    }
    // servidor "acordando" (503) também não é motivo para pedir senha
    server.net = 'down';
    await act(() => syncEngine.syncNow({ pull: true }));
    await act(() => syncEngine.pushOnce());
    // a rede volta, o token vencido leva 401, mas o REFRESH falha com 503: é falha passageira, não sessão perdida
    server.net = 'online';
    server.refresh = '503';
    // o motor usa o relógio real para o backoff: libera a fila como se o tempo de espera tivesse passado
    await db.outbox.toCollection().modify({ nextAttemptAt: 0 });
    syncEngine.online = null;
    await act(() => syncEngine.syncNow({ pull: true }));
    await act(() => syncEngine.pushOnce());

    expect(useAuth.getState().status).toBe('authenticated');
    expect(useSyncStatus.getState().authNeeded).toBe(false);
    expect(screen.getByTestId('route').textContent).toBe('/pdv');
    expect(screen.getByRole('heading', { name: 'PDV' })).toBeTruthy();
    expect(screen.queryByText(/sessão no servidor expirou/i)).toBeNull();
    expect(await pendingOps()).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar água' })); // PDV segue respondendo
    expect(useCart.getState().items[0]?.quantity).toBe(2);
  });

  it('app recarregado SEM internet reabre direto no PDV (sessão local), sem tela de senha', async () => {
    server.net = 'offline';
    await sellSomethingLocally();
    vi.setSystemTime(Date.now() + 5 * 3_600_000);
    // "recarrega": estado em memória zerado, token em memória perdido
    useAuth.setState({ status: 'booting', user: null, mode: 'online' });
    const { api } = await import('@/lib/api/client');
    api.setToken(null);
    renderApp();
    await act(() => bootstrap());
    await waitFor(() => expect(useAuth.getState().status).toBe('authenticated'));
    expect(useAuth.getState().mode).toBe('offline');
    expect(screen.getByTestId('route').textContent).toBe('/pdv');
    expect(screen.queryByText('Tela de entrada')).toBeNull();
    expect(useSyncStatus.getState().authNeeded).toBe(false);
    expect(await pendingOps()).toBe(2);

    // a conexão volta e o refresh funciona → silencioso: modo online, fila enviada, sem aviso
    server.net = 'online';
    syncEngine.online = null;
    await act(() => syncEngine.syncNow({ pull: true }));
    await waitFor(() => expect(useAuth.getState().mode).toBe('online'));
    await act(() => syncEngine.syncNow());
    await waitFor(async () => expect(await pendingOps()).toBe(0));
    expect(server.pushed).toEqual(['cash.open', 'sale.create']);
    expect(screen.queryByText(/sessão no servidor expirou/i)).toBeNull();
    expect(useSyncStatus.getState().authNeeded).toBe(false);
  });

  it('refresh recusado (401) ao voltar: aviso NÃO bloqueante; o campo de senha recebe foco, aceita digitação e reautentica sem perder nada', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar água' }));
    server.net = 'offline';
    await sellSomethingLocally();
    vi.setSystemTime(Date.now() + 2 * 3_600_000);

    server.net = 'online';
    server.refresh = '401';
    syncEngine.online = null;
    await act(() => syncEngine.syncNow());
    await waitFor(() => expect(useSyncStatus.getState().authNeeded).toBe(true));

    // não bloqueia: PDV continua na tela e funcionando
    expect(useAuth.getState().status).toBe('authenticated');
    expect(screen.getByTestId('route').textContent).toBe('/pdv');
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar água' }));
    expect(useCart.getState().items[0]?.quantity).toBe(2);

    fireEvent.click(await screen.findByRole('button', { name: 'Entrar de novo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Entrar de novo' });
    const input = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
    // o diálogo NÃO pode ficar dentro da faixa de avisos com pointer-events:none (era o bug: o toque atravessava)
    for (let el: HTMLElement | null = dialog; el; el = el.parentElement) {
      expect(el.classList.contains('pointer-events-none')).toBe(false);
    }
    expect(dialog.parentElement!.classList.contains('pointer-events-auto')).toBe(true);
    expect(input.disabled).toBe(false);
    expect(document.activeElement).toBe(input); // o foco vai para a senha, não para o "Fechar"

    // a conexão oscila enquanto digita: o diálogo não some nem perde o foco
    fireEvent.change(input, { target: { value: 'senha-' } });
    act(() => useSyncStatus.setState({ online: false }));
    act(() => useSyncStatus.setState({ online: true }));
    expect(screen.getByRole('dialog', { name: 'Entrar de novo' })).toBe(dialog);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: PASSWORD } });
    expect(input.value).toBe(PASSWORD);

    server.refresh = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(useSyncStatus.getState().authNeeded).toBe(false));
    expect(useAuth.getState().mode).toBe('online');
    await waitFor(async () => expect(await pendingOps()).toBe(0));
    expect(server.pushed).toEqual(['cash.open', 'sale.create']);
    // nada se perdeu: rota, carrinho
    expect(screen.getByTestId('route').textContent).toBe('/pdv');
    expect(useCart.getState().items[0]?.quantity).toBe(2);
    await flush();
  });

  it('senha errada no aviso mostra o erro e o campo continua digitável', async () => {
    renderApp();
    server.refresh = '401';
    const { api } = await import('@/lib/api/client');
    api.setToken(null);
    await act(() => syncEngine.pull());
    fireEvent.click(await screen.findByRole('button', { name: 'Entrar de novo' }));
    const input = (await screen.findByRole('dialog')).querySelector<HTMLInputElement>('input[type="password"]')!;
    fireEvent.change(input, { target: { value: 'errada-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('E-mail ou senha incorretos.')).toBeTruthy();
    expect(input.disabled).toBe(false);
    fireEvent.change(input, { target: { value: PASSWORD } });
    expect(input.value).toBe(PASSWORD);
  });

  it('acesso offline vencido (> offlineSessionHours) ou "Sair": reabrir sem internet vai para a entrada', async () => {
    server.net = 'offline';
    vi.setSystemTime(Date.now() + 73 * 3_600_000);
    useAuth.setState({ status: 'booting', user: null, mode: 'online' });
    (await import('@/lib/api/client')).api.setToken(null);
    await bootstrap();
    expect(useAuth.getState().status).toBe('anonymous');

    // dentro do prazo, mas o operador tocou em "Sair"
    vi.setSystemTime(new Date('2026-11-30T13:00:00Z'));
    useAuth.setState({ status: 'authenticated', user: USER, mode: 'offline' });
    await logout();
    await bootstrap();
    expect(useAuth.getState().status).toBe('anonymous');
    // e a entrada offline confere a senha pelo verificador PBKDF2 local
    expect(await login(EMAIL, 'errada-123')).toEqual({ ok: false, message: 'E-mail ou senha incorretos.' });
    expect(await login(EMAIL, PASSWORD)).toEqual({ ok: true, mode: 'offline' });
  });
});
