import { Link } from 'react-router-dom';
import { useOutboxCounts } from '@/lib/db/hooks';
import { INDICATOR_COLOR, computeIndicator, indicatorLabel, useSyncStatus } from '@/lib/sync/status';

/** Indicador de sincronização (6 estados). Leva para a tela de Sincronização. */
export function SyncIndicator({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const counts = useOutboxCounts();
  const online = useSyncStatus((s) => s.online);
  const syncing = useSyncStatus((s) => s.syncing);
  const input = { online, syncing, ...counts };
  const state = computeIndicator(input);
  const label = indicatorLabel(state, input);
  return (
    <Link
      to="/sincronizacao"
      className={`flex min-h-[44px] items-center gap-2 rounded-[10px] px-2 text-[13px] no-underline ${
        tone === 'dark' ? 'text-cocoa-light hover:bg-cocoa-700 hover:text-white' : 'text-ink hover:bg-line-faint hover:text-ink'
      }`}
      aria-label={`Sincronização: ${label}`}
      data-state={state}
    >
      <span
        className={`h-2 w-2 flex-none rounded-full ${state === 'syncing' ? 'animate-pulse' : ''}`}
        style={{ background: INDICATOR_COLOR[state] }}
        aria-hidden="true"
      />
      <span aria-live="polite">{label}</span>
    </Link>
  );
}
