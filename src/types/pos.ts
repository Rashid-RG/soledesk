export type SizeScale = 'EU' | 'US_M' | 'US_W' | 'UK';
export type ProductType = 'FOOTWEAR' | 'BAG' | 'ACCESSORY' | 'APPAREL' | 'OTHER';
export type ShoeWidth = 'Narrow' | 'Standard' | 'Wide' | 'Extra-Wide';
export type VariantOption = ShoeWidth | 'Classic' | 'Leather' | 'Canvas' | 'Nylon' | 'Synthetic' | 'Unisex';
export type ShoeCategory =
  | 'Running'
  | 'Casual'
  | 'Formal'
  | 'Boots'
  | 'Sandals'
  | 'Kids'
  | 'Handbags'
  | 'Backpacks'
  | 'Travel Bags'
  | 'Wallets & Belts'
  | 'Shoe Care'
  | 'Accessories';
export type ShoeGroup = 'Men' | 'Women' | 'Unisex' | 'Kids';
export type TaxMode = 'exclusive' | 'inclusive';
export type InvoiceMode = 'SIMPLIFIED' | 'TAX_INVOICE';
export type TenderMethod =
  | 'CASH'
  | 'CARD'
  | 'QR'
  | 'KOKO'
  | 'MINTPAY'
  | 'BANK_TRANSFER'
  | 'CREDIT'
  | 'STORE_CREDIT';
export type OperatorRole = 'manager' | 'cashier';

export type NavPage =
  | 'register'
  | 'sales'
  | 'exchanges'
  | 'inventory'
  | 'labels'
  | 'customers'
  | 'suppliers'
  | 'business'
  | 'reports'
  | 'settings';

export type MovementReason =
  | 'OPENING_STOCK'
  | 'SALE'
  | 'RETURN_RESTOCK'
  | 'RETURN_DAMAGED'
  | 'EXCHANGE_OUT'
  | 'PO_RECEIVE'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'MANUAL_ADJUST';

export type ReturnReason = 'Wrong Size' | 'Defective' | 'Changed Mind' | 'Unworn Gift' | 'Comfort Issue';
export type POStatus = 'DRAFT' | 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED';
export type SaleStatus = 'COMPLETED' | 'PARTIALLY_RETURNED' | 'EXCHANGED' | 'VOIDED';
export type SyncStatus = 'PENDING' | 'SYNCING' | 'SYNCED' | 'FAILED';

export interface StoreBranch {
  id: string;
  code: string; // e.g. CMB, KDY, GLE
  name: string;
  address: string;
  city: string;
  phone: string;
  brn: string; // Sri Lanka Business Registration Number
  tinNumber?: string; // 9-digit Sri Lanka IRD TIN
  vatNumber: string; // Sri Lanka VAT Registration Number
  receiptPrefix: string; // e.g. CMB-
  registerId: string; // e.g. POS-01
  managerName: string;
  receiptFooter: string;
  logoDataUrl?: string; // Optional per-branch logo override (base64 data URL)
  active: boolean;
}

export interface OperatorAccount {
  id: string;
  name: string;
  role: OperatorRole;
  pin: string; // Local PIN verifier. Legacy accounts upgrade on successful sign-in.
  assignedStoreId?: string;
}

