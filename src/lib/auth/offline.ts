import type { User } from '@/lib/api/types';
import { type MimoDB, getMeta, getSettings, setMeta } from '@/lib/db/db';
import { PASSWORD_ITERATIONS, createVerifier, verifySecret } from './crypto';

// Login offline: só para quem já entrou online NESTE aparelho, dentro de offlineSessionHours
// desde o último login online. Guardamos apenas um verificador PBKDF2 da senha.

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function offlineLoginExpiresAt(lastOnlineLoginAt: string, offlineSessionHours: number): number {
  return new Date(lastOnlineLoginAt).getTime() + offlineSessionHours * 3_600_000;
}

export function isOfflineLoginValid(lastOnlineLoginAt: string, offlineSessionHours: number, now: number): boolean {
  const t = new Date(lastOnlineLoginAt).getTime();
  if (!Number.isFinite(t)) return false;
  return now <= offlineLoginExpiresAt(lastOnlineLoginAt, offlineSessionHours);
}

export async function rememberOnlineLogin(
  d: MimoDB,
  email: string,
  password: string,
  user: User,
  now = Date.now(),
  iterations = PASSWORD_ITERATIONS,
): Promise<void> {
  const verifier = await createVerifier(password, iterations);
  const at = new Date(now).toISOString();
  await d.authCache.put({ email: normalizeEmail(email), user, verifier, lastOnlineLoginAt: at });
  await setMeta(d, 'lastOnlineLoginAt', at);
  await setMeta(d, 'lastUserEmail', normalizeEmail(email));
}

export type OfflineLoginResult =
  | { ok: true; user: User }
  | { ok: false; reason: 'unknown' | 'expired' | 'wrong' | 'inactive' };

export async function tryOfflineLogin(d: MimoDB, email: string, password: string, now = Date.now()): Promise<OfflineLoginResult> {
  const row = await d.authCache.get(normalizeEmail(email));
  if (!row) return { ok: false, reason: 'unknown' };
  const settings = await getSettings(d);
  if (!isOfflineLoginValid(row.lastOnlineLoginAt, settings.offlineSessionHours, now)) return { ok: false, reason: 'expired' };
  if (!(await verifySecret(password, row.verifier))) return { ok: false, reason: 'wrong' };
  if (!row.user.active) return { ok: false, reason: 'inactive' };
  return { ok: true, user: row.user };
}

export const OFFLINE_LOGIN_MESSAGES: Record<'unknown' | 'expired' | 'wrong' | 'inactive', string> = {
  unknown: 'Sem internet. Este usuário ainda não entrou online neste aparelho — conecte-se para o primeiro acesso.',
  expired: 'Sem internet e o acesso offline venceu. Conecte-se à internet para entrar de novo.',
  wrong: 'E-mail ou senha incorretos.',
  inactive: 'Usuário desativado.',
};

/**
 * Sessão local para reabrir o app sem internet: o último usuário que entrou (e não tocou em "Sair"),
 * dentro de `offlineSessionHours` desde o último login online. Não pede senha — o aparelho continua
 * vendendo; as operações ficam na fila até a conexão voltar.
 */
export async function restoreLocalSession(d: MimoDB, now = Date.now()): Promise<{ user: User } | null> {
  const email = await getMeta<string>(d, 'sessionEmail');
  if (!email) return null;
  const row = await d.authCache.get(normalizeEmail(email));
  if (!row || !row.user.active) return null;
  const settings = await getSettings(d);
  if (!isOfflineLoginValid(row.lastOnlineLoginAt, settings.offlineSessionHours, now)) return null;
  return { user: row.user };
}

/** Refresh aceito pelo servidor: a sessão foi confirmada online agora (renova a validade offline). */
export async function touchOnlineSession(d: MimoDB, user: User, now = Date.now()): Promise<void> {
  const email = normalizeEmail(user.email);
  const row = await d.authCache.get(email);
  if (!row) return;
  const at = new Date(now).toISOString();
  await d.authCache.put({ ...row, user, lastOnlineLoginAt: at });
  await setMeta(d, 'lastOnlineLoginAt', at);
}
