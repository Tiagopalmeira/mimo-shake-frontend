import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loading } from '@/components/states';
import type { Permission } from '@/lib/api/types';
import { hasAnyPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';

export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const location = useLocation();
  if (status === 'booting') return <Loading label="Abrindo o Mimo Shake…" />;
  if (status !== 'authenticated') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

/** Bloqueia a rota se o usuário não tem nenhuma das permissões. */
export function RequirePerm({ perms, children }: { perms: Permission[]; children: ReactNode }) {
  const user = useAuth((s) => s.user);
  if (perms.length && !hasAnyPerm(user, perms)) {
    return (
      <section className="card flex flex-col gap-2" role="alert">
        <h1 className="h m-0 text-2xl">Sem acesso</h1>
        <p className="m-0 text-body">Seu usuário não tem permissão para esta tela. Fale com o administrador.</p>
      </section>
    );
  }
  return <>{children}</>;
}
