import type {
  CashSession,
  OperationPayloads,
  OperationType,
  SaleCreatePayload,
  StockMovementPayload,
  Unit,
} from '@/lib/api/types';
import { type LocalSale, type MimoDB, type OutboxEntry, db as defaultDb, getMeta } from '@/lib/db/db';
import { formatBRL } from '@/lib/money/money';
import { formatQty } from '@/lib/money/quantity';
import { newId } from '@/lib/util/id';

// Camada única de comandos. Toda escrita que vira operação de sincronização passa por aqui:
// numa MESMA transação Dexie atualiza o estado local e grava a operação na outbox.
// O caminho é o mesmo online e offline.

export interface Actor {
  id: string;
  name: string;
}

export interface ApproverRef {
  userId: string;
  name: string;
}

export function formatLocalNumber(deviceCode: string, seq: number): string {
  return `${deviceCode}-${String(seq).padStart(6, '0')}`;
}

function outboxEntry<T extends OperationType>(type: T, payload: OperationPayloads[T], actor: Actor, label: string, now: Date): OutboxEntry<T> {
  return {
    opId: newId(),
    type,
    payload,
    userId: actor.id,
    createdAt: now.toISOString(),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    label,
  };
}

export class CommandError extends Error {}

export function createCommands(d: MimoDB, onCommitted: () => void = () => {}) {
  async function deviceInfo() {
    const deviceId = (await getMeta<string>(d, 'deviceId')) ?? '';
    const deviceCode = (await getMeta<string>(d, 'deviceCode')) ?? 'T00';
    return { deviceId, deviceCode };
  }

  async function currentSession(): Promise<CashSession | null> {
    return (await d.openSession.get('current'))?.session ?? null;
  }

  return {
    /** Próximo número local (só para exibir no cabeçalho do pedido). */
    async peekNextSaleNumber(): Promise<string> {
      const { deviceCode } = await deviceInfo();
      const seq = ((await getMeta<number>(d, 'saleSeq')) ?? 0) + 1;
      return formatLocalNumber(deviceCode, seq);
    },

    async openCash(input: { registerName: string; openingCents: number; actor: Actor }): Promise<CashSession> {
      if (input.openingCents < 0) throw new CommandError('Valor inválido');
      const now = new Date();
      const { deviceId, deviceCode } = await deviceInfo();
      const session: CashSession = {
        id: newId(),
        registerName: input.registerName.trim() || 'Caixa',
        deviceId,
        deviceCode,
        openedById: input.actor.id,
        openedByName: input.actor.name,
        openedAt: now.toISOString(),
        openingCents: input.openingCents,
        status: 'OPEN',
        closedAt: null,
        countedCashCents: null,
        expectedCashCents: null,
        differenceCents: null,
        justification: null,
      };
      await d.transaction('rw', [d.openSession, d.outbox], async () => {
        if (await d.openSession.get('current')) throw new CommandError('Já existe um caixa aberto neste aparelho');
        await d.openSession.put({ key: 'current', session });
        await d.outbox.add(
          outboxEntry(
            'cash.open',
            { sessionId: session.id, registerName: session.registerName, openingCents: session.openingCents },
            input.actor,
            `Abertura de caixa · ${formatBRL(session.openingCents)}`,
            now,
          ),
        );
      });
      onCommitted();
      return session;
    },

    async cashMovement(input: {
      type: 'SANGRIA' | 'SUPRIMENTO';
      amountCents: number;
      reason: string;
      approver?: ApproverRef | null;
      actor: Actor;
    }): Promise<void> {
      if (input.amountCents <= 0) throw new CommandError('Digite o valor');
      if (!input.reason.trim()) throw new CommandError('Escolha o motivo');
      if (input.type === 'SANGRIA' && !input.approver) throw new CommandError('Sangria exige PIN do gerente');
      const now = new Date();
      await d.transaction('rw', [d.openSession, d.cashMovements, d.outbox], async () => {
        const session = await currentSession();
        if (!session) throw new CommandError('Nenhum caixa aberto neste aparelho');
        const movementId = newId();
        await d.cashMovements.add({
          movementId,
          sessionId: session.id,
          type: input.type,
          amountCents: input.amountCents,
          reason: input.reason.trim(),
          userName: input.actor.name,
          approverName: input.approver?.name ?? null,
          createdAt: now.toISOString(),
        });
        await d.outbox.add(
          outboxEntry(
            'cash.movement',
            {
              movementId,
              sessionId: session.id,
              type: input.type,
              amountCents: input.amountCents,
              reason: input.reason.trim(),
              ...(input.approver ? { approverId: input.approver.userId } : {}),
            },
            input.actor,
            `${input.type === 'SANGRIA' ? 'Sangria' : 'Suprimento'} · ${formatBRL(input.amountCents)}`,
            now,
          ),
        );
      });
      onCommitted();
    },

    async closeCash(input: {
      countedCashCents: number;
      expectedCashCents: number;
      /** centavos conferidos por forma de pagamento (o contrato espera valores, não booleanos) */
      checks: { pix: number; debit: number; credit: number };
      justification?: string;
      approver?: ApproverRef | null;
      actor: Actor;
    }): Promise<CashSession> {
      const diff = input.countedCashCents - input.expectedCashCents;
      if (diff !== 0 && (!input.justification?.trim() || !input.approver)) {
        throw new CommandError('Diferença no caixa exige justificativa e PIN do gerente');
      }
      const now = new Date();
      let closed!: CashSession;
      await d.transaction('rw', [d.openSession, d.outbox], async () => {
        const session = await currentSession();
        if (!session) throw new CommandError('Nenhum caixa aberto neste aparelho');
        closed = {
          ...session,
          status: 'CLOSED',
          closedAt: now.toISOString(),
          countedCashCents: input.countedCashCents,
          expectedCashCents: input.expectedCashCents,
          differenceCents: diff,
          justification: input.justification?.trim() || null,
        };
        await d.openSession.delete('current');
        await d.outbox.add(
          outboxEntry(
            'cash.close',
            {
              sessionId: session.id,
              countedCashCents: input.countedCashCents,
              checks: input.checks,
              ...(input.justification?.trim() ? { justification: input.justification.trim() } : {}),
              ...(input.approver ? { approverId: input.approver.userId } : {}),
            },
            input.actor,
            `Fechamento de ${session.registerName} · contado ${formatBRL(input.countedCashCents)}`,
            now,
          ),
        );
      });
      onCommitted();
      return closed;
    },

    async createSale(input: {
      items: SaleCreatePayload['items'];
      subtotalCents: number;
      discountCents: number;
      totalCents: number;
      discount: SaleCreatePayload['discount'];
      discountApproverName?: string | null;
      payments: SaleCreatePayload['payments'];
      actor: Actor;
    }): Promise<LocalSale> {
      if (!input.items.length) throw new CommandError('Pedido vazio');
      const paid = input.payments.reduce((t, p) => t + p.amountCents, 0);
      if (paid !== input.totalCents) throw new CommandError('A soma dos pagamentos não fecha com o total');
      const sub = input.items.reduce((t, i) => t + i.totalCents, 0);
      if (sub !== input.subtotalCents || input.subtotalCents - input.discountCents !== input.totalCents) {
        throw new CommandError('Totais do pedido não conferem');
      }
      const now = new Date();
      let sale!: LocalSale;
      await d.transaction('rw', [d.openSession, d.meta, d.localSales, d.outbox], async () => {
        const session = await currentSession();
        if (!session) throw new CommandError('Abra o caixa antes de vender');
        const { deviceCode } = await deviceInfo();
        const seq = ((await getMeta<number>(d, 'saleSeq')) ?? 0) + 1;
        await d.meta.put({ key: 'saleSeq', value: seq });
        const saleId = newId();
        const localNumber = formatLocalNumber(deviceCode, seq);
        const payload: SaleCreatePayload = {
          saleId,
          sessionId: session.id,
          localNumber,
          items: input.items,
          subtotalCents: input.subtotalCents,
          discountCents: input.discountCents,
          totalCents: input.totalCents,
          discount: input.discount,
          payments: input.payments,
        };
        const entry = outboxEntry('sale.create', payload, input.actor, `Venda ${localNumber} · ${formatBRL(input.totalCents)}`, now);
        sale = {
          saleId,
          localNumber,
          serverNumber: null,
          sessionId: session.id,
          createdAt: now.toISOString(),
          userId: input.actor.id,
          userName: input.actor.name,
          items: input.items,
          subtotalCents: input.subtotalCents,
          discountCents: input.discountCents,
          totalCents: input.totalCents,
          discount: input.discount,
          discountApproverName: input.discountApproverName ?? null,
          payments: input.payments,
          status: 'COMPLETED',
          opId: entry.opId,
        };
        await d.localSales.add(sale);
        await d.outbox.add(entry);
      });
      onCommitted();
      return sale;
    },

    async cancelSale(input: { saleId: string; reason: string; approver: ApproverRef; actor: Actor }): Promise<void> {
      if (!input.reason.trim()) throw new CommandError('Informe o motivo');
      const now = new Date();
      await d.transaction('rw', [d.localSales, d.outbox], async () => {
        const sale = await d.localSales.get(input.saleId);
        if (!sale) throw new CommandError('Venda não encontrada neste aparelho');
        if (sale.status === 'CANCELLED') throw new CommandError('Venda já cancelada');
        await d.localSales.update(sale.saleId, {
          status: 'CANCELLED',
          cancelReason: input.reason.trim(),
          cancelledAt: now.toISOString(),
          cancelApproverName: input.approver.name,
        });
        await d.outbox.add(
          outboxEntry(
            'sale.cancel',
            { saleId: sale.saleId, reason: input.reason.trim(), approverId: input.approver.userId },
            input.actor,
            `Cancelamento da venda ${sale.localNumber} · ${formatBRL(sale.totalCents)}`,
            now,
          ),
        );
      });
      onCommitted();
    },

    async stockMovement(input: {
      productId: string;
      productName: string;
      unit: Unit;
      type: StockMovementPayload['type'];
      quantity: number;
      reason?: string;
      actor: Actor;
    }): Promise<void> {
      if (!Number.isInteger(input.quantity) || input.quantity < 0) throw new CommandError('Quantidade inválida');
      if (input.type !== 'COUNT_ADJUST' && input.quantity === 0) throw new CommandError('Digite a quantidade');
      if (input.type === 'LOSS' && !input.reason?.trim()) throw new CommandError('Escolha o motivo da perda');
      const now = new Date();
      const verb = input.type === 'MANUAL_IN' ? 'Entrada' : input.type === 'LOSS' ? 'Perda' : 'Contagem';
      await d.transaction('rw', [d.outbox], async () => {
        // O saldo exibido = saldo do servidor (cache) + movimentos ainda na outbox (ver applyPendingStock),
        // então gravar a operação já atualiza o estado local sem risco de contar duas vezes.
        await d.outbox.add(
          outboxEntry(
            'stock.movement',
            {
              movementId: newId(),
              productId: input.productId,
              type: input.type,
              quantity: input.quantity,
              ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
            },
            input.actor,
            `Estoque · ${verb} ${formatQty(input.quantity, input.unit)} · ${input.productName}`,
            now,
          ),
        );
      });
      onCommitted();
    },
  };
}

export type Commands = ReturnType<typeof createCommands>;

let kick: () => void = () => {};
/** Liga os comandos ao motor de sync (evita import circular). */
export function setCommandKick(fn: () => void): void {
  kick = fn;
}

export const commands = createCommands(defaultDb, () => kick());
