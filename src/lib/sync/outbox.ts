import type { OpResult } from '@/lib/api/types';
import type { OutboxEntry } from '@/lib/db/db';

// Máquina de estados da outbox (funções puras, testáveis):
//   pending → sending → synced     (ACCEPTED, inclusive reenvio "duplicate")
//                     → conflict   (CONFLICT: aceito pelo servidor, mas sinalizado para revisão)
//                     → failed     (REJECTED: não tenta sozinho; reenvio manual)
//                     → pending    (rede/5xx: backoff exponencial com jitter)

export const BATCH_SIZE = 50;
export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 5 * 60_000;

/** Atraso da próxima tentativa: 2 s, 4 s, 8 s… até 5 min, com jitter de ±20%. */
export function backoffDelay(attempts: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
  const jittered = exp * (0.8 + 0.4 * random());
  return Math.round(Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_BASE_MS, jittered)));
}

/** Operação já entregue ao servidor (não volta a ser enviada). */
export function isDelivered(e: Pick<OutboxEntry, 'status'>): boolean {
  return e.status === 'synced' || e.status === 'conflict';
}

/** Ainda precisa ir para o servidor. */
export function isAwaitingSend(e: Pick<OutboxEntry, 'status'>): boolean {
  return e.status === 'pending' || e.status === 'sending';
}

/**
 * Próximo lote FIFO: as primeiras operações pendentes por ordem de criação.
 * Se a primeira ainda está em espera (backoff), ninguém passa na frente dela.
 */
export function selectBatch(entries: OutboxEntry[], now: number, size = BATCH_SIZE): OutboxEntry[] {
  const pending = entries
    .filter((e) => e.status === 'pending')
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  if (!pending.length) return [];
  if (pending[0]!.nextAttemptAt > now) return [];
  return pending.slice(0, size);
}

export function markSending(e: OutboxEntry): OutboxEntry {
  return { ...e, status: 'sending' };
}

export function applyOpResult(e: OutboxEntry, r: OpResult | undefined, now: number, random: () => number = Math.random): OutboxEntry {
  if (!r) {
    // o servidor não respondeu sobre esta operação: tenta de novo depois
    return applyNetworkFailure(e, 'Sem resposta do servidor para esta operação', now, random);
  }
  const at = new Date(now).toISOString();
  // O servidor aceita a venda mesmo com pendência (estoque negativo, desconto sem aprovação…) e devolve
  // ACCEPTED + data.conflicts; para o aparelho isso é "entregue, mas sinalizado para revisão".
  const flagged = r.status === 'ACCEPTED' && Array.isArray(r.data?.conflicts) && r.data.conflicts.length > 0;
  if (flagged) {
    return {
      ...e,
      status: 'conflict',
      attempts: e.attempts + 1,
      lastError: `Aceita com pendência para revisão: ${(r.data!.conflicts as unknown[]).map(String).join(', ')}`,
      syncedAt: at,
      duplicate: !!r.duplicate,
      resultData: r.data ?? null,
    };
  }
  switch (r.status) {
    case 'ACCEPTED':
      return {
        ...e,
        status: 'synced',
        attempts: e.attempts + 1,
        lastError: null,
        syncedAt: at,
        duplicate: !!r.duplicate,
        resultData: r.data ?? null,
      };
    case 'CONFLICT':
      return {
        ...e,
        status: 'conflict',
        attempts: e.attempts + 1,
        lastError: r.error ?? 'Aceita pelo servidor com pendência para revisão',
        syncedAt: at,
        duplicate: !!r.duplicate,
        resultData: r.data ?? null,
      };
    case 'REJECTED':
    default:
      return {
        ...e,
        status: 'failed',
        attempts: e.attempts + 1,
        lastError: (r.error ?? 'Recusada pelo servidor') + (r.code ? ` (${r.code})` : ''),
        resultData: r.data ?? null,
      };
  }
}

export function applyNetworkFailure(e: OutboxEntry, message: string, now: number, random: () => number = Math.random): OutboxEntry {
  const attempts = e.attempts + 1;
  return { ...e, status: 'pending', attempts, lastError: message, nextAttemptAt: now + backoffDelay(attempts, random) };
}

/** Volta para a fila sem contar tentativa (ex.: precisa entrar de novo). */
export function revertToPending(e: OutboxEntry): OutboxEntry {
  return { ...e, status: 'pending' };
}

export function applyFatalFailure(e: OutboxEntry, message: string): OutboxEntry {
  return { ...e, status: 'failed', attempts: e.attempts + 1, lastError: message };
}

/**
 * Reenvio manual de uma operação recusada. O servidor guarda o resultado por opId
 * (reenviar o mesmo opId devolveria a mesma recusa), então a operação ganha opId novo.
 */
export function prepareManualRetry(e: OutboxEntry, newOpId: string): OutboxEntry {
  return {
    ...e,
    opId: newOpId,
    previousOpIds: [...(e.previousOpIds ?? []), e.opId],
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
  };
}
