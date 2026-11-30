import { useCallback, useState } from 'react';
import type { Permission } from '@/lib/api/types';
import { checkManagerPin } from '@/lib/auth/pin';
import { hasPerm } from '@/lib/auth/permissions';
import { useAuth } from '@/lib/auth/session';
import type { ApproverRef } from '@/lib/commands/commands';
import { useApprovers } from '@/lib/db/hooks';

/**
 * Aprovação de gerente para uma permissão. Se o próprio usuário logado tem a permissão,
 * ele mesmo é o aprovador (sem PIN). Senão, confere o PIN localmente (funciona offline).
 */
export function useManagerApproval(permission: Permission) {
  const user = useAuth((s) => s.user);
  const approvers = useApprovers();
  const [pin, setPinState] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const selfApproves = hasPerm(user, permission);

  const setPin = useCallback((v: string) => {
    setPinState(v);
    setError(null);
  }, []);

  const verify = useCallback(async (): Promise<ApproverRef | null> => {
    if (selfApproves && user) return { userId: user.id, name: user.name };
    setChecking(true);
    try {
      const r = await checkManagerPin(approvers, pin, permission);
      if (r.ok) return { userId: r.approver.userId, name: r.approver.name };
      setError(r.message);
      return null;
    } finally {
      setChecking(false);
    }
  }, [approvers, permission, pin, selfApproves, user]);

  const reset = useCallback(() => {
    setPinState('');
    setError(null);
  }, []);

  return { selfApproves, pin, setPin, error, verify, checking, reset, pinReady: selfApproves || pin.length >= 4 };
}
