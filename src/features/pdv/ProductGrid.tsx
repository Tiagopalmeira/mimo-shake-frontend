import { useEffect, useId, useMemo, useState } from 'react';
import { Keypad } from '@/components/Keypad';
import { CloseIcon } from '@/components/Modal';
import type { Product, ProductSize } from '@/lib/api/types';
import { useCatalog } from '@/lib/db/hooks';
import { INTEGER_KEYS, MONEY_KEYS, digitsFromInput, digitsToNumber, pressDigitKey } from '@/lib/money/keypad';
import { centsToPlain, formatBRL, formatKg, gramsForPriceCents, weightPriceCents } from '@/lib/money/money';
import { useCart } from './cartStore';
import { buildTiles, defaultVariant, findVariant, flavorSwatch, flavorsForSize, priceFor, variantForSizeOnly } from './catalog';

const MAX_GRAM_DIGITS = 5;
const MAX_VALUE_DIGITS = 6; // até R$ 9.999,99

/** Nomes longos ("Canadá/Ponta Verde", "Águas compridas") encolhem para caber no botão. */
function sizeNameClass(name: string): string {
  if (name.length <= 9) return 'text-[30px] sm:text-[34px]';
  if (name.length <= 16) return 'text-[24px] sm:text-[26px]';
  return 'text-[20px] sm:text-[22px]';
}

export function ProductGrid({ locked }: { locked: boolean }) {
  const { products, categories, loaded } = useCatalog();
  const addItem = useCart((s) => s.addItem);
  const tiles = useMemo(() => buildTiles(products, categories), [products, categories]);
  const [weightProduct, setWeightProduct] = useState<Product | null>(null);
  const [flavorFor, setFlavorFor] = useState<{ product: Product; size: ProductSize | null } | null>(null);
  const [sizesFor, setSizesFor] = useState<{ product: Product; sizes: ProductSize[] } | null>(null);

  if (loaded && !tiles.big.length && !tiles.sizes.length && !tiles.simple.length) {
    return (
      <div className="card m-auto max-w-md text-center">
        <h2 className="h m-0 text-xl font-extrabold">Nenhum produto à venda</h2>
        <p className="mb-0 text-body">
          O catálogo ainda não foi baixado neste aparelho ou não há produtos ativos. Conecte-se à internet uma vez para
          sincronizar, ou cadastre produtos em Produtos.
        </p>
      </div>
    );
  }

  function pickSize(product: Product, size: ProductSize) {
    if (locked) return;
    if (product.askFlavor && flavorsForSize(product, size.id).length) {
      setFlavorFor({ product, size });
      return;
    }
    addItem({
      productId: product.id,
      variantId: variantForSizeOnly(product, size.id)?.id ?? null,
      description: `${product.name} ${size.name}`,
      saleType: 'UNIT',
      quantity: 1,
      unitPriceCents: priceFor(product, size, null),
    });
  }

  function pickSimple(product: Product) {
    if (locked) return;
    if (product.askFlavor && flavorsForSize(product, null).length) {
      setFlavorFor({ product, size: null });
      return;
    }
    const v = defaultVariant(product);
    addItem({
      productId: product.id,
      variantId: v?.id ?? null,
      description: product.name,
      saleType: 'UNIT',
      quantity: 1,
      unitPriceCents: v?.priceCents ?? product.priceCents,
    });
  }

  return (
    <>
      {locked ? (
        <div role="status" className="rounded-xl bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink">
          Pagamento em andamento — termine ou desfaça os pagamentos para mudar o pedido.
        </div>
      ) : null}
      <div className="grid auto-rows-[132px] grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.big.map((t) =>
          t.kind === 'weight' ? (
            <button
              key={t.key}
              type="button"
              disabled={locked}
              onClick={() => setWeightProduct(t.product)}
              className="tile col-span-2 row-span-2 border-berry bg-berry p-6 text-white enabled:active:scale-[.98] disabled:opacity-60"
            >
              <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
                <path d="M14 24h28l-4 26H18z" fill="none" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
                <path d="M12 24a16 13 0 0 1 32 0z" fill="#F7C6D7" />
              </svg>
              <span>
                <span className="h block text-[32px] font-extrabold leading-none sm:text-[40px]">{t.product.name}</span>
                <span className="num mt-2 block text-lg opacity-95 sm:text-xl">
                  {formatBRL(t.product.priceCents)} o kg · acompanhamentos inclusos no peso
                </span>
              </span>
            </button>
          ) : null,
        )}
        {tiles.sizes.map((t) =>
          t.kind === 'size' ? (
            <button key={t.key} type="button" disabled={locked} onClick={() => pickSize(t.product, t.size)} className="tile overflow-hidden enabled:active:scale-[.97] disabled:opacity-60">
              <span className="truncate text-[13px] font-semibold uppercase tracking-[.05em] text-muted">{t.product.name}</span>
              <span className="min-w-0">
                <span className={`h num line-clamp-2 break-words font-extrabold leading-none ${sizeNameClass(t.size.name)}`}>{t.size.name}</span>
                <span className="num mt-1 block text-[17px] font-semibold text-berry-dark">{formatBRL(t.priceCents)}</span>
              </span>
            </button>
          ) : t.kind === 'group' ? (
            <button
              key={t.key}
              type="button"
              disabled={locked}
              onClick={() => setSizesFor({ product: t.product, sizes: t.sizes })}
              className="tile overflow-hidden enabled:active:scale-[.97] disabled:opacity-60"
            >
              <span className="truncate text-[13px] font-semibold uppercase tracking-[.05em] text-muted">{t.sizes.length} opções</span>
              <span className="min-w-0">
                <span className={`h line-clamp-2 break-words font-extrabold leading-none ${sizeNameClass(t.product.name)}`}>{t.product.name}</span>
                <span className="num mt-1 block text-[17px] font-semibold text-berry-dark">
                  {t.minCents === t.maxCents ? formatBRL(t.minCents) : `${formatBRL(t.minCents)} a ${formatBRL(t.maxCents)}`}
                </span>
              </span>
            </button>
          ) : null,
        )}
      </div>
      {tiles.simple.length ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.simple.map((t) =>
            t.kind === 'simple' ? (
              <button
                key={t.key}
                type="button"
                disabled={locked}
                onClick={() => pickSimple(t.product)}
                title={`${t.product.name} · ${formatBRL(t.priceCents)}`}
                className="tile min-h-[76px] flex-row items-center gap-2 px-4 py-2 enabled:active:scale-[.97] disabled:opacity-60"
              >
                {/* nome em até 2 linhas; o preço nunca quebra ("R$ 4,00" sempre numa linha só) */}
                <span className="line-clamp-2 min-w-0 flex-1 break-words font-semibold leading-snug">{t.product.name}</span>
                <span className="num flex-none whitespace-nowrap font-bold text-berry-dark">{formatBRL(t.priceCents)}</span>
              </button>
            ) : null,
          )}
        </div>
      ) : null}

      {weightProduct ? <WeightOverlay product={weightProduct} onClose={() => setWeightProduct(null)} /> : null}
      {sizesFor ? (
        <SizeOverlay
          product={sizesFor.product}
          sizes={sizesFor.sizes}
          onClose={() => setSizesFor(null)}
          onPick={(size) => {
            setSizesFor(null);
            pickSize(sizesFor.product, size);
          }}
        />
      ) : null}
      {flavorFor ? <FlavorOverlay product={flavorFor.product} size={flavorFor.size} onClose={() => setFlavorFor(null)} /> : null}
    </>
  );
}

