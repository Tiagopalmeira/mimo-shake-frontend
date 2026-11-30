import { useMemo, useState } from 'react';
import { Chip } from '@/components/fields';
import { ApiError, api, errorMessage } from '@/lib/api/client';
import type { Category, Product, Unit } from '@/lib/api/types';
import { formatBRL } from '@/lib/money/money';
import { baseUnitLabel, displayUnit } from '@/lib/money/quantity';
import { syncEngine } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/status';
import { newId } from '@/lib/util/id';
import {
  cents,
  previewSale,
  recipeColumns,
  toInput,
  validateDraft,
  variantCombos,
  variantKey,
  type ProductDraft,
} from './productDraft';

function isVersionConflict(e: unknown): e is ApiError {
  return e instanceof ApiError && (e.status === 409 || e.code === 'VERSION_CONFLICT');
}

const moneyText = (v: string) => v.replace(/[^\d,]/g, '').replace(/(,.*?),/g, '$1');
const FLAVOR_ICE = '__flavor__';

interface Props {
  initial: ProductDraft;
  /** acabou de ser salvo nesta versão (o editor é remontado após salvar, então a confirmação vem de fora) */
  justSaved?: boolean;
  products: Product[];
  categories: Category[];
  onSaved: (p: Product) => void;
  onReload: (p: Product) => void;
  onCategoryCreated: () => void;
}

