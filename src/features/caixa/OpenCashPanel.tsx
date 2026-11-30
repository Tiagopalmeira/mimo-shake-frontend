import { useState } from 'react';
import { Keypad } from '@/components/Keypad';
import { MoneyField } from '@/components/fields';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { commands } from '@/lib/commands/commands';
import { useDeviceMeta } from '@/lib/db/hooks';
import { MONEY_KEYS, digitsToCents, pressDigitKey } from '@/lib/money/keypad';
import { formatBRL } from '@/lib/money/money';

/** Abertura de caixa: o operador digita o troco inicial que está na gaveta. */
export function OpenCashPanel({ onOpened }: { onOpened?: () => void }) {
  const user = useAuth((s) => s.user);
  const device = useDeviceMeta();
  const [name, setName] = useState<string | null>(null);
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const registerName = name ?? device.deviceName ?? 'Caixa 01';
  const cents = digitsToCents(digits);

  if (!hasPerm(user, 'cash.open')) {
    return (
      <section className="card mx-auto flex max-w-lg flex-col gap-2">
        <h2 className="h m-0 text-2xl font-extrabold">Caixa fechado</h2>
        <p className="m-0 text-body">Não há caixa aberto neste aparelho. Peça a um responsável para abrir o caixa.</p>
      </section>
    );
  }

  async function open() {
    if (!user || busy) return;
    setBusy(true);
    setError(null);
    try {
      await commands.openCash({ registerName, openingCents: cents, actor: { id: user.id, name: user.name } });
      onOpened?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível abrir o caixa');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mx-auto flex w-full max-w-[900px] flex-wrap gap-7" aria-label="Abrir caixa">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5">
        <h2 className="h m-0 text-[26px] font-extrabold">Abrir o caixa</h2>
        <p className="m-0 text-sm leading-relaxed text-body">
          Conte o troco que está na gaveta e digite o valor. Ele vira o saldo inicial do caixa.
        </p>
        <label className="flex flex-col gap-1">
          <span className="lbl">Nome do caixa</span>
          <input className="in" value={registerName} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
        <MoneyField label="Troco inicial na gaveta" digits={digits} onDigits={setDigits} onEnter={open} inputMode="none" autoFocus />
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3.5 py-3 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="button" className="btn-action bg-ink" disabled={busy || !registerName.trim()} onClick={open}>
          {digits ? `Abrir caixa com ${formatBRL(cents)}` : 'Abrir caixa sem troco (R$ 0,00)'}
        </button>
      </div>
      <Keypad className="flex-[1_1_260px]" keys={MONEY_KEYS} keyClassName="key-sm" onKey={(k) => setDigits((d) => pressDigitKey(d, k))} />
    </section>
  );
}
