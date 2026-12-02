import type { Category, Product, ProductFlavor, ProductSize, ProductVariant } from '@/lib/api/types';

export type Tile =
  | { kind: 'weight'; key: string; product: Product }
  | { kind: 'size'; key: string; product: Product; size: ProductSize; priceCents: number }
  | { kind: 'simple'; key: string; product: Product; priceCents: number }
  /** produto com muitos tamanhos (ex.: Delivery com um "tamanho" por bairro): um botão só, que abre a lista */
  | { kind: 'group'; key: string; product: Product; sizes: ProductSize[]; minCents: number; maxCents: number };

/** Acima disso, os tamanhos de um produto viram um botão só em vez de um botão por tamanho. */
export const MAX_INLINE_SIZES = 4;

const bySort = <T extends { sort: number; name?: string }>(a: T, b: T) => a.sort - b.sort || (a.name ?? '').localeCompare(b.name ?? '');

export function findVariant(p: Product, sizeId: string | null, flavorId: string | null): ProductVariant | undefined {
  return p.variants.find((v) => (v.sizeId ?? null) === sizeId && (v.flavorId ?? null) === flavorId);
}

/** Variante "padrão" de um produto sem tamanho/sabor (o servidor gera uma única). */
export function defaultVariant(p: Product): ProductVariant | undefined {
  return findVariant(p, null, null) ?? p.variants.find((v) => v.active);
}

export function activeSizes(p: Product): ProductSize[] {
  return p.sizes.filter((s) => s.active).sort(bySort);
}

/** Sabores disponíveis num tamanho (sabor ativo e combinação à venda). */
export function flavorsForSize(p: Product, sizeId: string | null): ProductFlavor[] {
  return p.flavors
    .filter((f) => f.active)
    .filter((f) => {
      const v = findVariant(p, sizeId, f.id);
      return v ? v.active : p.variants.length === 0;
    })
    .sort(bySort);
}

/** Variante usada quando o tamanho é vendido sem perguntar o sabor. */
export function variantForSizeOnly(p: Product, sizeId: string): ProductVariant | undefined {
  return findVariant(p, sizeId, null) ?? p.variants.find((v) => v.sizeId === sizeId && v.active);
}

export function priceFor(p: Product, size: ProductSize | null, flavor: ProductFlavor | null): number {
  const v = findVariant(p, size?.id ?? null, flavor?.id ?? null);
  if (v) return v.priceCents;
  if (size) return size.priceCents + (flavor?.extraCents ?? 0);
  return p.priceCents + (flavor?.extraCents ?? 0);
}

function sizeSellable(p: Product, size: ProductSize): boolean {
  if (p.variants.length === 0) return true;
  return p.variants.some((v) => v.sizeId === size.id && v.active);
}

/** Monta os botões do PDV a partir do catálogo local. */
export function buildTiles(products: Product[], categories: Category[]): { big: Tile[]; sizes: Tile[]; simple: Tile[] } {
  const catSort = new Map(categories.map((c) => [c.id, c.sort]));
  const sellable = products
    .filter((p) => p.kind === 'SELLABLE' && p.active)
    .sort((a, b) => (catSort.get(a.categoryId ?? '') ?? 999) - (catSort.get(b.categoryId ?? '') ?? 999) || bySort(a, b));
  const big: Tile[] = [];
  const sizes: Tile[] = [];
  const simple: Tile[] = [];
  for (const p of sellable) {
    if (p.saleType === 'WEIGHT') {
      big.push({ kind: 'weight', key: p.id, product: p });
      continue;
    }
    const ss = activeSizes(p).filter((s) => sizeSellable(p, s));
    if (ss.length > MAX_INLINE_SIZES) {
      const prices = ss.map((s) => priceFor(p, s, null));
      sizes.push({ kind: 'group', key: p.id, product: p, sizes: ss, minCents: Math.min(...prices), maxCents: Math.max(...prices) });
      continue;
    }
    if (ss.length) {
      for (const s of ss) sizes.push({ kind: 'size', key: `${p.id}:${s.id}`, product: p, size: s, priceCents: priceFor(p, s, null) });
      continue;
    }
    if (activeSizes(p).length) continue; // tem tamanhos, mas nenhum à venda
    simple.push({ kind: 'simple', key: p.id, product: p, priceCents: defaultVariant(p)?.priceCents ?? p.priceCents });
  }
  return { big, sizes, simple };
}

const KNOWN_SWATCH: [RegExp, string][] = [
  [/chocolate|brigadeiro|cacau/i, '#8A5A43'],
  [/morango|frutas vermelhas|cereja/i, '#EBA5B9'],
  [/ovomaltine|caramelo|doce de leite|paçoca|pacoca/i, '#CDA57D'],
  [/nutella|avel[ãa]/i, '#6B4232'],
  [/baunilha|creme|leite ninho|ninho/i, '#F3E3B5'],
  [/menta|pistache|lim[ãa]o/i, '#A8D5B5'],
  [/coco|natural/i, '#F1ECE6'],
  [/a[çc]a[ií]|uva/i, '#6E3B6E'],
  [/maracuj[áa]|manga/i, '#F6C453'],
];
const PALETTE = ['#E9A0B8', '#CDA57D', '#A8D5B5', '#F3E3B5', '#B8C7E8', '#F6C453', '#D9B8E8'];

/** Cor da faixa do sabor (o contrato não tem cor; derivamos do nome). */
export function flavorSwatch(name: string): string {
  for (const [re, c] of KNOWN_SWATCH) if (re.test(name)) return c;
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}
