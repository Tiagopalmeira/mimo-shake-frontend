import { describe, expect, it } from 'vitest';
import type { CashSession, Product } from '@/lib/api/types';
import type { LocalSale } from '@/lib/db/db';
import { closeChecks, computeLocalSummary } from './caixa/summary';
import { splitInstallments } from './contas/installments';
import { applyPendingStock, daysLeft } from './estoque/stockLogic';
import { buildTiles, flavorsForSize, priceFor } from './pdv/catalog';
import { emptyDraft, fromProduct, previewSale, toInput } from './produtos/productDraft';

const session: CashSession = {
  id: 's1',
  registerName: 'Caixa 01',
  deviceId: 'd',
  deviceCode: 'T02',
  openedById: 'u',
  openedByName: 'Ana',
  openedAt: '2026-11-30T17:00:00Z',
  openingCents: 15000,
  status: 'OPEN',
  closedAt: null,
  countedCashCents: null,
  expectedCashCents: null,
  differenceCents: null,
  justification: null,
};

function sale(n: number, payments: LocalSale['payments'], status: LocalSale['status'] = 'COMPLETED', discountCents = 0): LocalSale {
  const total = payments.reduce((t, p) => t + p.amountCents, 0);
  return {
    saleId: `s${n}`,
    localNumber: `T02-00000${n}`,
    serverNumber: null,
    sessionId: 's1',
    createdAt: `2026-11-30T18:0${n}:00Z`,
    userId: 'u',
    userName: 'Ana',
    items: [],
    subtotalCents: total + discountCents,
    discountCents,
    totalCents: total,
    discount: null,
    payments,
    status,
    opId: `op${n}`,
  };
}

describe('resumo local do caixa (offline)', () => {
  it('esperado = abertura + dinheiro líquido + suprimento − sangria − estornos', () => {
    const sales = [
      sale(1, [{ paymentId: 'a', method: 'CASH', amountCents: 2243, receivedCents: 5000, changeCents: 2757 }]),
      sale(2, [{ paymentId: 'b', method: 'PIX', amountCents: 2000 }], 'COMPLETED', 300),
      sale(3, [{ paymentId: 'c', method: 'CASH', amountCents: 1500, receivedCents: 1500, changeCents: 0 }], 'CANCELLED'),
    ];
    const moves = [
      { movementId: 'm1', sessionId: 's1', type: 'SANGRIA' as const, amountCents: 5000, reason: 'Excesso', userName: 'Ana', createdAt: '2026-11-30T18:30:00Z' },
      { movementId: 'm2', sessionId: 's1', type: 'SUPRIMENTO' as const, amountCents: 1000, reason: 'Troco', userName: 'Ana', createdAt: '2026-11-30T18:40:00Z' },
    ];
    const s = computeLocalSummary(session, sales, moves);
    expect(s.expectedCashCents).toBe(15000 + 2243 + 1500 - 1500 - 5000 + 1000);
    expect(s.salesCount).toBe(2);
    expect(s.salesTotalCents).toBe(4243);
    expect(s.byMethod).toEqual({ CASH: 2243, PIX: 2000, DEBIT: 0, CREDIT: 0 });
    expect(s.discountsCount).toBe(1);
    expect(s.lines.some((l) => l.label.includes('Estorno da venda T02-000003'))).toBe(true);
  });
});

