import { useLiveQuery } from 'dexie-react-hooks';
import type { Approver, CashSession, Category, Product, Settings } from '@/lib/api/types';
import { DEFAULT_SETTINGS, type LocalCashMovement, type LocalSale, type OutboxEntry, db, getSettings } from './db';

export function useSettings(): Settings {
  return useLiveQuery(() => getSettings(db), [], DEFAULT_SETTINGS);
}

export function useCatalog(): { products: Product[]; categories: Category[]; loaded: boolean } {
  const data = useLiveQuery(async () => {
    const [products, categories] = await Promise.all([db.products.toArray(), db.categories.toArray()]);
    return { products, categories };
  }, []);
  return { products: data?.products ?? [], categories: data?.categories ?? [], loaded: !!data };
}

export function useApprovers(): Approver[] {
  return useLiveQuery(() => db.approvers.toArray(), [], []);
}

/** undefined = carregando; null = nenhum caixa aberto neste aparelho */
export function useOpenSession(): CashSession | null | undefined {
  return useLiveQuery(async () => (await db.openSession.get('current'))?.session ?? null, []);
}

export function useSessionSales(sessionId: string | undefined): LocalSale[] {
  return useLiveQuery(
    async (): Promise<LocalSale[]> => (sessionId ? db.localSales.where('sessionId').equals(sessionId).sortBy('createdAt') : []),
    [sessionId],
    [],
  );
}

export function useRecentSales(limit = 30): LocalSale[] {
  return useLiveQuery(() => db.localSales.orderBy('createdAt').reverse().limit(limit).toArray(), [limit], []);
}

export function useSessionMovements(sessionId: string | undefined): LocalCashMovement[] {
  return useLiveQuery(
    async (): Promise<LocalCashMovement[]> => (sessionId ? db.cashMovements.where('sessionId').equals(sessionId).sortBy('createdAt') : []),
    [sessionId],
    [],
  );
}

export interface OutboxCounts {
  pending: number;
  failed: number;
  conflict: number;
}

export function useOutboxCounts(): OutboxCounts {
  return useLiveQuery(
    async () => {
      const [pending, failed, conflict] = await Promise.all([
        db.outbox.where('status').anyOf('pending', 'sending').count(),
        db.outbox.where('status').equals('failed').count(),
        db.outbox.where('status').equals('conflict').count(),
      ]);
      return { pending, failed, conflict };
    },
    [],
    { pending: 0, failed: 0, conflict: 0 },
  );
}

export function useOutbox(limit = 200): OutboxEntry[] | undefined {
  return useLiveQuery(() => db.outbox.orderBy('seq').reverse().limit(limit).toArray(), [limit]);
}

export function useOutboxEntry(opId: string | undefined): OutboxEntry | undefined {
  return useLiveQuery(async () => (opId ? db.outbox.where('opId').equals(opId).first() : undefined), [opId]);
}

export function usePendingStockOps(): OutboxEntry<'stock.movement'>[] {
  return useLiveQuery(
    async () =>
      (await db.outbox
        .where('status')
        .anyOf('pending', 'sending', 'failed')
        .filter((e) => e.type === 'stock.movement')
        .sortBy('seq')) as OutboxEntry<'stock.movement'>[],
    [],
    [],
  );
}

export function useDeviceMeta(): { deviceId?: string; deviceCode?: string; deviceName?: string } {
  return useLiveQuery(
    async () => {
      const rows = await db.meta.bulkGet(['deviceId', 'deviceCode', 'deviceName']);
      return {
        deviceId: rows[0]?.value as string | undefined,
        deviceCode: rows[1]?.value as string | undefined,
        deviceName: rows[2]?.value as string | undefined,
      };
    },
    [],
    {},
  );
}

/** Último envio aceito e último catálogo baixado, persistidos (sobrevivem a recarregar o app). */
export function useSyncTimes(): { lastPushAt?: string; lastPullAt?: string } {
  return useLiveQuery(
    async () => {
      const rows = await db.meta.bulkGet(['lastPushAt', 'lastPullAt']);
      return { lastPushAt: rows[0]?.value as string | undefined, lastPullAt: rows[1]?.value as string | undefined };
    },
    [],
    {},
  );
}
