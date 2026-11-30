import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorState, Loading, OfflineNotice } from '@/components/states';
import { api, isNetworkError } from '@/lib/api/client';
import type { Category, Product } from '@/lib/api/types';
import { formatBRL } from '@/lib/money/money';
import { displayUnit } from '@/lib/money/quantity';
import { useSyncStatus } from '@/lib/sync/status';
import { ProductEditor } from './ProductEditor';
import { emptyDraft, fromProduct, type ProductDraft } from './productDraft';

async function loadCatalog(): Promise<{ products: Product[]; categories: Category[] }> {
  const [sellable, supplies, categories] = await Promise.all([
    api.get<Product[]>('/products?kind=SELLABLE'),
    api.get<Product[]>('/products?kind=SUPPLY'),
    api.get<Category[]>('/categories'),
  ]);
  const seen = new Set<string>();
  const products = [...sellable, ...supplies].filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  return { products, categories: [...categories].sort((a, b) => a.sort - b.sort) };
}

function summary(p: Product): string {
  if (p.kind === 'SUPPLY') return `insumo · ${formatBRL(p.costCents)} por ${displayUnit(p.unit)} · só estoque`;
  if (p.saleType === 'WEIGHT') return `por kg · ${formatBRL(p.priceCents)}`;
  if (p.sizes.length) {
    const active = p.variants.filter((v) => v.active).length;
    return `${p.sizes.length} ${p.sizes.length === 1 ? 'tamanho' : 'tamanhos'}${p.flavors.length ? ` × ${p.flavors.length} sabores` : ''} · ${active} variações`;
  }
  if (p.flavors.length) return `${p.flavors.length} sabores · ${formatBRL(p.priceCents)}`;
  return `unidade · ${formatBRL(p.priceCents)}`;
}

export default function ProdutosPage() {
  const qc = useQueryClient();
  const online = useSyncStatus((s) => s.online);
  const q = useQuery({ queryKey: ['catalog-admin'], queryFn: loadCatalog });
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  // O editor é remontado a cada versão salva (key com a versão); a confirmação "Salvo" fica aqui para sobreviver.
  const [saved, setSaved] = useState<{ id: string; version: number | null } | null>(null);
  const open = (next: ProductDraft) => {
    setSaved(null);
    setDraft(next);
  };
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const groups = useMemo(() => {
    if (!q.data) return [];
    const { products, categories } = q.data;
    const term = search.trim().toLowerCase();
    const visible = products.filter((p) => (showInactive || p.active) && (!term || p.name.toLowerCase().includes(term)));
    const out: { title: string; items: Product[] }[] = [];
    for (const c of categories) {
      const items = visible.filter((p) => p.kind === 'SELLABLE' && p.categoryId === c.id).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
      if (items.length) out.push({ title: c.name, items });
    }
    const noCat = visible.filter((p) => p.kind === 'SELLABLE' && !categories.some((c) => c.id === p.categoryId));
    if (noCat.length) out.push({ title: 'Sem categoria', items: noCat });
    const sup = visible.filter((p) => p.kind === 'SUPPLY').sort((a, b) => a.name.localeCompare(b.name));
    if (sup.length) out.push({ title: 'Insumos (não aparecem no PDV)', items: sup });
    return out;
  }, [q.data, search, showInactive]);

  if (q.error) {
    return (
      <>
        <h1 className="h m-0 text-[32px]">Produtos</h1>
        {isNetworkError(q.error) ? (
          <OfflineNotice>
            O cadastro de produtos só funciona com internet (as mudanças precisam chegar a todos os PDVs). O PDV continua vendendo com o
            catálogo já baixado.
          </OfflineNotice>
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        )}
      </>
    );
  }
  if (!q.data) return <Loading />;
  const data = q.data;

  return (
    <div className="-mx-4 -mt-6 flex flex-wrap md:-mx-8 md:-mt-7">
      <section aria-label="Lista de produtos" className="box-border flex max-w-full flex-[1_1_260px] flex-col gap-2 border-r border-line bg-sand px-4 py-6">
        <div className="flex items-center justify-between px-1 pb-2">
          <h1 className="h m-0 text-2xl">Produtos</h1>
          <button type="button" className="btn-dark h-11 text-sm" onClick={() => open(emptyDraft('SELLABLE', data.categories[0]?.id ?? null))}>
            + Novo
          </button>
        </div>
        <label htmlFor="prod-search" className="sr-only-label">
          Buscar produto
        </label>
        <input id="prod-search" className="in w-full" type="search" placeholder="Buscar produto" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex min-h-[44px] items-center gap-2 px-1 text-sm text-muted">
          <input type="checkbox" className="h-5 w-5" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Mostrar inativos
        </label>
        {!groups.length ? <p className="px-1 text-sm text-muted">Nenhum produto. Toque em “+ Novo”.</p> : null}
        {groups.map((g) => (
          <div key={g.title} className="flex flex-col gap-2">
            <div className="px-1 pb-0.5 pt-2.5 text-xs font-semibold uppercase tracking-[.05em] text-muted">{g.title}</div>
            {g.items.map((p) => {
              const on = draft?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => open(fromProduct(p))}
                  className={`rounded-xl bg-white p-3 text-left ${on ? 'border-2 border-berry' : 'border border-line'} ${p.active ? '' : 'opacity-60'}`}
                >
                  <span className="block font-bold">
                    {p.name}
                    {p.active ? '' : ' · inativo'}
                  </span>
                  <span className="num block text-[13px] text-muted">{summary(p)}</span>
                </button>
              );
            })}
          </div>
        ))}
        <div className="mt-3 border-t border-line pt-3">
          <button type="button" className="btn-ghost w-full text-sm" onClick={() => open(emptyDraft('SUPPLY', null))}>
            + Novo insumo / embalagem
          </button>
        </div>
      </section>

      <div className="box-border flex min-w-0 flex-[999_1_520px] flex-col gap-4 px-4 pb-10 pt-6 md:px-7">
        {online === false ? (
          <OfflineNotice>Sem internet: você pode ver, mas só dá para salvar produtos com conexão.</OfflineNotice>
        ) : null}
        {draft ? (
          <ProductEditor
            key={`${draft.id}:${draft.version ?? 'new'}`}
            initial={draft}
            justSaved={!!saved && saved.id === draft.id && saved.version === (draft.version ?? null)}
            products={data.products}
            categories={data.categories}
            onCategoryCreated={() => void qc.invalidateQueries({ queryKey: ['catalog-admin'] })}
            onSaved={(p) => {
              void qc.invalidateQueries({ queryKey: ['catalog-admin'] });
              setSaved({ id: p.id, version: p.version ?? null });
              setDraft(fromProduct(p));
            }}
            onReload={(p) => open(fromProduct(p))}
          />
        ) : (
          <div className="card text-body">
            Escolha um produto na lista para editar, ou toque em <strong>+ Novo</strong>.
          </div>
        )}
      </div>
    </div>
  );
}