describe('parcelas', () => {
  it('centavo residual na última e meses seguintes', () => {
    const p = splitInstallments(10000, 3, '2026-01-31');
    expect(p.map((x) => x.amountCents)).toEqual([3333, 3333, 3334]);
    expect(p.map((x) => x.dueDate)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
});

describe('estoque', () => {
  it('saldo exibido inclui movimentos ainda não enviados', () => {
    const rows = [{ productId: 'c', name: 'Copo', unit: 'UN' as const, quantity: 10, minStock: 50, avgDailyUse: 30, categoryName: null, usedIn: [] }];
    const r = applyPendingStock(rows, [
      { payload: { movementId: '1', productId: 'c', type: 'MANUAL_IN', quantity: 200 } },
      { payload: { movementId: '2', productId: 'c', type: 'LOSS', quantity: 2 } },
    ]);
    expect(r[0]!.quantity).toBe(208);
    expect(applyPendingStock(rows, [{ payload: { movementId: '3', productId: 'c', type: 'COUNT_ADJUST', quantity: 7 } }])[0]!.quantity).toBe(7);
    expect(daysLeft(45, 30)).toBe(1.5);
    expect(daysLeft(45, 0)).toBeNull();
  });
});

const shake: Product = {
  id: 'p',
  name: 'Milkshake',
  categoryId: null,
  kind: 'SELLABLE',
  saleType: 'UNIT',
  unit: 'UN',
  priceCents: 0,
  costCents: 0,
  minStock: 0,
  trackStock: false,
  weightSupplyId: null,
  askFlavor: true,
  active: true,
  sort: 1,
  version: 1,
  updatedAt: '',
  sizes: [
    { id: 's300', name: '300 ml', priceCents: 1500, sort: 1, active: true },
    { id: 's500', name: '500 ml', priceCents: 2000, sort: 2, active: true },
  ],
  flavors: [
    { id: 'choc', name: 'Chocolate', extraCents: 0, baseSupplyId: 'sorv-choc', sort: 1, active: true },
    { id: 'nut', name: 'Nutella', extraCents: 300, baseSupplyId: 'sorv-choc', sort: 2, active: true },
  ],
  variants: [
    { id: 'v1', sizeId: 's300', flavorId: 'choc', active: true, priceCents: 1500 },
    { id: 'v2', sizeId: 's300', flavorId: 'nut', active: false, priceCents: 1800 },
    { id: 'v3', sizeId: 's500', flavorId: 'choc', active: true, priceCents: 2000 },
    { id: 'v4', sizeId: 's500', flavorId: 'nut', active: true, priceCents: 2300 },
  ],
  recipe: [],
};

describe('catálogo do PDV', () => {
  it('um botão por tamanho; sabores respeitam a matriz', () => {
    const t = buildTiles([shake], []);
    expect(t.sizes).toHaveLength(2);
    expect(flavorsForSize(shake, 's300').map((f) => f.id)).toEqual(['choc']);
    expect(flavorsForSize(shake, 's500').map((f) => f.id)).toEqual(['choc', 'nut']);
    expect(priceFor(shake, shake.sizes[1]!, shake.flavors[1]!)).toBe(2300);
  });
});

describe('cadastro de produto', () => {
  it('gera variantes, receita por tamanho e prévia de custo/margem', () => {
    const d = emptyDraft();
    d.name = 'Milkshake';
    d.sizes = [{ id: 'a', name: '500 ml', price: '20,00', active: true }];
    d.flavors = [{ id: 'f', name: 'Morango', extra: '0,00', baseSupplyId: 'sorv', active: true }];
    d.recipe = [
      { id: 'r1', supplyId: 'copo', q: { a: '1' } },
      { id: 'r2', supplyId: null, q: { a: '250' } },
      { id: 'r3', supplyId: 'leite', q: { a: '0' } },
    ];
    const input = toInput(d);
    expect(input.variants).toEqual([{ sizeId: 'a', flavorId: 'f', active: true }]);
    expect(input.sizes[0]!.priceCents).toBe(2000);
    expect(input.recipe).toEqual([
      { id: 'r1', supplyId: 'copo', quantities: { a: 1 } },
      { id: 'r2', supplyId: null, quantities: { a: 250 } },
    ]);
    const pv = previewSale(
      d,
      [
        { id: 'copo', name: 'Copo 500 ml', unit: 'UN', costCents: 55 },
        { id: 'sorv', name: 'Sorvete base morango', unit: 'G', costCents: 1200 },
      ],
      'a',
      'f',
    );
    expect(pv.costCents).toBe(55 + 300); // 250 g × R$ 12,00/kg
    expect(pv.priceCents).toBe(2000);
    expect(Math.round(pv.marginPct!)).toBe(82);
  });
});

describe('regressões de contrato (integração com a API)', () => {
  it('fechamento: checks vão em centavos conferidos, não booleanos', () => {
    const checks = closeChecks({ CASH: 1607, PIX: 2000, DEBIT: 450, CREDIT: 0 });
    expect(checks).toEqual({ pix: 2000, debit: 450, credit: 0 });
    for (const v of Object.values(checks)) expect(Number.isInteger(v)).toBe(true);
  });

  it('editar produto com tamanhos preserva linhas "default" da ficha técnica (tampa, canudo)', () => {
    const p: Product = {
      id: 'shake',
      name: 'Milkshake',
      categoryId: null,
      kind: 'SELLABLE',
      saleType: 'UNIT',
      unit: 'UN',
      priceCents: 0,
      costCents: 0,
      minStock: 0,
      trackStock: false,
      weightSupplyId: null,
      askFlavor: true,
      active: true,
      sort: 0,
      version: 3,
      updatedAt: '2026-11-30T12:00:00Z',
      sizes: [
        { id: 'p', name: '300 ml', priceCents: 1500, sort: 0, active: true },
        { id: 'g', name: '500 ml', priceCents: 2000, sort: 1, active: true },
      ],
      flavors: [{ id: 'm', name: 'Morango', extraCents: 0, baseSupplyId: 'base', sort: 0, active: true }],
      variants: [],
      recipe: [
        { id: 'r1', supplyId: 'tampa', quantities: { default: 1 } },
        { id: 'r2', supplyId: 'leite', quantities: { p: 120, g: 200 } },
        { id: 'r3', supplyId: 'copo', quantities: { default: 1, g: 2 } },
      ],
    };
    const input = toInput(fromProduct(p));
    expect(input.recipe).toEqual([
      { id: 'r1', supplyId: 'tampa', quantities: { p: 1, g: 1 } },
      { id: 'r2', supplyId: 'leite', quantities: { p: 120, g: 200 } },
      { id: 'r3', supplyId: 'copo', quantities: { p: 1, g: 2 } },
    ]);
  });
});
