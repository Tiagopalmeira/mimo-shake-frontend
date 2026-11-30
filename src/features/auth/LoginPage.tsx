import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { landingPath } from '@/app/nav';
import { login, useAuth } from '@/lib/auth/session';
import { db, getMeta } from '@/lib/db/db';

export function LoginPage() {
  const status = useAuth((s) => s.status);
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [firstTime, setFirstTime] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const [deviceId, lastEmail] = await Promise.all([getMeta<string>(db, 'deviceId'), getMeta<string>(db, 'lastUserEmail')]);
      setFirstTime(!deviceId);
      if (lastEmail) setEmail((e) => e || lastEmail);
    })();
  }, []);

  if (status === 'authenticated' && user) return <Navigate to={from && from !== '/login' ? from : landingPath(user)} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await login(email, password, firstTime ? deviceName : undefined);
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    const u = useAuth.getState().user;
    navigate(from && from !== '/login' ? from : landingPath(u), { replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-4">
      <form onSubmit={submit} className="card flex w-full max-w-sm flex-col gap-4" aria-label="Entrar">
        <div className="flex items-center gap-3">
          <img src="/icons/icon-192.png" alt="" width={48} height={48} className="rounded-xl" />
          <div>
            <h1 className="h m-0 text-[28px] font-extrabold">Mimo Shake</h1>
            <p className="m-0 text-sm text-muted">Entre para vender e gerenciar a loja</p>
          </div>
        </div>
        <label className="flex flex-col gap-1">
          <span className="lbl">E-mail</span>
          <input className="in" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="lbl">Senha</span>
          <input className="in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {firstTime ? (
          <label className="flex flex-col gap-1">
            <span className="lbl">Nome deste aparelho</span>
            <input
              className="in"
              required
              maxLength={40}
              placeholder="Ex.: Caixa 01, Tablet do balcão"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
            />
            <span className="text-xs text-muted">Primeiro acesso neste aparelho: ele será registrado na loja.</span>
          </label>
        ) : null}
        {error ? (
          <div role="alert" className="rounded-xl bg-bad-soft px-3.5 py-3 text-sm font-semibold text-bad-ink">
            {error}
          </div>
        ) : null}
        <button type="submit" className="btn-dark h-[52px] text-base" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <p className="m-0 text-xs leading-relaxed text-muted">
          Sem internet? Quem já entrou neste aparelho pode entrar offline por um tempo limitado. As vendas ficam guardadas e
          são enviadas quando a conexão voltar.
        </p>
      </form>
    </div>
  );
}
