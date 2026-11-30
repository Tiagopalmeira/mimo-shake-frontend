import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Chip, MoneyField } from '@/components/fields';
import { QueryView, Toast } from '@/components/states';
import { api, errorMessage } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/session';
import { db } from '@/lib/db/db';
import { useOpenSession } from '@/lib/db/hooks';
import { syncEngine } from '@/lib/sync';
import type { Installment, PayableMethod, PayablesFilter, PayablesSummary, Supplier } from '@/lib/api/types';
import { digitsToCents } from '@/lib/money/keypad';
import { formatBRL } from '@/lib/money/money';
import { formatDate, todayYMD, ymdToBR } from '@/lib/util/dates';
import { newId } from '@/lib/util/id';
import { dueText, splitInstallments } from './installments';
import { NO_CASH_SESSION_MESSAGE, payInstallment } from './payInstallment';

const TILES: { key: PayablesFilter; label: string; fg: string; bg: string }[] = [
  { key: 'late', label: 'Atrasadas', fg: '#8C1D16', bg: '#FBE4E2' },
  { key: 'week', label: 'Vencem em 7 dias', fg: '#7A3E00', bg: '#FFF3DB' },
  { key: 'open', label: 'Todas em aberto', fg: '#211A16', bg: '#FFFFFF' },
  { key: 'paid', label: 'Pagas', fg: '#15593A', bg: '#E3F2EA' },
];

const METHODS: { key: PayableMethod; label: string }[] = [
  { key: 'PIX', label: 'PIX' },
  { key: 'CASH', label: 'Dinheiro do caixa' },
  { key: 'TRANSFER', label: 'Transferência' },
  { key: 'BOLETO', label: 'Boleto' },
];
const METHOD_TEXT: Record<PayableMethod, string> = { PIX: 'PIX', CASH: 'dinheiro', TRANSFER: 'transferência', BOLETO: 'boleto' };

function parcelaLabel(i: Installment): string {
  return i.count > 1 ? `${i.number} de ${i.count}` : 'única';
}