export interface StoreSettings {
  network?: { main: string; branches: string[] };
  id: 'default';
  companyName: string; // RS Nextward (software vendor / license owner)
  shopName?: string; // Customer retail shop / brand name shown in the top bar & receipts
  companyLogoDataUrl?: string; // Global shop logo stored offline as compressed data URL
  showLogoOnReceipt?: boolean; // Print shop logo on 80mm, 58mm & A4 receipts
  countryCode: string; // e.g. 'LK'
  timezone: string; // e.g. 'Asia/Colombo'
  storeName: string; // Active branch display name (kept in sync with activeStoreId)
  storeAddress: string;
  storePhone: string;
  receiptFooter: string;
  currencyCode: string;
  currencySymbol: string;
  taxLabel: string; // e.g. 'VAT'
  taxMode: TaxMode;
  invoiceMode?: InvoiceMode; // 'TAX_INVOICE' or 'SIMPLIFIED'
  defaultTaxRateBps: number; // e.g., 1800 = 18.00% Sri Lanka VAT
  ssclEnabled?: boolean; // Optional Sri Lanka SSCL internal tracking (effective 1.25% retail)
  ssclRateBps?: number; // e.g., 125 = 1.25% effective retail turnover levy
  primarySizeScale: SizeScale;
  loyaltyPointsPerUnit: number; // e.g., 0.01 = 1 point per Rs. 100 spent
  loyaltyPointValueCents: number; // value per loyalty point in minor units
  whatsappCountryCode: string; // e.g. '94' for Sri Lanka
  whatsappTemplate: string;
  labelPreset: '50x30' | '60x40' | 'a4_grid';
  receiptWidth: '80mm' | '58mm' | 'a4';
  managerApprovalDiscountPct: number;
  requirePinLogin?: boolean; // Legacy compatibility. Registered shops always lock on startup.
  setupCompleted?: boolean; // Registration status. Existing data always blocks new setup.
  lankaQrMerchantId?: string;
  lankaQrMerchantName?: string;
  lankaQrBankCode?: string;
  lankaQrCity?: string;
  activeStoreId: string;
  stores: StoreBranch[];
  enabledCategories: ShoeCategory[];
  ownerOperatorId?: string; // Local owner with exclusive access to staff and register settings
  activeOperatorId: string;
  operators: OperatorAccount[];
  updatedAt: string;
}

