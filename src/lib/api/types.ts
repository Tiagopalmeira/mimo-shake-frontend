// Tipos do contrato da API (docs/API.md). Fonte única de verdade: não alterar sem alterar o contrato.

export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'STOCK';
export type ProductKind = 'SELLABLE' | 'SUPPLY';
export type SaleType = 'UNIT' | 'WEIGHT';
export type Unit = 'UN' | 'G' | 'ML';
export type PaymentMethod = 'CASH' | 'PIX' | 'DEBIT' | 'CREDIT';
export type PayableMethod = 'PIX' | 'CASH' | 'TRANSFER' | 'BOLETO';
export type StockMovementType = 'PURCHASE_IN' | 'MANUAL_IN' | 'SALE_OUT' | 'LOSS' | 'COUNT_ADJUST' | 'REVERSAL';
export type StockMovementStatus = 'APPLIED' | 'PENDING_REVIEW';
export type CashMovementType = 'OPENING' | 'SALE' | 'SANGRIA' | 'SUPRIMENTO' | 'REFUND' | 'PAYABLE_PAYMENT';
export type CashSessionStatus = 'OPEN' | 'CLOSED';
export type SaleStatus = 'COMPLETED' | 'CANCELLED';
export type OpResultStatus = 'ACCEPTED' | 'REJECTED' | 'CONFLICT';
export type ConflictType = 'NEGATIVE_STOCK' | 'DISCOUNT_WITHOUT_APPROVAL' | 'SALE_ON_CLOSED_SESSION' | 'PRICE_DIVERGENCE';
export type ConflictStatus = 'OPEN' | 'RESOLVED';
export type NegativeStockPolicy = 'ALLOW' | 'ALLOW_AND_FLAG' | 'HOLD_FOR_REVIEW';

export type Permission =
  | 'sale.create'
  | 'sale.discount'
  | 'sale.discount.approve'
  | 'sale.cancel'
  | 'cash.open'
  | 'cash.movement'
  | 'cash.close'
  | 'cash.approve'
  | 'catalog.manage'
  | 'stock.view'
  | 'stock.manage'
  | 'payables.manage'
  | 'reports.view'
  | 'users.manage'
  | 'settings.manage'
  | 'sync.resolve';

export interface ApiErrorBody {
  statusCode: number;
  message: string | string[];
  code?: string;
  current?: unknown;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  permissions: string[];
  active: boolean;
}

export interface Device {
  id: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'REVOKED';
  lastSeenAt: string | null;
}

export interface LoginResponse {
  accessToken: string;
  user: User;
  device: Device;
}

export interface RefreshResponse {
  accessToken: string;
  user: User;
}

export interface Settings {
  storeName: string;
  negativeStockPolicy: NegativeStockPolicy;
  discountApprovalPercent: number;
  offlineSessionHours: number;
}

export interface Category {
  id: string;
  name: string;
  sort: number;
}

export interface ProductSize {
  id: string;
  name: string;
  priceCents: number;
  sort: number;
  active: boolean;
}

export interface ProductFlavor {
  id: string;
  name: string;
  extraCents: number;
  baseSupplyId: string | null;
  sort: number;
  active: boolean;
}

export interface ProductVariant {
  id: string;
  sizeId: string | null;
  flavorId: string | null;
  active: boolean;
  priceCents: number;
}

export interface RecipeLine {
  id: string;
  /** null = "sorvete do sabor" → flavor.baseSupplyId */
  supplyId: string | null;
  /** chave = sizeId ou "default" (produto sem tamanhos) */
  quantities: Record<string, number>;
}

export interface Product {
  id: string;
  name: string;
  categoryId: string | null;
  kind: ProductKind;
  saleType: SaleType;
  unit: Unit;
  priceCents: number;
  costCents: number;
  minStock: number;
  trackStock: boolean;
  weightSupplyId: string | null;
  askFlavor: boolean;
  active: boolean;
  sort: number;
  version: number;
  updatedAt: string;
  sizes: ProductSize[];
  flavors: ProductFlavor[];
  variants: ProductVariant[];
  recipe: RecipeLine[];
}

