import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Keypad } from '@/components/Keypad';
import { Modal } from '@/components/Modal';
import { Chip, MoneyField, PinField } from '@/components/fields';
import { QueryView, Toast } from '@/components/states';
import { useManagerApproval } from '@/components/useManagerApproval';
import { api } from '@/lib/api/client';
import type { CashSession, CashSessionSummary } from '@/lib/api/types';
import { hasAnyPerm, hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { commands } from '@/lib/commands/commands';
import type { LocalSale } from '@/lib/db/db';
import { useOpenSession, useOutboxCounts, useSessionMovements, useSessionSales } from '@/lib/db/hooks';
import { MONEY_KEYS, digitsToCents, pressDigitKey } from '@/lib/money/keypad';
import { formatBRL, formatSignedBRL } from '@/lib/money/money';
import { METHOD_LABEL } from '@/lib/money/payment';
import { formatDate, formatDateTime, formatTime } from '@/lib/util/dates';
import { OpenCashPanel } from './OpenCashPanel';
import { closeChecks, computeLocalSummary, type LocalCashSummary } from './summary';

type Step = 'home' | 'mov' | 'count';

export default function CaixaPage() {
  const user = useAuth((s) => s.user);
  const session = useOpenSession();
  const [closed, setClosed] = useState<{ session: CashSession; summary: LocalCashSummary } | null>(null);
  const [reopen, setReopen] = useState(false);

  const showHistory = hasAnyPerm(user, ['cash.open', 'reports.view']);

  if (session === undefined) return null;

  return (
    <>
      {session ? (
        <OpenSessionView session={session} onClosed={(c) => setClosed(c)} />
      ) : closed && !reopen ? (
        <ClosedView closed={closed} onReopen={() => setReopen(true)} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="h m-0 text-[32px]">Caixa</h1>
            <span className="rounded-full bg-line-faint px-3.5 py-1.5 text-sm font-bold text-body">Fechado</span>
          </div>
          <OpenCashPanel
            onOpened={() => {
              setClosed(null);
              setReopen(false);
            }}
          />
        </>
      )}
      {showHistory ? <SessionHistory /> : null}
    </>
  );
}

function OpenSessionView({ session, onClosed }: { session: CashSession; onClosed: (c: { session: CashSession; summary: LocalCashSummary }) => void }) {
  const user = useAuth((s) => s.user);
  const sales = useSessionSales(session.id);
  const moves = useSessionMovements(session.id);
  const summary = computeLocalSummary(session, sales, moves);
  const [step, setStep] = useState<Step>('home');
  const [movType, setMovType] = useState<'SANGRIA' | 'SUPRIMENTO'>('SANGRIA');
  const [toast, setToast] = useState<string | null>(null);
  const canMove = hasPerm(user, 'cash.movement');
  const canClose = hasPerm(user, 'cash.close');
  const openedToday = new Date(session.openedAt).toDateString() === new Date().toDateString();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="h m-0 text-[32px]">{session.registerName}</h1>
          <div className="mt-1 text-sm text-muted">
            Terminal {session.deviceCode} · {session.openedByName} · aberto {openedToday ? 'hoje' : `em ${formatDate(session.openedAt)}`} às{' '}
            {formatTime(session.openedAt)}
          </div>
        </div>
        <span className="rounded-full bg-ok-soft px-3.5 py-1.5 text-sm font-bold text-ok-ink">Aberto</span>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />

      {step === 'home' ? (
        <div className="flex flex-col gap-5">
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <BigAction
              color="#8E1F48"
              title="Sangria"
              text="Tirar dinheiro da gaveta"
              disabled={!canMove}
              onClick={() => {
                setMovType('SANGRIA');
                setStep('mov');
                setToast(null);
              }}
            />
            <BigAction
              color="#1F5FBF"
              title="Suprimento"
              text="Colocar troco na gaveta"
              disabled={!canMove}
              onClick={() => {
                setMovType('SUPRIMENTO');
                setStep('mov');
                setToast(null);
              }}
            />
            <BigAction
              color="#211A16"
              title="Fechar caixa"
              text="Contar a gaveta e conferir"
              disabled={!canClose}
              onClick={() => {
                setStep('count');
                setToast(null);
              }}
            />
          </section>
          <div className="flex flex-wrap items-start gap-5">
            <section className="card flex flex-[1_1_300px] flex-col gap-2.5">
              <h2 className="h m-0 text-lg">Vendas deste caixa</h2>
              <div className="num h text-4xl font-extrabold">{formatBRL(summary.salesTotalCents)}</div>
              <div className="text-sm text-muted">
                {summary.salesCount} {summary.salesCount === 1 ? 'venda' : 'vendas'} · {summary.discountsCount}{' '}
                {summary.discountsCount === 1 ? 'desconto' : 'descontos'} ({formatBRL(summary.discountsCents)})
                {summary.cancelledCount ? ` · ${summary.cancelledCount} cancelada(s)` : ''}
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {(['CASH', 'PIX', 'DEBIT', 'CREDIT'] as const).map((m) => (
                  <div key={m} className="rounded-xl bg-cream px-3 py-2.5">
                    <div className="text-xs text-muted">{METHOD_LABEL[m]}</div>
                    <div className="num font-bold">{formatBRL(summary.byMethod[m])}</div>
                  </div>
                ))}
              </div>
            </section>
            <section className="card flex flex-[1_1_380px] flex-col">
              <h2 className="h m-0 mb-2 text-lg">Movimentos da gaveta</h2>
              {summary.lines.map((l, i) => (
                <div key={i} className="flex items-center gap-3 border-b border-line-faint py-2.5 text-sm">
                  <span className="num w-11 text-muted">{l.at ? formatTime(l.at) : '—'}</span>
                  <span className="flex-1">{l.label}</span>
                  <span className={`num font-semibold ${l.cents < 0 ? 'text-bad-ink' : ''}`}>{formatSignedBRL(l.cents)}</span>
                </div>
              ))}
            </section>
          </div>
          <SalesList sales={sales} />
        </div>
      ) : null}

      {step === 'mov' ? (
        <MovementForm
          type={movType}
          drawerCents={summary.expectedCashCents}
          onCancel={() => setStep('home')}
          onDone={(msg) => {
            setToast(msg);
            setStep('home');
          }}
        />
      ) : null}

      {step === 'count' ? (
        <CloseForm
          session={session}
          summary={summary}
          onCancel={() => setStep('home')}
          onClosed={(s) => onClosed({ session: s, summary })}
        />
      ) : null}
    </>
  );
}

