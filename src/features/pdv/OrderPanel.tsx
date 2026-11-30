import { useEffect, useState } from 'react';
import { Keypad } from '@/components/Keypad';
import { BackIcon, CloseIcon } from '@/components/Modal';
import { MoneyField, PinField } from '@/components/fields';
import { useManagerApproval } from '@/components/useManagerApproval';
import type { PaymentMethod } from '@/lib/api/types';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { commands } from '@/lib/commands/commands';
import { useOutboxEntry, useSettings } from '@/lib/db/hooks';
import { computeDiscount, discountNeedsApproval, MAX_PERCENT_DIGITS, type DiscountType } from '@/lib/money/discount';
import { INTEGER_KEYS, MONEY_KEYS, digitsFromInput, digitsToCents, pressDigitKey } from '@/lib/money/keypad';
import { formatBRL, formatKg, formatNumber, formatPct } from '@/lib/money/money';
import { METHOD_LABEL, evaluatePayment, remainingCents, totalChange } from '@/lib/money/payment';
import { newId } from '@/lib/util/id';
import { cartTotals, lineTotal, toSaleItems } from './cartMath';
import { useCart } from './cartStore';

export const METHOD_COLOR: Record<PaymentMethod, string> = {
  CASH: '#1E7A4C',
  PIX: '#0F6E78',
  DEBIT: '#1F5FBF',
  CREDIT: '#5B3FA8',
};
const METHODS: PaymentMethod[] = ['CASH', 'PIX', 'DEBIT', 'CREDIT'];
const METHOD_SUB: Record<PaymentMethod, string> = {
  CASH: 'digite o recebido',
  PIX: 'confirme no app do banco',
  DEBIT: 'na maquininha',
  CREDIT: 'na maquininha',
};
const DISCOUNT_REASONS = ['Cliente frequente', 'Cortesia', 'Produto com problema', 'Funcionário'];

export function OrderPanel({ saleNo }: { saleNo: string }) {
  const step = useCart((s) => s.step);
  return (
    <aside aria-label="Pedido" className="flex min-h-[520px] max-w-full flex-[1_1_400px] flex-col border-l border-line bg-white lg:min-h-0">
      {step === 'cart' ? <CartView saleNo={saleNo} /> : null}
      {step === 'pay' ? <PayView saleNo={saleNo} /> : null}
      {step === 'disc' ? <DiscountView /> : null}
      {step === 'done' ? <DoneView /> : null}
    </aside>
  );
}

function useTotals() {
  const items = useCart((s) => s.items);
  const discount = useCart((s) => s.discount);
  const settings = useSettings();
  return cartTotals(items, discount, settings.discountApprovalPercent);
}

