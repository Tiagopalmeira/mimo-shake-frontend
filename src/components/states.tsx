import type { ReactNode } from 'react';
import { errorMessage, isNetworkError } from '@/lib/api/client';

interface QueryLike<T> {
  data: T | undefined;
  error: unknown;
  isPending: boolean;
  refetch: () => unknown;
}

/** Carregando / sem internet / erro / conteúdo, para telas que leem direto da API. */
export function QueryView<T>({
  query,
  children,
  offlineText,
  loadingLabel,
}: {
  query: QueryLike<T>;
  children: (data: T) => ReactNode;
  offlineText?: string;
  loadingLabel?: string;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) {
    if (isNetworkError(query.error)) {
      return (
        <div className="flex flex-col items-start gap-3">
          <OfflineNotice>{offlineText}</OfflineNotice>
          <button type="button" className="btn-ghost" onClick={() => void query.refetch()}>
            Tentar de novo
          </button>
        </div>
      );
    }
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <Loading label={loadingLabel} />;
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 p-6 text-muted">
      <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-line-strong border-t-berry" aria-hidden="true" />
      {label}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl bg-bad-soft p-5 text-bad-ink">
      <strong>Não foi possível carregar.</strong>
      <span className="text-sm">{errorMessage(error)}</span>
      {onRetry ? (
        <button type="button" className="btn-ghost" onClick={onRetry}>
          Tentar de novo
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-muted">{children}</p>;
}

export function OfflineNotice({ children }: { children?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col gap-1 rounded-2xl bg-line-faint p-5 text-body">
      <strong className="text-ink">Sem internet</strong>
      <span className="text-sm">
        {children ?? 'Esta tela precisa de conexão com o servidor. As vendas e o caixa continuam funcionando normalmente.'}
      </span>
    </div>
  );
}

export function Toast({ message, tone = 'ok', onClose }: { message: string | null; tone?: 'ok' | 'bad' | 'info'; onClose?: () => void }) {
  if (!message) return null;
  const cls =
    tone === 'ok' ? 'bg-ok-soft text-ok-ink' : tone === 'bad' ? 'bg-bad-soft text-bad-ink' : 'bg-info-soft text-info-ink';
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`flex items-start justify-between gap-3 rounded-xl px-4 py-3 font-semibold ${cls}`}>
      <span>{message}</span>
      {onClose ? (
        <button type="button" className="-my-2 h-11 px-2 font-semibold opacity-80" aria-label="Fechar aviso" onClick={onClose}>
          ✕
        </button>
      ) : null}
    </div>
  );
}

export function LocalDataBadge() {
  return (
    <span className="rounded-full bg-line-faint px-3 py-1 text-xs font-bold text-body">Dados locais · sem conexão</span>
  );
}
