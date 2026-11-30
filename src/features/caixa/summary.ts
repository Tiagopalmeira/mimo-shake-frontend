import type { ByMethod, CashSession } from '@/lib/api/types';
import type { LocalCashMovement, LocalSale } from '@/lib/db/db';

export interface DrawerLine {
  at: string | null;
  label: string;
  cents: number;
}

export interface LocalCashSummary {
  salesCount: number;
  salesTotalCents: number;
  byMethod: ByMethod;
  discountsCents: number;
  discountsCount: number;
  cancelledCount: number;
  /** dinheiro que deveria estar na gaveta agora */
  expectedCashCents: number;
  lines: DrawerLine[];
}

/**
 * Resumo do caixa calculado com os dados do próprio aparelho (funciona offline).
 * Esperado na gaveta = abertura + vendas em dinheiro (líquido do troco) + suprimentos − sangrias − estornos
 * − contas pagas com "Dinheiro do caixa".
 */
export function computeLocalSummary(session: CashSession, sales: LocalSale[], moves: LocalCashMovement[]): LocalCashSummary {
  const byMethod: ByMethod = { CASH: 0, PIX: 0, DEBIT: 0, CREDIT: 0 };
  let salesCount = 0;
  let salesTotalCents = 0;
  let discountsCents = 0;
  let discountsCount = 0;
  let cancelledCount = 0;
  let cashSalesAll = 0;
  let cashSalesCount = 0;
  const refundLines: DrawerLine[] = [];

  for (const s of sales) {
    const cash = s.payments.filter((p) => p.method === 'CASH').reduce((t, p) => t + p.amountCents, 0);
    if (cash) {
      cashSalesAll += cash;
      cashSalesCount++;
    }
    if (s.status === 'CANCELLED') {
      cancelledCount++;
      if (cash) refundLines.push({ at: s.cancelledAt ?? null, label: `Estorno da venda ${s.localNumber}`, cents: -cash });
      continue;
    }
    salesCount++;
    salesTotalCents += s.totalCents;
    for (const p of s.payments) byMethod[p.method] += p.amountCents;
    if (s.discountCents > 0) {
      discountsCents += s.discountCents;
      discountsCount++;
    }
  }

  const moveLines: DrawerLine[] = moves.map((m) =>
    m.type === 'PAYABLE_PAYMENT'
      ? { at: m.createdAt, label: m.reason || 'Pagamento de conta', cents: -m.amountCents }
      : {
          at: m.createdAt,
          label: `${m.type === 'SANGRIA' ? 'Sangria' : 'Suprimento'} · ${m.reason.toLowerCase()}${m.approverName ? ` (PIN ${m.approverName.split(' ')[0]})` : ''}`,
          cents: m.type === 'SANGRIA' ? -m.amountCents : m.amountCents,
        },
  );

  const lines: DrawerLine[] = [
    { at: session.openedAt, label: 'Abertura · troco inicial', cents: session.openingCents },
    ...[...moveLines, ...refundLines].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '')),
    { at: null, label: `Vendas em dinheiro (${cashSalesCount})`, cents: cashSalesAll },
  ];
  const expectedCashCents = lines.reduce((t, l) => t + l.cents, 0);
  return { salesCount, salesTotalCents, byMethod, discountsCents, discountsCount, cancelledCount, expectedCashCents, lines };
}

/**
 * `checks` do fechamento (cash.close): os valores em centavos de PIX, débito e crédito que o operador conferiu.
 * O servidor valida inteiros em centavos — booleanos ("conferi") são recusados.
 */
export function closeChecks(byMethod: ByMethod): { pix: number; debit: number; credit: number } {
  return { pix: byMethod.PIX, debit: byMethod.DEBIT, credit: byMethod.CREDIT };
}
