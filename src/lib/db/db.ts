import Dexie, { type Table } from 'dexie';
import type {
  Approver,
  CashSession,
  Category,
  OperationPayloads,
  OperationType,
  PinVerifier,
  Product,
  SaleCreatePayload,
  Settings,
  StockRow,
  User,
} from '@/lib/api/types';

export type OutboxStatus = 'pending' | 'sending' | 'synced' | 'failed' | 'conflict';

export interface OutboxEntry<T extends OperationType = OperationType> {
  /** ordem FIFO de criação (auto-incremento) */
  seq?: number;
  opId: string;
  type: T;
  payload: OperationPayloads[T];
  userId: string;
  createdAt: string;
  status: OutboxStatus;
  attempts: number;
  /** epoch ms; 0 = pode enviar já */
  nextAttemptAt: number;
  lastError: string | null;
  /** texto curto para a tela de sincronização ("Venda T02-000184 · R$ 56,75") */
  label: string;
  syncedAt?: string | null;
  duplicate?: boolean;
  resultData?: Record<string, unknown> | null;
  /** quando uma operação rejeitada é reenviada manualmente, ganha opId novo; guardamos o anterior */
  previousOpIds?: string[];
}

export interface MetaRow {
  key: MetaKey;
  value: unknown;
}

export type MetaKey =
  | 'deviceId'
  | 'deviceCode'
  | 'deviceName'
  | 'saleSeq'
  | 'lastPullAt'
  | 'lastPushAt'
  | 'lastOnlineLoginAt'
  /** e-mail da sessão local ativa (apagado no "Sair"); permite reabrir o app offline sem senha */
  | 'sessionEmail'
  | 'lastUserEmail'
  | 'storagePersisted';

export interface AuthCacheRow {
  /** e-mail em minúsculas */
  email: string;
  user: User;
  verifier: PinVerifier;
  lastOnlineLoginAt: string;
}

export interface SettingsRow extends Settings {
  key: 'current';
}

export interface OpenSessionRow {
  key: 'current';
  session: CashSession;
}

export interface LocalSale {
  saleId: string;
  localNumber: string;
  serverNumber: string | null;
  sessionId: string;
  createdAt: string;
  userId: string;
  userName: string;
  items: SaleCreatePayload['items'];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  discount: SaleCreatePayload['discount'];
  discountApproverName?: string | null;
  payments: SaleCreatePayload['payments'];
  status: 'COMPLETED' | 'CANCELLED';
  cancelReason?: string | null;
  cancelledAt?: string | null;
  cancelApproverName?: string | null;
  opId: string;
}

export interface LocalCashMovement {
  movementId: string;
  sessionId: string;
  /** PAYABLE_PAYMENT = conta a pagar quitada com dinheiro da gaveta (registrada online em Contas a pagar) */
  type: 'SANGRIA' | 'SUPRIMENTO' | 'PAYABLE_PAYMENT';
  amountCents: number;
  reason: string;
  userName: string;
  approverName?: string | null;
  createdAt: string;
}

export interface StockCacheRow extends StockRow {
  cachedAt: string;
}

export class MimoDB extends Dexie {
  meta!: Table<MetaRow, MetaKey>;
  authCache!: Table<AuthCacheRow, string>;
  products!: Table<Product, string>;
  categories!: Table<Category, string>;
  settings!: Table<SettingsRow, 'current'>;
  approvers!: Table<Approver, string>;
  openSession!: Table<OpenSessionRow, 'current'>;
  outbox!: Table<OutboxEntry, number>;
  localSales!: Table<LocalSale, string>;
  cashMovements!: Table<LocalCashMovement, string>;
  stock!: Table<StockCacheRow, string>;

  constructor(name = 'mimo-shake') {
    super(name);
    this.version(1).stores({
      meta: 'key',
      authCache: 'email',
      products: 'id, kind, categoryId',
      categories: 'id',
      settings: 'key',
      approvers: 'userId',
      openSession: 'key',
      outbox: '++seq, &opId, status, type, createdAt',
      localSales: 'saleId, sessionId, createdAt, localNumber',
      cashMovements: 'movementId, sessionId, createdAt',
      stock: 'productId',
    });
  }
}

export const db = new MimoDB();

export async function getMeta<T>(d: MimoDB, key: MetaKey): Promise<T | undefined> {
  const row = await d.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(d: MimoDB, key: MetaKey, value: unknown): Promise<void> {
  await d.meta.put({ key, value });
}

export const DEFAULT_SETTINGS: Settings = {
  storeName: 'Mimo Shake',
  negativeStockPolicy: 'HOLD_FOR_REVIEW',
  discountApprovalPercent: 10,
  offlineSessionHours: 72,
};

export async function getSettings(d: MimoDB): Promise<Settings> {
  const row = await d.settings.get('current');
  if (!row) return DEFAULT_SETTINGS;
  const { key: _key, ...rest } = row;
  return rest;
}
