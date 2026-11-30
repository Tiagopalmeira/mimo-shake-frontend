import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QueryView, Toast } from '@/components/states';
import { api, errorMessage } from '@/lib/api/client';
import type { Conflict, ConflictOption, SyncDevice, Unit } from '@/lib/api/types';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import type { OutboxEntry, OutboxStatus } from '@/lib/db/db';
import { useDeviceMeta, useOutbox, useOutboxCounts, useSyncTimes } from '@/lib/db/hooks';
import { displayUnit, parseQtyToBase } from '@/lib/money/quantity';
import { syncEngine } from '@/lib/sync';
import { acknowledgeConflict, retryFailed } from '@/lib/sync/actions';
import { useSyncStatus } from '@/lib/sync/status';
import { formatDateTime, formatTime, relativeFromNow } from '@/lib/util/dates';
import { deviceState } from './deviceState';

export default function SyncPage() {
  const user = useAuth((s) => s.user);
  const canResolve = hasPerm(user, 'sync.resolve');
  const [toast, setToast] = useState<string | null>(null);
  const conflicts = useQuery({
    queryKey: ['conflicts', 'OPEN'],
    queryFn: () => api.get<Conflict[]>('/conflicts?status=OPEN'),
    enabled: canResolve,
  });
  const counts = useOutboxCounts();
  const online = useSyncStatus((s) => s.online);
  const n = conflicts.data?.length ?? 0;

  let banner: { title: string; text: string; cls: string };
  if (canResolve && n) {
    banner = {
      title: n === 1 ? '1 decisão precisa de você' : `${n} decisões precisam de você`,
      text: 'Nenhuma venda foi perdida. São situações que o sistema não resolve sozinho sem arriscar errar.',
      cls: 'bg-warn-soft text-warn-ink',
    };
  } else if (counts.failed) {
    banner = {
      title: `${counts.failed} ${counts.failed === 1 ? 'operação recusada' : 'operações recusadas'} pelo servidor`,
      text: 'Veja o motivo na fila abaixo. Depois de corrigir, toque em "Tentar de novo".',
      cls: 'bg-bad-soft text-bad-ink',
    };
  } else if (online === false) {
    banner = {
      title: 'Sem internet',
      text: counts.pending
        ? `${counts.pending} ${counts.pending === 1 ? 'operação guardada' : 'operações guardadas'} com segurança neste aparelho. Elas serão enviadas sozinhas quando a conexão voltar.`
        : 'Pode continuar vendendo: tudo fica guardado neste aparelho e é enviado quando a conexão voltar.',
      cls: 'bg-line-faint text-body',
    };
  } else if (counts.pending) {
    banner = { title: 'Enviando…', text: `${counts.pending} ${counts.pending === 1 ? 'operação' : 'operações'} na fila para o servidor.`, cls: 'bg-info-soft text-info-ink' };
  } else {
    banner = { title: 'Tudo certo', text: 'Todas as vendas e movimentos deste aparelho estão no servidor. Nada a fazer.', cls: 'bg-ok-soft text-ok-ink' };
  }

  return (
    <>
      <h1 className="h m-0 text-[32px]">Sincronização</h1>
      <section className={`flex flex-col gap-1 rounded-[18px] px-6 py-5 ${banner.cls}`} aria-live="polite">
        <span className="h text-2xl font-extrabold">{banner.title}</span>
        <span className="text-[15px]">{banner.text}</span>
      </section>

      <ThisDevice />
      {canResolve ? <Devices /> : null}
      <Toast message={toast} onClose={() => setToast(null)} />
      {canResolve ? (
        <QueryView query={conflicts} offlineText="As decisões pendentes ficam no servidor. Elas aparecem quando a internet voltar.">
          {(list) => (
            <>
              {list.map((c) => (
                <ConflictCard key={c.id} c={c} onResolved={setToast} />
              ))}
            </>
          )}
        </QueryView>
      ) : null}
      <LocalQueue />
    </>
  );
}