export default function ContasPagarPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<PayablesFilter>('late');
  const [selId, setSelId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'new'>('detail');
  const [toast, setToast] = useState<string | null>(null);
  const summary = useQuery({ queryKey: ['payables-summary'], queryFn: () => api.get<PayablesSummary>('/payables/summary') });
  const list = useQuery({ queryKey: ['payables', filter], queryFn: () => api.get<Installment[]>(`/payables?filter=${filter}`) });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['payables'] });
    void qc.invalidateQueries({ queryKey: ['payables-summary'] });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h m-0 text-[32px]">Contas a pagar</h1>
        <button
          type="button"
          className="btn-dark h-12 px-5"
          onClick={() => {
            setMode('new');
            setToast(null);
          }}
        >
          + Nova conta
        </button>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />

      <QueryView query={summary} offlineText="Contas a pagar ficam no servidor. Conecte-se à internet para ver e registrar pagamentos.">
        {(s) => (
          <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {TILES.map((t) => {
              const on = filter === t.key;
              const value = t.key === 'paid' ? String(s.paid.count) : formatBRL(s[t.key].cents);
              const count = t.key === 'paid' ? s.paid.count : s[t.key].count;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setFilter(t.key);
                    setSelId(null);
                    setMode('detail');
                  }}
                  className="rounded-2xl px-4 py-3.5 text-left"
                  style={{ color: t.fg, background: t.bg, border: on ? `2px solid ${t.fg}` : '1px solid #E4DDD4' }}
                >
                  <span className="block text-[13px] font-bold">{t.label}</span>
                  <span className="num h mt-1 block text-2xl font-extrabold">{value}</span>
                  <span className="mt-0.5 block text-xs">
                    {t.key === 'paid' ? 'contas quitadas' : `${count} ${count === 1 ? 'conta' : 'contas'}`}
                  </span>
                </button>
              );
            })}
          </section>
        )}
      </QueryView>

      <div className="flex flex-wrap items-start gap-5">
        <section aria-label="Contas" className="flex flex-[1_1_420px] flex-col gap-2">
          <QueryView query={list} offlineText="Sem internet: a lista de contas aparece quando a conexão voltar.">
            {(rows) => {
              const sorted = [...rows].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
              if (!sorted.length) return <p className="text-muted">Nada aqui.</p>;
              return (
                <>
                  {sorted.map((r) => {
                    const on = mode === 'detail' && (selId ?? sorted[0]?.id) === r.id;
                    const color = r.openCents <= 0 ? '#15593A' : r.daysToDue < 0 ? '#8C1D16' : r.daysToDue <= 7 ? '#7A3E00' : '#6B5F57';
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setSelId(r.id);
                          setMode('detail');
                          setToast(null);
                        }}
                        className={`flex items-center gap-3.5 rounded-2xl bg-white px-4 py-3.5 text-left text-ink ${on ? 'border-2 border-berry' : 'border border-line'}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block font-bold">
                            {r.supplierName ?? r.description} <span className="font-medium text-muted">· {parcelaLabel(r)}</span>
                          </span>
                          <span className="block text-[13px] text-muted">
                            {r.supplierName ? r.description : ''}
                            {r.status === 'PARTIAL' ? `${r.supplierName ? ' · ' : ''}pago em parte` : ''}
                          </span>
                        </span>
                        <span className="text-right">
                          <span className="num block text-[17px] font-extrabold">{formatBRL(r.openCents > 0 ? r.openCents : r.amountCents + r.feesCents)}</span>
                          <span className="mt-0.5 block text-xs font-bold" style={{ color }}>
                            {r.openCents > 0 && r.daysToDue > 0 ? `vence ${ymdToBR(r.dueDate).slice(0, 5)} · ` : ''}
                            {dueText(r.daysToDue, r.openCents)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </>
              );
            }}
          </QueryView>
        </section>

        {mode === 'new' ? (
          <NewPayable
            onCancel={() => setMode('detail')}
            onSaved={(msg) => {
              setToast(msg);
              setMode('detail');
              setFilter('open');
              refresh();
            }}
          />
        ) : list.data ? (
          (() => {
            const sorted = [...list.data].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
            const sel = sorted.find((r) => r.id === selId) ?? sorted[0];
            return sel ? (
              <Detail
                key={sel.id}
                inst={sel}
                onPaid={(msg) => {
                  setToast(msg);
                  refresh();
                }}
              />
            ) : null;
          })()
        ) : null}
      </div>
    </>
  );
}

function Detail({ inst, onPaid }: { inst: Installment; onPaid: (msg: string) => void }) {
  const [digits, setDigits] = useState('');
  const [feeDigits, setFeeDigits] = useState('');
  const [method, setMethod] = useState<PayableMethod>('PIX');
  const v = digitsToCents(digits);
  const fee = digitsToCents(feeDigits);
  const owed = inst.openCents + fee;
  const user = useAuth((s) => s.user);
  const session = useOpenSession();
  // "Dinheiro do caixa" sai da gaveta: só com o caixa deste aparelho aberto.
  const cashBlocked = method === 'CASH' && session === null;
  const payOk = v > 0 && v <= owed && !cashBlocked;
  const pay = useMutation({
    mutationFn: () =>
      payInstallment(api, db, {
        inst,
        amountCents: v,
        feesCents: fee,
        method,
        userName: user?.name ?? '',
        flush: () => syncEngine.syncNow(),
      }),
    onSuccess: () => {
      onPaid(
        method === 'CASH'
          ? `${inst.supplierName ?? inst.description}: pagamento de ${formatBRL(v)} saiu da gaveta (${session?.registerName ?? 'caixa'}) e entra no fechamento do caixa.`
          : `${inst.supplierName ?? inst.description}: pagamento de ${formatBRL(v)} em ${METHOD_TEXT[method]} registrado como saída financeira.`,
      );
      setDigits('');
      setFeeDigits('');
    },
  });
  const info = !v
    ? `Falta pagar ${formatBRL(owed)}${fee ? ' (com juros/multa)' : ''}`
    : v > owed
      ? `Valor maior que o devido (${formatBRL(owed)})`
      : v === owed
        ? `Sai ${formatBRL(v)} ${method === 'CASH' ? 'da gaveta do caixa' : 'do financeiro'} · conta fica PAGA`
        : `Sai ${formatBRL(v)} ${method === 'CASH' ? 'da gaveta do caixa' : 'do financeiro'} · continua faltando ${formatBRL(owed - v)}`;
  const infoCls = v > owed ? 'bg-bad-soft text-bad-ink' : v ? 'bg-berry-soft text-berry-ink' : 'bg-cream text-body';

  return (
    <section className="card flex flex-[1_1_380px] flex-col gap-3.5">
      <div>
        <div className="text-[13px] text-muted">
          {inst.description} · vence {ymdToBR(inst.dueDate)}
        </div>
        <h2 className="h m-0 mt-0.5 text-2xl">
          {inst.supplierName ?? inst.description} · {parcelaLabel(inst)}
        </h2>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-cream px-3 py-2.5">
          <div className="text-xs text-muted">Valor</div>
          <div className="num font-extrabold">{formatBRL(inst.amountCents + inst.feesCents)}</div>
        </div>
        <div className="rounded-xl bg-cream px-3 py-2.5">
          <div className="text-xs text-muted">Já pago</div>
          <div className="num font-extrabold">{formatBRL(inst.paidCents)}</div>
        </div>
        <div className="rounded-xl bg-cream px-3 py-2.5">
          <div className="text-xs text-muted">Falta</div>
          <div className="num font-extrabold">{formatBRL(Math.max(0, inst.openCents))}</div>
        </div>
      </div>
      {inst.payments.map((p) => (
        <div key={p.id} className="text-sm text-ok-ink">
          ✓ {formatDate(p.paidAt)} · {formatBRL(p.amountCents)} em {METHOD_TEXT[p.method]}
          {p.userName ? ` · ${p.userName}` : ''}
        </div>
      ))}
      {inst.openCents > 0 ? (
        <div className="flex flex-col gap-3 border-t border-line-soft pt-3.5">
          <span className="h text-lg font-extrabold">Registrar pagamento</span>
          <MoneyField
            label="Valor pago"
            labelClassName="lbl"
            digits={digits}
            onDigits={setDigits}
            inputClassName="num h h-16 w-full rounded-[14px] border-2 border-ink px-3.5 text-right text-[32px] font-extrabold text-ink"
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Forma de pagamento">
            {METHODS.map((m) => (
              <Chip key={m.key} on={method === m.key} onClick={() => setMethod(m.key)}>
                {m.label}
              </Chip>
            ))}
          </div>
          {cashBlocked ? (
            <div role="alert" className="rounded-xl bg-warn-soft px-3 py-2.5 text-sm font-semibold text-warn-ink">
              {NO_CASH_SESSION_MESSAGE}
            </div>
          ) : null}
          <MoneyField
            label="Juros / multa (se tiver)"
            labelClassName="lbl"
            digits={feeDigits}
            onDigits={setFeeDigits}
            inputClassName="in num h-[46px] w-full text-right"
          />
          <div aria-live="polite" className={`num rounded-xl px-3 py-2.5 text-sm font-semibold ${infoCls}`}>
            {info}
          </div>
          {pay.error ? (
            <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
              {errorMessage(pay.error)}
            </div>
          ) : null}
          <button
            type="button"
            className="btn-action h-14"
            style={{ background: payOk && !pay.isPending ? '#B8295E' : undefined }}
            disabled={!payOk || pay.isPending}
            onClick={() => pay.mutate()}
          >
            {pay.isPending
              ? 'Registrando…'
              : cashBlocked
                ? 'Abra o caixa ou escolha outra forma'
                : !v
                  ? 'Digite o valor pago'
                  : v > owed
                    ? 'Valor inválido'
                    : `Confirmar pagamento de ${formatBRL(v)}`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function NewPayable({ onCancel, onSaved }: { onCancel: () => void; onSaved: (msg: string) => void }) {
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get<Supplier[]>('/suppliers') });
  const [supplier, setSupplier] = useState('');
  const [description, setDescription] = useState('');
  const [digits, setDigits] = useState('');
  const [due, setDue] = useState(todayYMD());
  const [count, setCount] = useState(1);
  const total = digitsToCents(digits);
  const parts = splitInstallments(total, count, due);
  const ok = description.trim().length > 1 && total > 0 && !!due;
  const save = useMutation({
    mutationFn: () => {
      const match = suppliers.data?.find((s) => s.name.trim().toLowerCase() === supplier.trim().toLowerCase());
      return api.post('/payables', {
        id: newId(),
        ...(match ? { supplierId: match.id } : supplier.trim() ? { supplierName: supplier.trim() } : {}),
        description: description.trim(),
        totalCents: total,
        firstDueDate: due,
        installments: count,
      });
    },
    onSuccess: () => onSaved(`Conta cadastrada: ${count} ${count > 1 ? 'parcelas' : 'parcela'} em aberto. Nenhum dinheiro saiu.`),
  });

  return (
    <section className="card flex flex-[1_1_380px] flex-col gap-3 border-2 border-ink">
      <div className="flex items-center justify-between">
        <span className="h text-[22px] font-extrabold">Nova conta</span>
        <button type="button" onClick={onCancel} className="min-h-[44px] border-0 bg-transparent px-2 font-semibold text-muted">
          Cancelar
        </button>
      </div>
      <label className="lbl flex flex-col gap-1">
        Fornecedor (opcional)
        <input className="in h-[46px] w-full font-normal" list="supplier-list" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ex.: Distribuidora ABC" />
        <datalist id="supplier-list">
          {suppliers.data?.map((s) => (
            <option key={s.id} value={s.name} />
          ))}
        </datalist>
      </label>
      <label className="lbl flex flex-col gap-1">
        Descrição
        <input className="in h-[46px] w-full font-normal" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Compra de copos e tampas" maxLength={120} />
      </label>
      <MoneyField
        label="Valor total"
        labelClassName="lbl"
        digits={digits}
        onDigits={setDigits}
        inputClassName="num h h-16 w-full rounded-[14px] border-2 border-ink px-3.5 text-right text-[32px] font-extrabold text-ink"
      />
      <div className="flex flex-wrap gap-2.5">
        <label className="lbl flex flex-[1_1_160px] flex-col gap-1">
          1º vencimento
          <input className="in h-[46px] w-full font-normal" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <div className="lbl flex flex-[1_1_160px] flex-col gap-1">
          Parcelas
          <div className="flex h-[46px] items-center rounded-xl border border-line-strong bg-white">
            <button type="button" onClick={() => setCount((c) => Math.max(1, c - 1))} aria-label="Menos parcelas" className="h-11 w-11 border-0 bg-transparent text-xl">
              −
            </button>
            <span className="num flex-1 text-center text-base font-extrabold text-ink">{count}x</span>
            <button type="button" onClick={() => setCount((c) => Math.min(12, c + 1))} aria-label="Mais parcelas" className="h-11 w-11 border-0 bg-transparent text-xl">
              +
            </button>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-1 rounded-xl bg-cream px-3 py-2.5">
        {total ? (
          parts.map((p) => (
            <div key={p.number} className="num flex justify-between text-sm">
              <span>
                {count > 1 ? `${p.number}ª parcela · ` : 'Vence '}
                {p.dueDate ? ymdToBR(p.dueDate) : '—'}
              </span>
              <span>{formatBRL(p.amountCents)}</span>
            </div>
          ))
        ) : (
          <div className="text-sm">Digite o valor para ver as parcelas</div>
        )}
      </div>
      <div className="rounded-xl bg-info-soft px-3 py-2.5 text-[13px] leading-normal text-info-ink">
        Cadastrar não tira dinheiro do caixa. A saída só acontece quando você registrar o pagamento.
      </div>
      {save.error ? (
        <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
          {errorMessage(save.error)}
        </div>
      ) : null}
      <button type="button" className="btn-action h-14 bg-ink" disabled={!ok || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Salvando…' : ok ? `Salvar ${count > 1 ? `${count} parcelas` : 'conta'}` : 'Preencha descrição, valor e vencimento'}
      </button>
    </section>
  );
}
