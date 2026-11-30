import { formatBRL, formatNumber } from '@/lib/money/money';
import { chartLayout } from './chartLayout';

export function shortMoney(cents: number): string {
  return cents >= 100_000 ? `R$ ${formatNumber(cents / 100_000, 1)} mil` : `R$ ${formatNumber(Math.round(cents / 100), 0)}`;
}

interface BarChartProps {
  title: string;
  points: { label: string; value: number }[];
  unit: 'count' | 'cents';
  height?: number;
}

/** Gráfico de barras simples (sem biblioteca), com a maior barra destacada. Sempre cabe na largura do card. */
export function BarChart({ title, points, unit, height = 200 }: BarChartProps) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const top = points.reduce<{ label: string; value: number } | null>((m, p) => (!m || p.value > m.value ? p : m), null);
  const fmt = (v: number) => (unit === 'cents' ? shortMoney(v) : formatNumber(v, 0));
  const full = (v: number) => (unit === 'cents' ? formatBRL(v) : formatNumber(v, 0));
  const aria = top ? `${title}: maior valor em ${top.label} com ${full(top.value)}` : `${title}: sem dados`;
  if (!points.length) return <p className="text-sm text-muted">Sem dados no período.</p>;
  const { showValues, labelEvery, gapPx } = chartLayout(points.length);
  const last = points.length - 1;
  return (
    <div role="img" aria-label={aria} className="flex w-full min-w-0 items-stretch overflow-hidden" style={{ height, gap: gapPx }}>
      {points.map((p, i) => {
        const isMax = p.value === max && p.value > 0;
        const showLabel = labelEvery === 1 || i % labelEvery === 0 || i === last;
        return (
          <div
            key={`${p.label}-${i}`}
            title={`${p.label}: ${full(p.value)}`}
            className="flex min-w-0 flex-1 basis-0 flex-col items-center justify-end gap-1 text-xs text-muted"
          >
            {showValues ? <span className="num max-w-full overflow-hidden text-ellipsis whitespace-nowrap font-bold text-ink">{fmt(p.value)}</span> : null}
            <div
              className="w-full rounded-t-md"
              style={{ height: Math.max(4, Math.round((p.value / max) * (height - (showValues ? 50 : 30)))), background: isMax ? '#B8295E' : '#E9A0B8' }}
            />
            <span className="max-w-full overflow-hidden whitespace-nowrap text-[11px] leading-4" aria-hidden={!showLabel}>
              {showLabel ? p.label : ' '}
            </span>
          </div>
        );
      })}
    </div>
  );
}