function ThisDevice() {
  const meta = useDeviceMeta();
  const counts = useOutboxCounts();
  const st = useSyncStatus();
  const times = useSyncTimes();
  // Depois de recarregar o app, o estado em memória volta vazio: o último envio/pull fica gravado no Dexie.
  const lastPush = st.lastSyncAt ? new Date(st.lastSyncAt).toISOString() : (times.lastPushAt ?? null);
  const lastPull = st.lastPullAt ? new Date(st.lastPullAt).toISOString() : (times.lastPullAt ?? null);
  const [busy, setBusy] = useState(false);
  return (
    <section aria-label="Este aparelho" className="card flex flex-wrap items-center gap-4">
      <div className="min-w-0 flex-1">
        <strong>
          Este aparelho · {meta.deviceName ?? 'sem nome'} {meta.deviceCode ? `(${meta.deviceCode})` : ''}
        </strong>
        <div className="text-sm text-body">
          {st.online === false ? 'Sem internet' : st.online ? 'Online' : 'Verificando conexão…'} · {counts.pending} na fila · {counts.failed} recusada(s) ·{' '}
          {counts.conflict} com aviso
        </div>
        <div className="text-xs text-muted">
          Último envio: {lastPush ? relativeFromNow(lastPush) : '—'} · Catálogo atualizado: {lastPull ? relativeFromNow(lastPull) : '—'}
          {st.lastError ? ` · último erro: ${st.lastError}` : ''}
        </div>
      </div>
      <button
        type="button"
        className="btn-dark h-11"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          syncEngine.online = null;
          await syncEngine.syncNow({ pull: true });
          setBusy(false);
        }}
      >
        {busy ? 'Sincronizando…' : 'Sincronizar agora'}
      </button>
    </section>
  );
}

function Devices() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sync-devices'], queryFn: () => api.get<SyncDevice[]>('/sync/devices') });
  const meta = useDeviceMeta();
  const localOnline = useSyncStatus((s) => s.online);
  const toggle = useMutation({
    mutationFn: (d: SyncDevice) => api.patch(`/sync/devices/${d.id}`, { status: d.status === 'ACTIVE' ? 'REVOKED' : 'ACTIVE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['sync-devices'] }),
  });
  return (
    <QueryView query={q} offlineText="A lista de aparelhos fica no servidor.">
      {(devices) => (
        <section aria-label="Aparelhos" className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          {devices.map((d) => {
            const { label: state, color } = deviceState(d, { isThis: d.id === meta.deviceId, localOnline });
            return (
              <div key={d.id} className="flex items-start gap-3 rounded-2xl border border-line bg-white px-4 py-3.5">
                <span className="mt-1 h-3 w-3 flex-none rounded-full" style={{ background: color }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <strong>
                    {d.name} · {d.code}
                  </strong>
                  {d.id === meta.deviceId ? <span className="text-xs text-muted"> (este)</span> : null}
                  <br />
                  <span className="text-[13px] text-body">{state}</span>
                  <br />
                  <span className="text-xs text-muted">Último envio: {d.lastPushAt ? formatDateTime(d.lastPushAt) : 'nunca'}</span>
                </span>
                <button
                  type="button"
                  className="btn-ghost h-11 text-sm"
                  disabled={toggle.isPending}
                  onClick={() => {
                    if (d.status === 'ACTIVE' && !window.confirm(`Bloquear ${d.name}? Ele não conseguirá mais enviar vendas.`)) return;
                    toggle.mutate(d);
                  }}
                >
                  {d.status === 'ACTIVE' ? 'Bloquear' : 'Reativar'}
                </button>
              </div>
            );
          })}
          {toggle.error ? (
            <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
              {errorMessage(toggle.error)}
            </div>
          ) : null}
        </section>
      )}
    </QueryView>
  );
}

function ConflictCard({ c, onResolved }: { c: Conflict; onResolved: (msg: string) => void }) {
  const qc = useQueryClient();
  const [needQty, setNeedQty] = useState<ConflictOption | null>(null);
  const [qty, setQty] = useState('');
  const unit = (typeof c.data?.unit === 'string' ? c.data.unit : 'UN') as Unit;
  const resolve = useMutation({
    mutationFn: (v: { option: ConflictOption; quantity?: number }) =>
      api.post(`/conflicts/${c.id}/resolve`, { option: v.option.key, ...(v.quantity != null ? { quantity: v.quantity } : {}) }),
    onSuccess: (_d, v) => {
      onResolved(`${c.title}: ${v.option.label}.`);
      void qc.invalidateQueries({ queryKey: ['conflicts'] });
    },
  });
  const base = parseQtyToBase(qty, unit);
  const meta = [c.deviceCode, c.userName, c.createdAt ? `${formatDateTime(c.createdAt)}` : null].filter(Boolean).join(' · ');
  return (
    <article className="card flex flex-col gap-3 border-l-[6px] border-l-warn-orange">
      <div className="flex flex-wrap justify-between gap-2">
        <strong className="text-[17px]">{c.title}</strong>
        <span className="text-[13px] text-muted">{meta}</span>
      </div>
      <p className="m-0 text-[15px] leading-relaxed text-body">{c.description}</p>
      {needQty ? (
        <div className="flex flex-wrap items-end gap-2 rounded-[14px] bg-cream p-3">
          <label className="flex flex-col gap-1">
            <span className="lbl">Quantidade que chegou ({displayUnit(unit)})</span>
            <input className="in num text-right" inputMode="decimal" autoFocus value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d,]/g, ''))} />
          </label>
          <button
            type="button"
            className="btn-dark h-11"
            disabled={!base || resolve.isPending}
            onClick={() => base && resolve.mutate({ option: needQty, quantity: base })}
          >
            Lançar entrada
          </button>
          <button type="button" className="btn-ghost h-11" onClick={() => setNeedQty(null)}>
            Voltar
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5">
          {c.options.map((o, idx) => (
            <button
              key={o.key}
              type="button"
              disabled={resolve.isPending}
              onClick={() => (o.key === 'ADD_ENTRY' ? setNeedQty(o) : resolve.mutate({ option: o }))}
              className={`flex min-h-[64px] flex-[1_1_200px] flex-col gap-0.5 rounded-[14px] px-4 py-3 text-left ${idx === 0 ? 'border-0 bg-ink text-white' : 'border border-line-strong bg-white text-ink'}`}
            >
              <b className="text-[15px]">{o.label}</b>
              <span className="text-[13px]">{o.hint}</span>
            </button>
          ))}
        </div>
      )}
      {resolve.error ? (
        <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
          {errorMessage(resolve.error)}
        </div>
      ) : null}
    </article>
  );
}

