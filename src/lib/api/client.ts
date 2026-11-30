import type { ApiErrorBody, RefreshResponse, User } from './types';

/** Erro HTTP com corpo do contrato: { statusCode, message, code } */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body: ApiErrorBody | null;
  constructor(status: number, body: ApiErrorBody | null) {
    const msg = body?.message;
    super(Array.isArray(msg) ? msg.join(' · ') : msg || `Erro ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.code;
    this.body = body;
  }
}

/** Falha de rede / timeout: o servidor não respondeu. */
export class NetworkError extends Error {
  constructor(message = 'Sem conexão com o servidor') {
    super(message);
    this.name = 'NetworkError';
  }
}

export function isNetworkError(e: unknown): e is NetworkError {
  return e instanceof NetworkError;
}

/** 5xx ou rede: vale tentar de novo depois. */
export function isRetryable(e: unknown): boolean {
  return e instanceof NetworkError || (e instanceof ApiError && e.status >= 500);
}

export function errorMessage(e: unknown): string {
  if (e instanceof NetworkError) return 'Sem conexão com o servidor. Tente de novo quando a internet voltar.';
  if (e instanceof Error) return e.message;
  return 'Algo deu errado.';
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** envia o Bearer token (padrão true) */
  auth?: boolean;
  timeoutMs?: number;
  /** em 401, tenta /auth/refresh uma vez e repete (padrão true) */
  retryOn401?: boolean;
}

export interface ApiClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  /** usuário atualizado após refresh */
  onUser?: (user: User) => void;
  /** o servidor RECUSOU o refresh (401/403): sessão online perdida. Rede/5xx nunca chamam isto. */
  onAuthLost?: (error: ApiError) => void;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(opts: ApiClientOptions) {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '');
  const doFetch: typeof fetch = (...args) => (opts.fetchImpl ?? globalThis.fetch)(...args);
  // Token de acesso SOMENTE em memória (nunca em localStorage).
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;
  let onUser = opts.onUser;
  let onAuthLost = opts.onAuthLost;

  async function send(path: string, o: RequestOptions): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 20_000);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    try {
      return await doFetch(`${baseUrl}${path}`, {
        method: o.method ?? 'GET',
        headers,
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
        credentials: 'include',
        signal: ctrl.signal,
      });
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
  }

  async function parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const body =
        data && typeof data === 'object'
          ? (data as ApiErrorBody)
          : { statusCode: res.status, message: res.statusText || `Erro ${res.status}` };
      throw new ApiError(res.status, body);
    }
    return data as T;
  }

  /**
   * Renova o token pelo cookie httpOnly.
   * - true: renovado;
   * - false: o servidor recusou de forma definitiva (401/403) → `onAuthLost`;
   * - lança NetworkError (sem rede/timeout) ou ApiError (5xx, 429…): falha passageira — NUNCA pede senha por isso.
   */
  async function refresh(): Promise<boolean> {
    if (!refreshing) {
      refreshing = (async () => {
        try {
          // Timeout generoso: servidor "acordando" (cold start) não pode virar sessão perdida.
          const res = await send('/auth/refresh', { method: 'POST', auth: false, timeoutMs: 25_000 });
          const data = await parse<RefreshResponse>(res);
          accessToken = data.accessToken;
          onUser?.(data.user);
          return true;
        } catch (e) {
          if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
            accessToken = null;
            onAuthLost?.(e);
            return false;
          }
          throw e;
        } finally {
          refreshing = null;
        }
      })();
    }
    return refreshing;
  }

  async function request<T>(path: string, o: RequestOptions = {}): Promise<T> {
    const res = await send(path, o);
    if (res.status === 401 && o.auth !== false && o.retryOn401 !== false) {
      const ok = await refresh();
      if (ok) return parse<T>(await send(path, o));
    }
    return parse<T>(res);
  }

  /** Conectividade real: GET /health com timeout curto. */
  async function health(timeoutMs = 3000): Promise<boolean> {
    try {
      const res = await send('/health', { auth: false, timeoutMs });
      if (!res.ok) return false;
      const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      return data?.ok === true;
    } catch {
      return false;
    }
  }

  return {
    baseUrl,
    request,
    refresh,
    health,
    get: <T>(path: string, o?: Omit<RequestOptions, 'method' | 'body'>) => request<T>(path, { ...o, method: 'GET' }),
    post: <T>(path: string, body?: unknown, o?: Omit<RequestOptions, 'method' | 'body'>) =>
      request<T>(path, { ...o, method: 'POST', body }),
    put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
    patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
    setToken(t: string | null) {
      accessToken = t;
    },
    getToken: () => accessToken,
    hasToken: () => accessToken !== null,
    setHandlers(h: { onUser?: (u: User) => void; onAuthLost?: (e: ApiError) => void }) {
      onUser = h.onUser ?? onUser;
      onAuthLost = h.onAuthLost ?? onAuthLost;
    },
  };
}

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:3000';

export const api = createApiClient({ baseUrl: API_URL });
