import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Keypad } from '@/components/Keypad';
import { Chip } from '@/components/fields';
import { ErrorState, Loading, LocalDataBadge, OfflineNotice, Toast } from '@/components/states';
import { api, isNetworkError } from '@/lib/api/client';
import type { StockMovementRow, StockRow } from '@/lib/api/types';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { commands } from '@/lib/commands/commands';
import { db } from '@/lib/db/db';
import { useCatalog, usePendingSaleOps, usePendingStockOps } from '@/lib/db/hooks';
import { DECIMAL_KEYS, INTEGER_KEYS, pressDecimalKey, sanitizeDecimalInput } from '@/lib/money/keypad';
import { displayUnit, formatQty, formatQtyNumber, parseQtyToBase } from '@/lib/money/quantity';
import { formatDateTime } from '@/lib/util/dates';
import { applyPendingEvents, daysLeft, isLow, saleEvents, signedMovement, stockOpEvents } from './stockLogic';

interface StockData {
  rows: StockRow[];
  fromCache: boolean;
  cachedAt: string | null;
}

async function loadStock(): Promise<StockData> {
  try {
    const rows = await api.get<StockRow[]>('/stock');
    const at = new Date().toISOString();
    await db.transaction('rw', db.stock, async () => {
      await db.stock.clear();
      await db.stock.bulkPut(rows.map((r) => ({ ...r, cachedAt: at })));
    });
    return { rows, fromCache: false, cachedAt: at };
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    const cached = await db.stock.toArray();
    if (!cached.length) throw e;
    return { rows: cached, fromCache: true, cachedAt: cached[0]?.cachedAt ?? null };
  }
}

const MOVE_LABEL: Record<string, string> = {
  PURCHASE_IN: 'Entrada · compra',
  MANUAL_IN: 'Entrada · manual',
  SALE_OUT: 'Vendas (ficha técnica)',
  LOSS: 'Perda',
  COUNT_ADJUST: 'Contagem · ajuste',
  REVERSAL: 'Estorno',
};