export interface ShoeStyle {
  id: string;
  productType: ProductType;
  brand: string;
  name: string;
  category: ShoeCategory;
  group: ShoeGroup;
  description: string;
  styleCode: string;
  costPriceCents: number;
  retailPriceCents: number;
  taxRateBps: number | null; // null uses store default
  colorways: string[];
  widths: VariantOption[]; // For footwear: width (Narrow/Standard/Wide). For bags/accessories: finish/material or Standard
  euSizes: number[]; // Used for footwear numeric EU sizes
  sizeLabels?: string[]; // Original box labels, or accessory sizes.
  imageUrl?: string;
  accentHex: string;
  supplierId: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShoeVariant {
  id: string;
  styleId: string;
  colorway: string;
  euSize: number; // 0 when sizeLabel alone identifies the size
  sizeLabel?: string; // e.g. 'One Size', 'Medium', 'Large' for bags/accessories
  width: VariantOption;
  sku: string;
  barcode: string;
  priceOverrideCents?: number;
  reorderPoint: number;
  stockQty: number; // Mirror of branchStock[activeStoreId] for active register speed
  branchStock?: Record<string, number>; // Separate inventory count per branch ID
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  variantId: string;
  styleId: string;
  storeId?: string;
  delta: number;
  reason: MovementReason;
  referenceId: string;
  operatorId: string;
  note: string;
  createdAt: string;
}

export type MemberTier = 'Member' | 'Silver' | 'Gold';

export interface Promotion {
  id: string;
  title: string;
  bps: number;
  from: string;
  through: string;
  audience: 'Everyone' | MemberTier;
}

export interface WarrantyEvent {
  saleId: string;
  variantId: string;
  status: 'Open' | 'Repaired' | 'Declined' | 'Closed';
  note: string;
  claimId: string;
}

export interface DiscountSpec {
  promotionId?: string;
  type: 'FIXED' | 'PERCENT';
  value: number; // cents if FIXED, basis points (100 = 1%) if PERCENT
}

export interface CartItem {
  variantId: string;
  styleId: string;
  productType: ProductType;
  brand: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  barcode: string;
  unitPriceCents: number;
  taxRateBps: number;
  qty: number;
  discount: DiscountSpec | null;
  note?: string;
}

export interface TenderEntry {
  id: string;
  method: TenderMethod;
  amountCents: number; // applied toward balance due
  receivedCents?: number; // for CASH, amount handed over
  changeCents?: number; // for CASH, change returned
  reference?: string; // card last 4, LankaQR txn id, or store credit code
  creditNoteId?: string;
}

export interface ReceiptSnapshot {
  shopName?: string;
  branch: Pick<StoreBranch, 'name' | 'code' | 'address' | 'phone' | 'registerId' | 'tinNumber' | 'vatNumber' | 'brn'>;
  footer: string;
  currencyCode: string;
  currencySymbol: string;
  taxLabel: string;
  taxMode: TaxMode;
  primarySizeScale: SizeScale;
  issuedLocal: string;
  logoTag?: string;
}

export interface SaleLineSnapshot {
  unitCostCents?: number;
  orderDiscountCents?: number;
  variantId: string;
  styleId: string;
  productType?: ProductType;
  brand: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  qty: number;
  returnedQty: number;
  unitPriceCents: number;
  discountCents: number;
  taxCents: number;
  lineTotalCents: number;
  taxRateBps: number;
}

export interface Sale {
  promotion?: Promotion;
  creditDueDay?: string;
  memberTier?: MemberTier;
  receipt?: ReceiptSnapshot;
  id: string;
  storeId?: string;
  storeName?: string;
  receiptNo: string;
  invoiceType?: InvoiceMode;
  status: SaleStatus;
  items: SaleLineSnapshot[];
  subtotalCents: number;
  itemDiscountCents: number;
  cartDiscountCents: number;
  loyaltyDiscountCents: number;
  taxCents: number;
  ssclCents?: number;
  grandTotalCents: number;
  tenders: TenderEntry[];
  customerId: string | null;
  customerName?: string;
  customerPhone?: string;
  buyerTin?: string;
  buyerAddress?: string;
  loyaltyPointsEarned: number;
  loyaltyPointsRedeemed: number;
  cashierId: string;
  cashierName: string;
  shiftId: string | null;
  note?: string;
  syncStatus: SyncStatus;
  createdAt: string;
}

export interface HeldSale {
  storeId?: string;
  checkout?: { storeId: string; shiftId: string; totalCents: number };
  id: string;
  label: string;
  items: CartItem[];
  cartDiscount: DiscountSpec | null;
  customerId: string | null;
  loyaltyPointsToRedeem: number;
  note: string;
  createdAt: string;
}

export interface ExchangeReturnLine {
  unitIndex?: number;
  taxCents?: number;
  variantId: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  qty: number;
  refundUnitCents: number;
  reason: ReturnReason;
  restock: boolean;
}

export interface ExchangeReplacementLine {
  unitCostCents?: number;
  taxRateBps?: number;
  taxCents?: number;
  lineTotalCents?: number;
  variantId: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  qty: number;
  unitPriceCents: number;
}

export interface ExchangeRecord {
  // Added in 7B. Legacy adjustments have no replacement tax or cost snapshot.
  creditOffsetCents?: number;
  taxMode?: TaxMode;
  ssclDeltaCents?: number;
  pointsDelta?: number;
  shiftId?: string | null;
  id: string;
  storeId?: string;
  exchangeNo: string;
  originalSaleId: string;
  originalReceiptNo: string;
  type: 'SIZE_SWAP' | 'RETURN_REFUND' | 'RETURN_CREDIT';
  returnedLines: ExchangeReturnLine[];
  replacementLines: ExchangeReplacementLine[];
  returnTotalCents: number;
  replacementTotalCents: number;
  netDeltaCents: number; // positive = customer pays, negative = refund/credit owed
  settlementMethod?: TenderMethod;
  settlementReference?: string;
  issuedCreditNoteId?: string;
  issuedCreditCode?: string;
  operatorId: string;
  operatorName: string;
  note: string;
  createdAt: string;
}

export interface StoreCreditRedemption {
  id: string;
  saleId: string;
  receiptNo: string;
  amountCents: number;
  createdAt: string;
}

export interface StoreCreditNote {
  id: string;
  code: string;
  customerId: string | null;
  customerName?: string;
  sourceExchangeId?: string;
  originalAmountCents: number;
  remainingCents: number;
  status: 'ACTIVE' | 'EXHAUSTED' | 'VOID';
  redemptions: StoreCreditRedemption[];
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  registeredAtBranch?: string;
  pointsDebt?: number;
  boxSize?: string;
  preferences?: string;
  creditDays?: number;
  marketing?: { phone: string; allowed: boolean; at: string; operatorId: string };
  id: string;
  name: string;
  phone: string;
  email: string;
  address?: string;
  tinNumber?: string; // Optional B2B buyer TIN for IRD Tax Invoices
  preferredEuSize: number | null;
  preferredWidth: ShoeWidth;
  loyaltyPoints: number;
  visitCount: number;
  lifetimeSpendCents: number;
  creditBalanceCents?: number; // Outstanding wholesale / customer credit owed
  creditLimitCents?: number; // Optional max credit balance allowed
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  leadTimeDays: number;
  notes: string;
  createdAt: string;
}

export interface PurchaseOrderLine {
  variantId: string;
  styleId: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  orderedQty: number;
  receivedQty: number;
  unitCostCents: number;
}

export interface PurchaseOrder {
  // Earlier versions did not record supplier payments.
  tracksPayments?: boolean;
  id: string;
  storeId?: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: POStatus;
  lines: PurchaseOrderLine[];
  totalCostCents: number;
  expectedDate: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashAdjustment {
  id: string;
  type: 'CASH_IN' | 'CASH_OUT';
  amountCents: number;
  reason: string;
  operatorName: string;
  createdAt: string;
}

export interface ShiftSession {
  id: string;
  storeId?: string;
  storeName?: string;
  operatorId: string;
  operatorName: string;
  status: 'OPEN' | 'CLOSED';
  openingFloatCents: number;
  adjustments: CashAdjustment[];
  closingCountedCents?: number;
  expectedCashCents?: number;
  varianceCents?: number;
  denominations?: Record<string, number>;
  openedAt: string;
  closedAt?: string;
}

export interface BusinessPosting {
  kind: 'EXPENSE' | 'SUPPLIER_PAYMENT' | 'OPENING_PAID';
  storeId: string;
  day: string;
  amountCents: number;
  method: 'DRAWER' | 'BANK_TRANSFER' | 'CARD' | 'OTHER' | 'OPENING';
  shiftId?: string;
  category?: string;
  poId?: string;
  reference: string;
  note: string;
  reverses?: string;
}

export interface CountLine {
  variantId: string;
  sku: string;
  description: string;
  expected: number;
  counted: number;
  unitCostCents: number;
}

export interface AuditLogEntry {
  approval?:import('../domain/approvals').Approval;
  promotion?: Promotion;
  stoppedPromotionId?: string;
  warranty?: WarrantyEvent;
  stockCount?: { storeId: string; note: string; lines: CountLine[] };
  delivery?: { storeId: string; supplierId: string; reference: string; items: { variantId: string; sku: string; qty: number }[] };
  business?: BusinessPosting;
  id: string;
  operatorId: string;
  operatorName: string;
  role: OperatorRole;
  action: string;
  detail: string;
  referenceId?: string;
  createdAt: string;
}

export interface SyncOutboxItem {
  id: string; // deterministic clientMutationId
  collection: string;
  operation: 'SET' | 'UPDATE' | 'DELETE';
  docId: string;
  payload: Record<string, unknown>;
  status: SyncStatus;
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockTransferLine {
  variantId: string;
  styleId: string;
  styleName: string;
  colorway: string;
  euSize: number;
  sizeLabel?: string;
  width: VariantOption;
  sku: string;
  qty: number;
}

export interface StockTransfer {
  id: string;
  transferNo: string;
  fromStoreId: string;
  fromStoreName: string;
  toStoreId: string;
  toStoreName: string;
  status: 'DISPATCHED' | 'RECEIVED' | 'CANCELLED';
  lines: StockTransferLine[];
  note: string;
  createdBy: string;
  receivedBy?: string;
  createdAt: string;
  receivedAt?: string;
}

export interface CreditPayment {
  id: string;
  customerId: string;
  customerName: string;
  amountCents: number;
  method: Exclude<TenderMethod, 'CREDIT' | 'STORE_CREDIT'>;
  reference?: string;
  note: string;
  operatorName: string;
  storeId?: string;
  shiftId?: string | null;
  createdAt: string;
}

export interface DocumentCounters {
  receiptSeqByStore: Record<string, number>;
  exchangeSeq: number;
  poSeq: number;
  transferSeq: number;
}

export interface POSDatabaseSnapshot {
  schemaVersion?: number;
  counters?: DocumentCounters;
  settings: StoreSettings;
  styles: ShoeStyle[];
  variants: ShoeVariant[];
  movements: StockMovement[];
  sales: Sale[];
  heldSales: HeldSale[];
  exchanges: ExchangeRecord[];
  storeCredits: StoreCreditNote[];
  customers: Customer[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  stockTransfers?: StockTransfer[];
  creditPayments?: CreditPayment[];
  shifts: ShiftSession[];
  auditLogs: AuditLogEntry[];
  syncOutbox: SyncOutboxItem[];
}
