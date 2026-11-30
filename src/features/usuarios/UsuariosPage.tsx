import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QueryView, Toast } from '@/components/states';
import { api, errorMessage } from '@/lib/api/client';
import type { Role, User } from '@/lib/api/types';
import { ROLE_LABEL } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import { userFormRules } from './userRules';

const ROLE_HINT: Record<Role, string> = {
  ADMIN: 'Tudo, inclusive configurações',
  MANAGER: 'Tudo, menos configurações · aprova com PIN',
  CASHIER: 'Vende, dá desconto até o limite, abre e fecha o caixa',
  STOCK: 'Vê e lança estoque',
};

export default function UsuariosPage() {
  const q = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/users') });
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h m-0 text-[32px]">Usuários e permissões</h1>
        <button type="button" className="btn-dark h-12 px-5" onClick={() => setEditing('new')}>
          + Novo usuário
        </button>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
      <div className="flex flex-wrap items-start gap-5">
        <section className="flex flex-[1_1_380px] flex-col gap-2" aria-label="Usuários">
          <QueryView query={q} offlineText="O cadastro de usuários precisa de internet.">
            {(users) =>
              users.length ? (
                <>
                  {users.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setEditing(u)}
                      aria-pressed={editing !== 'new' && editing?.id === u.id}
                      className={`flex items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-left text-ink ${
                        editing !== 'new' && editing?.id === u.id ? 'border-2 border-berry' : 'border border-line'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-bold">{u.name}</span>
                        <span className="block truncate text-[13px] text-muted">{u.email}</span>
                      </span>
                      <span className="rounded-full bg-line-faint px-2.5 py-0.5 text-xs font-bold text-body">{ROLE_LABEL[u.role]}</span>
                      {!u.active ? <span className="rounded-full bg-bad-soft px-2.5 py-0.5 text-xs font-bold text-bad-ink">Inativo</span> : null}
                    </button>
                  ))}
                </>
              ) : (
                <p className="text-muted">Nenhum usuário.</p>
              )
            }
          </QueryView>
        </section>
        {editing ? (
          <UserForm
            key={editing === 'new' ? 'new' : editing.id}
            user={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={(msg) => {
              setToast(msg);
              setEditing(null);
            }}
          />
        ) : null}
      </div>
    </>
  );
}

function UserForm({ user, onClose, onSaved }: { user: User | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const qc = useQueryClient();
  const me = useAuth((s) => s.user);
  const rules = userFormRules(me, user);
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'CASHIER');
  const [active, setActive] = useState(user?.active ?? true);
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const pinOk = pin === '' || /^\d{4,6}$/.test(pin);
  const pwOk = user ? password === '' || password.length >= 8 : password.length >= 8;
  const ok = !rules.readOnly && name.trim().length > 1 && (user || /\S+@\S+\.\S+/.test(email)) && pinOk && pwOk && rules.roles.includes(role);
  const save = useMutation({
    mutationFn: () =>
      user
        ? api.patch<User>(`/users/${user.id}`, {
            ...(name.trim() !== user.name ? { name: name.trim() } : {}),
            ...(role !== user.role ? { role } : {}),
            ...(active !== user.active ? { active } : {}),
            ...(password ? { password } : {}),
            ...(pin ? { pin } : {}),
          })
        : api.post<User>('/users', { name: name.trim(), email: email.trim().toLowerCase(), password, role, ...(pin ? { pin } : {}) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      onSaved(user ? `${name.trim()}: alterações salvas. Os aparelhos recebem na próxima sincronização.` : `${name.trim()} cadastrado.`);
    },
  });

  return (
    <section className="card flex flex-[1_1_380px] flex-col gap-3 border-2 border-ink" aria-label={user ? 'Editar usuário' : 'Novo usuário'}>
      <div className="flex items-center justify-between">
        <span className="h text-[22px] font-extrabold">{user ? user.name : 'Novo usuário'}</span>
        <button type="button" onClick={onClose} className="min-h-[44px] border-0 bg-transparent px-2 font-semibold text-muted">
          Cancelar
        </button>
      </div>
      {rules.readOnly ? (
        <div role="note" className="rounded-xl bg-warn-soft px-3 py-2 text-sm font-semibold text-warn-ink">
          Somente um administrador pode alterar dados, senha, PIN ou perfil de um administrador.
        </div>
      ) : null}
      <label className="flex flex-col gap-1">
        <span className="lbl">Nome</span>
        <input className="in disabled:bg-cream" value={name} disabled={rules.readOnly} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="lbl">E-mail</span>
        <input className="in disabled:bg-cream" type="email" value={email} disabled={!!user} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="lbl mb-1">Perfil</legend>
        {(rules.readOnly ? [role] : rules.roles).map((r) => (
          <label key={r} className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 ${role === r ? 'border-berry bg-berry-soft' : 'border-line'}`}>
            <input type="radio" name="role" checked={role === r} disabled={!rules.canChangeRole} onChange={() => setRole(r)} className="h-5 w-5" />
            <span>
              <strong>{ROLE_LABEL[r]}</strong>
              <span className="block text-xs text-muted">{ROLE_HINT[r]}</span>
            </span>
          </label>
        ))}
        {user && user.id === me?.id ? <span className="text-xs text-muted">Você não pode alterar o próprio perfil.</span> : null}
      </fieldset>
      {rules.readOnly ? null : (
        <>
          <label className="flex flex-col gap-1">
            <span className="lbl">{user ? 'Nova senha (deixe em branco para manter)' : 'Senha (mínimo 8 caracteres)'}</span>
            <input className="in" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="lbl">{user ? 'Novo PIN de aprovação (4 a 6 dígitos, opcional)' : 'PIN de aprovação (4 a 6 dígitos, opcional)'}</span>
            <input
              className="in tracking-[.3em]"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            <span className="text-xs text-muted">Usado por gerentes para liberar desconto acima do limite, sangria, diferença de caixa e cancelamento.</span>
          </label>
          {user ? (
            <label className="flex min-h-[44px] items-center gap-3">
              <input type="checkbox" className="h-5 w-5" checked={active} disabled={!rules.canDeactivate} onChange={(e) => setActive(e.target.checked)} />
              <span>Usuário ativo {user.id === me?.id ? '(você não pode desativar a si mesmo)' : ''}</span>
            </label>
          ) : null}
        </>
      )}
      {save.error ? (
        <div role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad-ink">
          {errorMessage(save.error)}
        </div>
      ) : null}
      {rules.readOnly ? null : (
        <button type="button" className="btn-action h-14 bg-ink" disabled={!ok || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Salvando…' : !pwOk ? 'Senha precisa de 8 caracteres' : !pinOk ? 'PIN precisa de 4 a 6 dígitos' : user ? 'Salvar alterações' : 'Cadastrar usuário'}
        </button>
      )}
    </section>
  );
}
