import { ApiError, NetworkError, type ApiClient } from '@/lib/api/client';
import type { Operation, SyncPullResponse, SyncPushResponse } from '@/lib/api/types';
import { type MimoDB, type OutboxEntry, getMeta, setMeta } from '@/lib/db/db';
import {
  BATCH_SIZE,
  applyFatalFailure,
  applyNetworkFailure,
  applyOpResult,
  markSending,
  revertToPending,
  selectBatch,
} from './outbox';
import { useSyncStatus, type SyncRuntimeState } from './status';

export const HEALTH_INTERVAL_MS = 30_000;
export const PULL_INTERVAL_MS = 5 * 60_000;
export const HEALTH_TIMEOUT_MS = 3_000;

export type PushOutcome = 'idle' | 'pushed' | 'offline' | 'auth' | 'revoked' | 'error' | 'no-device';

export interface SyncEngineDeps {
  db: MimoDB;
  api: ApiClient;
  now?: () => number;
  random?: () => number;
  setState?: (patch: Partial<SyncRuntimeState>) => void;
  /** usado só quando o servidor está alcançável mas não há token (login offline) */
  canUseNetwork?: () => boolean;
}

/** Aplica o snapshot do /sync/pull. Nunca apaga dados locais que ainda têm operação pendente. */
export async function applyPull(d: MimoDB, data: SyncPullResponse, now: number): Promise<void> {
  await d.transaction('rw', [d.settings, d.categories, d.products, d.approvers, d.openSession, d.outbox, d.meta], async () => {
    await d.settings.put({ key: 'current', ...data.settings });
    await d.categories.clear();
    await d.categories.bulkPut(data.categories);
    await d.products.clear();
    await d.products.bulkPut(data.products);
    await d.approvers.clear();
    await d.approvers.bulkPut(data.approvers);

    // A sessão de caixa local só é trocada pela do servidor se não houver operações de caixa
    // ainda não entregues (abertura/fechamento feitos offline).
    const pendingCash = await d.outbox
      .where('status')
      .anyOf('pending', 'sending')
      .filter((e) => e.type === 'cash.open' || e.type === 'cash.close' || e.type === 'cash.movement' || e.type === 'sale.create')
      .count();
    if (pendingCash === 0) {
      if (data.openSession) await d.openSession.put({ key: 'current', session: data.openSession });
      else await d.openSession.delete('current');
    }
    await d.meta.put({ key: 'lastPullAt', value: new Date(now).toISOString() });
  });
}

/** Efeitos locais de uma operação aceita (ex.: número global da venda). */
async function afterDelivered(d: MimoDB, e: OutboxEntry): Promise<void> {
  if (e.type === 'sale.create' && e.resultData && typeof e.resultData.number === 'string') {
    const saleId = (e.payload as { saleId: string }).saleId;
    await d.localSales.update(saleId, { serverNumber: e.resultData.number });
  }
}

type LockManagerLike = {
  request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<unknown>) => Promise<unknown>;
};

/** Só uma aba sincroniza por vez (Web Locks). Sem suporte, roda direto. */
async function withSyncLock<T>(fn: () => Promise<T>): Promise<T | 'locked'> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManagerLike } | undefined)?.locks;
  if (!locks?.request) return fn();
  return (await locks.request('mimo-shake-sync', { ifAvailable: true }, async (lock) => (lock ? fn() : 'locked'))) as
    | T
    | 'locked';
}

export class SyncEngine {
  private d: MimoDB;
  private api: ApiClient;
  private now: () => number;
  private random: () => number;
  private setState: (patch: Partial<SyncRuntimeState>) => void;
  private running = false;
  private again = false;
  private timers: ReturnType<typeof setInterval>[] = [];
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners: (() => void)[] = [];
  online: boolean | null = null;
  /** sessão/aparelho precisa de ação humana (entrar de novo, aparelho bloqueado): não tenta enviar até liberar */
  blocked = false;

  constructor(deps: SyncEngineDeps) {
    this.d = deps.db;
    this.api = deps.api;
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.setState = deps.setState ?? ((p) => useSyncStatus.setState(p));
  }

