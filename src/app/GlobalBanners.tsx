import { useCallback, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Modal } from '@/components/Modal';
import { login, useAuth } from '@/lib/auth/session';
import { useSyncStatus } from '@/lib/sync/status';
import { isSaleInProgress, useCart } from '@/features/pdv/cartStore';

/** Avisos globais: nova versão do app, sessão online expirada, aparelho bloqueado. */
export function GlobalBanners() {
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-3">
      <UpdatePrompt />
      <ReauthBanner />
      <RevokedBanner />
    </div>
  );
}

function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000);
    },
  });
  const inSale = useCart((s) => isSaleInProgress(s) || s.step === 'pay' || s.step === 'disc');
  // Nunca atualiza no meio de uma venda: o aviso só aparece com o carrinho vazio.
  if (!needRefresh || inSale) return null;
  return (
    <div role="status" className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-white shadow-xl">
      <span className="flex-1 text-sm">Nova versão do Mimo Shake disponível.</span>
      <button type="button" className="btn h-11 border border-white/40 bg-transparent text-white" onClick={() => setNeedRefresh(false)}>
        Depois
      </button>
      <button type="button" className="btn-berry h-11" onClick={() => void updateServiceWorker(true)}>
        Atualizar agora
      </button>
    </div>
  );
}

/**
 * O servidor recusou a renovação da sessão (401 definitivo — nunca por falta de rede).
 * Aviso NÃO bloqueante: o PDV continua vendendo, carrinho/fila/caixa ficam intactos; a senha só
 * serve para voltar a enviar. Não depende do status de conexão (senão o diálogo some no meio da digitação).
 */
export function ReauthBanner() {
  const authNeeded = useSyncStatus((s) => s.authNeeded);
  const online = useSyncStatus((s) => s.online);
  const user = useAuth((s) => s.user);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!authNeeded || !user) return null;
  return (
    <>
      <div role="alert" className="pointer-events-auto flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl bg-warn-soft px-4 py-3 text-warn-ink shadow-xl">
        <span className="flex-1 text-sm font-semibold">
          {online === false
            ? 'Sua sessão no servidor expirou. Pode continuar vendendo; quando a internet voltar, entre de novo para enviar o que ficou guardado.'
            : 'Sua sessão no servidor expirou. Pode continuar vendendo — digite sua senha para enviar o que ficou guardado no aparelho.'}
        </span>
        <button type="button" className="btn-dark h-11" onClick={() => setOpen(true)}>
          Entrar de novo
        </button>
      </div>
      {open ? <ReauthDialog email={user.email} onClose={close} /> : null}
    </>
  );
}

function ReauthDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    // Mesmo login do app: não navega, não limpa carrinho, fila nem caixa.
    const r = await login(email, password);
    setBusy(false);
    if (r.ok && r.mode === 'online') onClose();
    else setError(r.ok ? 'Ainda sem conexão com o servidor. Continue vendendo e tente de novo quando a internet voltar.' : r.message);
  }
  return (
    <Modal title="Entrar de novo" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="m-0 text-sm text-body">{email}</p>
        <label className="flex flex-col gap-1">
          <span className="lbl">Senha</span>
          <input
            className="in"
            type="password"
            autoComplete="current-password"
            data-autofocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="submit" className="btn-dark h-12" disabled={busy || !password}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </Modal>
  );
}

function RevokedBanner() {
  const revoked = useSyncStatus((s) => s.deviceRevoked);
  if (!revoked) return null;
  return (
    <div role="alert" className="pointer-events-auto w-full max-w-xl rounded-2xl bg-bad-soft px-4 py-3 text-sm font-semibold text-bad-ink shadow-xl">
      Este aparelho foi bloqueado pelo administrador. As operações guardadas não serão enviadas até ele ser reativado.
    </div>
  );
}
