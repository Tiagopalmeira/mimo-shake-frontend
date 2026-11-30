import type { SyncDevice } from '@/lib/api/types';
import { relativeFromNow } from '@/lib/util/dates';

/**
 * Estado mostrado no cartão de um aparelho. Para ESTE aparelho vale a conectividade local real
 * (a lista vem do servidor e pode estar em cache de quando ainda havia internet).
 */
export function deviceState(
  d: Pick<SyncDevice, 'status' | 'lastSeenAt'>,
  opts: { isThis: boolean; localOnline: boolean | null; now?: number },
): { label: string; color: string } {
  if (d.status === 'REVOKED') return { label: 'Bloqueado', color: '#8C1D16' };
  if (opts.isThis && opts.localOnline === false) return { label: 'Sem internet agora', color: '#9A8F88' };
  if (opts.isThis && opts.localOnline === true) return { label: 'Online', color: '#1E7A4C' };
  const lastSeenMin = d.lastSeenAt ? ((opts.now ?? Date.now()) - new Date(d.lastSeenAt).getTime()) / 60000 : Infinity;
  if (lastSeenMin < 5) return { label: 'Online', color: '#1E7A4C' };
  return { label: d.lastSeenAt ? `Visto ${relativeFromNow(d.lastSeenAt, opts.now)}` : 'Nunca conectou', color: lastSeenMin < 60 ? '#1F5FBF' : '#9A8F88' };
}
