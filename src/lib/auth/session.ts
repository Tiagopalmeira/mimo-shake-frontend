import { create } from 'zustand';
import { ApiError, NetworkError, api, errorMessage } from '@/lib/api/client';
import type { LoginResponse, User } from '@/lib/api/types';
import { db, getMeta, setMeta } from '@/lib/db/db';
import { syncEngine } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/status';
import { OFFLINE_LOGIN_MESSAGES, normalizeEmail, rememberOnlineLogin, restoreLocalSession, touchOnlineSession, tryOfflineLogin } from './offline';

export interface AuthState {
  status: 'booting' | 'anonymous' | 'authenticated';
  user: User | null;
  /** online = tem token; offline = entrou com o verificador local */
  mode: 'online' | 'offline';
}

export const useAuth = create<AuthState>(() => ({ status: 'booting', user: null, mode: 'online' }));

/** código do último refresh recusado pelo servidor (ex.: USER_INACTIVE, DEVICE_REVOKED) */
let lastAuthLostCode: string | null = null;

api.setHandlers({
  onUser: (user) => {
    if (useAuth.getState().status === 'authenticated') useAuth.setState({ user, mode: 'online' });
    useSyncStatus.setState({ authNeeded: false });
    syncEngine.unblock();
    // refresh aceito pelo servidor = sessão confirmada online: renova a validade do acesso offline
    void touchOnlineSession(db, user).catch(() => undefined);
  },
  onAuthLost: (err) => {
    lastAuthLostCode = err.code ?? null;
    // Só chega aqui quando o SERVIDOR recusou o refresh (401/403) — nunca por falta de rede.
    // Não derruba o operador: continua no modo local (carrinho, outbox e caixa intactos) e um aviso
    // não bloqueante pede a senha para voltar a enviar.
    if (useAuth.getState().status === 'authenticated') {
      useAuth.setState({ mode: 'offline' });
      if (err.code === 'DEVICE_REVOKED') useSyncStatus.setState({ deviceRevoked: true });
      else useSyncStatus.setState({ authNeeded: true });
    }
  },
});

async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    /* navegador sem suporte */
  }
}

/** Quanto o boot espera o refresh antes de abrir o app no modo local (o refresh continua em segundo plano). */
export const BOOT_REFRESH_WAIT_MS = 2500;

type RefreshOutcome = 'ok' | 'rejected' | 'unreachable';

async function refreshOutcome(waitMs: number): Promise<RefreshOutcome> {
  const attempt = api.refresh().then(
    (ok): RefreshOutcome => (ok ? 'ok' : 'rejected'),
    (): RefreshOutcome => 'unreachable', // sem rede, timeout, 5xx, 429…
  );
  if (!Number.isFinite(waitMs)) return attempt;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RefreshOutcome>((r) => {
    timer = setTimeout(() => r('unreachable'), waitMs);
  });
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ao abrir o app (inclusive recarregado sem internet):
 * 1. se o refresh por cookie funciona → sessão online;
 * 2. senão, se há sessão local válida (último login online há menos de `offlineSessionHours`, sem "Sair")
 *    → entra no modo local SEM pedir senha; o refresh é tentado de novo sozinho quando a conexão voltar;
 * 3. só sem sessão local válida vai para a tela de entrada.
 */
export async function bootstrap(): Promise<void> {
  void requestPersistentStorage();
  const local = await restoreLocalSession(db).catch(() => null);
  const outcome = await refreshOutcome(local ? BOOT_REFRESH_WAIT_MS : Number.POSITIVE_INFINITY);
  if (outcome === 'ok') {
    try {
      const user = await api.get<User>('/auth/me');
      await setMeta(db, 'sessionEmail', normalizeEmail(user.email));
      useAuth.setState({ status: 'authenticated', user, mode: 'online' });
      syncEngine.start();
      return;
    } catch {
      /* caiu a rede entre o refresh e o /auth/me: segue com a sessão local, se houver */
    }
  }
  if (local && outcome === 'rejected' && (lastAuthLostCode === 'USER_INACTIVE' || lastAuthLostCode === 'DEVICE_REVOKED')) {
    // usuário desativado / aparelho bloqueado: aí sim a sessão local acaba
    await db.meta.delete('sessionEmail').catch(() => undefined);
    useAuth.setState({ status: 'anonymous', user: null, mode: 'online' });
    return;
  }
  if (local) {
    useAuth.setState({ status: 'authenticated', user: local.user, mode: api.hasToken() ? 'online' : 'offline' });
    // o servidor recusou o cookie: aviso não bloqueante para digitar a senha (o app segue funcionando)
    if (outcome === 'rejected') useSyncStatus.setState({ authNeeded: true });
    syncEngine.start();
    return;
  }
  useAuth.setState({ status: 'anonymous', user: null });
}

export type LoginResult = { ok: true; mode: 'online' | 'offline' } | { ok: false; message: string };

export async function login(email: string, password: string, deviceName?: string): Promise<LoginResult> {
  const deviceId = await getMeta<string>(db, 'deviceId');
  const savedName = await getMeta<string>(db, 'deviceName');
  try {
    const res = await api.post<LoginResponse>(
      '/auth/login',
      {
        email: normalizeEmail(email),
        password,
        deviceName: (deviceName || savedName || 'Caixa').trim(),
        ...(deviceId ? { deviceId } : {}),
      },
      { auth: false, retryOn401: false, timeoutMs: 15_000 },
    );
    api.setToken(res.accessToken);
    await syncEngine.recordDevice(res.device);
    await rememberOnlineLogin(db, email, password, res.user);
    await setMeta(db, 'sessionEmail', normalizeEmail(email));
    useAuth.setState({ status: 'authenticated', user: res.user, mode: 'online' });
    useSyncStatus.setState({ online: true });
    syncEngine.unblock();
    syncEngine.online = true;
    await syncEngine.pull();
    syncEngine.start();
    syncEngine.kick();
    return { ok: true, mode: 'online' };
  } catch (e) {
    if (e instanceof NetworkError || (e instanceof ApiError && e.status >= 500)) {
      const r = await tryOfflineLogin(db, email, password);
      if (r.ok) {
        await setMeta(db, 'sessionEmail', normalizeEmail(email));
        useAuth.setState({ status: 'authenticated', user: r.user, mode: 'offline' });
        useSyncStatus.setState({ online: false });
        syncEngine.start();
        return { ok: true, mode: 'offline' };
      }
      return { ok: false, message: OFFLINE_LOGIN_MESSAGES[r.reason] };
    }
    if (e instanceof ApiError && e.code === 'DEVICE_REVOKED') {
      return { ok: false, message: 'Este aparelho foi bloqueado pelo administrador.' };
    }
    if (e instanceof ApiError && (e.status === 401 || e.status === 400)) {
      return { ok: false, message: e.status === 401 ? 'E-mail ou senha incorretos.' : e.message };
    }
    return { ok: false, message: errorMessage(e) };
  }
}

export async function logout(): Promise<void> {
  try {
    if (api.hasToken()) await api.post('/auth/logout', undefined, { retryOn401: false, timeoutMs: 5000 });
  } catch {
    /* offline: o cookie expira sozinho */
  }
  api.setToken(null);
  syncEngine.stop();
  // "Sair" encerra a sessão local: reabrir o app offline volta a pedir a senha.
  await db.meta.delete('sessionEmail').catch(() => undefined);
  useAuth.setState({ status: 'anonymous', user: null, mode: 'online' });
}
