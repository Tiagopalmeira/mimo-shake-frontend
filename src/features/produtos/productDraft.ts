import type { Product, ProductInput, ProductKind, SaleType, Unit } from '@/lib/api/types';
import { centsToPlain, parseBRLToCents } from '@/lib/money/money';
import { formatQtyNumber, parseQtyToBase, unitFactor } from '@/lib/money/quantity';
import { newId } from '@/lib/util/id';

// Rascunho editável do produto (strings nos campos digitados) ↔ ProductInput do contrato.

export interface DraftSize {
  id: string;
  name: string;
  price: string;
  active: boolean;
}
export interface DraftFlavor {
  id: string;
  name: string;
  extra: string;
  baseSupplyId: string | null;
  active: boolean;
}
export interface DraftRecipeLine {
  id: string;
  supplyId: string | null;
  /** chave: sizeId ou "default"; valor digitado na unidade base (un, g, ml) */
  q: Record<string, string>;
}

export interface ProductDraft {
  id: string;
  isNew: boolean;
  version: number | null;
  name: string;
  categoryId: string | null;
  kind: ProductKind;
  saleType: SaleType;
  unit: Unit;
  price: string;
  cost: string;
  minStock: string;
  trackStock: boolean;
  weightSupplyId: string | null;
  askFlavor: boolean;
  active: boolean;
  sort: number;
  sizes: DraftSize[];
  flavors: DraftFlavor[];
  /** combinações fora do cardápio: chave variantKey(sizeId, flavorId) */
  off: string[];
  recipe: DraftRecipeLine[];
}

export const DEFAULT_KEY = 'default';

export function variantKey(sizeId: string | null, flavorId: string | null): string {
  return `${sizeId ?? '-'}|${flavorId ?? '-'}`;
}

export function emptyDraft(kind: ProductKind = 'SELLABLE', categoryId: string | null = null): ProductDraft {
  return {
    id: newId(),
    isNew: true,
    version: null,
    name: '',
    categoryId,
    kind,
    saleType: 'UNIT',
    unit: 'UN',
    price: '',
    cost: '',
    minStock: '0',
    trackStock: false,
    weightSupplyId: null,
    askFlavor: true,
    active: true,
    sort: 0,
    sizes: [],
    flavors: [],
    off: [],
    recipe: [],
  };
}

export function fromProduct(p: Product): ProductDraft {
  const bySort = <T extends { sort: number }>(a: T, b: T) => a.sort - b.sort;
  return {
    id: p.id,
    isNew: false,
    version: p.version,
    name: p.name,
    categoryId: p.categoryId,
    kind: p.kind,
    saleType: p.saleType,
    unit: p.unit,
    price: centsToPlain(p.priceCents),
    cost: centsToPlain(p.costCents),
    minStock: formatQtyNumber(p.minStock, p.unit).replace(/\./g, ''),
    trackStock: p.trackStock,
    weightSupplyId: p.weightSupplyId,
    askFlavor: p.askFlavor,
    active: p.active,
    sort: p.sort,
    sizes: [...p.sizes].sort(bySort).map((s) => ({ id: s.id, name: s.name, price: centsToPlain(s.priceCents), active: s.active })),
    flavors: [...p.flavors]
      .sort(bySort)
      .map((f) => ({ id: f.id, name: f.name, extra: centsToPlain(f.extraCents), baseSupplyId: f.baseSupplyId, active: f.active })),
    off: p.variants.filter((v) => !v.active).map((v) => variantKey(v.sizeId, v.flavorId)),
    recipe: p.recipe.map((r) => ({ id: r.id, supplyId: r.supplyId, q: recipeDraftQuantities(r.quantities, p.sizes) })),
  };
}

/**
 * Quantidades da ficha técnica para o editor. Com tamanhos, o editor só tem colunas por tamanho;
 * a chave "default" (vale para todo tamanho sem quantidade própria, como no servidor) é copiada para
 * essas colunas — senão a linha (ex.: tampa, canudo) sumiria ao salvar.
 */
export function recipeDraftQuantities(quantities: Record<string, number>, sizes: { id: string }[]): Record<string, string> {
  const q: Record<string, string> = Object.fromEntries(Object.entries(quantities).map(([k, v]) => [k, String(v)]));
  if (!sizes.length || quantities[DEFAULT_KEY] === undefined) return q;
  const fallback = String(quantities[DEFAULT_KEY]);
  delete q[DEFAULT_KEY];
  for (const s of sizes) if (quantities[s.id] === undefined) q[s.id] = fallback;
  return q;
}

export function cents(s: string): number {
  return parseBRLToCents(s) ?? 0;
}

