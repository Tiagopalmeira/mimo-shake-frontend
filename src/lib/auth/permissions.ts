import type { Permission, User } from '@/lib/api/types';

export function hasPerm(user: Pick<User, 'permissions'> | null | undefined, perm: Permission): boolean {
  return !!user?.permissions?.includes(perm);
}

export function hasAnyPerm(user: Pick<User, 'permissions'> | null | undefined, perms: Permission[]): boolean {
  return perms.some((p) => hasPerm(user, p));
}

export const ROLE_LABEL: Record<User['role'], string> = {
  ADMIN: 'Administrador',
  MANAGER: 'Gerente',
  CASHIER: 'Caixa',
  STOCK: 'Estoquista',
};