function WeightOverlay({ product, onClose }: { product: Product; onClose: () => void }) {
  const addItem = useCart((s) => s.addItem);
  const [mode, setMode] = useState<'peso' | 'valor'>('peso');
  const [digits, setDigits] = useState('');
  const id = useId();
  const typed = digitsToNumber(digits);
  // "por valor": o cliente pede R$ X; convertemos para gramas (a venda continua sendo por peso)
  const g = mode === 'peso' ? typed : gramsForPriceCents(typed, product.priceCents);
  const cents = weightPriceCents(g, product.priceCents);
  const maxDigits = mode === 'peso' ? MAX_GRAM_DIGITS : MAX_VALUE_DIGITS;

  function switchMode(m: 'peso' | 'valor') {
    if (m === mode) return;
    setMode(m);
    setDigits('');
    document.getElementById(id)?.focus();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function add() {
    if (g <= 0) return;
    const v = defaultVariant(product);
    addItem({
      productId: product.id,
      variantId: v?.id ?? null,
      description: product.name,
      saleType: 'WEIGHT',
      quantity: g,
      unitPriceCents: product.priceCents,
    });
    onClose();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={product.name} className="absolute inset-0 z-10 flex flex-wrap gap-4 overflow-auto bg-cream p-4">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 rounded-[20px] border-2 border-berry bg-white p-6">
        <div className="flex items-center justify-between">
          <span className="h text-[26px] font-extrabold">{product.name}</span>
          <button type="button" className="xbtn" aria-label="Fechar" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div role="radiogroup" aria-label="Vender por" className="grid grid-cols-2 gap-1 rounded-2xl bg-line-faint p-1">
          {(['peso', 'valor'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => switchMode(m)}
              className={`h-12 rounded-xl border-0 text-base font-bold ${mode === m ? 'bg-white text-berry-dark shadow-sm' : 'bg-transparent text-muted'}`}
            >
              {m === 'peso' ? 'Por peso (g)' : 'Por valor (R$)'}
            </button>
          ))}
        </div>
        <label htmlFor={id} className="text-sm text-muted">
          {mode === 'peso' ? 'Peso em gramas (teclado ou toque)' : 'Valor que o cliente quer (teclado ou toque)'}
        </label>
        <div className="flex items-baseline gap-2.5">
          {mode === 'valor' ? <span className="text-[28px] text-muted">R$</span> : null}
          <input
            id={id}
            className="num h w-full min-w-0 border-0 border-b-[3px] border-berry bg-transparent p-0 text-[56px] font-extrabold text-ink outline-none sm:text-[72px]"
            value={mode === 'peso' ? digits : typed > 0 ? centsToPlain(typed) : ''}
            placeholder={mode === 'peso' ? '0' : '0,00'}
            inputMode="none"
            autoComplete="off"
            autoFocus
            onChange={(e) => setDigits(digitsFromInput(e.target.value, maxDigits))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
          />
          {mode === 'peso' ? <span className="text-[28px] text-muted">g</span> : null}
        </div>
        {mode === 'peso' ? (
          <>
            <div className="num text-lg text-body">
              {formatKg(g)} kg × {formatBRL(product.priceCents)} =
            </div>
            <div className="num h text-[56px] font-extrabold leading-none text-berry-dark">{formatBRL(cents)}</div>
          </>
        ) : (
          <>
            <div className="num text-lg text-body">Servir:</div>
            <div className="num h text-[56px] font-extrabold leading-none text-berry-dark">{g > 0 ? `${g} g` : '— g'}</div>
            {g > 0 ? (
              <div className="num text-base text-body">
                {formatKg(g)} kg × {formatBRL(product.priceCents)} = <strong>{formatBRL(cents)}</strong>
                {cents !== typed ? <span className="text-muted"> (o mais próximo possível)</span> : null}
              </div>
            ) : null}
          </>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={add}
          disabled={g <= 0}
          className="h-[72px] rounded-2xl border-0 bg-berry text-[22px] font-extrabold text-white enabled:active:scale-[.97] disabled:bg-off"
        >
          {g > 0 ? 'Adicionar ao pedido' : mode === 'peso' ? 'Digite o peso' : 'Digite o valor'}
        </button>
        <span className="text-center text-xs text-muted">Balança é opcional — quando configurada, o peso aparece aqui sozinho</span>
      </div>
      <Keypad
        className="flex-[1_1_280px]"
        keys={mode === 'peso' ? INTEGER_KEYS : MONEY_KEYS}
        onKey={(k) => setDigits((v) => pressDigitKey(v, k, maxDigits))}
      />
    </div>
  );
}

function FlavorOverlay({ product, size, onClose }: { product: Product; size: ProductSize | null; onClose: () => void }) {
  const addItem = useCart((s) => s.addItem);
  const flavors = flavorsForSize(product, size?.id ?? null);
  const title = size ? `${product.name} ${size.name}` : product.name;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Escolher sabor" className="absolute inset-0 z-10 flex flex-col gap-4 overflow-auto bg-cream p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="h text-[24px] font-extrabold sm:text-[28px]">{title} — qual sabor?</span>
        <button type="button" className="xbtn" aria-label="Voltar" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
        {flavors.map((f) => {
          const price = priceFor(product, size, f);
          return (
            <button
              key={f.id}
              type="button"
              autoFocus={f === flavors[0]}
              className="tile h-[150px] justify-start overflow-hidden p-0 enabled:active:scale-[.97]"
              onClick={() => {
                addItem({
                  productId: product.id,
                  variantId: findVariant(product, size?.id ?? null, f.id)?.id ?? null,
                  description: `${product.name} ${f.name}${size ? ` ${size.name}` : ''}`,
                  saleType: 'UNIT',
                  quantity: 1,
                  unitPriceCents: price,
                });
                onClose();
              }}
            >
              <span className="block h-[70px] w-full" style={{ background: flavorSwatch(f.name) }} aria-hidden="true" />
              <span className="h block px-4 pt-3.5 text-[24px] font-extrabold">{f.name}</span>
              {f.extraCents > 0 ? (
                <span className="num block px-4 text-sm font-semibold text-berry-dark">
                  + {formatBRL(f.extraCents)} · {formatBRL(price)}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SizeOverlay({ product, sizes, onClose, onPick }: { product: Product; sizes: ProductSize[]; onClose: () => void; onPick: (s: ProductSize) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={product.name} className="absolute inset-0 z-10 flex flex-col gap-4 overflow-auto bg-cream p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="h text-[24px] font-extrabold sm:text-[28px]">{product.name} — qual?</span>
        <button type="button" className="xbtn" aria-label="Voltar" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
        {sizes.map((s, i) => (
          <button
            key={s.id}
            type="button"
            autoFocus={i === 0}
            onClick={() => onPick(s)}
            className="tile min-h-[104px] overflow-hidden enabled:active:scale-[.97]"
          >
            <span className="h line-clamp-2 break-words text-[22px] font-extrabold leading-tight">{s.name}</span>
            <span className="num mt-1 block text-[17px] font-semibold text-berry-dark">{formatBRL(priceFor(product, s, null))}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
