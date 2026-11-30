import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Modal } from '@/components/Modal';
import { SyncIndicator } from '@/components/SyncIndicator';
import { Loading } from '@/components/states';
import { NAV_ITEMS } from '@/app/nav';
import { hasPerm } from '@/lib/auth/permissions';
import { logout, useAuth } from '@/lib/auth/session';
import { commands } from '@/lib/commands/commands';
import { db } from '@/lib/db/db';
import { useOpenSession, useRecentSales } from '@/lib/db/hooks';
import { formatBRL } from '@/lib/money/money';
import { useLiveQuery } from 'dexie-react-hooks';
import { OpenCashPanel } from '@/features/caixa/OpenCashPanel';
import { isSaleInProgress, useCart } from './cartStore';
import { OrderPanel } from './OrderPanel';
import { ProductGrid } from './ProductGrid';

/** PDV em tela cheia: tudo numa tela só, alvos grandes, poucos toques. */
export function PdvPage() {
  const user = useAuth((s) => s.user);
  const session = useOpenSession();
  const payments = useCart((s) => s.payments);
  const step = useCart((s) => s.step);
  const lastSale = useCart((s) => s.lastSale);
  const [saleNo, setSaleNo] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void commands.peekNextSaleNumber().then((n) => alive && setSaleNo(n));
    return () => {
      alive = false;
    };
  }, [lastSale, step, session?.id]);

  const firstName = user?.name.split(' ')[0] ?? '';

  return (
    <div className="flex h-screen min-h-[640px] flex-col bg-cream text-ink">
      <header className="app-topbar flex h-[52px] flex-none items-center gap-3 bg-cocoa px-3 text-cocoa-light sm:gap-4 sm:px-5">
        <span className="h text-lg font-extrabold">Mimo Shake</span>
        <span className="hidden truncate text-sm text-cocoa-soft sm:inline">
          {session ? `${session.registerName} · ${firstName}` : firstName}
        </span>
        <div className="flex-1" />
        <SyncIndicator />
        <button
          type="button"
          onClick={() => setSalesOpen(true)}
          className="hidden h-11 rounded-[10px] border border-cocoa-500 bg-transparent px-3.5 text-sm text-cocoa-light sm:block"
        >
          Vendas
        </button>
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="h-11 rounded-[10px] border border-cocoa-500 bg-transparent px-3.5 text-sm text-cocoa-light"
          >
            Menu
          </button>
          {menuOpen ? <PdvMenu onClose={() => setMenuOpen(false)} onSales={() => setSalesOpen(true)} /> : null}
        </div>
      </header>

      {session === undefined ? (
        <Loading />
      ) : session === null ? (
        <div className="flex flex-1 items-start overflow-auto p-4 sm:items-center">
          <OpenCashPanel />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-wrap overflow-auto lg:overflow-hidden">
          <section aria-label="Produtos" className="relative flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 overflow-auto p-4 lg:h-full">
            <ProductGrid locked={payments.length > 0} />
          </section>
          <OrderPanel saleNo={saleNo} />
        </div>
      )}
      {salesOpen ? <SalesDialog onClose={() => setSalesOpen(false)} /> : null}
    </div>
  );
}

function PdvMenu({ onClose, onSales }: { onClose: () => void; onSales: () => void }) {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const items = NAV_ITEMS.filter((n) => n.to !== '/pdv' && n.allowed(user));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
      <div role="menu" className="absolute right-0 top-12 z-50 flex w-64 flex-col rounded-2xl border border-line bg-white p-2 text-ink shadow-xl">
        <button
          role="menuitem"
          type="button"
          className="min-h-[44px] rounded-lg px-3 text-left hover:bg-line-faint sm:hidden"
          onClick={() => {
            onClose();
            onSales();
          }}
        >
          Vendas deste aparelho
        </button>
        {items.map((n) => (
          <Link key={n.to} role="menuitem" to={n.to} onClick={onClose} className="flex min-h-[44px] items-center rounded-lg px-3 text-ink no-underline hover:bg-line-faint hover:text-ink">
            {n.label}
          </Link>
        ))}
        <button
          role="menuitem"
          type="button"
          className="mt-1 min-h-[44px] rounded-lg border-t border-line-soft px-3 text-left font-semibold text-bad-ink hover:bg-line-faint"
          onClick={async () => {
            if (isSaleInProgress(useCart.getState()) && !window.confirm('Há uma venda em andamento. Sair mesmo assim? O pedido fica guardado.')) return;
            onClose();
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          Sair ({user?.name.split(' ')[0]})
        </button>
      </div>
    </>
  );
}

const STATUS_TEXT: Record<string, { text: string; cls: string }> = {
  pending: { text: 'Guardada no aparelho', cls: 'bg-line-faint text-body' },
  sending: { text: 'Enviando', cls: 'bg-info-soft text-info-ink' },
  synced: { text: 'Enviada', cls: 'bg-ok-soft text-ok-ink' },
  conflict: { text: 'Enviada · em revisão', cls: 'bg-warn-peach text-warn-brown' },
  failed: { text: 'Recusada', cls: 'bg-bad-soft text-bad-ink' },
};

/** Histórico local das vendas deste aparelho (aparece mesmo antes de sincronizar). */
export function SalesDialog({ onClose }: { onClose: () => void }) {
  const sales = useRecentSales(40);
  const statuses = useLiveQuery(
    async () => {
      const ops = await db.outbox.where('opId').anyOf(sales.map((s) => s.opId)).toArray();
      return new Map(ops.map((o) => [o.opId, o.status]));
    },
    [sales],
    new Map<string, string>(),
  );
  const user = useAuth((s) => s.user);
  return (
    <Modal title="Vendas deste aparelho" onClose={onClose} wide>
      {!sales.length ? <p className="text-muted">Nenhuma venda registrada neste aparelho ainda.</p> : null}
      <ul className="m-0 flex list-none flex-col p-0">
        {sales.map((s) => {
          const st = s.status === 'CANCELLED' ? { text: 'Cancelada', cls: 'bg-bad-soft text-bad-ink' } : STATUS_TEXT[statuses.get(s.opId) ?? 'synced'] ?? STATUS_TEXT.synced!;
          return (
            <li key={s.saleId} className="flex flex-wrap items-center gap-3 border-b border-line-faint py-3 text-sm">
              <span className="num w-12 text-muted">{new Date(s.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
              <span className="min-w-0 flex-1">
                <strong>{s.localNumber}</strong>
                {s.serverNumber ? <span className="text-muted"> · nº {s.serverNumber}</span> : null}
                <span className="block truncate text-muted">{s.items.map((i) => i.description).join(', ')}</span>
              </span>
              <span className="num font-bold">{formatBRL(s.totalCents)}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>{st.text}</span>
            </li>
          );
        })}
      </ul>
      {hasPerm(user, 'cash.open') ? (
        <p className="mb-0 mt-3 text-sm text-muted">
          Para cancelar uma venda, use <Link to="/caixa">Caixa → Vendas deste caixa</Link>.
        </p>
      ) : null}
    </Modal>
  );
}
