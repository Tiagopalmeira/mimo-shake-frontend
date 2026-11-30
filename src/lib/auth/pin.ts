import type { Approver, Permission } from '@/lib/api/types';
import { verifySecret } from './crypto';

// PIN de gerente conferido no aparelho (funciona offline) contra os verificadores do /sync/pull.

export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCK_MS = 60_000;

let failures = 0;
let lockedUntil = 0;

export function pinLockRemainingMs(now = Date.now()): number {
  return Math.max(0, lockedUntil - now);
}

export function resetPinLock(): void {
  failures = 0;
  lockedUntil = 0;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/** Procura, entre os aprovadores com a permissão, aquele cujo PIN confere. */
export async function findApproverByPin(approvers: Approver[], pin: string, permission: Permission): Promise<Approver | null> {
  for (const a of approvers) {
    if (!a.pin || !a.permissions.includes(permission)) continue;
    if (await verifySecret(pin, a.pin)) return a;
  }
  return null;
}

export type PinCheck = { ok: true; approver: Approver } | { ok: false; message: string };

/** Confere o PIN com bloqueio após tentativas erradas seguidas. */
export async function checkManagerPin(
  approvers: Approver[],
  pin: string,
  permission: Permission,
  now = Date.now(),
): Promise<PinCheck> {
  const wait = pinLockRemainingMs(now);
  if (wait > 0) return { ok: false, message: `Muitas tentativas. Aguarde ${Math.ceil(wait / 1000)} s.` };
  if (!isValidPinFormat(pin)) return { ok: false, message: 'O PIN tem de 4 a 6 dígitos.' };
  if (!approvers.some((a) => a.pin && a.permissions.includes(permission))) {
    return { ok: false, message: 'Nenhum gerente com PIN neste aparelho. Sincronize com a internet.' };
  }
  const approver = await findApproverByPin(approvers, pin, permission);
  if (approver) {
    failures = 0;
    return { ok: true, approver };
  }
  failures++;
  if (failures >= MAX_PIN_ATTEMPTS) {
    lockedUntil = now + PIN_LOCK_MS;
    failures = 0;
  }
  return { ok: false, message: 'PIN não confere ou sem permissão para aprovar.' };
}
