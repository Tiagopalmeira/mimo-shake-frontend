import { formatBRL } from '@/lib/money/money';

export function shortMoney(cents: number): string {
  return cents >= 100_000 ? `R$ ${(cents / 100_000).toFixed(1).replace('.', ',')} mil` : `R$ ${Math.round(cents / 100)}`;
}

interface BarChartProps {
  title: string;
  points: { label: string; value: number }[];
  unit: 'count' | 'cents';
  height?: number;
}

/** Gráfico de barras simples (sem biblioteca), com a maior barra destacada. */
export function BarChart({ title, points, unit, height = 200 }: BarChartProps) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const top = points.reduce<{ label: string; value: number } | null>((m, p) => (!m || p.value > m.value ? p : m), null);
  const fmt = (v: number) => (unit === 'cents' ? shortMoney(v) : String(v));
  const aria = top
    ? `${title}: maior valor em ${top.label} com ${unit === 'cents' ? formatBRL(top.value) : top.value}`
    : `${title}: sem dados`;
  if (!points.length) return <p className="text-sm text-muted">Sem dados no período.</p>;
  return (
    <div role="img" aria-label={aria} className="flex items-stretch gap-2" style={{ height }}>
      {points.map((p, i) => (
        <div key={`${p.label}-${i}`} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1 text-xs text-muted">
          <span className="num whitespace-nowrap font-bold text-ink">{fmt(p.value)}</span>
          <div
            className="w-full rounded-t-md"
            style={{ height: Math.max(4, Math.round((p.value / max) * (height - 50))), background: p.value === max ? '#B8295E' : '#E9A0B8' }}
          />
          <span className="truncate">{p.label}</span>
        </div>
      ))}
    </div>
  );
}
