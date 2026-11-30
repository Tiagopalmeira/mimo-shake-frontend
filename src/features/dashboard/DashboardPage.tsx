import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart } from '@/components/BarChart';
import { QueryView } from '@/components/states';
import { api } from '@/lib/api/client';
import type { Dashboard, DashboardPeriod } from '@/lib/api/types';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { formatBRL } from '@/lib/money/money';
import { METHOD_LABEL } from '@/lib/money/payment';
import { kpiFontPx, revenueComparison } from './dashboardText';

const PERIODS: [DashboardPeriod, string][] = [
  ['today', 'Hoje'],
  ['week', '7 dias'],
  ['month', 'Mês'],
];

const RESULT_TITLE: Record<DashboardPeriod, string> = {
  today: 'Lucro bruto de hoje',
  week: 'Lucro bruto dos últimos 7 dias',
  month: 'Resultado do mês',
};

export default function DashboardPage() {
  const user = useAuth((s) => s.user);
  const [period, setPeriod] = useState<DashboardPeriod>('today');
  const q = useQuery({ queryKey: ['dashboard', period], queryFn: () => api.get<Dashboard>(`/reports/dashboard?period=${period}`) });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="h m-0 text-[32px]">Olá, {user?.name.split(' ')[0]}</h1>
          <div className="mt-1 text-sm text-muted">{q.data?.label ?? ' '}</div>
        </div>
        <div className="flex gap-1.5 rounded-full border border-line bg-white p-1" role="group" aria-label="Período">
          {PERIODS.map(([p, l]) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
              className={`h-10 rounded-full border-0 px-4 font-bold ${period === p ? 'bg-ink text-white' : 'bg-transparent text-ink'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <QueryView query={q} offlineText="O dashboard é calculado no servidor. Ele volta assim que a internet voltar — as vendas continuam normalmente.">
        {(d) => <DashboardBody d={d} canSync={hasPerm(user, 'sync.resolve')} />}
      </QueryView>
    </>
  );
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function DashboardBody({ d, canSync }: { d: Dashboard; canSync: boolean }) {
  const a = d.attention;
  const att = [
    a.latePayables.count > 0 && {
      to: '/contas',
      color: '#C0392B',
      title: plural(a.latePayables.count, 'conta atrasada', 'contas atrasadas'),
      sub: `${formatBRL(a.latePayables.cents)} · pagar`,
    },
    a.lowStockCount > 0 && {
      to: '/estoque',
      color: '#C0392B',
      title: plural(a.lowStockCount, 'item para comprar', 'itens para comprar'),
      sub: 'abaixo do estoque mínimo',
    },
    a.openConflicts > 0 &&
      canSync && {
        to: '/sincronizacao',
        color: '#D4621A',
        title: plural(a.openConflicts, 'decisão pendente', 'decisões pendentes'),
        sub: 'de vendas feitas sem internet',
      },
    a.insightsYesterday > 0 && {
      to: '/relatorio',
      color: '#1F5FBF',
      title: plural(a.insightsYesterday, 'sugestão de melhoria', 'sugestões de melhoria'),
      sub: 'no relatório de ontem',
    },
  ].filter(Boolean) as { to: string; color: string; title: string; sub: string }[];

  const k = d.kpis;
  const cmp = revenueComparison(k.revenueChangePct, k.previousRevenueCents, d.compareLabel);
  const kpis: { label: string; value: string; sub: string; tone: number }[] = [
    { label: 'Faturamento', value: formatBRL(k.revenueCents), sub: cmp.text, tone: cmp.tone },
    { label: 'Vendas', value: k.salesCount.toLocaleString('pt-BR'), sub: `ticket médio ${formatBRL(k.avgTicketCents)}`, tone: 0 },
    { label: 'Recebido', value: formatBRL(k.receivedCents), sub: 'entradas no período', tone: 0 },
    { label: 'Despesas pagas', value: formatBRL(k.expensesPaidCents), sub: 'contas pagas no período', tone: 0 },
    {
      label: 'Diferença de caixa',
      value: formatBRL(k.cashDiffCents),
      sub: k.cashDiffCents === 0 ? 'caixas bateram' : k.cashDiffCents < 0 ? 'faltou dinheiro' : 'sobrou dinheiro',
      tone: k.cashDiffCents === 0 ? 1 : -1,
    },
  ];
  const r = d.result;

  return (
    <>
      <section aria-label="Precisa de você" className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))' }}>
        {att.length ? (
          att.map((x) => (
            <Link key={x.to} to={x.to} className="flex items-center gap-3 rounded-[14px] border border-line bg-white px-4 py-3.5 text-ink no-underline hover:border-berry hover:text-ink">
              <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: x.color }} aria-hidden="true" />
              <span className="flex-1">
                <strong>{x.title}</strong>
                <br />
                <span className="num text-[13px] text-muted">{x.sub}</span>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
          ))
        ) : (
          <div className="rounded-[14px] bg-ok-soft px-4 py-3.5 font-semibold text-ok-ink">Nada urgente: contas, estoque e sincronização em dia.</div>
        )}
      </section>

      <section aria-label="Números" className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        {kpis.map((x) => (
          <div key={x.label} className="flex min-w-0 flex-col gap-1 rounded-[18px] border border-line bg-white px-[18px] py-4">
            <span className="text-[13px] font-semibold text-muted">{x.label}</span>
            <span
              className={`h num whitespace-nowrap font-extrabold leading-tight ${x.label === 'Diferença de caixa' && k.cashDiffCents < 0 ? 'text-bad-ink' : ''}`}
              style={{ fontSize: kpiFontPx(x.value) }}
            >
              {x.value}
            </span>
            <span className={`text-[13px] font-semibold ${x.tone > 0 ? 'text-ok-ink' : x.tone < 0 ? 'text-bad-ink' : 'text-muted'}`}>{x.sub}</span>
          </div>
        ))}
      </section>

      <div className="flex flex-wrap gap-5">
        <section className="card min-w-0 flex-[2_1_440px] overflow-hidden">
          <h2 className="h m-0 mb-4 text-lg">{d.chart.title}</h2>
          <BarChart title={d.chart.title} points={d.chart.points} unit={d.chart.unit} />
        </section>
        <section className="card flex min-w-0 flex-[1_1_280px] flex-col gap-3">
          <h2 className="h m-0 mb-1 text-lg">Como pagaram</h2>
          {d.paymentMix.length ? (
            d.paymentMix.map((m) => (
              <div key={m.method} className="text-sm">
                <div className="flex justify-between">
                  <span>{METHOD_LABEL[m.method]}</span>
                  <span className="num font-bold">{Math.round(m.pct)}%</span>
                </div>
                <div className="mt-1 h-2 rounded bg-line-faint">
                  <div className="h-2 rounded bg-berry" style={{ width: `${Math.min(100, Math.max(0, m.pct))}%` }} />
                </div>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted">Sem pagamentos no período.</p>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <section className="card flex-[1_1_380px]">
          <h2 className="h m-0 mb-2.5 text-lg">Mais vendidos</h2>
          {d.topProducts.length ? (
            d.topProducts.map((t) => (
              <div key={t.name} className="flex justify-between gap-2 border-b border-line-faint py-2.5 text-sm">
                <span>{t.name}</span>
                <span className="num">
                  <span className="text-muted">{t.qtyLabel}</span> · <strong>{formatBRL(t.cents)}</strong>
                </span>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted">Sem vendas no período.</p>
          )}
        </section>
        <section className="flex flex-[1_1_340px] flex-col gap-2 rounded-[18px] bg-cocoa p-5 text-cocoa-light">
          <span className="text-[13px] text-cocoa-soft">{RESULT_TITLE[d.period] ?? 'Resultado'}</span>
          <span className="h num whitespace-nowrap font-extrabold leading-tight" style={{ fontSize: kpiFontPx(formatBRL(d.period === 'month' ? r.netCents : r.grossProfitCents)) + 6 }}>
            {formatBRL(d.period === 'month' ? r.netCents : r.grossProfitCents)}
          </span>
          <span className="num whitespace-pre-line text-sm leading-[1.8] text-[#E6DAD3]">
            {`${formatBRL(r.revenueCents)} faturamento\n− ${formatBRL(r.cogsCents)} custo dos produtos${
              d.period === 'month' ? `\n− ${formatBRL(r.expensesPaidCents)} despesas pagas` : ''
            }`}
          </span>
          <span className="text-xs text-cocoa-soft">Faturamento não é lucro: o custo sai das fichas técnicas dos produtos.</span>
        </section>
      </div>
    </>
  );
}
