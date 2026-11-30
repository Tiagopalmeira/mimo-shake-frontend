import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { PaymentLine } from '@/lib/money/payment';
import { newId } from '@/lib/util/id';
import type { AppliedDiscount, CartItem } from './cartMath';

export type PdvStep = 'cart' | 'pay' | 'disc' | 'done';

export interface LastSale {
  saleId: string;
  localNumber: string;
  totalCents: number;
  changeCents: number;
  payments: PaymentLine[];
  opId: string;
}

interface CartState {
  items: CartItem[];
  discount: AppliedDiscount | null;
  payments: PaymentLine[];
  step: PdvStep;
  lastSale: LastSale | null;
  addItem: (item: Omit<CartItem, 'itemId'>) => void;
  setQty: (itemId: string, qty: number) => void;
  remove: (itemId: string) => void;
  clear: () => void;
  setDiscount: (d: AppliedDiscount | null) => void;
  addPayment: (p: Omit<PaymentLine, 'paymentId'>) => void;
  removePayment: (paymentId: string) => void;
  setStep: (s: PdvStep) => void;
  finish: (sale: LastSale) => void;
  newSale: () => void;
}

const safeStorage = createJSONStorage(() => {
  try {
    return window.localStorage;
  } catch {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }
});

/** Carrinho do PDV. Persistido no aparelho para sobreviver a um recarregamento no meio da venda. */
export const useCart = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      discount: null,
      payments: [],
      step: 'cart',
      lastSale: null,
      addItem: (item) =>
        set((s) => {
          // unidade igual (mesmo produto/variante) soma quantidade; peso sempre vira linha nova
          if (item.saleType === 'UNIT') {
            const same = s.items.find(
              (i) => i.saleType === 'UNIT' && i.productId === item.productId && i.variantId === item.variantId && i.unitPriceCents === item.unitPriceCents,
            );
            if (same) {
              return { items: s.items.map((i) => (i === same ? { ...i, quantity: Math.min(i.quantity + item.quantity, 99) } : i)), step: 'cart' };
            }
          }
          return { items: [...s.items, { ...item, itemId: newId() }], step: 'cart' };
        }),
      setQty: (itemId, qty) =>
        set((s) => ({ items: s.items.map((i) => (i.itemId === itemId ? { ...i, quantity: Math.max(1, Math.min(99, qty)) } : i)) })),
      remove: (itemId) => set((s) => ({ items: s.items.filter((i) => i.itemId !== itemId) })),
      clear: () => set({ items: [], discount: null, payments: [], step: 'cart' }),
      setDiscount: (discount) => set({ discount, step: 'cart' }),
      addPayment: (p) => set((s) => ({ payments: [...s.payments, { ...p, paymentId: newId() }] })),
      removePayment: (paymentId) => set((s) => ({ payments: s.payments.filter((p) => p.paymentId !== paymentId) })),
      setStep: (step) => set({ step }),
      finish: (lastSale) => set({ items: [], discount: null, payments: [], step: 'done', lastSale }),
      newSale: () => set({ step: 'cart', lastSale: null }),
    }),
    { name: 'mimo-shake-cart', storage: safeStorage, version: 1 },
  ),
);

/** Há uma venda em andamento? (bloqueia a atualização do app) */
export function isSaleInProgress(s: Pick<CartState, 'items' | 'payments'>): boolean {
  return s.items.length > 0 || s.payments.length > 0;
}
