import type { POSDatabaseSnapshot, ShoeCategory, StoreBranch, StoreSettings } from '../types/pos';
import { newPinError, protectPin } from '../domain/pinCrypto';

export const ALL_RETAIL_CATEGORIES: ShoeCategory[] = [
  'Running',
  'Casual',
  'Formal',
  'Boots',
  'Sandals',
  'Kids',
  'Handbags',
  'Backpacks',
  'Travel Bags',
  'Wallets & Belts',
  'Shoe Care',
  'Accessories',
];

export const registerDefaults = {
  id: 'default', companyName: 'RS Nextward', countryCode: 'LK', timezone: 'Asia/Colombo',
  currencyCode: 'LKR', currencySymbol: 'Rs. ', taxLabel: 'VAT', taxMode: 'inclusive',
  invoiceMode: 'SIMPLIFIED', defaultTaxRateBps: 0, ssclEnabled: false, ssclRateBps: 0,
  primarySizeScale: 'EU', loyaltyPointsPerUnit: 0.01, loyaltyPointValueCents: 100,
  whatsappCountryCode: '94', whatsappTemplate: 'Receipt from {{storeName}} — Total {{total}}',
  labelPreset: '50x30', receiptWidth: '80mm', managerApprovalDiscountPct: 15,
  lankaQrMerchantId: '', lankaQrBankCode: '', requirePinLogin: true,
} satisfies Partial<StoreSettings>;

export function mainBranch(name: string, managerName: string): StoreBranch {
  return {
    id: 'store-main', code: 'MAIN', name, address: '', phone: '', city: '', brn: '',
    tinNumber: '', vatNumber: '', receiptPrefix: 'MAIN-', registerId: 'POS-01',
    managerName, receiptFooter: 'Thank you for shopping with us.', active: true,
  };
}

export async function createShop(shopName: string, ownerName: string, pin: string): Promise<POSDatabaseSnapshot> {
  const name = shopName.trim();
  const owner = ownerName.trim();
  if (!name || !owner || name.length > 100 || owner.length > 80) throw new Error('Check both names.');
  const error = newPinError(pin);
  if (error) throw new Error(error);

  const branch = mainBranch(name, owner);
  const ownerId = 'op-' + crypto.randomUUID();
  const now = new Date().toISOString();
  return {
    schemaVersion: 2,
    counters: { receiptSeqByStore: { [branch.id]: 0 }, exchangeSeq: 0, poSeq: 100, transferSeq: 0 },
    settings: {
      ...registerDefaults, setupCompleted: true, shopName: name,
      storeName: name, storeAddress: '', storePhone: '', receiptFooter: branch.receiptFooter,
      stores: [branch], activeStoreId: branch.id, enabledCategories: [...ALL_RETAIL_CATEGORIES],
      ownerOperatorId: ownerId, activeOperatorId: ownerId, updatedAt: now,
      operators: [{ id: ownerId, name: owner, role: 'manager', pin: await protectPin(pin), assignedStoreId: branch.id }],
    },
    styles: [], variants: [], movements: [], sales: [], heldSales: [], exchanges: [],
    storeCredits: [], customers: [], suppliers: [], purchaseOrders: [], stockTransfers: [],
    creditPayments: [], shifts: [], syncOutbox: [],
    auditLogs: [{
      id: 'aud-' + crypto.randomUUID(), operatorId: ownerId, operatorName: owner, role: 'manager',
      action: 'SHOP_REGISTERED', detail: 'Created the shop and owner account', createdAt: now,
    }],
  };
}
