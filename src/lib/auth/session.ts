import { create } from 'zustand';
import { ApiError, NetworkError, api, errorMessage } from '@/lib/api/client';
import type { LoginResponse, User } from '@/lib/api/types';
import { db, getMeta } from '@/lib/db/db';
import { syncEngine } from '@/lib/sync';
import { useSyncStatus } from '@/lib/sync/status';
import { OFFLINE_LOGIN_MESSAGES, normalizeEmail, rememberOnlineLogin, tryOfflineLogin } from './offline';

export interface AuthState {
  status: 'booting' | 'anonymous' | 'authenticated';
  user: User | null;
  /** online = tem token; offline = entrou com o verificador local */
  mode: 'online' | 'offline';
}

export const useAuth = create<AuthState>(() => ({ status: 'booting', user: null, mode: 'online' }));

api.setHandlers({
  onUser: (user) => {
    if (useAuth.getState().status === 'authenticated') useAuth.setState({ user, mode: 'online' });
    syncEngine.unblock();
  },
  onAuthLost: () => {
    // Não derruba o operador no meio de uma venda: continua no modo local e pede a senha para enviar.
    if (useAuth.getState().status === 'authenticated') {
      useAuth.setState({ mode: 'offline' });
      useSyncStatus.setState({ authNeeded: true });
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

/** Ao abrir o app: tenta recuperar a sessão online pelo cookie de refresh. */
export async function bootstrap(): Promise<void> {
  void requestPersistentStorage();
  try {
    const ok = await api.refresh();
    if (ok) {
      const user = await api.get<User>('/auth/me');
      useAuth.setState({ status: 'authenticated', user, mode: 'online' });
      syncEngine.start();
      return;
    }
  } catch {
    /* sem rede: login offline pela tela de entrada */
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
  useAuth.setState({ status: 'anonymous', user: null, mode: 'online' });
}
