import type { DailyReport } from '@/lib/api/types';

/**
 * Texto de cobertura do "Comprar para amanhã": "zerado" só com saldo ≤ 0; menos de 1 dia → "acaba hoje";
 * senão "N dias". (daysLeft vem fracionado do servidor: 0,9 dia ainda tem estoque.)
 */
export function coverageText(b: Pick<DailyReport['toBuy'][number], 'daysLeft' | 'stockQuantity'>): string {
  const d = b.daysLeft;
  if (b.stockQuantity != null ? b.stockQuantity <= 0 : d != null && d <= 0) return 'zerado';
  if (d == null) return '';
  if (d < 1) return 'acaba hoje';
  const n = Math.floor(d);
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? 'dia' : 'dias'}`;
}
