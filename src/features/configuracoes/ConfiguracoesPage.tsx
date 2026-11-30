import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QueryView, Toast } from '@/components/states';
import { API_URL, api, errorMessage } from '@/lib/api/client';
import type { NegativeStockPolicy, Settings } from '@/lib/api/types';
import { db } from '@/lib/db/db';
import { useDeviceMeta } from '@/lib/db/hooks';

const POLICIES: { key: NegativeStockPolicy; label: string; hint: string }[] = [
  { key: 'HOLD_FOR_REVIEW', label: 'Segurar para revisão (recomendado)', hint: 'A venda é aceita; o movimento de estoque espera um gerente decidir.' },
  { key: 'ALLOW_AND_FLAG', label: 'Aceitar e avisar', hint: 'Estoque fica negativo e aparece um alerta.' },
  { key: 'ALLOW', label: 'Aceitar', hint: 'Estoque fica negativo sem alerta.' },
];

export default function ConfiguracoesPage() {
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Settings>('/settings') });
  const [toast, setToast] = useState<string | null>(null);
  return (
    <>
      <h1 className="h m-0 text-[32px]">Configurações</h1>
      <Toast message={toast} onClose={() => setToast(null)} />
      <QueryView query={q} offlineText="Alterar configurações precisa de internet.">
        {(s) => <SettingsForm initial={s} onSaved={setToast} />}
      </QueryView>
      <DeviceInfo />
    </>
  );
}

function SettingsForm({ initial, onSaved }: { initial: Settings; onSaved: (msg: string) => void }) {
  const qc = useQueryClient();
  const [s, setS] = useState(initial);
  useEffect(() => setS(initial), [initial]);
  const ok =
    s.storeName.trim().length > 0 &&
    Number.isInteger(s.discountApprovalPercent) &&
    s.discountApprovalPercent >= 0 &&
    s.discountApprovalPercent <= 100 &&
    Number.isInteger(s.offlineSessionHours) &&
    s.offlineSessionHours >= 1 &&
    s.offlineSessionHours <= 720;
  const save = useMutation({
    mutationFn: () => api.put<Settings>('/settings', { ...s, storeName: s.storeName.trim() }),
    onSuccess: async (saved) => {
      const next = saved ?? s;
      await db.settings.put({ key: 'current', ...next });
      void qc.invalidateQueries({ queryKey: ['settings'] });
      onSaved('Configurações salvas. Os outros aparelhos recebem na próxima sincronização.');
    },
  });
  return (
    <section className="card flex max-w-[720px] flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className="lbl">Nome da loja</span>
        <input className="in" value={s.storeName} maxLength={60} onChange={(e) => setS({ ...s, storeName: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="lbl">Desconto sem PIN do gerente até (%)</span>
        <input
          className="in num w-32 text-right"
          inputMode="numeric"
          value={String(s.discountApprovalPercent)}
          onChange={(e) => setS({ ...s, discountApprovalPercent: Number(e.target.value.replace(/\D/g, '').slice(0, 3) || '0') })}
        />
        <span className="text-xs text-muted">Acima disso, o PDV pede o PIN de um gerente.</span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="lbl">Login sem internet vale por (horas)</span>
        <input
          className="in num w-32 text-right"
          inputMode="numeric"
          value={String(s.offlineSessionHours)}
          onChange={(e) => setS({ ...s, offlineSessionHours: Number(e.target.value.replace(/\D/g, '').slice(0, 3) || '0') })}
        />
        <span className="text-xs text-muted">Depois desse tempo sem entrar online, o aparelho exige conexão para entrar.</span>
      </label>
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="lbl mb-1">Venda que deixaria o estoque negativo</legend>
        {POLICIES.map((p) => (
          <label key={p.key} className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 ${s.negativeStockPolicy === p.key ? 'border-berry bg-berry-soft' : 'border-line'}`}>
            <input type="radio" name="policy" className="h-5 w-5" checked={s.negativeStockPolicy === p.key} onChange={() => setS({ ...s, negativeStockPolicy: p.key })} />
            <span>
              <strong>{p.label}</strong>
              <span className="block text-xs text-muted">{p.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {save.error ? (
        <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
          {errorMessage(save.error)}
        </div>
      ) : null}
      <button type="button" className="btn-dark h-12 self-start px-6" disabled={!ok || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Salvando…' : 'Salvar configurações'}
      </button>
    </section>
  );
}

function DeviceInfo() {
  const meta = useDeviceMeta();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usage, setUsage] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        setPersisted((await navigator.storage?.persisted?.()) ?? null);
        const est = await navigator.storage?.estimate?.();
        if (est?.usage != null) setUsage(`${(est.usage / 1_048_576).toFixed(1).replace('.', ',')} MB`);
      } catch {
        /* sem suporte */
      }
    })();
  }, []);
  return (
    <section className="card flex max-w-[720px] flex-col gap-2 text-sm">
      <h2 className="h m-0 text-lg">Este aparelho</h2>
      <div>
        Nome: <strong>{meta.deviceName ?? '—'}</strong> · Código: <strong>{meta.deviceCode ?? '—'}</strong>
      </div>
      <div>
        Armazenamento protegido contra limpeza automática:{' '}
        <strong>{persisted == null ? 'desconhecido' : persisted ? 'sim' : 'não (o navegador pode apagar dados se faltar espaço)'}</strong>
        {usage ? ` · em uso: ${usage}` : ''}
      </div>
      {persisted === false ? (
        <button
          type="button"
          className="btn-ghost self-start"
          onClick={async () => {
            try {
              setPersisted(await navigator.storage.persist());
            } catch {
              setPersisted(false);
            }
          }}
        >
          Pedir proteção do armazenamento
        </button>
      ) : null}
      <div className="text-xs text-muted">Servidor: {API_URL}</div>
    </section>
  );
}