export type ProductInput = Omit<Product, 'version' | 'updatedAt' | 'variants'> & {
  variants: { sizeId: string | null; flavorId: string | null; active: boolean }[];
};

export interface PinVerifier {
  salt: string;
  hash: string;
  iterations: number;
}

export interface Approver {
  userId: string;
  name: string;
  permissions: string[];
  pin: PinVerifier | null;
}

export interface CashSession {
  id: string;
  registerName: string;
  deviceId: string;
  deviceCode: string;
  openedById: string;
  openedByName: string;
  openedAt: string;
  openingCents: number;
  status: CashSessionStatus;
  closedAt: string | null;
  countedCashCents: number | null;
  expectedCashCents: number | null;
  differenceCents: number | null;
  justification: string | null;
}

export interface SyncPullResponse {
  serverTime: string;
  settings: Settings;
  categories: Category[];
  products: Product[];
  approvers: Approver[];
  openSession: CashSession | null;
}

// ---- Operações de sincronização ----

export interface CashOpenPayload {
  sessionId: string;
  registerName: string;
  openingCents: number;
}
export interface CashMovementPayload {
  movementId: string;
  sessionId: string;
  type: 'SANGRIA' | 'SUPRIMENTO';
  amountCents: number;
  reason: string;
  approverId?: string;
}
export interface CashClosePayload {
  sessionId: string;
  countedCashCents: number;
  /** valores (centavos) de PIX/débito/crédito conferidos pelo operador no fechamento */
  checks: { pix: number; debit: number; credit: number };
  justification?: string;
  approverId?: string;
}
export interface SaleItemPayload {
  itemId: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  description: string;
}
export interface SaleDiscountPayload {
  type: 'PERCENT' | 'AMOUNT';
  value: number;
  reason: string;
  approverId?: string;
}
export interface SalePaymentPayload {
  paymentId: string;
  method: PaymentMethod;
  amountCents: number;
  receivedCents?: number;
  changeCents?: number;
}
export interface SaleCreatePayload {
  saleId: string;
  sessionId: string;
  localNumber: string;
  items: SaleItemPayload[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  discount: SaleDiscountPayload | null;
  payments: SalePaymentPayload[];
}
export interface SaleCancelPayload {
  saleId: string;
  reason: string;
  approverId: string;
}
export interface StockMovementPayload {
  movementId: string;
  productId: string;
  type: 'MANUAL_IN' | 'LOSS' | 'COUNT_ADJUST';
  quantity: number;
  reason?: string;
}

export interface OperationPayloads {
  'cash.open': CashOpenPayload;
  'cash.movement': CashMovementPayload;
  'cash.close': CashClosePayload;
  'sale.create': SaleCreatePayload;
  'sale.cancel': SaleCancelPayload;
  'stock.movement': StockMovementPayload;
}
export type OperationType = keyof OperationPayloads;

export interface Operation<T extends OperationType = OperationType> {
  opId: string;
  type: T;
  createdAt: string;
  userId: string;
  payload: OperationPayloads[T];
}

export interface OpResult {
  opId: string;
  status: OpResultStatus;
  duplicate?: boolean;
  error?: string;
  /** código opcional do erro (ex.: SALE_ALREADY_CANCELLED) */
  code?: string;
  data?: Record<string, unknown> & { number?: string; saleId?: string; conflicts?: unknown[] };
}

export interface SyncPushResponse {
  results: OpResult[];
}

export interface SyncDevice {
  id: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'REVOKED';
  lastSeenAt: string | null;
  lastPushAt: string | null;
}

export interface ConflictOption {
  key: string;
  label: string;
  hint: string;
}

export interface Conflict {
  id: string;
  type: ConflictType;
  status: ConflictStatus;
  title: string;
  description: string;
  data: Record<string, unknown> | null;
  deviceCode: string | null;
  userName: string | null;
  createdAt: string;
  options: ConflictOption[];
}

// ---- Estoque ----
export interface StockRow {
  productId: string;
  name: string;
  unit: Unit;
  quantity: number;
  minStock: number;
  avgDailyUse: number;
  categoryName: string | null;
  usedIn: string[];
}

export interface StockMovementRow {
  id: string;
  type: StockMovementType;
  quantity: number;
  status: StockMovementStatus;
  reason: string | null;
  userName: string | null;
  createdAt: string;
  reference: string | null;
}

// ---- Caixa ----
export type ByMethod = Record<PaymentMethod, number>;
export interface CashSessionSummary {
  session: CashSession;
  salesCount: number;
  salesByMethod: ByMethod;
  discountsCents: number;
  discountsCount: number;
  movements: {
    id: string;
    type: CashMovementType;
    amountCents: number;
    reason: string | null;
    userName: string | null;
    createdAt: string;
  }[];
  expectedCashCents: number | null;
}

// ---- Contas a pagar ----
export interface Supplier {
  id: string;
  name: string;
  document?: string | null;
  phone?: string | null;
}
export interface InstallmentPayment {
  id: string;
  amountCents: number;
  method: PayableMethod;
  paidAt: string;
  userName: string | null;
}
export interface Installment {
  id: string;
  payableId: string;
  supplierName: string | null;
  description: string;
  number: number;
  count: number;
  dueDate: string;
  amountCents: number;
  feesCents: number;
  paidCents: number;
  openCents: number;
  status: 'OPEN' | 'PARTIAL' | 'PAID';
  daysToDue: number;
  payments: InstallmentPayment[];
}
export interface PayablesSummary {
  late: { count: number; cents: number };
  week: { count: number; cents: number };
  open: { count: number; cents: number };
  paid: { count: number };
}
export type PayablesFilter = 'late' | 'week' | 'open' | 'paid';

// ---- Relatórios ----
export type DashboardPeriod = 'today' | 'week' | 'month';
export interface Dashboard {
  period: DashboardPeriod;
  label: string;
  kpis: {
    revenueCents: number;
    salesCount: number;
    avgTicketCents: number;
    receivedCents: number;
    expensesPaidCents: number;
    cashDiffCents: number;
    revenueChangePct: number | null;
    /** faturamento do período de comparação (mesmo trecho do período anterior) */
    previousRevenueCents?: number;
  };
  /** ex.: "vs. 7 dias anteriores (17/11 a 23/11)" */
  compareLabel?: string;
  chart: { title: string; unit: 'count' | 'cents'; points: { label: string; value: number }[] };
  paymentMix: { method: PaymentMethod; cents: number; pct: number }[];
  topProducts: { name: string; qtyLabel: string; cents: number }[];
  result: {
    revenueCents: number;
    cogsCents: number;
    expensesPaidCents: number;
    grossProfitCents: number;
    netCents: number;
  };
  attention: {
    latePayables: { count: number; cents: number };
    lowStockCount: number;
    openConflicts: number;
    insightsYesterday: number;
  };
}

export interface DailyReport {
  date: string;
  closedAt: string | null;
  summary: {
    revenueCents: number;
    salesCount: number;
    avgTicketCents: number;
    grossProfitCents: number;
    grossMarginPct: number;
    cashDiffCents: number;
    vsLastWeek: { revenuePct: number | null; salesDelta: number | null; avgTicketDeltaCents: number | null };
  };
  insights: {
    severity: 'URGENT' | 'HIGH' | 'MEDIUM';
    title: string;
    evidence: string;
    action: string;
    metric?: string | null;
  }[];
  positives: string[];
  byHour: { hour: number; count: number; cents: number }[];
  byProduct: { name: string; qtyLabel: string; cents: number; costCents: number; marginPct: number }[];
  byOperator: { name: string; salesCount: number; cents: number; cancellations: number; discountsCents: number }[];
  payments: { method: PaymentMethod; cents: number; pct: number }[];
  /** daysLeft: cobertura em dias com 1 casa (0,9 = acaba hoje); stockQuantity: saldo atual na unidade base */
  toBuy: { productId: string; name: string; quantityLabel: string; daysLeft: number | null; stockQuantity?: number; stockLabel?: string }[];
}