function qInt(s: string | undefined): number {
  const n = parseInt((s ?? '').replace(/\D/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Todas as combinações tamanho × sabor (ou a única "padrão"). */
export function variantCombos(d: Pick<ProductDraft, 'sizes' | 'flavors'>): { sizeId: string | null; flavorId: string | null }[] {
  const sizes = d.sizes.length ? d.sizes.map((s) => s.id) : [null];
  const flavors = d.flavors.length ? d.flavors.map((f) => f.id) : [null];
  return sizes.flatMap((sizeId) => flavors.map((flavorId) => ({ sizeId, flavorId })));
}

export function recipeColumns(d: Pick<ProductDraft, 'sizes'>): { key: string; label: string }[] {
  return d.sizes.length ? d.sizes.map((s) => ({ key: s.id, label: s.name || 'Tamanho' })) : [{ key: DEFAULT_KEY, label: 'Por venda' }];
}

export function toInput(d: ProductDraft): ProductInput {
  const sellable = d.kind === 'SELLABLE';
  const unit: Unit = sellable ? (d.saleType === 'WEIGHT' ? 'G' : 'UN') : d.unit;
  const usesVariants = sellable && d.saleType === 'UNIT';
  const sizes = usesVariants ? d.sizes : [];
  const flavors = usesVariants ? d.flavors : [];
  const cols = recipeColumns({ sizes });
  const offSet = new Set(d.off);
  return {
    id: d.id,
    name: d.name.trim(),
    categoryId: d.categoryId,
    kind: d.kind,
    saleType: sellable ? d.saleType : 'UNIT',
    unit,
    priceCents: sellable ? cents(d.price) : 0,
    costCents: cents(d.cost),
    minStock: parseQtyToBase(d.minStock || '0', unit) ?? 0,
    trackStock: sellable && d.saleType === 'UNIT' && !sizes.length ? d.trackStock : false,
    weightSupplyId: sellable && d.saleType === 'WEIGHT' ? d.weightSupplyId : null,
    askFlavor: usesVariants && flavors.length > 0 ? d.askFlavor : false,
    active: d.active,
    sort: d.sort,
    sizes: sizes.map((s, i) => ({ id: s.id, name: s.name.trim(), priceCents: cents(s.price), sort: i, active: s.active })),
    flavors: flavors.map((f, i) => ({ id: f.id, name: f.name.trim(), extraCents: cents(f.extra), baseSupplyId: f.baseSupplyId, sort: i, active: f.active })),
    variants: sellable ? variantCombos({ sizes, flavors }).map((c) => ({ ...c, active: !offSet.has(variantKey(c.sizeId, c.flavorId)) })) : [],
    recipe: usesVariants
      ? d.recipe
          .map((r) => ({ id: r.id, supplyId: r.supplyId, quantities: Object.fromEntries(cols.map((c) => [c.key, qInt(r.q[c.key])])) }))
          .filter((r) => Object.values(r.quantities).some((v) => v > 0))
      : [],
  };
}

export function validateDraft(d: ProductDraft): string | null {
  if (d.name.trim().length < 2) return 'Dê um nome ao produto';
  if (d.kind === 'SELLABLE') {
    if (d.saleType === 'WEIGHT' && cents(d.price) <= 0) return 'Informe o preço do kg';
    if (d.saleType === 'UNIT' && !d.sizes.length && cents(d.price) <= 0) return 'Informe o preço';
    if (d.sizes.some((s) => !s.name.trim())) return 'Todo tamanho precisa de nome';
    if (d.sizes.some((s) => cents(s.price) <= 0)) return 'Todo tamanho precisa de preço';
    if (d.flavors.some((f) => !f.name.trim())) return 'Todo sabor precisa de nome';
  }
  if (parseQtyToBase(d.minStock || '0', d.kind === 'SELLABLE' ? (d.saleType === 'WEIGHT' ? 'G' : 'UN') : d.unit) === null) {
    return 'Estoque mínimo inválido';
  }
  return null;
}

export interface SupplyLike {
  id: string;
  name: string;
  unit: Unit;
  costCents: number;
}

/** Custo (em centavos, fracionado) de q unidades-base de um insumo. Custo é por UN, por kg (G) ou por L (ML). */
export function supplyCost(s: Pick<SupplyLike, 'unit' | 'costCents'>, q: number): number {
  return (q * s.costCents) / unitFactor(s.unit);
}

export interface PreviewLine {
  name: string;
  qty: number;
  unit: Unit;
  costCents: number;
  missing: boolean;
}

/** "Testar uma venda": o que sai do estoque, custo, preço e margem de 1 unidade. */
export function previewSale(
  d: ProductDraft,
  supplies: SupplyLike[],
  sizeId: string | null,
  flavorId: string | null,
): { lines: PreviewLine[]; costCents: number; priceCents: number; marginPct: number | null } {
  const byId = new Map(supplies.map((s) => [s.id, s]));
  const flavor = d.flavors.find((f) => f.id === flavorId) ?? null;
  const size = d.sizes.find((s) => s.id === sizeId) ?? null;
  const key = d.sizes.length ? (sizeId ?? '') : DEFAULT_KEY;
  const lines: PreviewLine[] = [];
  for (const r of d.recipe) {
    const q = qInt(r.q[key]);
    if (!q) continue;
    const supplyId = r.supplyId ?? flavor?.baseSupplyId ?? null;
    const s = supplyId ? byId.get(supplyId) : undefined;
    lines.push({
      name: s ? s.name : r.supplyId === null ? `Sorvete base ${flavor?.name ?? 'do sabor'} (sem insumo definido)` : 'Insumo removido',
      qty: q,
      unit: s?.unit ?? 'G',
      costCents: s ? supplyCost(s, q) : 0,
      missing: !s,
    });
  }
  const costCents = Math.round(lines.reduce((t, l) => t + l.costCents, 0));
  const base = size ? cents(size.price) : cents(d.price);
  const priceCents = base + (flavor ? cents(flavor.extra) : 0);
  const marginPct = priceCents > 0 ? ((priceCents - costCents) * 100) / priceCents : null;
  return { lines, costCents, priceCents, marginPct };
}