  /** Recupera operações que ficaram "enviando" quando o app fechou (o envio é idempotente). */
  async recover(): Promise<void> {
    await this.d.outbox.where('status').equals('sending').modify((e) => {
      e.status = 'pending';
    });
  }

  async checkHealth(): Promise<boolean> {
    const ok = await this.api.health(HEALTH_TIMEOUT_MS);
    this.online = ok;
    this.setState({ online: ok });
    return ok;
  }

  /**
   * Garante um token: 'ok', 'auth' (o servidor RECUSOU o refresh — precisa da senha) ou 'network'
   * (sem rede, timeout, 5xx: tenta de novo depois, sem pedir senha).
   */
  private async ensureAuth(): Promise<'ok' | 'auth' | 'network'> {
    if (this.api.hasToken()) return 'ok';
    try {
      const ok = await this.api.refresh();
      this.setState({ authNeeded: !ok });
      return ok ? 'ok' : 'auth';
    } catch {
      return 'network';
    }
  }

  /** Envia UM lote FIFO para /sync/push e aplica os resultados por operação. */
  async pushOnce(): Promise<PushOutcome> {
    const all = await this.d.outbox.where('status').anyOf('pending').sortBy('seq');
    const batch = selectBatch(all, this.now(), BATCH_SIZE);
    if (!batch.length) return 'idle';
    if (this.blocked) return 'auth';
    const deviceId = await getMeta<string>(this.d, 'deviceId');
    if (!deviceId) return 'no-device';
    const auth = await this.ensureAuth();
    if (auth === 'network') return 'offline';
    if (auth === 'auth') {
      this.blocked = true;
      return 'auth';
    }

    await this.d.outbox.bulkPut(batch.map(markSending));
    this.setState({ syncing: true });
    const operations: Operation[] = batch.map((e) => ({
      opId: e.opId,
      type: e.type,
      createdAt: e.createdAt,
      userId: e.userId,
      payload: e.payload,
    }));

    try {
      const res = await this.api.post<SyncPushResponse>('/sync/push', { deviceId, operations }, { timeoutMs: 30_000 });
      const byId = new Map((res?.results ?? []).map((r) => [r.opId, r]));
      const now = this.now();
      const updated = batch.map((e) => applyOpResult(e, byId.get(e.opId), now, this.random));
      await this.d.transaction('rw', [this.d.outbox, this.d.localSales], async () => {
        await this.d.outbox.bulkPut(updated);
        for (const u of updated) if (u.status === 'synced' || u.status === 'conflict') await afterDelivered(this.d, u);
      });
      await setMeta(this.d, 'lastPushAt', new Date(now).toISOString());
      this.setState({ lastSyncAt: now, lastError: null, online: true, authNeeded: false });
      this.online = true;
      return 'pushed';
    } catch (err) {
      const now = this.now();
      if (err instanceof NetworkError || (err instanceof ApiError && err.status >= 500)) {
        await this.d.outbox.bulkPut(batch.map((e) => applyNetworkFailure(e, errorText(err), now, this.random)));
        if (err instanceof NetworkError) {
          this.online = false;
          this.setState({ online: false });
        }
        this.setState({ lastError: errorText(err) });
        return err instanceof NetworkError ? 'offline' : 'error';
      }
      if (err instanceof ApiError && err.status === 401) {
        await this.d.outbox.bulkPut(batch.map(revertToPending));
        this.blocked = true;
        this.setState({ authNeeded: true });
        return 'auth';
      }
      if (err instanceof ApiError && err.status === 403 && err.code === 'DEVICE_MISMATCH') {
        // o token é de outro aparelho: entrar de novo neste aparelho resolve
        await this.d.outbox.bulkPut(batch.map(revertToPending));
        this.api.setToken(null);
        this.blocked = true;
        this.setState({ authNeeded: true, lastError: err.message });
        return 'auth';
      }
      if (err instanceof ApiError && err.status === 403 && err.code === 'DEVICE_REVOKED') {
        await this.d.outbox.bulkPut(batch.map(revertToPending));
        this.blocked = true;
        this.setState({ deviceRevoked: true, lastError: err.message });
        return 'revoked';
      }
      // 4xx no lote inteiro: não adianta repetir sozinho → visível na tela, reenvio manual
      await this.d.outbox.bulkPut(batch.map((e) => applyFatalFailure(e, errorText(err))));
      this.setState({ lastError: errorText(err) });
      return 'error';
    } finally {
      this.setState({ syncing: false });
    }
  }