const STATUS_CHIP: Record<OutboxStatus, { text: string; cls: string }> = {
  pending: { text: 'Guardada no aparelho', cls: 'bg-line-faint text-body' },
  sending: { text: 'Enviando', cls: 'bg-info-soft text-info-ink' },
  synced: { text: 'Confirmada', cls: 'bg-ok-soft text-ok-ink' },
  conflict: { text: 'Aceita · precisa de decisão', cls: 'bg-warn-peach text-warn-brown' },
  failed: { text: 'Recusada', cls: 'bg-bad-soft text-bad-ink' },
};

function LocalQueue() {
  const entries = useOutbox(300);
  const [open, setOpen] = useState(false);
  const failed = entries?.filter((e) => e.status === 'failed') ?? [];
  const attention = entries?.filter((e) => e.status === 'failed' || e.status === 'conflict' || e.status === 'pending' || e.status === 'sending') ?? [];
  const shown = open ? (entries ?? []) : attention;
  return (
    <section className="card flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-[44px] flex-1 items-center justify-between border-0 bg-transparent p-0 text-left text-base font-bold text-ink"
        >
          <span>Fila técnica deste aparelho · {entries?.length ?? 0} operações</span>
          <span aria-hidden="true">{open ? '▲' : '▼'}</span>
        </button>
        {failed.length ? (
          <button
            type="button"
            className="btn-berry h-11"
            onClick={async () => {
              await retryFailed(failed.map((e) => e.seq!));
              syncEngine.kick();
            }}
          >
            Tentar todas de novo ({failed.length})
          </button>
        ) : null}
      </div>
      {!open && !attention.length ? <p className="m-0 text-sm text-muted">Nada pendente. Toque acima para ver o histórico completo.</p> : null}
      {shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-[.04em] text-muted">
                <th className="px-2 py-2.5 font-semibold">Operação</th>
                <th className="px-2 py-2.5 font-semibold">Hora</th>
                <th className="px-2 py-2.5 font-semibold">Situação</th>
                <th className="px-2 py-2.5 font-semibold" />
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <QueueRow key={e.seq} e={e} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function QueueRow({ e }: { e: OutboxEntry }) {
  const chip = STATUS_CHIP[e.status];
  const detail =
    e.status === 'synced' && e.duplicate
      ? 'reenvio ignorado (já estava no servidor)'
      : e.status === 'pending' && e.attempts > 0
        ? `${e.attempts} tentativa(s) · próxima às ${formatTime(new Date(e.nextAttemptAt).toISOString())}`
        : e.lastError && e.status !== 'synced'
          ? e.lastError
          : '';
  return (
    <tr className="border-t border-line-faint align-top">
      <td className="px-2 py-2.5">
        {e.label}
        {typeof e.resultData?.number === 'string' ? <span className="text-muted"> · nº {e.resultData.number}</span> : null}
        {detail ? <span className="block text-xs text-muted">{detail}</span> : null}
      </td>
      <td className="num px-2 py-2.5">{formatDateTime(e.createdAt)}</td>
      <td className="px-2 py-2.5">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${chip.cls}`}>
          {e.status === 'synced' && e.duplicate ? 'Confirmada · reenvio ignorado' : chip.text}
        </span>
      </td>
      <td className="px-2 py-1.5 text-right">
        {e.status === 'failed' ? (
          <button
            type="button"
            className="btn-ghost h-11 text-sm"
            onClick={async () => {
              await retryFailed([e.seq!]);
              syncEngine.kick();
            }}
          >
            Tentar de novo
          </button>
        ) : e.status === 'conflict' ? (
          <button type="button" className="btn-ghost h-11 text-sm" onClick={() => void acknowledgeConflict(e.seq!)}>
            Ciente
          </button>
        ) : null}
      </td>
    </tr>
  );
}
