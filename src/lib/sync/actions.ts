import { type MimoDB, db as defaultDb } from '@/lib/db/db';
import { newId } from '@/lib/util/id';
import { prepareManualRetry } from './outbox';

/** Reenvio manual de operações recusadas (ganham opId novo; ver prepareManualRetry). */
export async function retryFailed(seqs: number[], d: MimoDB = defaultDb): Promise<number> {
  let n = 0;
  await d.transaction('rw', d.outbox, async () => {
    for (const seq of seqs) {
      const e = await d.outbox.get(seq);
      if (!e || e.status !== 'failed') continue;
      await d.outbox.put(prepareManualRetry(e, newId()));
      n++;
    }
  });
  return n;
}

/** Operação aceita com conflito: o operador viu o aviso (a decisão é feita na tela de conflitos). */
export async function acknowledgeConflict(seq: number, d: MimoDB = defaultDb): Promise<void> {
  await d.outbox.update(seq, { status: 'synced' });
}
