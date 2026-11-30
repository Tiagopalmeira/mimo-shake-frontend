import { formatPct } from '@/lib/money/money';

/**
 * Texto da variação do faturamento. Sem vendas no período de comparação não há percentual honesto
 * (seria "+100%" ou "+1348%"): mostra que não há base.
 */
export function revenueComparison(change: number | null, previousCents: number | undefined, compareLabel: string | undefined): { text: string; tone: number } {
  const vs = compareLabel ?? 'vs. período anterior';
  if (change == null) return { text: 'sem comparação', tone: 0 };
  if (previousCents === 0) return { text: `sem vendas para comparar (${vs.replace(/^vs\.\s*/, '')})`, tone: 0 };
  return { text: `${change >= 0 ? '▲' : '▼'} ${formatPct(Math.abs(change))} ${vs}`, tone: change >= 0 ? 1 : -1 };
}

/** Tamanho da fonte do KPI: valores longos ("R$ 123.456,78") encolhem em vez de quebrar a linha. */
export function kpiFontPx(value: string): number {
  if (value.length <= 11) return 28;
  if (value.length <= 14) return 24;
  return 20;
}
