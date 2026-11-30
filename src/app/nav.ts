import type { Permission, User } from '@/lib/api/types';
import { hasAnyPerm } from '@/lib/auth/permissions';

export interface NavItem {
  to: string;
  label: string;
  /** basta ter uma destas permissões; vazio = qualquer usuário logado */
  perms: Permission[];
  allowed: (user: User | null) => boolean;
}

function item(to: string, label: string, perms: Permission[]): NavItem {
  return { to, label, perms, allowed: (u) => !!u && (perms.length === 0 || hasAnyPerm(u, perms)) };
}

export const NAV_ITEMS: NavItem[] = [
  item('/pdv', 'PDV', ['sale.create']),
  item('/dashboard', 'Dashboard', ['reports.view']),
  item('/relatorio', 'Relatório do dia', ['reports.view']),
  item('/caixa', 'Caixa', ['cash.open', 'cash.movement', 'cash.close', 'reports.view']),
  item('/produtos', 'Produtos', ['catalog.manage']),
  item('/estoque', 'Estoque', ['stock.view']),
  item('/contas', 'Contas a pagar', ['payables.manage']),
  item('/sincronizacao', 'Sincronização', []),
  item('/usuarios', 'Usuários e permissões', ['users.manage']),
  item('/configuracoes', 'Configurações', ['settings.manage']),
];

/** Primeira tela que o usuário pode abrir. */
export function landingPath(user: User | null): string {
  return NAV_ITEMS.find((n) => n.allowed(user))?.to ?? '/sincronizacao';
}