function BigAction({ color, title, text, onClick, disabled }: { color: string; title: string; text: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-[120px] flex-col justify-end gap-1.5 rounded-[18px] border-0 p-5 text-left text-white enabled:active:scale-[.98] disabled:opacity-50"
      style={{ background: color }}
      title={disabled ? 'Sem permissão' : undefined}
    >
      <b className="h text-2xl">{title}</b>
      <span className="text-sm opacity-90">{disabled ? 'Sem permissão' : text}</span>
    </button>
  );
}

const SANGRIA_REASONS = ['Excesso na gaveta', 'Pagar despesa', 'Depósito no banco'];
const SUPRIMENTO_REASONS = ['Falta de troco', 'Reforço de moedas'];

function MovementForm({
  type,
  drawerCents,
  onCancel,
  onDone,
}: {
  type: 'SANGRIA' | 'SUPRIMENTO';
  drawerCents: number;
  onCancel: () => void;
  onDone: (msg: string) => void;
}) {
  const user = useAuth((s) => s.user);
  const isS = type === 'SANGRIA';
  const [digits, setDigits] = useState('');
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approval = useManagerApproval('cash.approve');
  const v = digitsToCents(digits);
  const finalReason = reason === 'Outro' ? other.trim() : reason;
  const tooMuch = isS && v > drawerCents;
  const ok = v > 0 && !!finalReason && !tooMuch && (!isS || approval.pinReady) && !busy;
  const color = isS ? '#8E1F48' : '#1F5FBF';

  async function confirm() {
    if (!ok || !user) return;
    setBusy(true);
    setError(null);
    try {
      let approver = null;
      if (isS) {
        approver = await approval.verify();
        if (!approver) return;
      }
      await commands.cashMovement({ type, amountCents: v, reason: finalReason, approver, actor: { id: user.id, name: user.name } });
      onDone(`${isS ? 'Sangria' : 'Suprimento'} de ${formatBRL(v)} registrado.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível registrar');
    } finally {
      setBusy(false);
    }
  }

  const label = !v
    ? 'Digite o valor'
    : tooMuch
      ? 'Mais do que há na gaveta'
      : !finalReason
        ? 'Escolha o motivo'
        : isS && !approval.pinReady
          ? 'Falta o PIN do gerente'
          : `${isS ? 'Retirar' : 'Colocar'} ${formatBRL(v)}`;

  return (
    <section className="card flex max-w-[900px] flex-wrap gap-7">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5">
        <div className="flex items-center gap-2">
          <button type="button" className="xbtn text-2xl" onClick={onCancel} aria-label="Voltar">
            ‹
          </button>
          <span className="h text-2xl font-extrabold">{isS ? 'Sangria — tirar dinheiro' : 'Suprimento — colocar troco'}</span>
        </div>
        <MoneyField label="Valor" digits={digits} onDigits={setDigits} onEnter={() => void confirm()} autoFocus />
        <span className="text-[13px] font-semibold text-muted">Motivo</span>
        <div className="flex flex-wrap gap-1.5">
          {[...(isS ? SANGRIA_REASONS : SUPRIMENTO_REASONS), 'Outro'].map((r) => (
            <Chip key={r} on={reason === r} onClick={() => setReason(r)}>
              {r}
            </Chip>
          ))}
        </div>
        {reason === 'Outro' ? (
          <input className="in" aria-label="Outro motivo" placeholder="Escreva o motivo" maxLength={80} value={other} onChange={(e) => setOther(e.target.value)} />
        ) : null}
        {isS && !approval.selfApproves ? <PinField value={approval.pin} onChange={approval.setPin} error={approval.error} onEnter={() => void confirm()} /> : null}
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="button" className="btn-action" style={{ background: ok ? color : undefined }} disabled={!ok} onClick={() => void confirm()}>
          {approval.checking ? 'Conferindo PIN…' : label}
        </button>
      </div>
      <Keypad className="flex-[1_1_260px]" keys={MONEY_KEYS} keyClassName="key-sm" onKey={(k) => setDigits((d) => pressDigitKey(d, k))} />
    </section>
  );
}

function CloseForm({
  session,
  summary,
  onCancel,
  onClosed,
}: {
  session: CashSession;
  summary: LocalCashSummary;
  onCancel: () => void;
  onClosed: (s: CashSession) => void;
}) {
  const user = useAuth((s) => s.user);
  const [digits, setDigits] = useState('');
  const [checks, setChecks] = useState({ pix: false, debit: false, credit: false });
  const [just, setJust] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approval = useManagerApproval('cash.approve');
  const counted = digitsToCents(digits);
  const typed = digits !== '';
  const expected = summary.expectedCashCents;
  const diff = counted - expected;
  const needJust = typed && diff !== 0;
  const allChecked = checks.pix && checks.debit && checks.credit;
  const ok = typed && allChecked && (!needJust || (just.trim().length > 3 && approval.pinReady)) && !busy;

  async function close() {
    if (!ok || !user) return;
    setBusy(true);
    setError(null);
    try {
      let approver = null;
      if (needJust) {
        approver = await approval.verify();
        if (!approver) return;
      }
      const s = await commands.closeCash({
        countedCashCents: counted,
        expectedCashCents: expected,
        checks: closeChecks(summary.byMethod),
        justification: needJust ? just : undefined,
        approver,
        actor: { id: user.id, name: user.name },
      });
      onClosed(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível fechar o caixa');
    } finally {
      setBusy(false);
    }
  }

  const label = !typed
    ? 'Digite o dinheiro contado'
    : !allChecked
      ? 'Confira PIX e cartões'
      : needJust && just.trim().length <= 3
        ? 'Explique a diferença'
        : needJust && !approval.pinReady
          ? 'Falta o PIN do gerente'
          : 'Fechar caixa';

  const checkRows = [
    ['pix', 'PIX', 'Confira o extrato do dia no app do banco', summary.byMethod.PIX],
    ['debit', 'Débito', 'Compare com o relatório da maquininha', summary.byMethod.DEBIT],
    ['credit', 'Crédito', 'Compare com o relatório da maquininha', summary.byMethod.CREDIT],
  ] as const;

  return (
    <div className="flex flex-wrap items-start gap-5">
      <section className="card flex flex-[1_1_380px] flex-col gap-3.5">
        <div className="flex items-center gap-2">
          <button type="button" className="xbtn text-2xl" onClick={onCancel} aria-label="Voltar">
            ‹
          </button>
          <span className="h text-2xl font-extrabold">1. Conte a gaveta</span>
        </div>
        <span className="text-sm leading-normal text-body">
          Conte todas as notas e moedas e digite o total. O valor esperado só aparece depois — assim a contagem é honesta.
        </span>
        <MoneyField label={<span className="sr-only-label">Dinheiro contado</span>} digits={digits} onDigits={setDigits} autoFocus />
        <Keypad keys={MONEY_KEYS} keyClassName="key-sm" onKey={(k) => setDigits((d) => pressDigitKey(d, k))} />
        {typed ? (
          <div aria-live="polite" className={`flex flex-col gap-1 rounded-[14px] px-4 py-3.5 ${diff === 0 ? 'bg-ok-soft text-ok-ink' : 'bg-bad-soft text-bad-ink'}`}>
            <div className="flex justify-between text-sm">
              <span>Esperado</span>
              <span className="num">{formatBRL(expected)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span>Contado</span>
              <span className="num">{formatBRL(counted)}</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-bold">{diff === 0 ? 'Bateu certinho' : diff < 0 ? 'Faltando' : 'Sobrando'}</span>
              <span className="num h text-[30px] font-extrabold">{formatBRL(Math.abs(diff))}</span>
            </div>
          </div>
        ) : null}
      </section>

      <section className="card flex flex-[1_1_340px] flex-col gap-3">
        <span className="h text-2xl font-extrabold">2. Confira o resto</span>
        {checkRows.map(([key, label, hint, value]) => {
          const on = checks[key];
          return (
            <div key={key} className="flex items-center gap-3 rounded-[14px] border border-line px-3.5 py-3">
              <div className="flex-1">
                <div className="font-bold">{label}</div>
                <div className="text-[13px] text-muted">{hint}</div>
              </div>
              <span className="num font-bold">{formatBRL(value)}</span>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setChecks((c) => ({ ...c, [key]: !on }))}
                className={`h-11 min-w-[100px] rounded-[10px] font-bold ${on ? 'border-0 bg-ok text-white' : 'border border-line-strong bg-white text-ink'}`}
              >
                {on ? '✓ Bateu' : 'Conferir'}
              </button>
            </div>
          );
        })}
        {needJust ? (
          <div className="flex flex-col gap-2 rounded-[14px] bg-warn-soft p-3.5">
            <label htmlFor="close-just" className="font-bold text-warn-ink">
              Por que a diferença?
            </label>
            <textarea
              id="close-just"
              rows={2}
              value={just}
              onChange={(e) => setJust(e.target.value)}
              placeholder="Ex.: troco dado a mais"
              maxLength={300}
              className="resize-y rounded-[10px] border border-warn-line p-2.5"
            />
            {!approval.selfApproves ? <PinField value={approval.pin} onChange={approval.setPin} error={approval.error} /> : null}
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="button" className="btn-action bg-ink" disabled={!ok} onClick={() => void close()}>
          {approval.checking ? 'Conferindo PIN…' : label}
        </button>
        <span className="text-xs text-muted">Caixa: {session.registerName} · o fechamento é salvo no aparelho e enviado ao servidor.</span>
      </section>
    </div>
  );
}

function ClosedView({ closed, onReopen }: { closed: { session: CashSession; summary: LocalCashSummary }; onReopen: () => void }) {
  const user = useAuth((s) => s.user);
  const counts = useOutboxCounts();
  const s = closed.session;
  const diff = s.differenceCents ?? 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h m-0 text-[32px]">{s.registerName}</h1>
        <span className="rounded-full bg-line-faint px-3.5 py-1.5 text-sm font-bold text-body">Fechado</span>
      </div>
      <section className="card flex max-w-[640px] flex-col items-start gap-3.5">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-ok-soft">
          <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M8 17l5 5 11-12" fill="none" stroke="#1E7A4C" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="h text-[28px] font-extrabold">{s.registerName} fechado</span>
        <span className="num text-[15px] leading-relaxed text-body">
          Vendas {formatBRL(closed.summary.salesTotalCents)} · dinheiro contado {formatBRL(s.countedCashCents ?? 0)}
          {diff ? ` (${diff < 0 ? 'faltaram' : 'sobraram'} ${formatBRL(Math.abs(diff))})` : ' · sem diferença'}. O fechamento foi salvo e
          entra no relatório do dia.
          {counts.pending ? ' Ele será enviado ao servidor assim que houver conexão.' : ''}
        </span>
        <div className="flex flex-wrap gap-2.5">
          {hasPerm(user, 'reports.view') ? (
            <Link to="/relatorio" className="flex h-[52px] items-center rounded-xl bg-ink px-5 font-bold text-white no-underline hover:text-white">
              Ver relatório do dia
            </Link>
          ) : null}
          <button type="button" className="btn-ghost h-[52px] px-5" onClick={onReopen}>
            Abrir novo caixa
          </button>
        </div>
      </section>
    </>
  );
}

function SalesList({ sales }: { sales: LocalSale[] }) {
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState<LocalSale | null>(null);
  const user = useAuth((s) => s.user);
  const canCancel = hasAnyPerm(user, ['sale.cancel', 'sale.create']);
  const list = [...sales].reverse();
  return (
    <section className="card flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[44px] items-center justify-between border-0 bg-transparent p-0 text-left text-base font-bold text-ink"
      >
        <span>Vendas deste caixa · {sales.length}</span>
        <span aria-hidden="true">{open ? '▲' : '▼'}</span>
      </button>
      {open ? (
        list.length ? (
          <ul className="m-0 flex list-none flex-col p-0">
            {list.map((s) => (
              <li key={s.saleId} className="flex flex-wrap items-center gap-3 border-b border-line-faint py-2.5 text-sm">
                <span className="num w-11 text-muted">{formatTime(s.createdAt)}</span>
                <span className="min-w-0 flex-1">
                  <strong>{s.localNumber}</strong> · {s.userName}
                  <span className="block truncate text-muted">
                    {s.payments.map((p) => METHOD_LABEL[p.method]).join(' + ')} · {s.items.map((i) => i.description).join(', ')}
                  </span>
                </span>
                <span className={`num font-bold ${s.status === 'CANCELLED' ? 'text-muted line-through' : ''}`}>{formatBRL(s.totalCents)}</span>
                {s.status === 'CANCELLED' ? (
                  <span className="rounded-full bg-bad-soft px-2.5 py-0.5 text-xs font-bold text-bad-ink">Cancelada</span>
                ) : canCancel ? (
                  <button type="button" className="btn-ghost h-11 text-sm" onClick={() => setCancelling(s)}>
                    Cancelar venda
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Nenhuma venda neste caixa ainda.</p>
        )
      ) : null}
      {cancelling ? <CancelSaleDialog sale={cancelling} onClose={() => setCancelling(null)} /> : null}
    </section>
  );
}

const CANCEL_REASONS = ['Item errado', 'Cliente desistiu', 'Pagamento duplicado'];

function CancelSaleDialog({ sale, onClose }: { sale: LocalSale; onClose: () => void }) {
  const user = useAuth((s) => s.user);
  const approval = useManagerApproval('sale.cancel');
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finalReason = reason === 'Outro' ? other.trim() : reason;
  const cash = sale.payments.filter((p) => p.method === 'CASH').reduce((t, p) => t + p.amountCents, 0);
  const ok = !!finalReason && approval.pinReady && !busy;

  async function confirm() {
    if (!ok || !user) return;
    setBusy(true);
    setError(null);
    try {
      const approver = await approval.verify();
      if (!approver) return;
      await commands.cancelSale({ saleId: sale.saleId, reason: finalReason, approver, actor: { id: user.id, name: user.name } });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível cancelar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Cancelar venda ${sale.localNumber}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-sm text-body">
          {formatBRL(sale.totalCents)} · {sale.items.map((i) => i.description).join(', ')}
          {cash ? ` · devolva ${formatBRL(cash)} em dinheiro ao cliente` : ''}
        </p>
        <span className="text-[13px] font-semibold text-muted">Motivo</span>
        <div className="flex flex-wrap gap-1.5">
          {[...CANCEL_REASONS, 'Outro'].map((r) => (
            <Chip key={r} on={reason === r} onClick={() => setReason(r)}>
              {r}
            </Chip>
          ))}
        </div>
        {reason === 'Outro' ? (
          <input className="in" aria-label="Outro motivo" placeholder="Escreva o motivo" maxLength={120} value={other} onChange={(e) => setOther(e.target.value)} />
        ) : null}
        {!approval.selfApproves ? <PinField value={approval.pin} onChange={approval.setPin} error={approval.error} onEnter={() => void confirm()} /> : null}
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="button" className="btn-action" style={{ background: ok ? '#8E1F48' : undefined }} disabled={!ok} onClick={() => void confirm()}>
          {!finalReason ? 'Escolha o motivo' : !approval.pinReady ? 'Falta o PIN do gerente' : approval.checking ? 'Conferindo PIN…' : 'Cancelar a venda'}
        </button>
      </div>
    </Modal>
  );
}

function SessionHistory() {
  const [selected, setSelected] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['cash-sessions', 'CLOSED'],
    queryFn: () => api.get<CashSession[]>('/cash/sessions?status=CLOSED&limit=20'),
  });
  return (
    <section className="card flex flex-col gap-2">
      <h2 className="h m-0 text-lg">Histórico de caixas</h2>
      <QueryView query={q} offlineText="O histórico de caixas fica no servidor. Ele aparece quando a internet voltar.">
        {(sessions) =>
          sessions.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-[.04em] text-muted">
                    <th className="px-2 py-2.5 font-semibold">Caixa</th>
                    <th className="px-2 py-2.5 font-semibold">Aberto</th>
                    <th className="px-2 py-2.5 font-semibold">Fechado</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Contado</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Diferença</th>
                    <th className="px-2 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-t border-line-faint">
                      <td className="px-2 py-2.5">
                        {s.registerName} · {s.deviceCode}
                        <span className="block text-xs text-muted">{s.openedByName}</span>
                      </td>
                      <td className="num px-2 py-2.5">{formatDateTime(s.openedAt)}</td>
                      <td className="num px-2 py-2.5">{formatDateTime(s.closedAt)}</td>
                      <td className="num px-2 py-2.5 text-right">{s.countedCashCents != null ? formatBRL(s.countedCashCents) : '—'}</td>
                      <td className={`num px-2 py-2.5 text-right font-semibold ${s.differenceCents ? 'text-bad-ink' : 'text-ok-ink'}`}>
                        {s.differenceCents != null ? formatBRL(s.differenceCents) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button type="button" className="btn-ghost h-11 text-sm" onClick={() => setSelected(s.id)}>
                          Ver resumo
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-muted">Nenhum caixa fechado ainda.</p>
          )
        }
      </QueryView>
      {selected ? <SessionSummaryDialog id={selected} onClose={() => setSelected(null)} /> : null}
    </section>
  );
}

const MOVE_LABEL: Record<string, string> = {
  OPENING: 'Abertura',
  SALE: 'Venda',
  SANGRIA: 'Sangria',
  SUPRIMENTO: 'Suprimento',
  REFUND: 'Estorno',
  PAYABLE_PAYMENT: 'Pagamento de conta',
};

/** Movimentos que tiram dinheiro da gaveta. */
const OUT_TYPES = new Set(['SANGRIA', 'REFUND', 'PAYABLE_PAYMENT']);

function SessionSummaryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['cash-summary', id],
    queryFn: () => api.get<CashSessionSummary>(`/cash/sessions/${id}/summary`),
  });
  return (
    <Modal title="Resumo do caixa" onClose={onClose} wide>
      <QueryView query={q}>
        {(s) => (
          <div className="flex flex-col gap-3">
            <div className="text-sm text-muted">
              {s.session.registerName} · {s.session.deviceCode} · {s.session.openedByName} · {formatDateTime(s.session.openedAt)} →{' '}
              {formatDateTime(s.session.closedAt)}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['CASH', 'PIX', 'DEBIT', 'CREDIT'] as const).map((m) => (
                <div key={m} className="rounded-xl bg-cream px-3 py-2.5">
                  <div className="text-xs text-muted">{METHOD_LABEL[m]}</div>
                  <div className="num font-bold">{formatBRL(s.salesByMethod[m] ?? 0)}</div>
                </div>
              ))}
            </div>
            <div className="text-sm">
              {s.salesCount} vendas · {s.discountsCount} descontos ({formatBRL(s.discountsCents)})
              {s.expectedCashCents != null ? ` · esperado na gaveta ${formatBRL(s.expectedCashCents)}` : ''}
              {s.session.countedCashCents != null ? ` · contado ${formatBRL(s.session.countedCashCents)}` : ''}
            </div>
            {s.session.justification ? <div className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn-ink">Justificativa: {s.session.justification}</div> : null}
            <div>
              {s.movements.map((m) => (
                <div key={m.id} className="flex gap-3 border-b border-line-faint py-2 text-sm">
                  <span className="num w-11 text-muted">{formatTime(m.createdAt)}</span>
                  <span className="flex-1">
                    {MOVE_LABEL[m.type] ?? m.type}
                    {m.reason ? ` · ${m.type === 'PAYABLE_PAYMENT' ? m.reason.replace(/^Pagamento de conta:\s*/, '') : m.reason}` : ''}
                    {m.userName ? ` (${m.userName})` : ''}
                  </span>
                  <span className={`num font-semibold ${OUT_TYPES.has(m.type) ? 'text-bad-ink' : ''}`}>
                    {formatBRL(OUT_TYPES.has(m.type) ? -Math.abs(m.amountCents) : m.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </QueryView>
    </Modal>
  );
}
