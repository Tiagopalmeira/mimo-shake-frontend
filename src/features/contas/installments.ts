import { addMonthsYMD } from '@/lib/util/dates';

/** Prévia das parcelas: mensais, centavo residual na última (mesma regra do servidor). */
export function splitInstallments(totalCents: number, count: number, firstDue: string): { number: number; dueDate: string; amountCents: number }[] {
  const n = Math.max(1, Math.trunc(count));
  const base = Math.floor(totalCents / n);
  return Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    dueDate: firstDue ? addMonthsYMD(firstDue, i) : '',
    amountCents: i === n - 1 ? totalCents - base * (n - 1) : base,
  }));
}

export function dueText(daysToDue: number, openCents: number): string {
  if (openCents <= 0) return 'paga';
  if (daysToDue < 0) return `venceu há ${-daysToDue} ${daysToDue === -1 ? 'dia' : 'dias'}`;
  if (daysToDue === 0) return 'vence hoje';
  return `vence em ${daysToDue} ${daysToDue === 1 ? 'dia' : 'dias'}`;
}