export function ProductEditor({ initial, justSaved = false, products, categories, onSaved, onReload, onCategoryCreated }: Props) {
  const online = useSyncStatus((s) => s.online);
  const [d, setD] = useState<ProductDraft>(initial);
  const [dirty, setDirty] = useState(initial.isNew);
  const [savedOnce, setSavedOnce] = useState(justSaved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Product | null>(null);
  const [newSize, setNewSize] = useState('');
  const [newFlavor, setNewFlavor] = useState('');
  const [newCat, setNewCat] = useState<string | null>(null);
  const [insPick, setInsPick] = useState('');
  const [pvSize, setPvSize] = useState<string | null>(initial.sizes[0]?.id ?? null);
  const [pvFlavor, setPvFlavor] = useState<string | null>(initial.flavors[0]?.id ?? null);

  const supplies = useMemo(() => products.filter((p) => p.kind === 'SUPPLY'), [products]);
  const supplyById = useMemo(() => new Map(supplies.map((s) => [s.id, s])), [supplies]);
  const sellable = d.kind === 'SELLABLE';
  const isUnit = sellable && d.saleType === 'UNIT';
  const cols = recipeColumns(d);

  function patch(p: Partial<ProductDraft>) {
    setD((x) => ({ ...x, ...p }));
    setDirty(true);
    setSavedOnce(false);
  }

  async function save(force?: Product) {
    const msg = validateDraft(d);
    if (msg) {
      setError(msg);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const input = toInput(d);
      const saved = d.isNew
        ? await api.post<Product>('/products', input)
        : await api.put<Product>(`/products/${d.id}`, { ...input, version: force ? force.version : d.version });
      const result = saved ?? (await api.get<Product>(`/products/${d.id}`));
      setConflict(null);
      setDirty(false);
      setSavedOnce(true);
      onSaved(result);
      void syncEngine.syncNow({ pull: true });
    } catch (e) {
      if (isVersionConflict(e) && e.body?.current) {
        setConflict(e.body.current as Product);
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setSaving(false);
    }
  }

  async function createCategory() {
    const name = (newCat ?? '').trim();
    if (!name) return;
    try {
      const id = newId();
      const created = await api.post<Category>('/categories', { id, name, sort: categories.length + 1 });
      patch({ categoryId: created?.id ?? id });
      setNewCat(null);
      onCategoryCreated();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  // ---- tamanhos / sabores ----
  const addSize = () => {
    const n = newSize.trim();
    if (!n) return;
    const id = newId();
    patch({ sizes: [...d.sizes, { id, name: n, price: '', active: true }] });
    setNewSize('');
    if (!pvSize) setPvSize(id);
  };
  const addFlavor = () => {
    const n = newFlavor.trim();
    if (!n) return;
    const id = newId();
    patch({ flavors: [...d.flavors, { id, name: n, extra: '0,00', baseSupplyId: null, active: true }] });
    setNewFlavor('');
    if (!pvFlavor) setPvFlavor(id);
  };

  // ---- receita ----
  const usedSupplies = new Set(d.recipe.map((r) => r.supplyId ?? FLAVOR_ICE));
  const insOptions = [
    ...(d.flavors.length && !usedSupplies.has(FLAVOR_ICE) ? [{ id: FLAVOR_ICE, name: 'Sorvete do sabor escolhido (g)' }] : []),
    ...supplies.filter((s) => !usedSupplies.has(s.id)).map((s) => ({ id: s.id, name: `${s.name} (${baseUnitLabel(s.unit)})` })),
  ];
  const pick = insOptions.some((o) => o.id === insPick) ? insPick : (insOptions[0]?.id ?? '');
  const addIns = () => {
    if (!pick) return;
    patch({ recipe: [...d.recipe, { id: newId(), supplyId: pick === FLAVOR_ICE ? null : pick, q: Object.fromEntries(cols.map((c) => [c.key, '1'])) }] });
  };

  const combos = variantCombos(d);
  const offSet = new Set(d.off);
  const activeCount = combos.filter((c) => !offSet.has(variantKey(c.sizeId, c.flavorId))).length;
  const pvSizeId = d.sizes.some((s) => s.id === pvSize) ? pvSize : (d.sizes[0]?.id ?? null);
  const pvFlavorId = d.flavors.some((f) => f.id === pvFlavor) ? pvFlavor : (d.flavors[0]?.id ?? null);
  const pv = previewSale(
    d,
    supplies.map((s) => ({ id: s.id, name: s.name, unit: s.unit, costCents: s.costCents })),
    pvSizeId,
    pvFlavorId,
  );
  const pvSizeName = d.sizes.find((s) => s.id === pvSizeId)?.name ?? '';
  const pvFlavorName = d.flavors.find((f) => f.id === pvFlavorId)?.name ?? '';
  const canSave = online !== false && !saving;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h m-0 text-[30px]">{d.name || (sellable ? 'Novo produto' : 'Novo insumo')}</h2>
        <div className="flex items-center gap-2.5">
          <span className="text-[13px] text-muted" aria-live="polite">
            {savedOnce ? 'Salvo · os PDVs recebem na próxima sincronização' : dirty ? 'Alterações não salvas' : ''}
          </span>
          <button type="button" className="btn-berry h-11 px-5" disabled={!canSave} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>

      {conflict ? (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border-l-[6px] border-warn-orange bg-warn-soft p-4 text-warn-ink">
          <strong>Alguém salvou este produto em outro lugar enquanto você editava.</strong>
          <span className="text-sm">
            Versão salva agora: “{conflict.name}”
            {conflict.saleType === 'WEIGHT' ? ` · ${formatBRL(conflict.priceCents)} o kg` : ''}
            {conflict.sizes.length ? ` · ${conflict.sizes.map((s) => `${s.name} ${formatBRL(s.priceCents)}`).join(', ')}` : ''}. Qual vale?
          </span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-dark" onClick={() => onReload(conflict)}>
              Usar a versão salva (descartar as minhas)
            </button>
            <button type="button" className="btn-ghost" disabled={!canSave} onClick={() => void save(conflict)}>
              Manter as minhas e salvar por cima
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-sm font-semibold text-bad-ink">
          {error}
        </div>
      ) : null}

      <section className="card grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="lbl">{sellable ? 'Nome no PDV' : 'Nome do insumo'}</span>
          <input className="in" value={d.name} maxLength={60} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <div className="flex flex-col gap-1">
          <label className="lbl" htmlFor="prod-cat">
            Categoria
          </label>
          {newCat === null ? (
            <select
              id="prod-cat"
              className="in"
              value={d.categoryId ?? ''}
              onChange={(e) => (e.target.value === '__new__' ? setNewCat('') : patch({ categoryId: e.target.value || null }))}
            >
              <option value="">Sem categoria</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="__new__">+ Nova categoria…</option>
            </select>
          ) : (
            <div className="flex gap-1.5">
              <input className="in min-w-0 flex-1" autoFocus aria-label="Nome da nova categoria" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
              <button type="button" className="btn-dark h-11 text-sm" onClick={() => void createCategory()} disabled={!newCat.trim() || online === false}>
                Criar
              </button>
              <button type="button" className="btn-ghost h-11 text-sm" onClick={() => setNewCat(null)}>
                ✕
              </button>
            </div>
          )}
        </div>
        {sellable ? (
          <div className="flex flex-col gap-1">
            <span className="lbl">Como vende</span>
            <div className="flex gap-1.5" role="group" aria-label="Como vende">
              {(
                [
                  ['UNIT', 'Por unidade'],
                  ['WEIGHT', 'Por peso (kg)'],
                ] as const
              ).map(([t, l]) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={d.saleType === t}
                  onClick={() => patch({ saleType: t, unit: t === 'WEIGHT' ? 'G' : 'UN' })}
                  className={`h-11 flex-1 rounded-[10px] ${d.saleType === t ? 'border-2 border-berry bg-berry-soft font-bold text-berry-ink' : 'border border-line-strong bg-white'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="lbl">Unidade de estoque</span>
            <div className="flex gap-1.5" role="group" aria-label="Unidade">
              {(
                [
                  ['UN', 'Unidade'],
                  ['G', 'Peso (kg)'],
                  ['ML', 'Volume (L)'],
                ] as [Unit, string][]
              ).map(([u, l]) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={d.unit === u}
                  onClick={() => patch({ unit: u })}
                  className={`h-11 flex-1 rounded-[10px] text-sm ${d.unit === u ? 'border-2 border-berry bg-berry-soft font-bold text-berry-ink' : 'border border-line-strong bg-white'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        )}
        {sellable && (d.saleType === 'WEIGHT' || !d.sizes.length) ? (
          <label className="flex flex-col gap-1">
            <span className="lbl">{d.saleType === 'WEIGHT' ? 'Preço do kg (R$)' : 'Preço (R$)'}</span>
            <input className="in num text-right" inputMode="decimal" placeholder="0,00" value={d.price} onChange={(e) => patch({ price: moneyText(e.target.value) })} />
          </label>
        ) : null}
        {!sellable ? (
          <label className="flex flex-col gap-1">
            <span className="lbl">Custo por {displayUnit(d.unit)} (R$)</span>
            <input className="in num text-right" inputMode="decimal" placeholder="0,00" value={d.cost} onChange={(e) => patch({ cost: moneyText(e.target.value) })} />
          </label>
        ) : null}
        {!sellable || (isUnit && !d.sizes.length && d.trackStock) ? (
          <label className="flex flex-col gap-1">
            <span className="lbl">Estoque mínimo ({displayUnit(sellable ? 'UN' : d.unit)})</span>
            <input className="in num text-right" inputMode="decimal" value={d.minStock} onChange={(e) => patch({ minStock: e.target.value.replace(/[^\d,]/g, '') })} />
          </label>
        ) : null}
        {isUnit && !d.sizes.length ? (
          <label className="flex min-h-[44px] items-center gap-2.5 text-sm md:col-span-2">
            <input type="checkbox" className="h-5 w-5" checked={d.trackStock} onChange={(e) => patch({ trackStock: e.target.checked })} />
            Revenda: baixar o próprio produto do estoque a cada venda (ex.: água, refrigerante)
          </label>
        ) : null}
        {sellable && d.saleType === 'WEIGHT' ? (
          <label className="flex flex-col gap-1 md:col-span-2">
            <span className="lbl">De qual insumo saem os gramas vendidos</span>
            <select className="in" value={d.weightSupplyId ?? ''} onChange={(e) => patch({ weightSupplyId: e.target.value || null })}>
              <option value="">Não baixar estoque pelo peso</option>
              {supplies
                .filter((s) => s.unit === 'G')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        <label className="flex min-h-[44px] items-center gap-2.5 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={d.active} onChange={(e) => patch({ active: e.target.checked })} />
          {sellable ? 'Ativo (aparece no PDV)' : 'Ativo'}
        </label>
      </section>

      {isUnit ? (
        <>
          <div className="flex flex-wrap items-start gap-4">
            <section className="card flex flex-[1_1_260px] flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="h text-lg font-bold">1. Tamanhos</span>
                <span className="text-xs text-muted">definem o preço base</span>
              </div>
              {d.sizes.map((s) => (
                <div key={s.id} className="flex items-center gap-2">
                  <input
                    className="in min-w-0 flex-1"
                    aria-label="Nome do tamanho"
                    value={s.name}
                    onChange={(e) => patch({ sizes: d.sizes.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)) })}
                  />
                  <span className="text-sm text-muted">R$</span>
                  <input
                    className="in num w-[90px] text-right"
                    aria-label={`Preço do ${s.name}`}
                    inputMode="decimal"
                    placeholder="0,00"
                    value={s.price}
                    onChange={(e) => patch({ sizes: d.sizes.map((x) => (x.id === s.id ? { ...x, price: moneyText(e.target.value) } : x)) })}
                  />
                  <button
                    type="button"
                    className="xbtn"
                    aria-label={`Remover tamanho ${s.name}`}
                    onClick={() => patch({ sizes: d.sizes.filter((x) => x.id !== s.id) })}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div className="mt-1 flex gap-2">
                <input
                  className="in min-w-0 flex-1"
                  aria-label="Novo tamanho"
                  placeholder="Ex.: 1 litro"
                  value={newSize}
                  onChange={(e) => setNewSize(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addSize()}
                />
                <button type="button" onClick={addSize} className="h-11 rounded-[10px] border border-dashed border-berry bg-white px-3.5 font-bold text-berry">
                  + Tamanho
                </button>
              </div>
            </section>

            <section className="card flex flex-[1_1_260px] flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="h text-lg font-bold">2. Sabores</span>
                <span className="text-xs text-muted">acréscimo sobre o tamanho</span>
              </div>
              {d.flavors.map((f) => (
                <div key={f.id} className="flex flex-col gap-1 border-b border-line-faint pb-2">
                  <div className="flex items-center gap-2">
                    <input
                      className="in min-w-0 flex-1"
                      aria-label="Nome do sabor"
                      value={f.name}
                      onChange={(e) => patch({ flavors: d.flavors.map((x) => (x.id === f.id ? { ...x, name: e.target.value } : x)) })}
                    />
                    <span className="text-sm text-muted">+ R$</span>
                    <input
                      className="in num w-20 text-right"
                      aria-label={`Acréscimo do ${f.name}`}
                      inputMode="decimal"
                      value={f.extra}
                      onChange={(e) => patch({ flavors: d.flavors.map((x) => (x.id === f.id ? { ...x, extra: moneyText(e.target.value) } : x)) })}
                    />
                    <button
                      type="button"
                      className="xbtn"
                      aria-label={`Remover sabor ${f.name}`}
                      onClick={() => patch({ flavors: d.flavors.filter((x) => x.id !== f.id) })}
                    >
                      ✕
                    </button>
                  </div>
                  <select
                    className="in h-10 text-sm"
                    aria-label={`Sorvete base do ${f.name}`}
                    value={f.baseSupplyId ?? ''}
                    onChange={(e) => patch({ flavors: d.flavors.map((x) => (x.id === f.id ? { ...x, baseSupplyId: e.target.value || null } : x)) })}
                  >
                    <option value="">Sorvete base: não definido</option>
                    {supplies.map((s) => (
                      <option key={s.id} value={s.id}>
                        Sorvete base: {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              <div className="mt-1 flex gap-2">
                <input
                  className="in min-w-0 flex-1"
                  aria-label="Novo sabor"
                  placeholder="Ex.: Doce de leite"
                  value={newFlavor}
                  onChange={(e) => setNewFlavor(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addFlavor()}
                />
                <button type="button" onClick={addFlavor} className="h-11 rounded-[10px] border border-dashed border-berry bg-white px-3.5 font-bold text-berry">
                  + Sabor
                </button>
              </div>
            </section>
          </div>

          {d.sizes.length || d.flavors.length ? (
            <section className="card flex flex-col gap-3 overflow-x-auto">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="h text-lg font-bold">3. Variações geradas · {activeCount} à venda</span>
                <span className="text-[13px] text-muted">Toque numa célula para tirar ou voltar a combinação do cardápio</span>
              </div>
              <div
                className="grid gap-2"
                style={{
                  gridTemplateColumns: `130px repeat(${Math.max(d.sizes.length, 1)}, minmax(96px, 1fr))`,
                  minWidth: 130 + Math.max(d.sizes.length, 1) * 104,
                }}
              >
                <span />
                {(d.sizes.length ? d.sizes : [{ id: '-', name: 'Preço' }]).map((s) => (
                  <span key={s.id} className="py-1.5 text-center text-[13px] font-bold">
                    {s.name}
                  </span>
                ))}
                {(d.flavors.length ? d.flavors : [{ id: null as string | null, name: '—', extra: '0' }]).map((f) => (
                  <MatrixRow key={f.id ?? 'none'} d={d} flavor={f} offSet={offSet} onToggle={(k) => patch({ off: offSet.has(k) ? d.off.filter((x) => x !== k) : [...d.off, k] })} />
                ))}
              </div>
            </section>
          ) : null}

          <section className="card flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="h text-lg font-bold">4. O que sai do estoque a cada venda</span>
              <span className="text-[13px] text-muted">Quantidade por tamanho, na unidade do insumo · 0 = não usa</span>
            </div>
            <div className="overflow-x-auto">
              <div
                className="grid items-center gap-2"
                style={{ gridTemplateColumns: `230px repeat(${cols.length}, minmax(80px, 1fr)) 44px`, minWidth: 280 + cols.length * 88 }}
              >
                <span className="lbl self-end">Insumo</span>
                {cols.map((c) => (
                  <span key={c.key} className="self-end text-center text-[13px] font-bold">
                    {c.label}
                  </span>
                ))}
                <span />
                {d.recipe.map((r) => {
                  const s = r.supplyId ? supplyById.get(r.supplyId) : undefined;
                  const name = r.supplyId === null ? 'Sorvete do sabor escolhido' : (s?.name ?? 'Insumo removido');
                  const unit = r.supplyId === null ? 'g' : s ? baseUnitLabel(s.unit) : '';
                  return (
                    <RecipeRow
                      key={r.id}
                      name={name}
                      unit={unit}
                      cols={cols}
                      q={r.q}
                      onChange={(k, v) => patch({ recipe: d.recipe.map((x) => (x.id === r.id ? { ...x, q: { ...x.q, [k]: v } } : x)) })}
                      onRemove={() => patch({ recipe: d.recipe.filter((x) => x.id !== r.id) })}
                    />
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <label htmlFor="ins-pick" className="sr-only-label">
                Insumo para adicionar
              </label>
              <select id="ins-pick" className="in flex-[0_1_320px]" value={pick} onChange={(e) => setInsPick(e.target.value)} disabled={!insOptions.length}>
                {insOptions.length ? (
                  insOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))
                ) : (
                  <option value="">Cadastre insumos para montar a ficha</option>
                )}
              </select>
              <button type="button" onClick={addIns} disabled={!pick} className="h-11 rounded-[10px] border border-dashed border-berry bg-white px-3.5 font-bold text-berry disabled:opacity-50">
                + Insumo
              </button>
            </div>

            <div className="flex flex-wrap gap-x-7 gap-y-4 rounded-[14px] bg-cream p-4">
              <div className="flex flex-[1_1_280px] flex-col gap-2.5">
                <span className="font-bold">Teste: vender 1 {d.name || 'produto'}…</span>
                {d.sizes.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {d.sizes.map((s) => (
                      <Chip key={s.id} on={s.id === pvSizeId} onClick={() => setPvSize(s.id)}>
                        {s.name || 'Tamanho'}
                      </Chip>
                    ))}
                  </div>
                ) : null}
                {d.flavors.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {d.flavors.map((f) => (
                      <Chip key={f.id} on={f.id === pvFlavorId} onClick={() => setPvFlavor(f.id)}>
                        {f.name || 'Sabor'}
                      </Chip>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-[1_1_320px] flex-col gap-1">
                <span className="text-[13px] font-semibold text-muted">
                  {[d.name, pvFlavorName, pvSizeName].filter(Boolean).join(' ')} — sai do estoque:
                </span>
                {pv.lines.length ? (
                  pv.lines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-2 border-b border-line py-1 text-sm">
                      <span className={l.missing ? 'text-bad-ink' : ''}>
                        − {l.qty} {baseUnitLabel(l.unit)} {l.name}
                      </span>
                      <span className="num text-muted">{formatBRL(Math.round(l.costCents))}</span>
                    </div>
                  ))
                ) : (
                  <span className="text-sm text-muted">Nada sai do estoque (ficha vazia).</span>
                )}
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-xs text-muted">Custo</div>
                    <div className="num text-lg font-extrabold">{formatBRL(pv.costCents)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted">Preço</div>
                    <div className="num text-lg font-extrabold">{formatBRL(pv.priceCents)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted">Margem</div>
                    <div className={`num text-lg font-extrabold ${pv.marginPct != null && pv.marginPct < 50 ? 'text-bad-ink' : 'text-ok-ink'}`}>
                      {pv.marginPct == null ? '—' : `${Math.round(pv.marginPct)}%`}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className="flex flex-wrap items-start gap-4">
            <section className="card flex flex-[1_1_300px] flex-col gap-2.5">
              <span className="h text-lg font-bold">5. Acompanhamentos</span>
              <div className="rounded-xl bg-info-soft px-3.5 py-3 text-sm leading-relaxed text-info-ink">
                Não são cobrados à parte. No sorvete self-service, caldas, granulado, frutas etc. vão para a balança junto com o sorvete — o preço é
                o do kg.
              </div>
              <span className="text-xs text-muted">
                Como não há venda unitária, o consumo deles no estoque é controlado por saída diária ou contagem (inventário), não por venda.
              </span>
            </section>
            <section className="card flex flex-[1_1_300px] flex-col gap-2.5">
              <span className="h text-lg font-bold">6. No PDV</span>
              <label className="flex min-h-[44px] items-center gap-2.5 text-sm">
                <input type="checkbox" className="h-5 w-5" checked={d.askFlavor} disabled={!d.flavors.length} onChange={(e) => patch({ askFlavor: e.target.checked })} />
                Perguntar o sabor depois do tamanho
              </label>
              <div className="flex flex-wrap gap-2 rounded-xl bg-cream p-3">
                {(d.sizes.length ? d.sizes : [{ id: 'x', name: d.name || 'Produto', price: d.price, active: true }]).map((s) => (
                  <span key={s.id} className="flex-[1_1_80px] rounded-xl border border-line bg-white p-2.5">
                    <span className="h num block text-xl font-extrabold">{s.name}</span>
                    <span className="num block text-[13px] font-semibold text-berry-dark">{formatBRL(cents(s.price))}</span>
                  </span>
                ))}
              </div>
              <span className="text-xs text-muted">
                {d.askFlavor && d.flavors.length
                  ? `O operador toca no tamanho e em seguida escolhe entre ${d.flavors.length} sabores. Sabores com acréscimo mostram o preço final.`
                  : 'Sem pergunta de sabor: um toque no tamanho já adiciona ao pedido.'}
              </span>
            </section>
          </div>
        </>
      ) : null}

      {sellable && d.saleType === 'WEIGHT' ? (
        <section className="card flex flex-col gap-2">
          <span className="h text-lg font-bold">Acompanhamentos</span>
          <div className="rounded-xl bg-info-soft px-3.5 py-3 text-sm leading-relaxed text-info-ink">
            Não são cobrados à parte: vão para a balança junto com o sorvete. No PDV, o operador digita o peso em gramas e o preço sai na hora
            (arredondado meio-para-cima por item).
          </div>
        </section>
      ) : null}
      <p className="m-0 text-xs text-muted">Unidades de receita: un = unidade, g = gramas, ml = mililitros. Custo dos insumos: por un, por kg ou por L.</p>
    </>
  );
}

function MatrixRow({
  d,
  flavor,
  offSet,
  onToggle,
}: {
  d: ProductDraft;
  flavor: { id: string | null; name: string; extra: string };
  offSet: Set<string>;
  onToggle: (key: string) => void;
}) {
  const sizes = d.sizes.length ? d.sizes : [{ id: null as string | null, name: '', price: d.price }];
  return (
    <>
      <span className="self-center text-sm font-semibold">{flavor.name}</span>
      {sizes.map((s) => {
        const key = variantKey(s.id, flavor.id);
        const on = !offSet.has(key);
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            aria-label={`${flavor.name} ${s.name}: ${on ? 'à venda' : 'fora do cardápio'}`}
            onClick={() => onToggle(key)}
            className={`h-[54px] min-w-[96px] rounded-[10px] ${on ? 'border border-ok-line bg-ok-pale text-ok-ink' : 'border border-dashed border-line-strong bg-[#FAF8F5] text-[#8A7F78] line-through'}`}
          >
            <span className="num block font-bold">{formatBRL(cents(s.price) + cents(flavor.extra))}</span>
            <span className="block text-[11px]">{on ? 'à venda' : 'fora do cardápio'}</span>
          </button>
        );
      })}
    </>
  );
}

function RecipeRow({
  name,
  unit,
  cols,
  q,
  onChange,
  onRemove,
}: {
  name: string;
  unit: string;
  cols: { key: string; label: string }[];
  q: Record<string, string>;
  onChange: (key: string, v: string) => void;
  onRemove: () => void;
}) {
  return (
    <>
      <span className="self-center text-sm">
        <strong>{name}</strong> <span className="text-muted">({unit})</span>
      </span>
      {cols.map((c) => {
        const v = q[c.key] ?? '0';
        const n = parseInt(v || '0', 10);
        return (
          <input
            key={c.key}
            className={`in num w-full text-right ${n ? 'font-bold' : 'bg-[#FAF8F5] text-[#9A8F88]'}`}
            aria-label={`${name} no ${c.label}`}
            inputMode="numeric"
            value={v}
            onChange={(e) => onChange(c.key, e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        );
      })}
      <button type="button" className="xbtn" aria-label={`Remover ${name}`} onClick={onRemove}>
        ✕
      </button>
    </>
  );
}
