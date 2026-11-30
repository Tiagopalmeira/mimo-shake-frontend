import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart } from '@/components/BarChart';
import { QueryView } from '@/components/states';
import { api } from '@/lib/api/client';
import type { DailyReport } from '@/lib/api/types';
import { centsToPlain, formatBRL, formatPct } from '@/lib/money/money';
import { METHOD_LABEL } from '@/lib/money/payment';
import { addDaysYMD, formatTime, longDateYMD, todayYMD } from '@/lib/util/dates';
import { coverageText } from './coverage';

const SEVERITY = {
  URGENT: { label: 'Urgente', cls: 'bg-bad-soft text-bad-ink' },
  HIGH: { label: 'Alta', cls: 'bg-warn-peach text-warn-brown' },
  MEDIUM: { label: 'Média', cls: 'bg-line-faint text-body' },
} as const;

function csvCell(v: string | number): string {
  const s = String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV com ";" (abre direto no Excel em pt-BR). */
export function buildDailyCsv(r: DailyReport): string {
  const rows: (string | number)[][] = [
    ['Relatório do dia', r.date],
    [],
    ['Faturamento', centsToPlain(r.summary.revenueCents)],
    ['Vendas', r.summary.salesCount],
    ['Ticket médio', centsToPlain(r.summary.avgTicketCents)],
    ['Lucro bruto', centsToPlain(r.summary.grossProfitCents)],
    ['Diferença nos caixas', centsToPlain(r.summary.cashDiffCents)],
    [],
    ['Produto', 'Qtd.', 'Faturamento', 'Custo', 'Margem %'],
    ...r.byProduct.map((p) => [p.name, p.qtyLabel, centsToPlain(p.cents), centsToPlain(p.costCents), Math.round(p.marginPct)]),
    [],
    ['Operador', 'Vendas', 'Faturamento', 'Cancelamentos', 'Descontos'],
    ...r.byOperator.map((o) => [o.name, o.salesCount, centsToPlain(o.cents), o.cancellations, centsToPlain(o.discountsCents)]),
    [],
    ['Hora', 'Vendas', 'Faturamento'],
    ...r.byHour.map((h) => [`${h.hour}h`, h.count, centsToPlain(h.cents)]),
  ];
  return '﻿' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n');
}

function downloadCsv(r: DailyReport) {
  const blob = new Blob([buildDailyCsv(r)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `relatorio-${r.date}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Delta({ value, suffix, money }: { value: number | null; suffix?: string; money?: boolean }) {
  if (value == null) return <span className="text-[13px] text-muted">sem comparação</span>;
  const up = value >= 0;
  const text = money ? formatBRL(Math.abs(value)) : suffix === '%' ? formatPct(Math.abs(value)) : `${Math.abs(value)}${suffix ?? ''}`;
  return (
    <span className={`text-[13px] font-semibold ${up ? 'text-ok-ink' : 'text-bad-ink'}`}>
      {up ? '▲' : '▼'} {text}
    </span>
  );
}

export default function RelatorioDiaPage() {
  const [params, setParams] = useSearchParams();
  const today = todayYMD();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today;
  const setDate = (d: string) => setParams(d === today ? {} : { date: d }, { replace: true });
  const q = useQuery({ queryKey: ['daily', date], queryFn: () => api.get<DailyReport>(`/reports/daily?date=${date}`) });

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[13px] text-muted">
            {q.data?.closedAt ? `Gerado no fechamento do último caixa · ${formatTime(q.data.closedAt)}` : date === today ? 'Dia em andamento · dados até agora' : 'Relatório do dia'}
          </div>
          <h1 className="h m-0 mt-1 text-[34px]">{longDateYMD(date)}</h1>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost h-11" onClick={() => setDate(addDaysYMD(date, -1))}>
            ‹ Dia anterior
          </button>
          <label className="sr-only-label" htmlFor="report-date">
            Escolher data
          </label>
          <input id="report-date" type="date" className="in" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button type="button" className="btn-ghost h-11" disabled={date >= today} onClick={() => setDate(addDaysYMD(date, 1))}>
            Próximo dia ›
          </button>
          <button type="button" className="btn-ghost h-11" disabled={!q.data} onClick={() => q.data && downloadCsv(q.data)}>
            Excel (CSV)
          </button>
          <button type="button" className="btn-dark h-11" disabled={!q.data} onClick={() => window.print()}>
            Baixar PDF
          </button>
        </div>
      </div>

      <QueryView query={q} offlineText="O relatório é gerado no servidor. Ele aparece quando a internet voltar.">
        {(r) => <ReportBody r={r} />}
      </QueryView>
    </>
  );
}

function ReportBody({ r }: { r: DailyReport }) {
  const s = r.summary;
  const totals = r.byProduct.reduce((t, p) => ({ cents: t.cents + p.cents, cost: t.cost + p.costCents }), { cents: 0, cost: 0 });
  return (
    <>
      <section aria-label="Resumo" className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white px-[18px] py-4">
          <span className="text-[13px] font-semibold text-muted">Faturamento</span>
          <span className="h num text-[28px] font-extrabold">{formatBRL(s.revenueCents)}</span>
          <span>
            <Delta value={s.vsLastWeek.revenuePct} suffix="%" /> <span className="text-[13px] text-muted">vs mesmo dia da semana passada</span>
          </span>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white px-[18px] py-4">
          <span className="text-[13px] font-semibold text-muted">Vendas</span>
          <span className="h num text-[28px] font-extrabold">{s.salesCount}</span>
          <Delta value={s.vsLastWeek.salesDelta} suffix=" vendas" />
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white px-[18px] py-4">
          <span className="text-[13px] font-semibold text-muted">Ticket médio</span>
          <span className="h num text-[28px] font-extrabold">{formatBRL(s.avgTicketCents)}</span>
          <Delta value={s.vsLastWeek.avgTicketDeltaCents} money />
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white px-[18px] py-4">
          <span className="text-[13px] font-semibold text-muted">Lucro bruto estimado</span>
          <span className="h num text-[28px] font-extrabold">{formatBRL(s.grossProfitCents)}</span>
          <span className="text-[13px] text-muted">{Math.round(s.grossMarginPct)}% · faturamento − custo das fichas</span>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-white px-[18px] py-4">
          <span className="text-[13px] font-semibold text-muted">Diferença nos caixas</span>
          <span className={`h num text-[28px] font-extrabold ${s.cashDiffCents < 0 ? 'text-bad-ink' : ''}`}>{formatBRL(s.cashDiffCents)}</span>
          <span className="text-[13px] text-muted">{s.cashDiffCents === 0 ? 'todos os caixas bateram' : 'soma dos fechamentos do dia'}</span>
        </div>
      </section>

      <section aria-label="O que melhorar" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="h m-0 text-2xl">O que melhorar — e como</h2>
          <span className="text-[13px] text-muted">Cada ponto mostra o dado que o gerou · regras fixas, nada inventado</span>
        </div>
        {r.insights.length ? (
          r.insights.map((i, idx) => (
            <article key={idx} className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-2xl border border-line bg-white px-5 py-[18px] md:grid-cols-2">
              <div>
                <span className={`mr-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${SEVERITY[i.severity].cls}`}>{SEVERITY[i.severity].label}</span>
                <strong>{i.title}</strong>
              </div>
              <div className="text-sm leading-relaxed text-body">{i.evidence}</div>
              <div className="rounded-[10px] bg-cream px-3 py-2.5 text-sm leading-relaxed">
                <b className="text-berry-dark">Como:</b> {i.action}
              </div>
              {i.metric ? (
                <div className="rounded-[10px] bg-cream px-3 py-2.5 text-sm leading-relaxed">
                  <b className="text-berry-dark">Medir:</b> {i.metric}
                </div>
              ) : (
                <div />
              )}
            </article>
          ))
        ) : (
          <p className="m-0 rounded-2xl bg-white p-5 text-muted">Nenhum ponto de atenção neste dia.</p>
        )}
      </section>

      {r.positives.length ? (
        <section aria-label="O que foi bem" className="card flex flex-col gap-2 border-ok-line bg-ok-pale">
          <h2 className="h m-0 text-xl text-ok-ink">O que foi bem</h2>
          <ul className="m-0 pl-5 text-sm leading-[1.7] text-[#1F3B2D]">
            {r.positives.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap gap-5">
        <section className="card flex-[1_1_420px]">
          <h2 className="h m-0 mb-3.5 text-lg">Vendas por hora</h2>
          <BarChart title="Vendas por hora" points={r.byHour.map((h) => ({ label: `${h.hour}h`, value: h.count }))} unit="count" height={180} />
        </section>
        <section className="card flex flex-[1_1_300px] flex-col gap-2.5">
          <h2 className="h m-0 mb-1 text-lg">Formas de pagamento</h2>
          {r.payments.length ? (
            r.payments.map((p) => (
              <div key={p.method} className="flex justify-between text-sm">
                <span>{METHOD_LABEL[p.method]}</span>
                <span className="num">
                  {Math.round(p.pct)}% · {formatBRL(p.cents)}
                </span>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted">Sem pagamentos.</p>
          )}
        </section>
      </div>

      <section className="card overflow-x-auto">
        <h2 className="h m-0 mb-2 text-lg">Produtos</h2>
        <table className="w-full min-w-[640px] border-collapse">
          <thead>
            <tr className="text-left text-xs uppercase tracking-[.04em] text-muted">
              <th className="border-b border-line px-3 py-2.5 font-semibold">Produto</th>
              <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Qtd.</th>
              <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Faturamento</th>
              <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Custo</th>
              <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Margem</th>
            </tr>
          </thead>
          <tbody className="num text-sm">
            {r.byProduct.map((p) => (
              <tr key={p.name}>
                <td className="border-b border-line-faint px-3 py-2.5">{p.name}</td>
                <td className="border-b border-line-faint px-3 py-2.5 text-right">{p.qtyLabel}</td>
                <td className="border-b border-line-faint px-3 py-2.5 text-right">{formatBRL(p.cents)}</td>
                <td className="border-b border-line-faint px-3 py-2.5 text-right">{formatBRL(p.costCents)}</td>
                <td className={`border-b border-line-faint px-3 py-2.5 text-right ${p.marginPct < 50 ? 'font-semibold text-bad-ink' : ''}`}>{Math.round(p.marginPct)}%</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className="px-3 py-2.5">Total</td>
              <td />
              <td className="px-3 py-2.5 text-right">{formatBRL(totals.cents)}</td>
              <td className="px-3 py-2.5 text-right">{formatBRL(totals.cost)}</td>
              <td className="px-3 py-2.5 text-right">{totals.cents ? Math.round(((totals.cents - totals.cost) * 100) / totals.cents) : 0}%</td>
            </tr>
          </tbody>
        </table>
      </section>

      <div className="flex flex-wrap items-start gap-5">
        <section className="card flex-[1_1_420px] overflow-x-auto">
          <h2 className="h m-0 mb-2 text-lg">Equipe</h2>
          <table className="w-full min-w-[460px] border-collapse">
            <thead>
              <tr className="text-left text-xs uppercase tracking-[.04em] text-muted">
                <th className="border-b border-line px-3 py-2.5 font-semibold">Operador</th>
                <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Vendas</th>
                <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Faturamento</th>
                <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Descontos</th>
                <th className="border-b border-line px-3 py-2.5 text-right font-semibold">Cancel.</th>
              </tr>
            </thead>
            <tbody className="num text-sm">
              {r.byOperator.map((o) => (
                <tr key={o.name}>
                  <td className="border-b border-line-faint px-3 py-2.5">{o.name}</td>
                  <td className="border-b border-line-faint px-3 py-2.5 text-right">{o.salesCount}</td>
                  <td className="border-b border-line-faint px-3 py-2.5 text-right">{formatBRL(o.cents)}</td>
                  <td className="border-b border-line-faint px-3 py-2.5 text-right">{formatBRL(o.discountsCents)}</td>
                  <td className={`border-b border-line-faint px-3 py-2.5 text-right ${o.cancellations >= 3 ? 'font-semibold text-bad-ink' : ''}`}>{o.cancellations}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card flex flex-[1_1_320px] flex-col gap-1">
          <h2 className="h m-0 mb-2 text-lg">Comprar para amanhã</h2>
          {r.toBuy.length ? (
            r.toBuy.map((b) => {
              const d = b.daysLeft;
              const tone = d == null || d < 2 ? 'text-bad-ink' : 'text-warn-brown';
              const when = coverageText(b);
              return (
                <div key={b.productId} className="flex justify-between gap-2 border-b border-line-faint py-2.5 text-sm">
                  <span>
                    {b.name}
                    {b.stockLabel && (b.stockQuantity ?? 0) > 0 ? <span className="block text-xs text-muted">resta {b.stockLabel}</span> : null}
                  </span>
                  <span className={`num font-semibold ${tone}`}>
                    {b.quantityLabel}
                    {when ? ` · ${when}` : ''}
                  </span>
                </div>
              );
            })
          ) : (
            <p className="text-sm text-muted">Nada para comprar agora.</p>
          )}
          <Link to="/estoque" className="no-print mt-2 text-sm font-semibold">
            Ir para o estoque
          </Link>
        </section>
      </div>
    </>
  );
}
