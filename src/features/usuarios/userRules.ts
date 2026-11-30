import type { Role, User } from '@/lib/api/types';

export const ROLES: Role[] = ['ADMIN', 'MANAGER', 'CASHIER', 'STOCK'];

/**
 * O que o usuário logado pode fazer no formulário (espelha a regra do servidor):
 * só ADMIN cria/promove ADMIN ou altera um ADMIN; ninguém muda o próprio perfil nem se desativa.
 */
export function userFormRules(me: Pick<User, 'id' | 'role'> | null, target: Pick<User, 'id' | 'role'> | null) {
  const meIsAdmin = me?.role === 'ADMIN';
  const isSelf = !!target && target.id === me?.id;
  const readOnly = !!target && target.role === 'ADMIN' && !meIsAdmin;
  return {
    roles: meIsAdmin ? ROLES : ROLES.filter((r) => r !== 'ADMIN'),
    readOnly,
    canChangeRole: !readOnly && !isSelf,
    canDeactivate: !readOnly && !isSelf,
  };
}