  async pull(): Promise<boolean> {
    if ((await this.ensureAuth()) !== 'ok') return false;
    try {
      const data = await this.api.get<SyncPullResponse>('/sync/pull', { timeoutMs: 30_000 });
      await applyPull(this.d, data, this.now());
      this.setState({ lastPullAt: this.now() });
      return true;
    } catch (err) {
      if (err instanceof NetworkError) {
        this.online = false;
        this.setState({ online: false });
      }
      return false;
    }
  }

  /** Ciclo completo: conectividade → envia tudo que está pronto → puxa o catálogo. */
  async syncNow(opts: { pull?: boolean } = {}): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      await withSyncLock(async () => {
        if (this.online !== true && !(await this.checkHealth())) return;
        let pushedAny = false;
        for (let i = 0; i < 100; i++) {
          const r = await this.pushOnce();
          if (r !== 'pushed') break;
          pushedAny = true;
        }
        if (pushedAny || opts.pull) await this.pull();
      });
    } finally {
      this.running = false;
      this.scheduleRetry();
      if (this.again) {
        this.again = false;
        void this.syncNow();
      }
    }
  }

  /** Agenda nova tentativa para quando a primeira operação em backoff estiver liberada. */
  private async scheduleRetry(): Promise<void> {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.blocked) return;
    const head = await this.d.outbox.where('status').equals('pending').sortBy('seq');
    if (!head.length) return;
    const wait = Math.max(0, head[0]!.nextAttemptAt - this.now());
    if (wait === 0 && this.online !== true) return; // o heartbeat cuida quando voltar
    this.retryTimer = setTimeout(() => void this.syncNow(), Math.max(wait, 500));
  }

  /** Chamado depois de cada comando local (venda, sangria…). */
  kick(): void {
    void this.syncNow();
  }

  start(): void {
    if (this.timers.length) return;
    void this.recover().then(() => this.syncNow({ pull: true }));
    this.timers.push(
      setInterval(async () => {
        const wasOnline = this.online;
        const ok = await this.checkHealth();
        // Conexão voltou: sincroniza E puxa — o pull garante o refresh silencioso da sessão
        // (mesmo sem nada na fila), para sair do modo local sem pedir senha.
        if (ok && !wasOnline) void this.syncNow({ pull: true });
        else if (ok && (await this.hasReady())) void this.syncNow();
      }, HEALTH_INTERVAL_MS),
    );
    this.timers.push(setInterval(() => void this.syncNow({ pull: true }), PULL_INTERVAL_MS));
    if (typeof window !== 'undefined') {
      const onOnline = () =>
        void this.checkHealth().then((ok) => {
          if (ok) void this.syncNow({ pull: true });
        });
      const onOffline = () => void this.checkHealth();
      const onVisible = () => {
        if (document.visibilityState === 'visible') void this.syncNow();
      };
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      document.addEventListener('visibilitychange', onVisible);
      this.listeners.push(
        () => window.removeEventListener('online', onOnline),
        () => window.removeEventListener('offline', onOffline),
        () => document.removeEventListener('visibilitychange', onVisible),
      );
    }
  }

  /** Libera o envio depois de um novo login online. */
  unblock(): void {
    this.blocked = false;
    this.setState({ authNeeded: false, deviceRevoked: false });
  }

  stop(): void {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.listeners.forEach((f) => f());
    this.listeners = [];
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private async hasReady(): Promise<boolean> {
    const all = await this.d.outbox.where('status').equals('pending').sortBy('seq');
    return selectBatch(all, this.now(), 1).length > 0;
  }

  async recordDevice(device: { id: string; code: string; name: string }): Promise<void> {
    await setMeta(this.d, 'deviceId', device.id);
    await setMeta(this.d, 'deviceCode', device.code);
    await setMeta(this.d, 'deviceName', device.name);
  }
}

function errorText(err: unknown): string {
  if (err instanceof NetworkError) return 'Sem conexão com o servidor';
  if (err instanceof ApiError) return `${err.message} (HTTP ${err.status})`;
  return err instanceof Error ? err.message : 'Erro desconhecido';
}