export default function EstoquePage() {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['stock'], queryFn: loadStock });
  const pendingOps = usePendingStockOps();
  const livePending = pendingOps.filter((o) => o.status === 'pending' || o.status === 'sending');
  const pendingSales = usePendingSaleOps();
  const { products } = useCatalog();
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [filter, setFilter] = useState('todos');
  const [query, setQuery] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // quando um movimento é entregue ao servidor, recarrega o saldo
  const pendingKey = [...livePending.map((o) => o.opId), ...pendingSales.map((o) => o.opId)].join(',');
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['stock-movements'] });
  }, [pendingKey, qc]);

  const rows = useMemo(
    () => applyPendingEvents(q.data?.rows ?? [], [...stockOpEvents(livePending), ...saleEvents(pendingSales, productMap)]),
    [q.data, livePending, pendingSales, productMap],
  );
  const pendingSaleCount = pendingSales.filter((o) => o.type === 'sale.create').length;
  const groups = useMemo(() => [...new Set(rows.map((r) => r.categoryName).filter((c): c is string => !!c))].sort(), [rows]);
  const lowCount = rows.filter(isLow).length;
  const list = rows
    .filter((r) => !query || r.name.toLowerCase().includes(query.toLowerCase()))
    .filter((r) => (filter === 'todos' ? true : filter === 'baixo' ? isLow(r) : r.categoryName === filter))
    .sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name));
  const sel = rows.find((r) => r.productId === selId) ?? list[0] ?? null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h m-0 text-[32px]">Estoque</h1>
        <span className="text-sm text-muted">Vendas baixam os insumos sozinhas, pela ficha técnica de cada produto</span>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
      {pendingSaleCount > 0 ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl bg-[#FFF3DB] px-4 py-3 text-sm font-semibold text-[#5C3900]">
          Saldo estimado: {pendingSaleCount} {pendingSaleCount === 1 ? 'venda ainda não enviada já foi descontada' : 'vendas ainda não enviadas já foram descontadas'} pela ficha técnica. O valor
          oficial chega quando a internet voltar.
        </div>
      ) : null}
      {q.data?.fromCache ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <LocalDataBadge /> Saldo da última consulta ({formatDateTime(q.data.cachedAt)}) + movimentos guardados no aparelho.
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="stock-q" className="sr-only-label">
          Buscar item
        </label>
        <input
          id="stock-q"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar item"
          className="h-11 flex-[0_1_260px] rounded-xl border border-line-strong bg-white px-3.5"
        />
        <Chip on={filter === 'todos'} onClick={() => setFilter('todos')}>
          Todos
        </Chip>
        <Chip on={filter === 'baixo'} onClick={() => setFilter('baixo')}>
          Abaixo do mínimo ({lowCount})
        </Chip>
        {groups.map((g) => (
          <Chip key={g} on={filter === g} onClick={() => setFilter(g)}>
            {g}
          </Chip>
        ))}
      </div>

      {q.isPending ? <Loading /> : null}
      {q.error ? (
        isNetworkError(q.error) ? (
          <OfflineNotice>O estoque ainda não foi carregado neste aparelho. Conecte-se à internet para ver os saldos.</OfflineNotice>
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        )
      ) : null}

      {q.data ? (
        <div className="flex flex-wrap items-start gap-5">
          <section aria-label="Itens" className="flex flex-[1_1_380px] flex-col gap-2">
            {!list.length ? <p className="text-muted">Nenhum item encontrado.</p> : null}
            {list.map((r) => {
              const low = isLow(r);
              const pct = Math.max(2, Math.min(100, Math.round((r.quantity / Math.max(1, r.minStock * 2)) * 100)));
              const on = sel?.productId === r.productId;
              return (
                <button
                  key={r.productId}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelId(r.productId)}
                  className={`flex items-center gap-3.5 rounded-2xl bg-white px-4 py-3.5 text-left text-ink ${on ? 'border-2 border-berry' : 'border border-line'}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">{r.name}</span>
                    <span className="block text-[13px] text-muted">
                      {r.categoryName ?? 'Sem categoria'} · mínimo {formatQty(r.minStock, r.unit)}
                    </span>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded bg-line-faint">
                      <span className={`block h-1.5 ${low ? 'bg-bad' : 'bg-ok'}`} style={{ width: `${pct}%` }} />
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="num h block text-[22px] font-extrabold">{formatQty(r.quantity, r.unit)}</span>
                    {r.estimated ? <span className="block text-xs font-semibold text-[#7A3E00]">estimado</span> : null}
                    <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${low ? 'bg-bad-soft text-bad-ink' : 'bg-ok-soft text-ok-ink'}`}>
                      {low ? 'Comprar' : 'OK'}
                    </span>
                  </span>
                </button>
              );
            })}
          </section>
          {sel ? (
            <ItemDetail
              key={sel.productId}
              row={sel}
              canManage={hasPerm(user, 'stock.manage')}
              pending={pendingOps.filter((o) => o.payload.productId === sel.productId)}
              onDone={setToast}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

type Act = 'MANUAL_IN' | 'LOSS' | 'COUNT_ADJUST';
const LOSS_REASONS = ['Vencido', 'Quebrou / derramou', 'Outro'];

function ItemDetail({
  row,
  canManage,
  pending,
  onDone,
}: {
  row: StockRow;
  canManage: boolean;
  pending: ReturnType<typeof usePendingStockOps>;
  onDone: (msg: string) => void;
}) {
  const user = useAuth((s) => s.user);
  const [act, setAct] = useState<Act | null>(null);
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hist = useQuery({
    queryKey: ['stock-movements', row.productId],
    queryFn: () => api.get<StockMovementRow[]>(`/stock/${row.productId}/movements?limit=50`),
  });
  const days = daysLeft(row.quantity, row.avgDailyUse);
  const unit = displayUnit(row.unit);
  const base = parseQtyToBase(qty, row.unit);
  const q = base ?? 0;
  const finalReason = reason === 'Outro' ? other.trim() : reason;
  const newQty = act === 'MANUAL_IN' ? row.quantity + q : act === 'LOSS' ? row.quantity - q : q;
  const ok =
    qty !== '' &&
    base !== null &&
    (act === 'COUNT_ADJUST' ? true : q > 0) &&
    (act !== 'LOSS' || (!!finalReason && q <= Math.max(0, row.quantity)));

  function start(a: Act) {
    setAct(a);
    setQty('');
    setReason('');
    setOther('');
    setError(null);
  }

  async function confirm() {
    if (!ok || !act || !user || base === null) return;
    try {
      await commands.stockMovement({
        productId: row.productId,
        productName: row.name,
        unit: row.unit,
        type: act,
        quantity: base,
        reason: act === 'LOSS' ? finalReason : act === 'MANUAL_IN' ? 'Entrada manual' : 'Contagem',
        actor: { id: user.id, name: user.name },
      });
      const verb = act === 'MANUAL_IN' ? 'entrada' : act === 'LOSS' ? 'perda' : 'contagem';
      onDone(`${row.name}: ${verb} registrada. Saldo agora ${formatQty(newQty, row.unit)}.`);
      setAct(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível registrar');
    }
  }

  const daysCls = days === null ? 'bg-cream text-body' : days < 2 ? 'bg-bad-soft text-bad-ink' : days < 4 ? 'bg-warn-soft text-warn-ink' : 'bg-ok-soft text-ok-ink';

  return (
    <section aria-label="Item selecionado" className="card flex flex-[1_1_420px] flex-col gap-4">
      <div>
        <div className="text-[13px] text-muted">{row.categoryName ?? 'Sem categoria'}</div>
        <h2 className="h m-0 mt-0.5 text-[26px]">{row.name}</h2>
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-xl bg-cream p-3">
          <div className="text-xs text-muted">Tem agora</div>
          <div className="num h text-[22px] font-extrabold sm:text-[26px]">{formatQty(row.quantity, row.unit)}</div>
        </div>
        <div className="rounded-xl bg-cream p-3">
          <div className="text-xs text-muted">Usa por dia</div>
          <div className="num h text-[22px] font-extrabold sm:text-[26px]">{row.avgDailyUse ? formatQty(row.avgDailyUse, row.unit) : '—'}</div>
        </div>
        <div className={`rounded-xl p-3 ${daysCls}`}>
          <div className="text-xs">Dá para</div>
          <div className="num h text-[22px] font-extrabold sm:text-[26px]">
            {days === null ? '—' : days < 1 ? 'menos de 1 dia' : `${Math.floor(days)} ${Math.floor(days) === 1 ? 'dia' : 'dias'}`}
          </div>
        </div>
      </div>
      <div className="text-sm text-body">
        <strong>Sai do estoque em:</strong> {row.usedIn.length ? row.usedIn.join(' · ') : 'nenhum produto (baixa por contagem)'}
      </div>

      {canManage && !act ? (
        <div className="flex flex-wrap gap-2.5">
          <button type="button" onClick={() => start('MANUAL_IN')} className="flex min-h-[72px] flex-[1_1_120px] flex-col items-center justify-center gap-0.5 rounded-[14px] border-0 bg-ok text-base font-extrabold text-white">
            + Entrada<small className="text-xs font-medium">chegou mercadoria</small>
          </button>
          <button type="button" onClick={() => start('LOSS')} className="flex min-h-[72px] flex-[1_1_120px] flex-col items-center justify-center gap-0.5 rounded-[14px] border-0 bg-berry-dark text-base font-extrabold text-white">
            − Perda<small className="text-xs font-medium">vencido, quebrou</small>
          </button>
          <button type="button" onClick={() => start('COUNT_ADJUST')} className="flex min-h-[72px] flex-[1_1_120px] flex-col items-center justify-center gap-0.5 rounded-[14px] border border-line-strong bg-white text-base font-extrabold text-ink">
            Contagem<small className="text-xs font-medium">acertar com o real</small>
          </button>
        </div>
      ) : null}

      {act ? (
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-ink p-4">
          <div className="flex items-center justify-between">
            <span className="h text-xl font-extrabold">
              {act === 'MANUAL_IN' ? 'Quanto chegou?' : act === 'LOSS' ? 'Quanto perdeu?' : 'Quanto tem de verdade?'}
            </span>
            <button type="button" onClick={() => setAct(null)} className="min-h-[44px] border-0 bg-transparent px-2 font-semibold text-muted">
              Cancelar
            </button>
          </div>
          <div className="flex items-baseline gap-2.5">
            <input
              className="num h h-16 min-w-0 flex-1 rounded-xl border border-line-strong px-3.5 text-right text-[34px] font-extrabold"
              aria-label={`Quantidade em ${unit}`}
              value={qty}
              placeholder="0"
              inputMode={row.unit === 'UN' ? 'numeric' : 'decimal'}
              autoFocus
              onChange={(e) => setQty(row.unit === 'UN' ? e.target.value.replace(/\D/g, '').slice(0, 7) : sanitizeDecimalInput(e.target.value))}
              onKeyDown={(e) => e.key === 'Enter' && void confirm()}
            />
            <span className="text-xl text-muted">{unit}</span>
          </div>
          <Keypad
            keys={row.unit === 'UN' ? INTEGER_KEYS : DECIMAL_KEYS}
            keyClassName="key-sm h-[52px] text-[22px]"
            onKey={(k) => setQty((v) => (row.unit === 'UN' ? (k === 'C' ? '' : k === '⌫' ? v.slice(0, -1) : (v + k).replace(/^0+/, '').slice(0, 7)) : pressDecimalKey(v, k)))}
          />
          {act === 'LOSS' ? (
            <div className="flex flex-wrap gap-1.5">
              {LOSS_REASONS.map((r) => (
                <Chip key={r} on={reason === r} onClick={() => setReason(r)}>
                  {r}
                </Chip>
              ))}
              {reason === 'Outro' ? (
                <input className="in w-full" aria-label="Outro motivo" placeholder="Escreva o motivo" maxLength={80} value={other} onChange={(e) => setOther(e.target.value)} />
              ) : null}
            </div>
          ) : null}
          <div className="num rounded-xl bg-cream px-3 py-2.5 text-sm font-semibold">
            {qty === '' || base === null
              ? `Saldo atual: ${formatQty(row.quantity, row.unit)}`
              : act === 'COUNT_ADJUST'
                ? `Sistema: ${formatQtyNumber(row.quantity, row.unit)} → real: ${formatQty(q, row.unit)} (${q - row.quantity >= 0 ? '+' : ''}${formatQtyNumber(q - row.quantity, row.unit)})`
                : `Saldo vai de ${formatQtyNumber(row.quantity, row.unit)} para ${formatQty(newQty, row.unit)}`}
          </div>
          {error ? (
            <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
              {error}
            </div>
          ) : null}
          <button type="button" className="btn-action h-14 bg-ink" disabled={!ok} onClick={() => void confirm()}>
            {qty === '' ? 'Digite a quantidade' : act === 'LOSS' && q > row.quantity ? 'Mais do que tem' : act === 'LOSS' && !finalReason ? 'Escolha o motivo' : 'Confirmar'}
          </button>
        </div>
      ) : null}

      <div>
        <h3 className="m-0 mb-1.5 text-[15px]">Histórico</h3>
        {pending.map((o) => (
          <div key={o.opId} className="flex gap-3 border-b border-line-faint py-2.5 text-sm">
            <span className="num w-[88px] flex-none text-muted">{formatDateTime(o.createdAt)}</span>
            <span className="flex-1">
              {o.payload.type === 'MANUAL_IN' ? 'Entrada · manual' : o.payload.type === 'LOSS' ? `Perda · ${(o.payload.reason ?? '').toLowerCase()}` : 'Contagem'}{' '}
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${o.status === 'failed' ? 'bg-bad-soft text-bad-ink' : 'bg-line-faint text-body'}`}>
                {o.status === 'failed' ? 'recusado' : 'guardado no aparelho'}
              </span>
            </span>
            <span className="num font-bold">
              {o.payload.type === 'COUNT_ADJUST' ? `= ${formatQty(o.payload.quantity, row.unit)}` : `${o.payload.type === 'LOSS' ? '−' : '+'}${formatQty(o.payload.quantity, row.unit)}`}
            </span>
          </div>
        ))}
        {hist.isPending ? <Loading /> : null}
        {hist.error ? (
          <p className="text-sm text-muted">{isNetworkError(hist.error) ? 'Histórico do servidor indisponível sem internet.' : 'Não foi possível carregar o histórico.'}</p>
        ) : null}
        {hist.data && !hist.data.length && !pending.length ? <p className="text-sm text-muted">Sem movimentos ainda.</p> : null}
        {hist.data?.map((m) => {
          const sq = signedMovement(m.type, m.quantity);
          return (
            <div key={m.id} className="flex gap-3 border-b border-line-faint py-2.5 text-sm">
              <span className="num w-[88px] flex-none text-muted">{formatDateTime(m.createdAt)}</span>
              <span className="flex-1">
                {MOVE_LABEL[m.type] ?? m.type}
                {m.reason && m.type !== 'MANUAL_IN' ? ` · ${m.reason.toLowerCase()}` : ''}
                {m.reference ? ` ${m.reference}` : ''}
                {m.userName ? ` (${m.userName})` : ''}
                {m.status === 'PENDING_REVIEW' ? (
                  <span className="ml-1 rounded-full bg-warn-peach px-2 py-0.5 text-xs font-bold text-warn-brown">aguardando revisão</span>
                ) : null}
              </span>
              <span className={`num font-bold ${sq < 0 ? 'text-bad-ink' : 'text-ok-ink'}`}>
                {sq > 0 ? '+' : ''}
                {formatQty(sq, row.unit)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