function CartView({ saleNo }: { saleNo: string }) {
  const { items, discount, payments, setQty, remove, clear, setStep } = useCart();
  const user = useAuth((s) => s.user);
  const totals = useTotals();
  const locked = payments.length > 0;
  const canDiscount = hasPerm(user, 'sale.discount');
  const discBlocked = totals.discountInvalid || totals.discountNeedsApproval;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-line-soft px-5 py-3.5">
        <span className="h text-xl font-extrabold">Pedido {saleNo}</span>
        <button
          type="button"
          onClick={clear}
          disabled={!items.length && !payments.length}
          className="min-h-[44px] border-0 bg-transparent px-2 text-sm font-semibold text-muted disabled:opacity-40"
        >
          Limpar
        </button>
      </div>
      <div className="min-h-[120px] flex-1 overflow-auto px-5 py-1">
        {!items.length ? (
          <p className="my-12 text-center text-[15px] leading-normal text-muted">
            Toque em um produto
            <br />
            para começar
          </p>
        ) : null}
        {items.map((i) => (
          <div key={i.itemId} className="flex items-center gap-2 border-b border-line-faint py-3">
            <div className="min-w-0 flex-1">
              <div className="text-base font-bold">{i.description}</div>
              <div className="num mt-0.5 text-[13px] text-muted">
                {i.saleType === 'WEIGHT'
                  ? `${formatKg(i.quantity)} kg × ${formatBRL(i.unitPriceCents)}`
                  : `${i.quantity > 1 ? `${i.quantity} × ` : ''}${formatBRL(i.unitPriceCents)}`}
              </div>
            </div>
            {i.saleType === 'UNIT' ? (
              <div className="flex items-center rounded-[10px] border border-line">
                <button type="button" disabled={locked} onClick={() => setQty(i.itemId, i.quantity - 1)} aria-label={`Menos um ${i.description}`} className="h-11 w-10 border-0 bg-transparent text-xl disabled:opacity-40">
                  −
                </button>
                <span className="num min-w-[22px] text-center font-bold" aria-label="Quantidade">
                  {i.quantity}
                </span>
                <button type="button" disabled={locked} onClick={() => setQty(i.itemId, i.quantity + 1)} aria-label={`Mais um ${i.description}`} className="h-11 w-10 border-0 bg-transparent text-xl disabled:opacity-40">
                  +
                </button>
              </div>
            ) : null}
            <span className="num w-[84px] text-right text-base font-bold">{formatBRL(lineTotal(i))}</span>
            <button type="button" className="xbtn disabled:opacity-40" disabled={locked} onClick={() => remove(i.itemId)} aria-label={`Remover ${i.description}`}>
              <CloseIcon size={16} />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 border-t border-line-soft px-5 pb-5 pt-4">
        <div className="flex items-center justify-between text-[15px] text-body">
          <span>Subtotal</span>
          <span className="num">{formatBRL(totals.subtotalCents)}</span>
        </div>
        <div className="flex items-center justify-between text-[15px]">
          <button
            type="button"
            onClick={() => items.length && setStep('disc')}
            disabled={!canDiscount || !items.length || locked}
            className="flex min-h-[44px] items-center gap-1.5 border-0 bg-transparent px-0 font-bold text-berry disabled:text-muted disabled:opacity-60"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 13L13 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="4.5" cy="4.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="11.5" cy="11.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            {discount
              ? `Desconto${discount.type === 'PERCENT' ? ` ${formatNumber(discount.value, 2)}%` : ''} · ${discount.reason}`
              : canDiscount
                ? 'Dar desconto'
                : 'Desconto (sem permissão)'}
          </button>
          <span className={`num ${totals.discountCents ? 'font-bold text-berry-dark' : 'text-muted'}`}>
            {totals.discountCents ? `− ${formatBRL(totals.discountCents)}` : 'R$ 0,00'}
          </span>
        </div>
        {discBlocked ? (
          <div role="alert" className="rounded-xl bg-warn-soft px-3 py-2 text-sm font-semibold text-warn-ink">
            {totals.discountInvalid ? 'O desconto ficou maior que o pedido. Ajuste o desconto.' : 'O desconto passou do limite: falta o PIN do gerente.'}
          </div>
        ) : null}
        <div className="flex items-baseline justify-between">
          <span className="text-base text-muted">Total</span>
          <span className="num h text-[48px] font-extrabold leading-none">{formatBRL(totals.totalCents)}</span>
        </div>
        {items.length && totals.totalCents === 0 && !discBlocked ? (
          <FinishZeroButton />
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {METHODS.map((m) => {
              const enabled = items.length > 0 && !discBlocked;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={!enabled}
                  onClick={() => {
                    useCart.setState({ step: 'pay' });
                    preferredMethod.current = m;
                  }}
                  className="flex h-[76px] flex-col items-center justify-center gap-0.5 rounded-2xl border-0 text-lg font-bold text-white enabled:active:scale-[.97]"
                  style={{ background: enabled ? METHOD_COLOR[m] : '#B9AFA8' }}
                >
                  {METHOD_LABEL[m]}
                  <small className="text-xs font-medium opacity-90">{METHOD_SUB[m]}</small>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Forma de pagamento escolhida no carrinho (abre o painel de pagamento já nela). */
const preferredMethod: { current: PaymentMethod } = { current: 'CASH' };

function useFinishSale() {
  const user = useAuth((s) => s.user);
  const settings = useSettings();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function finish(extraPayment?: { method: PaymentMethod; amountCents: number; receivedCents?: number; changeCents?: number }) {
    if (!user || busy) return false;
    const st = useCart.getState();
    const totals = cartTotals(st.items, st.discount, settings.discountApprovalPercent);
    const payments = [...st.payments];
    if (extraPayment) payments.push({ paymentId: newId(), ...extraPayment });
    setBusy(true);
    setError(null);
    try {
      const sale = await commands.createSale({
        items: toSaleItems(st.items),
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        totalCents: totals.totalCents,
        discount:
          st.discount && totals.discountCents > 0
            ? {
                type: st.discount.type,
                value: st.discount.value,
                reason: st.discount.reason,
                ...(st.discount.approverId ? { approverId: st.discount.approverId } : {}),
              }
            : null,
        discountApproverName: st.discount?.approverName ?? null,
        payments: payments.map((p) => ({
          paymentId: p.paymentId,
          method: p.method,
          amountCents: p.amountCents,
          ...(p.method === 'CASH' ? { receivedCents: p.receivedCents ?? p.amountCents, changeCents: p.changeCents ?? 0 } : {}),
        })),
        actor: { id: user.id, name: user.name },
      });
      st.finish({
        saleId: sale.saleId,
        localNumber: sale.localNumber,
        totalCents: sale.totalCents,
        changeCents: totalChange(sale.payments),
        payments: sale.payments,
        opId: sale.opId,
      });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível concluir a venda');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { finish, error, busy };
}

function FinishZeroButton() {
  const { finish, error, busy } = useFinishSale();
  return (
    <div className="flex flex-col gap-2">
      {error ? <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">{error}</div> : null}
      <button type="button" className="btn-action bg-ink" disabled={busy} onClick={() => void finish()}>
        Concluir venda sem cobrança
      </button>
    </div>
  );
}

function PayView({ saleNo }: { saleNo: string }) {
  const { payments, addPayment, removePayment, setStep } = useCart();
  const totals = useTotals();
  const [method, setMethod] = useState<PaymentMethod>(preferredMethod.current);
  const [digits, setDigits] = useState('');
  const { finish, error, busy } = useFinishSale();
  const rem = remainingCents(totals.totalCents, payments);
  const v = digitsToCents(digits);
  const ev = evaluatePayment(method, v, rem);
  const color = METHOD_COLOR[method];

  useEffect(() => {
    // pagamentos já cobrem o total (ex.: voltou do carrinho) → conclui
    if (rem === 0 && payments.length && !busy) void finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirm() {
    if (!ev.ok || busy) return;
    const p = { method, amountCents: ev.amountCents, receivedCents: ev.receivedCents, changeCents: ev.changeCents };
    if (ev.amountCents >= rem) {
      await finish(p);
    } else {
      addPayment(p);
      setDigits('');
    }
  }

  const question =
    method === 'CASH'
      ? 'Quanto o cliente entregou em dinheiro?'
      : method === 'PIX'
        ? 'Valor que caiu no PIX (confira no app do banco)'
        : 'Valor aprovado na maquininha';
  const info =
    ev.kind === 'empty'
      ? `Falta ${formatBRL(rem)}`
      : ev.kind === 'exact'
        ? 'Valor exato · sem troco'
        : ev.kind === 'change'
          ? `Troco ${formatBRL(ev.changeCents ?? 0)}`
          : ev.kind === 'over'
            ? `Valor maior que o que falta (${formatBRL(rem)}) — confira`
            : `Pagamento parcial · depois falta ${formatBRL(rem - v)} em outra forma`;
  const infoCls =
    ev.kind === 'change'
      ? 'text-[26px] font-extrabold bg-ok-soft text-ok-ink'
      : ev.kind === 'over'
        ? 'text-[15px] font-semibold bg-bad-soft text-bad-ink'
        : 'text-[15px] font-semibold bg-cream text-body';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-5 pb-5 pt-4">
      <div className="flex items-center gap-2">
        <button type="button" className="xbtn" aria-label="Voltar ao pedido" onClick={() => setStep('cart')}>
          <BackIcon />
        </button>
        <span className="h text-xl font-extrabold">Pagamento · {saleNo}</span>
      </div>
      <div className="flex flex-col gap-1.5 rounded-2xl bg-cream p-4">
        <div className="flex justify-between text-[15px] text-body">
          <span>Total</span>
          <span className="num">{formatBRL(totals.totalCents)}</span>
        </div>
        {payments.map((p) => (
          <div key={p.paymentId} className="flex items-center justify-between gap-2 text-[15px] text-ok-ink">
            <span>✓ {METHOD_LABEL[p.method]}</span>
            <span className="flex items-center gap-1">
              <span className="num">− {formatBRL(p.amountCents)}</span>
              <button type="button" className="xbtn h-9 w-9" aria-label={`Desfazer pagamento ${METHOD_LABEL[p.method]} ${formatBRL(p.amountCents)}`} onClick={() => removePayment(p.paymentId)}>
                <CloseIcon size={14} />
              </button>
            </span>
          </div>
        ))}
        <div className="mt-1 flex items-baseline justify-between">
          <span className="font-bold">Falta</span>
          <span className="num h text-[40px] font-extrabold leading-none">{formatBRL(rem)}</span>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Forma de pagamento">
        {METHODS.map((m) => {
          const on = m === method;
          return (
            <button
              key={m}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setMethod(m);
                setDigits('');
              }}
              className={`h-11 rounded-[10px] text-sm font-bold ${on ? 'border-0 text-white' : 'border border-line-strong bg-white text-ink'}`}
              style={on ? { background: METHOD_COLOR[m] } : undefined}
            >
              {METHOD_LABEL[m]}
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-2.5">
        <MoneyField label={question} digits={digits} onDigits={setDigits} onEnter={() => void confirm()} inputMode="none" autoFocus />
        <div aria-live="polite" className={`rounded-xl px-3.5 py-3 ${infoCls}`}>
          {info}
        </div>
        <Keypad keys={MONEY_KEYS} keyClassName="key-sm" onKey={(k) => setDigits((d) => pressDigitKey(d, k))} />
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={!ev.ok || busy}
          className="mt-1 flex h-[76px] flex-col items-center justify-center rounded-2xl border-0 text-lg font-bold text-white enabled:active:scale-[.97]"
          style={{ background: ev.ok && !busy ? color : '#B9AFA8' }}
        >
          {!v ? 'Digite o valor recebido' : ev.kind === 'over' ? 'Valor acima do que falta' : `Confirmar ${formatBRL(ev.amountCents)} em ${METHOD_LABEL[method]}`}
        </button>
      </div>
    </div>
  );
}

function DiscountView() {
  const { items, discount, setDiscount, setStep } = useCart();
  const settings = useSettings();
  const totals = useTotals();
  const sub = totals.subtotalCents;
  const [type, setType] = useState<DiscountType>(discount?.type ?? 'PERCENT');
  const [digits, setDigits] = useState(discount ? String(discount.value) : '');
  const initialReason = discount?.reason ?? '';
  const [reason, setReason] = useState(DISCOUNT_REASONS.includes(initialReason) || !initialReason ? initialReason : 'Outro');
  const [otherReason, setOtherReason] = useState(DISCOUNT_REASONS.includes(initialReason) ? '' : initialReason);
  const approval = useManagerApproval('sale.discount.approve');
  const n = digitsToCents(digits);
  const d = computeDiscount(sub, n ? { type, value: n } : null);
  const needPin = !d.invalid && discountNeedsApproval(d.discountCents, sub, settings.discountApprovalPercent);
  const finalReason = reason === 'Outro' ? otherReason.trim() : reason;
  const canApply = n > 0 && !d.invalid && !!finalReason && (!needPin || approval.pinReady) && !approval.checking;
  const maxDigits = type === 'PERCENT' ? MAX_PERCENT_DIGITS : 7;

  useEffect(() => {
    if (!items.length) setStep('cart');
  }, [items.length, setStep]);

  async function apply() {
    if (!canApply) return;
    let approver: { userId: string; name: string } | null = null;
    if (needPin) {
      approver = await approval.verify();
      if (!approver) return;
    }
    setDiscount({
      type,
      value: n,
      reason: finalReason,
      ...(approver ? { approverId: approver.userId, approverName: approver.name, approvedPct: d.pct } : {}),
    });
  }

  const label = !n
    ? 'Digite o desconto'
    : d.invalid
      ? 'Valor inválido'
      : !finalReason
        ? 'Escolha o motivo'
        : needPin && !approval.pinReady
          ? 'Falta o PIN do gerente'
          : `Aplicar − ${formatBRL(d.discountCents)}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto px-5 pb-5 pt-4">
      <div className="flex items-center gap-2">
        <button type="button" className="xbtn" aria-label="Voltar ao pedido" onClick={() => setStep('cart')}>
          <BackIcon />
        </button>
        <span className="h text-xl font-extrabold">Desconto no pedido</span>
      </div>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de desconto">
        {(
          [
            ['PERCENT', 'Porcentagem (%)'],
            ['AMOUNT', 'Valor (R$)'],
          ] as const
        ).map(([t, l]) => (
          <button
            key={t}
            type="button"
            aria-pressed={type === t}
            onClick={() => {
              setType(t);
              setDigits('');
            }}
            className={`h-12 rounded-xl font-bold ${type === t ? 'border-0 bg-ink text-white' : 'border border-line-strong bg-white text-ink'}`}
          >
            {l}
          </button>
        ))}
      </div>
      {type === 'PERCENT' ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="disc-pct" className="font-bold">
            Quantos % de desconto?
          </label>
          <input
            id="disc-pct"
            className="num h h-[68px] w-full rounded-[14px] border-2 border-ink px-4 text-right text-[36px] font-extrabold text-ink"
            value={n ? `${n} %` : ''}
            placeholder="0 %"
            inputMode="none"
            autoComplete="off"
            autoFocus
            onChange={(e) => {
              // apagar o "%" com Backspace remove o último dígito
              const raw = e.target.value.endsWith(' ') ? e.target.value.replace(/\d\s*$/, '') : e.target.value;
              setDigits(digitsFromInput(raw, MAX_PERCENT_DIGITS));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && e.currentTarget.selectionStart === e.currentTarget.value.length) {
                e.preventDefault();
                setDigits((x) => x.slice(0, -1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void apply();
              }
            }}
          />
        </div>
      ) : (
        <MoneyField
          label="Quantos reais de desconto?"
          digits={digits}
          onDigits={setDigits}
          onEnter={() => void apply()}
          inputMode="none"
          inputClassName="num h h-[68px] w-full rounded-[14px] border-2 border-ink px-4 text-right text-[36px] font-extrabold text-ink"
          autoFocus
        />
      )}
      <div
        aria-live="polite"
        className={`rounded-xl px-3.5 py-3 text-[15px] font-semibold ${
          d.invalid ? 'bg-bad-soft text-bad-ink' : n ? 'bg-berry-soft text-berry-ink' : 'bg-cream text-body'
        }`}
      >
        {!n
          ? `Subtotal ${formatBRL(sub)}`
          : d.invalid
            ? 'Desconto maior que o pedido'
            : `− ${formatBRL(d.discountCents)} (${formatPct(d.pct)}) · total fica ${formatBRL(sub - d.discountCents)}`}
      </div>
      <Keypad keys={INTEGER_KEYS} keyClassName="key-sm h-[52px] text-[22px]" onKey={(k) => setDigits((x) => pressDigitKey(x, k, maxDigits))} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold text-muted">Motivo (fica no relatório)</span>
        <div className="flex flex-wrap gap-1.5">
          {[...DISCOUNT_REASONS, 'Outro'].map((r) => (
            <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className="chip chip-berry h-11 px-3 text-[13px]">
              {r}
            </button>
          ))}
        </div>
        {reason === 'Outro' ? (
          <input className="in" aria-label="Outro motivo" placeholder="Escreva o motivo" value={otherReason} maxLength={80} onChange={(e) => setOtherReason(e.target.value)} />
        ) : null}
      </div>
      {needPin && !approval.selfApproves ? (
        <PinField
          label={`Acima de ${settings.discountApprovalPercent}%: PIN do gerente`}
          value={approval.pin}
          onChange={approval.setPin}
          error={approval.error}
          onEnter={() => void apply()}
        />
      ) : null}
      <div className="flex gap-2">
        {discount ? (
          <button type="button" className="btn-ghost h-16 px-4" onClick={() => setDiscount(null)}>
            Remover
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void apply()}
          disabled={!canApply}
          className="flex h-16 flex-1 flex-col items-center justify-center rounded-2xl border-0 text-lg font-bold text-white enabled:active:scale-[.97]"
          style={{ background: canApply ? '#B8295E' : '#B9AFA8' }}
        >
          {approval.checking ? 'Conferindo PIN…' : label}
        </button>
      </div>
    </div>
  );
}

function DoneView() {
  const last = useCart((s) => s.lastSale);
  const newSale = useCart((s) => s.newSale);
  const op = useOutboxEntry(last?.opId);
  useEffect(() => {
    if (!last) newSale();
  }, [last, newSale]);
  if (!last) return null;
  const syncText =
    op?.status === 'synced' || op?.status === 'conflict'
      ? 'Salva no aparelho · enviada ao servidor'
      : op?.status === 'failed'
        ? 'Salva no aparelho · o servidor recusou — veja em Sincronização'
        : 'Salva no aparelho · será enviada ao servidor';
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3.5 p-6 text-center">
      <span className="flex h-[88px] w-[88px] items-center justify-center rounded-full bg-ok-soft">
        <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M11 23l7 7 15-16" fill="none" stroke="#1E7A4C" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="h text-[26px] font-extrabold" role="status">
        Venda {last.localNumber} concluída
      </span>
      <span className="num text-base text-body">
        {formatBRL(last.totalCents)}
        {last.payments.length ? ' · ' : ''}
        {last.payments.map((p) => `${METHOD_LABEL[p.method]} ${formatBRL(p.receivedCents ?? p.amountCents)}`).join(' + ')}
      </span>
      {last.changeCents > 0 ? (
        <div className="mt-1.5 rounded-[18px] bg-ok-soft px-8 py-4">
          <div className="text-[15px] font-semibold text-ok-ink">Troco</div>
          <div className="num h text-[56px] font-extrabold leading-[1.05] text-ok-ink">{formatBRL(last.changeCents)}</div>
        </div>
      ) : null}
      <span className="text-[13px] text-muted">{syncText}</span>
      <button
        type="button"
        autoFocus
        onClick={newSale}
        className="mt-2.5 h-[72px] w-full rounded-2xl border-0 bg-ink text-xl font-extrabold text-white enabled:active:scale-[.97]"
      >
        Nova venda
      </button>
    </div>
  );
}
