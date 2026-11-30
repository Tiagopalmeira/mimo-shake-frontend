import { create } from 'zustand';

export interface SyncRuntimeState {
  /** resultado do último GET /health (null = ainda não sabemos) */
  online: boolean | null;
  syncing: boolean;
  /** conexão ok, mas a sessão online expirou: é preciso entrar com a senha para enviar */
  authNeeded: boolean;
  deviceRevoked: boolean;
  lastSyncAt: number | null;
  lastPullAt: number | null;
  lastError: string | null;
}

export const useSyncStatus = create<SyncRuntimeState>(() => ({
  online: null,
  syncing: false,
  authNeeded: false,
  deviceRevoked: false,
  lastSyncAt: null,
  lastPullAt: null,
  lastError: null,
}));

export type SyncIndicatorState = 'synced' | 'pending' | 'syncing' | 'offline' | 'failure' | 'conflict';

export interface IndicatorInput {
  online: boolean | null;
  syncing: boolean;
  pending: number;
  failed: number;
  conflict: number;
}

/** Os 6 estados do indicador (ARQUITETURA.md §4.3). */
export function computeIndicator(i: IndicatorInput): SyncIndicatorState {
  if (i.online === false) return 'offline';
  if (i.syncing) return 'syncing';
  if (i.failed > 0) return 'failure';
  if (i.conflict > 0) return 'conflict';
  if (i.pending > 0) return 'pending';
  return 'synced';
}

export function indicatorLabel(state: SyncIndicatorState, i: IndicatorInput): string {
  const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  switch (state) {
    case 'synced':
      return 'Online · tudo enviado';
    case 'pending':
      return `Online · ${n(i.pending, 'pendente', 'pendentes')}`;
    case 'syncing':
      return 'Sincronizando…';
    case 'offline':
      return i.pending ? `Sem internet · ${n(i.pending, 'guardada', 'guardadas')} no aparelho` : 'Sem internet';
    case 'failure':
      return `Falha ao enviar · ${n(i.failed, 'operação', 'operações')}`;
    case 'conflict':
      return `Conflito · ${n(i.conflict, 'para revisar', 'para revisar')}`;
  }
}

export const INDICATOR_COLOR: Record<SyncIndicatorState, string> = {
  synced: '#5BD08F',
  pending: '#F2C94C',
  syncing: '#6FA8FF',
  offline: '#9A8F88',
  failure: '#FF6B5E',
  conflict: '#F2994A',
};
