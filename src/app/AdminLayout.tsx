import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { SyncIndicator } from '@/components/SyncIndicator';
import { ROLE_LABEL } from '@/lib/auth/permissions';
import { logout, useAuth } from '@/lib/auth/session';
import { NAV_ITEMS } from './nav';

/** Layout das telas administrativas: menu escuro à esquerda (empilha no celular). */
export function AdminLayout() {
  const user = useAuth((s) => s.user);
  const mode = useAuth((s) => s.mode);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const items = NAV_ITEMS.filter((n) => n.allowed(user));

  return (
    <div className="flex min-h-screen flex-wrap bg-cream text-ink">
      <nav aria-label="Menu" className="box-border flex w-full flex-col gap-0.5 bg-cocoa px-3.5 py-3 md:w-[232px] md:flex-none md:py-5">
        <div className="flex items-center justify-between md:block">
          <span className="h px-3 pb-0 text-xl font-bold text-cocoa-light md:block md:pb-4">Mimo Shake</span>
          <button
            type="button"
            className="h-11 rounded-[10px] border border-cocoa-500 bg-transparent px-3.5 text-sm text-cocoa-light md:hidden"
            aria-expanded={open}
            aria-controls="admin-menu"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Fechar' : 'Menu'}
          </button>
        </div>
        <div id="admin-menu" className={`${open ? 'flex' : 'hidden'} flex-col gap-0.5 pt-2 md:flex md:pt-0`}>
          {items.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex min-h-[40px] items-center rounded-lg px-3 py-2 text-sm no-underline ${
                  isActive ? 'bg-berry-nav font-bold text-cocoa hover:text-cocoa' : 'text-cocoa-text hover:bg-cocoa-700 hover:text-white'
                }`
              }
            >
              {n.label}
            </NavLink>
          ))}
          <div className="mt-4 flex flex-col gap-1 border-t border-cocoa-700 px-1 pt-3 text-[13px] text-cocoa-soft">
            <span className="px-2">
              {user?.name} · {user ? ROLE_LABEL[user.role] : ''}
              {mode === 'offline' ? ' · modo offline' : ''}
            </span>
            <button
              type="button"
              className="min-h-[40px] rounded-lg px-2 text-left text-cocoa-text hover:bg-cocoa-700 hover:text-white"
              onClick={async () => {
                await logout();
                navigate('/login', { replace: true });
              }}
            >
              Sair
            </button>
          </div>
        </div>
      </nav>
      <div className="flex min-w-0 flex-[999_1_560px] flex-col">
        <header className="app-topbar flex min-h-[52px] items-center justify-end gap-3 border-b border-line bg-white/60 px-4 md:px-8">
          <SyncIndicator tone="light" />
        </header>
        <main className="print-full box-border flex w-full max-w-[1180px] flex-col gap-5 px-4 pb-10 pt-6 md:px-8 md:pt-7">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
