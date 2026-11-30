import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Approver, User } from '@/lib/api/types';
import { MimoDB } from '@/lib/db/db';
import { PASSWORD_ITERATIONS, bytesToBase64, createVerifier, pbkdf2, verifySecret } from './crypto';
import { isOfflineLoginValid, rememberOnlineLogin, tryOfflineLogin } from './offline';
import { MAX_PIN_ATTEMPTS, checkManagerPin, findApproverByPin, resetPinLock } from './pin';

describe('verificador PBKDF2-SHA256', () => {
  it('usa pelo menos 310 mil iterações por padrão e salt aleatório', async () => {
    expect(PASSWORD_ITERATIONS).toBeGreaterThanOrEqual(310_000);
    const a = await createVerifier('senha-forte-123');
    const b = await createVerifier('senha-forte-123');
    expect(a.iterations).toBe(PASSWORD_ITERATIONS);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifySecret('senha-forte-123', a)).toBe(true);
    expect(await verifySecret('senha-errada', a)).toBe(false);
  });

  it('PIN: cria e confere', async () => {
    const v = await createVerifier('4321', 1000);
    expect(await verifySecret('4321', v)).toBe(true);
    expect(await verifySecret('1234', v)).toBe(false);
    expect(await verifySecret('', v)).toBe(false);
  });

  it('confere um verificador gerado pelo servidor (salt/hash base64, iterações dadas)', async () => {
    const salt = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    const hash = await pbkdf2('2468', salt, 5000);
    const serverVerifier = { salt: bytesToBase64(salt), hash: bytesToBase64(hash), iterations: 5000 };
    expect(await verifySecret('2468', serverVerifier)).toBe(true);
    expect(await verifySecret('2469', serverVerifier)).toBe(false);
  });
});

describe('PIN de gerente', () => {
  let approvers: Approver[];
  beforeEach(async () => {
    resetPinLock();
    approvers = [
      { userId: 'cx', name: 'Bruno', permissions: ['sale.create'], pin: await createVerifier('1111', 1000) },
      { userId: 'gm', name: 'Carlos', permissions: ['sale.discount.approve', 'cash.approve', 'sale.cancel'], pin: await createVerifier('2222', 1000) },
      { userId: 'sem', name: 'Sem PIN', permissions: ['cash.approve'], pin: null },
    ];
  });

  it('encontra o aprovador certo e exige a permissão', async () => {
    expect((await findApproverByPin(approvers, '2222', 'cash.approve'))?.userId).toBe('gm');
    expect(await findApproverByPin(approvers, '1111', 'cash.approve')).toBeNull(); // PIN válido, sem permissão
    const ok = await checkManagerPin(approvers, '2222', 'sale.discount.approve');
    expect(ok.ok && ok.approver.name).toBe('Carlos');
  });

  it('bloqueia após tentativas erradas seguidas', async () => {
    for (let i = 0; i < MAX_PIN_ATTEMPTS; i++) expect((await checkManagerPin(approvers, '9999', 'cash.approve', 0)).ok).toBe(false);
    const locked = await checkManagerPin(approvers, '2222', 'cash.approve', 1000);
    expect(locked.ok).toBe(false);
    expect(!locked.ok && locked.message).toContain('Aguarde');
    expect((await checkManagerPin(approvers, '2222', 'cash.approve', 61_000)).ok).toBe(true);
  });

  it('formato inválido não conta como tentativa', async () => {
    const r = await checkManagerPin(approvers, '12', 'cash.approve');
    expect(r.ok).toBe(false);
  });
});

describe('login offline', () => {
  let d: MimoDB;
  const user: User = { id: 'u1', name: 'Ana', email: 'ana@loja.com', role: 'CASHIER', permissions: ['sale.create'], active: true };
  beforeEach(async () => {
    d = new MimoDB(`auth-${Math.random()}`);
    await d.open();
  });
  afterEach(async () => {
    d.close();
    await d.delete();
  });

  it('validade conta a partir do último login online', () => {
    const at = '2026-11-30T12:00:00.000Z';
    const t = new Date(at).getTime();
    expect(isOfflineLoginValid(at, 72, t + 71 * 3_600_000)).toBe(true);
    expect(isOfflineLoginValid(at, 72, t + 72 * 3_600_000)).toBe(true);
    expect(isOfflineLoginValid(at, 72, t + 72 * 3_600_000 + 1)).toBe(false);
    expect(isOfflineLoginValid('lixo', 72, t)).toBe(false);
  });

  it('entra offline com a senha certa, dentro do prazo das configurações', async () => {
    const t0 = new Date('2026-11-30T12:00:00Z').getTime();
    await rememberOnlineLogin(d, 'Ana@Loja.com ', 'segredo123', user, t0, 1000);
    await d.settings.put({ key: 'current', storeName: 'x', negativeStockPolicy: 'ALLOW', discountApprovalPercent: 10, offlineSessionHours: 24 });
    expect(await tryOfflineLogin(d, 'ana@loja.com', 'segredo123', t0 + 3_600_000)).toEqual({ ok: true, user });
    expect(await tryOfflineLogin(d, 'ana@loja.com', 'errada', t0 + 3_600_000)).toEqual({ ok: false, reason: 'wrong' });
    expect(await tryOfflineLogin(d, 'ana@loja.com', 'segredo123', t0 + 25 * 3_600_000)).toEqual({ ok: false, reason: 'expired' });
    expect(await tryOfflineLogin(d, 'outro@loja.com', 'segredo123', t0)).toEqual({ ok: false, reason: 'unknown' });
    const row = await d.authCache.get('ana@loja.com');
    expect(JSON.stringify(row)).not.toContain('segredo123');
  });
});
