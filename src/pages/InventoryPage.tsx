import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { usePOS } from '../context/POSContext';
import type {
  ProductType,
  ShoeCategory,
  ShoeGroup,
  ShoeStyle,
  ShoeVariant,
  StockTransfer,
  StockTransferLine,
  VariantOption,
} from '../types/pos';
import { ALL_WIDTHS, WIDTH_SHORT_CODES, convertEuSize } from '../domain/sizes';
import {
  PRODUCT_TYPE_LABELS,
  buildEan13,
  buildSku,
  formatMoney,
  parseMoneyToCents,
} from '../domain/posMath';
import { ALL_RETAIL_CATEGORIES } from '../data/shop';
import { buildInventoryCsv, downloadCsv } from '../domain/csv';
import { ManagerPinModal } from '../components/ManagerPinModal';

interface InventoryPageProps {
  onOpenLabelsForStyle: (styleId: string) => void;
}

const MATERIAL_OPTIONS: VariantOption[] = ['Leather', 'Canvas', 'Nylon', 'Synthetic', 'Classic', 'Unisex'];

export const InventoryPage: React.FC<InventoryPageProps> = ({ onOpenLabelsForStyle }) => {
  const {
    db,
    activeOperator,
    activeStore,
    upsertStyle,
    toggleStyleActive,
    deleteStyle,
    adjustVariantStock,
    createStockTransfer,
    receiveStockTransfer,
    cancelStockTransfer,
    verifyManagerPin,
    pushToast,
  } = usePOS();
  const sym = db.settings.currencySymbol;
  const scale = db.settings.primarySizeScale;
  const isManager = activeOperator.role === 'manager';
  const [pendingMgrAction, setPendingMgrAction] = useState<{
    title: string;
    description: string;
    action: () => void;
  } | null>(null);

  const runManagerAction = (title: string, description: string, action: () => void) => {
    if (isManager) {
      action();
      return;
    }
    setPendingMgrAction({ title, description, action });
  };

  const [tab, setTab] = useState<'catalog' | 'ledger' | 'transfers'>('catalog');
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [query, setQuery] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expandedStyleId, setExpandedStyleId] = useState<string | null>(db.styles[0]?.id ?? null);
  const [adjusting, setAdjusting] = useState<ShoeVariant | null>(null);
  const [adjDelta, setAdjDelta] = useState('1');
  const [adjNote, setAdjNote] = useState('Cycle count correction');
  const [showAddStyle, setShowAddStyle] = useState(false);
  const [editingStyleId, setEditingStyleId] = useState<string | null>(null);

  // Inter-branch transfer state
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [trFromStoreId, setTrFromStoreId] = useState(activeStore.id);
  const [trToStoreId, setTrToStoreId] = useState(
    db.settings.stores.find((s) => s.id !== activeStore.id)?.id ?? activeStore.id,
  );
  const [trNote, setTrNote] = useState('');
  const [trDraftVariantId, setTrDraftVariantId] = useState('');
  const [trDraftQty, setTrDraftQty] = useState('1');
  const [trLines, setTrLines] = useState<StockTransferLine[]>([]);
  const [printingTransfer, setPrintingTransfer] = useState<StockTransfer | null>(null);

  // Add Product form state
  const [newProductType, setNewProductType] = useState<ProductType>('FOOTWEAR');
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('Ceylon Carry');
  const [newCode, setNewCode] = useState('');
  const [newCategory, setNewCategory] = useState<ShoeCategory>('Casual');
  const [newGroup, setNewGroup] = useState<ShoeGroup>('Unisex');
  const [newCost, setNewCost] = useState('6500.00');
  const [newRetail, setNewRetail] = useState('12900.00');
  const [newColors, setNewColors] = useState('Black, Tan');
  const [newWidths, setNewWidths] = useState<VariantOption[]>(['Standard', 'Wide']);
  const [newSizes, setNewSizes] = useState('39, 40, 41, 42, 43, 44');
  const [newSizeLabels, setNewSizeLabels] = useState('One Size');
  const [newOpeningQty, setNewOpeningQty] = useState('3');

  const variantsByStyle = useMemo(() => {
    const map = new Map<string, ShoeVariant[]>();
    for (const v of db.variants) {
      const arr = map.get(v.styleId) ?? [];
      arr.push(v);
      map.set(v.styleId, arr);
    }
    return map;
  }, [db.variants]);

  const filteredStyles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return db.styles.filter((s) => {
      const vars = variantsByStyle.get(s.id) ?? [];
      const hasLow = vars.some((v) => v.stockQty <= v.reorderPoint);
      if (lowStockOnly && !hasLow) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.brand.toLowerCase().includes(q) ||
        s.styleCode.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        vars.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.includes(q))
      );
    });
  }, [db.styles, variantsByStyle, query, lowStockOnly]);

  const totalUnits = db.variants.reduce((s, v) => s + v.stockQty, 0);
  const lowSkuCount = db.variants.filter((v) => v.stockQty <= v.reorderPoint).length;
  const totalCostValue = db.variants.reduce((sum, v) => {
    const st = db.styles.find((s) => s.id === v.styleId);
    return sum + v.stockQty * (st?.costPriceCents ?? 0);
  }, 0);

  const handleProductTypeChange = (type: ProductType) => {
    setNewProductType(type);
    if (type === 'FOOTWEAR') {
      setNewCategory('Casual');
      setNewWidths(['Standard', 'Wide']);
    } else if (type === 'BAG') {
      setNewCategory('Handbags');
      setNewWidths(['Leather']);
      setNewSizeLabels('Medium, Large');
    } else {
      setNewCategory('Accessories');
      setNewWidths(['Classic']);
      setNewSizeLabels('One Size');
    }
  };

  const openAddModal = () => {
    setEditingStyleId(null);
    setNewProductType('FOOTWEAR');
    setNewName('');
    setNewBrand('Ceylon Carry');
    setNewCode('');
    setNewCategory('Casual');
    setNewGroup('Unisex');
    setNewCost('6500.00');
    setNewRetail('12900.00');
    setNewColors('Black, Tan');
    setNewWidths(['Standard', 'Wide']);
    setNewSizes('39, 40, 41, 42, 43, 44');
    setNewSizeLabels('One Size');
    setNewOpeningQty('3');
    setShowAddStyle(true);
  };

  const openEditModal = (style: ShoeStyle) => {
    setEditingStyleId(style.id);
    setNewProductType(style.productType ?? 'FOOTWEAR');
    setNewName(style.name);
    setNewBrand(style.brand);
    setNewCode(style.styleCode);
    setNewCategory(style.category);
    setNewGroup(style.group);
    setNewCost((style.costPriceCents / 100).toFixed(2));
    setNewRetail((style.retailPriceCents / 100).toFixed(2));
    setNewColors(style.colorways.join(', '));
    setNewWidths(style.widths);
    setNewSizes(style.euSizes.join(', '));
    setNewSizeLabels((style.sizeLabels ?? ['One Size']).join(', '));
    setNewOpeningQty('0');
    setShowAddStyle(true);
  };

  const handleExportCsv = () => {
    const csv = buildInventoryCsv(db.styles, db.variants);
    downloadCsv(`soledesk-inventory-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    pushToast('Exported inventory valuation CSV', 'ok');
  };

  const openNewTransferModal = () => {
    const fromId = activeStore.id;
    const toId = db.settings.stores.find((s) => s.id !== fromId)?.id ?? fromId;
    const firstInStock = db.variants.find(
      (v) => (v.branchStock?.[fromId] ?? v.stockQty) > 0,
    );
    setTrFromStoreId(fromId);
    setTrToStoreId(toId);
    setTrNote('');
    setTrLines([]);
    setTrDraftQty('1');
    setTrDraftVariantId(firstInStock?.id ?? db.variants[0]?.id ?? '');
    setShowTransferModal(true);
  };

  const addDraftTransferLine = () => {
    const variant = db.variants.find((v) => v.id === trDraftVariantId);
    const qty = Math.max(1, Number.parseInt(trDraftQty, 10) || 0);
    if (!variant || qty <= 0) return;
    const style = db.styles.find((s) => s.id === variant.styleId);
    const availableAtSource = variant.branchStock?.[trFromStoreId] ?? variant.stockQty;
    const existingQty = trLines.find((l) => l.variantId === variant.id)?.qty ?? 0;
    if (existingQty + qty > availableAtSource) {
      pushToast(`Only ${availableAtSource} available at source branch for ${variant.sku}.`, 'warn');
      return;
    }
    setTrLines((prev) => {
      const idx = prev.findIndex((l) => l.variantId === variant.id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + qty } : l));
      }
      return [
        ...prev,
        {
          variantId: variant.id,
          styleId: variant.styleId,
          styleName: style?.name ?? variant.styleId,
          colorway: variant.colorway,
          euSize: variant.euSize,
          sizeLabel: variant.euSize > 0 ? `EU ${variant.euSize} · ${variant.width}` : variant.sizeLabel || 'One Size',
          width: variant.width,
          sku: variant.sku,
          qty,
        },
      ];
    });
    setTrDraftQty('1');
  };

  const handleSubmitTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (trFromStoreId === trToStoreId) {
      pushToast('Source and destination branches must be different.', 'warn');
      return;
    }
    if (trLines.length === 0) {
      pushToast('Add at least one SKU line to transfer.', 'warn');
      return;
    }
    const created = createStockTransfer({
      fromStoreId: trFromStoreId,
      toStoreId: trToStoreId,
      lines: trLines,
      note: trNote.trim(),
    });
    if (created) {
      setShowTransferModal(false);
      setTrLines([]);
      setTab('transfers');
    }
  };

  const filteredMovements = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    const variantMap = new Map(db.variants.map((v) => [v.id, v]));
    const styleMap = new Map(db.styles.map((s) => [s.id, s]));
    return db.movements
      .map((m) => ({
        ...m,
        sku: variantMap.get(m.variantId)?.sku ?? m.variantId,
        styleName: styleMap.get(m.styleId)?.name ?? '',
      }))
      .filter((m) => {
        if (!q) return true;
        return (
          m.sku.toLowerCase().includes(q) ||
          m.styleName.toLowerCase().includes(q) ||
          m.referenceId.toLowerCase().includes(q) ||
          m.reason.toLowerCase().includes(q) ||
          m.note.toLowerCase().includes(q)
        );
      })
      .slice(0, 200);
  }, [db.movements, db.variants, db.styles, ledgerQuery]);

  const handleCreateStyle = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    const cleanCode = (newCode.trim() || cleanName.slice(0, 3)).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanName || !cleanCode) return;

    if (editingStyleId) {
      const existing = db.styles.find((s) => s.id === editingStyleId);
      if (existing) {
        const updated: ShoeStyle = {
          ...existing,
          productType: newProductType,
          name: cleanName,
          brand: newBrand.trim() || existing.brand,
          styleCode: cleanCode,
          category: newCategory,
          group: newGroup,
          costPriceCents: parseMoneyToCents(newCost),
          retailPriceCents: parseMoneyToCents(newRetail),
          updatedAt: new Date().toISOString(),
        };
        upsertStyle(updated, variantsByStyle.get(editingStyleId) ?? []);
      }
      setEditingStyleId(null);
      setShowAddStyle(false);
      return;
    }

    const isFootwear = newProductType === 'FOOTWEAR';
    const colorways = newColors
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const euSizes = isFootwear
      ? newSizes
          .split(',')
          .map((n) => Number.parseInt(n.trim(), 10))
          .filter((n) => Number.isFinite(n) && n >= 20 && n <= 52)
      : [];
    const sizeLabels = !isFootwear
      ? newSizeLabels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const styleId = `sty-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const style: ShoeStyle = {
      id: styleId,
      productType: newProductType,
      brand: newBrand.trim() || 'Independent',
      name: cleanName,
      category: newCategory,
      group: newGroup,
      description: `${cleanName} added via catalog editor.`,
      styleCode: cleanCode,
      costPriceCents: parseMoneyToCents(newCost),
      retailPriceCents: parseMoneyToCents(newRetail),
      taxRateBps: null,
      colorways: colorways.length > 0 ? colorways : ['Core'],
      widths: newWidths.length > 0 ? newWidths : [isFootwear ? 'Standard' : 'Classic'],
      euSizes: isFootwear ? (euSizes.length > 0 ? euSizes : [40, 41, 42, 43]) : [],
      ...(sizeLabels ? { sizeLabels: sizeLabels.length > 0 ? sizeLabels : ['One Size'] } : {}),
      accentHex: newProductType === 'BAG' ? '#9A3412' : '#0F766E',
      supplierId: db.suppliers[0]?.id ?? '',
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    const opening = Math.max(0, Number.parseInt(newOpeningQty, 10) || 0);
    const initialBranchStock: Record<string, number> = {};
    for (const branch of db.settings.stores) {
      initialBranchStock[branch.id] = branch.id === activeStore.id ? opening : 0;
    }

    const variants: ShoeVariant[] = [];
    for (const color of style.colorways) {
      for (const width of style.widths) {
        if (isFootwear) {
          for (const eu of style.euSizes) {
            const sku = buildSku(style.styleCode, color, eu, width);
            variants.push({
              id: `var-${sku.toLowerCase()}`,
              styleId,
              colorway: color,
              euSize: eu,
              width,
              sku,
              barcode: buildEan13(sku),
              reorderPoint: 2,
              stockQty: opening,
              branchStock: { ...initialBranchStock },
              updatedAt: now,
            });
          }
        } else {
          for (const lbl of style.sizeLabels ?? ['One Size']) {
            const sku = buildSku(style.styleCode, color, 0, width, lbl);
            variants.push({
              id: `var-${sku.toLowerCase()}`,
              styleId,
              colorway: color,
              euSize: 0,
              sizeLabel: lbl,
              width,
              sku,
              barcode: buildEan13(sku),
              reorderPoint: 2,
              stockQty: opening,
              branchStock: { ...initialBranchStock },
              updatedAt: now,
            });
          }
        }
      }
    }

    upsertStyle(style, variants);
    setExpandedStyleId(styleId);
    setShowAddStyle(false);
    setNewName('');
    setNewCode('');
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
            Inventory & Product Variants
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Manage footwear size matrices plus bags, handbags, wallets, and accessory variants.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E6EC] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('catalog')}
              className={`min-h-[34px] px-3 rounded-md text-xs font-medium ${
                tab === 'catalog' ? 'bg-[#0F766E] text-white' : 'text-[#4B5563] hover:bg-[#F6F7F9]'
              }`}
            >
              Catalog ({db.styles.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`min-h-[34px] px-3 rounded-md text-xs font-medium ${
                tab === 'ledger' ? 'bg-[#0F766E] text-white' : 'text-[#4B5563] hover:bg-[#F6F7F9]'
              }`}
            >
              Stock Ledger ({db.movements.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('transfers')}
              className={`min-h-[34px] px-3 rounded-md text-xs font-medium ${
                tab === 'transfers' ? 'bg-[#0F766E] text-white' : 'text-[#4B5563] hover:bg-[#F6F7F9]'
              }`}
            >
              Transfers ({(db.stockTransfers ?? []).length})
            </button>
          </div>
          {db.settings.stores.length > 1 && (
            <button
              type="button"
              onClick={() =>
                runManagerAction(
                  'Manager Approval Required',
                  'Only managers can dispatch inter-branch stock transfers.',
                  openNewTransferModal,
                )
              }
              className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#0F766E] bg-[#ECFDF5] text-xs font-semibold text-[#0F766E] hover:bg-[#D1FAE5]"
            >
              <ArrowRightLeft className="w-4 h-4" />
              New Transfer
            </button>
          )}
          {isManager && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E6EC] bg-white text-xs font-semibold text-[#111827] hover:bg-[#F6F7F9]"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              runManagerAction(
                'Manager Approval Required',
                'Only managers can add new products to the catalog.',
                openAddModal,
              )
            }
            className="min-h-[42px] px-4 inline-flex items-center gap-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#0D645E]"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Active Products', value: String(db.styles.length) },
          { label: `Units On Hand (${activeStore.code})`, value: String(totalUnits) },
          { label: 'Low / Out SKUs', value: String(lowSkuCount), warn: lowSkuCount > 0 },
          {
            label: 'Stock Cost Value',
            value: isManager ? formatMoney(totalCostValue, sym) : 'Manager Only',
          },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-[#E2E6EC] rounded-xl px-5 py-4">
            <div className="text-xs text-[#6B7280]">{k.label}</div>
            <div
              className={`text-xl font-bold font-numeric mt-1 ${
                k.warn ? 'text-[#B45309]' : 'text-[#111827]'
              }`}
            >
              {k.value}
            </div>
          </div>
        ))}
      </div>

      {tab === 'transfers' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">Inter-Branch Stock Transfers</h2>
              <p className="text-xs text-[#6B7280]">
                Dispatch stock from one branch to another, print transfer slips, and confirm receipt at destination.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                runManagerAction(
                  'Manager Approval Required',
                  'Only managers can dispatch inter-branch stock transfers.',
                  openNewTransferModal,
                )
              }
              disabled={db.settings.stores.length < 2}
              className="min-h-[40px] px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D645E] disabled:opacity-40"
            >
              <Plus className="w-4 h-4" />
              Create Transfer Slip
            </button>
          </div>

          <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-x-auto">
            {(db.stockTransfers ?? []).length === 0 ? (
              <div className="p-10 text-center text-xs text-[#6B7280]">
                No inter-branch stock transfers yet. Create a transfer slip to move stock between branches.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F6F7F9] border-b border-[#E2E6EC] text-[#4B5563] font-semibold">
                    <th className="px-4 py-3">Transfer No</th>
                    <th className="px-4 py-3">Route</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F5]">
                  {(db.stockTransfers ?? []).map((tr) => {
                    const qtyTotal = tr.lines.reduce((sum, l) => sum + l.qty, 0);
                    return (
                      <tr key={tr.id} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3 font-numeric font-bold text-[#111827] whitespace-nowrap">
                          {tr.transferNo}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-semibold text-[#111827]">{tr.fromStoreName}</span>
                          <span className="mx-1.5 text-[#9CA3AF]">→</span>
                          <span className="font-semibold text-[#0F766E]">{tr.toStoreName}</span>
                          {tr.note && <div className="text-[11px] text-[#6B7280] mt-0.5">{tr.note}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-numeric font-semibold text-[#111827]">
                            {qtyTotal} unit{qtyTotal === 1 ? '' : 's'} ({tr.lines.length} SKU
                            {tr.lines.length === 1 ? '' : 's'})
                          </div>
                          <div className="text-[11px] text-[#6B7280]">
                            {tr.lines.map((l) => `${l.sku} ×${l.qty}`).join(', ')}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-[11px] font-semibold ${
                              tr.status === 'RECEIVED'
                                ? 'text-[#15803D]'
                                : tr.status === 'CANCELLED'
                                  ? 'text-[#DC2626]'
                                  : 'text-[#B45309]'
                            }`}
                          >
                            {tr.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-numeric text-[#6B7280] whitespace-nowrap">
                          {new Date(tr.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPrintingTransfer(tr)}
                              className="min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#E2E6EC] text-[#111827] font-medium hover:bg-[#F6F7F9]"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Slip
                            </button>
                            {tr.status === 'DISPATCHED' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    runManagerAction(
                                      'Manager Approval Required',
                                      `Enter manager PIN to receive ${tr.transferNo} into ${tr.toStoreName}.`,
                                      () => receiveStockTransfer(tr.id),
                                    )
                                  }
                                  className="min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#0F766E] text-white font-semibold hover:bg-[#0D645E]"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Receive
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    runManagerAction(
                                      'Manager Approval Required',
                                      `Enter manager PIN to cancel ${tr.transferNo} and return stock.`,
                                      () => cancelStockTransfer(tr.id),
                                    )
                                  }
                                  className="min-h-[32px] px-2.5 rounded-lg border border-[#FECACA] text-[#DC2626] font-medium hover:bg-[#FEF2F2]"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === 'ledger' ? (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={ledgerQuery}
              onChange={(e) => setLedgerQuery(e.target.value)}
              placeholder="Filter ledger by SKU, ref, reason, or note…"
              aria-label="Filter stock ledger"
              className="w-full min-h-[40px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-white"
            />
          </div>
          <div className="bg-white border border-[#E2E6EC] rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F6F7F9] border-b border-[#E2E6EC] text-[#4B5563] font-semibold">
                  <th className="px-4 py-3">Date & Time</th>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3 text-right">Qty Delta</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F5]">
                {filteredMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-4 py-2.5 font-numeric text-[#6B7280] whitespace-nowrap">
                      {new Date(m.createdAt).toLocaleString('en-LK')}
                    </td>
                    <td className="px-4 py-2.5 font-numeric font-medium text-[#111827] whitespace-nowrap">
                      {m.sku}
                    </td>
                    <td className="px-4 py-2.5 text-[#111827]">{m.styleName || '—'}</td>
                    <td className="px-4 py-2.5 font-numeric text-[#4B5563]">
                      {m.reason.replace(/_/g, ' ')}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-numeric font-bold ${
                        m.delta > 0 ? 'text-[#15803D]' : m.delta < 0 ? 'text-[#DC2626]' : 'text-[#6B7280]'
                      }`}
                    >
                      {m.delta > 0 ? `+${m.delta}` : m.delta}
                    </td>
                    <td className="px-4 py-2.5 font-numeric text-[#0F766E]">{m.referenceId}</td>
                    <td className="px-4 py-2.5 text-[#6B7280]">{m.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <>
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by product, category, brand, SKU, or barcode…"
            aria-label="Filter inventory"
            className="w-full min-h-[42px] pl-9 pr-3 text-sm rounded-lg border border-[#E2E6EC] bg-white"
          />
        </div>
        <button
          type="button"
          onClick={() => setLowStockOnly((v) => !v)}
          className={`min-h-[42px] px-4 inline-flex items-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
            lowStockOnly
              ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
              : 'bg-white border-[#E2E6EC] text-[#4B5563] hover:bg-[#F6F7F9]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          Low Stock Only ({lowSkuCount})
        </button>
      </div>

      {/* Expandable Styles Table */}
      <div className="space-y-3">
        {filteredStyles.map((style) => {
          const isFootwear = (style.productType ?? 'FOOTWEAR') === 'FOOTWEAR';
          const vars = variantsByStyle.get(style.id) ?? [];
          const units = vars.reduce((s, v) => s + v.stockQty, 0);
          const low = vars.filter((v) => v.stockQty <= v.reorderPoint).length;
          const isOpen = expandedStyleId === style.id;
          const sizeCols = isFootwear
            ? []
            : style.sizeLabels && style.sizeLabels.length > 0
              ? style.sizeLabels
              : Array.from(new Set(vars.map((v) => v.sizeLabel || 'One Size')));

          return (
            <div key={style.id} className="bg-white border border-[#E2E6EC] rounded-xl overflow-hidden">
              <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[#F9FAFB]">
                <button
                  type="button"
                  onClick={() => setExpandedStyleId(isOpen ? null : style.id)}
                  className="flex items-center gap-3 text-left flex-1 min-w-[240px]"
                >
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-[#6B7280] shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#6B7280] shrink-0" />
                  )}
                  <div>
                    <div className="text-sm font-semibold text-[#111827]">
                      {style.name}{' '}
                      <span className="font-numeric text-xs font-normal text-[#6B7280]">
                        ({style.styleCode})
                      </span>
                    </div>
                    <div className="text-xs text-[#6B7280] mt-0.5">
                      {PRODUCT_TYPE_LABELS[style.productType ?? 'FOOTWEAR']} · {style.brand} ·{' '}
                      {style.category} · {style.colorways.join(', ')}
                    </div>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div className="text-right">
                    <div className="text-[#6B7280]">{isManager ? 'Cost / Retail' : 'Retail'}</div>
                    <div className="font-numeric font-medium text-[#111827]">
                      {isManager ? `${formatMoney(style.costPriceCents, sym)} / ` : ''}
                      {formatMoney(style.retailPriceCents, sym)}
                    </div>
                  </div>
                  <div className="text-right min-w-[48px]">
                    <div className="text-[#6B7280]">Margin</div>
                    <div className="font-numeric font-semibold text-[#0F766E]">
                      {isManager
                        ? style.retailPriceCents > 0
                          ? `${Math.round(((style.retailPriceCents - style.costPriceCents) / style.retailPriceCents) * 100)}%`
                          : '0%'
                        : '—'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[#6B7280]">On Hand</div>
                    <div className="font-numeric font-bold text-[#111827]">
                      {units} {isFootwear ? 'pairs' : 'units'}
                    </div>
                  </div>
                  <div className="text-right min-w-[52px]">
                    <div className="text-[#6B7280]">Low</div>
                    <div
                      className={`font-numeric font-bold ${
                        low > 0 ? 'text-[#B45309]' : 'text-[#15803D]'
                      }`}
                    >
                      {low}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        runManagerAction(
                          'Manager Approval Required',
                          `Only managers can edit ${style.name}.`,
                          () => openEditModal(style),
                        )
                      }
                      aria-label={`Edit ${style.name}`}
                      className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenLabelsForStyle(style.id)}
                      className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563] hover:border-[#0F766E] hover:text-[#0F766E]"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Labels
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runManagerAction(
                          'Manager Approval Required',
                          `Only managers can archive or restore ${style.name}.`,
                          () => toggleStyleActive(style.id),
                        )
                      }
                      title={style.active === false ? 'Restore to Register' : 'Archive from Register'}
                      aria-label={style.active === false ? `Restore ${style.name}` : `Archive ${style.name}`}
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:bg-[#F6F7F9]"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runManagerAction(
                          'Manager Approval Required',
                          `Only managers can delete ${style.name} from the catalog.`,
                          () => deleteStyle(style.id),
                        )
                      }
                      title="Delete product"
                      aria-label={`Delete ${style.name}`}
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[#E2E6EC] text-[#6B7280] hover:text-[#DC2626] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {isOpen && (
                <div className="px-5 pb-5 pt-2 border-t border-[#F1F3F5] space-y-4 bg-[#FAFBFC] overflow-x-auto">
                  {db.settings.stores.length > 1 && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] bg-white border border-[#E2E6EC] rounded-lg px-3.5 py-2">
                      <span className="font-semibold text-[#4B5563]">Branch totals:</span>
                      {db.settings.stores.map((b) => {
                        const branchSum = vars.reduce(
                          (acc, v) => acc + (v.branchStock?.[b.id] ?? (b.id === activeStore.id ? v.stockQty : 0)),
                          0,
                        );
                        return (
                          <span
                            key={b.id}
                            className={`font-numeric ${b.id === activeStore.id ? 'font-bold text-[#0F766E]' : 'text-[#4B5563]'}`}
                          >
                            {b.code}: {branchSum}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {style.colorways.map((color) => (
                    <div key={color} className="space-y-2 min-w-[520px]">
                      <div className="text-xs font-semibold text-[#111827]">{color}</div>
                      <table className="w-full text-xs border-collapse bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                        <thead>
                          <tr className="bg-[#F6F7F9] border-b border-[#E2E6EC] text-[#4B5563]">
                            <th className="px-3 py-2 text-left font-medium w-32">
                              {isFootwear ? 'Width' : 'Material / Finish'}
                            </th>
                            {isFootwear
                              ? style.euSizes.map((eu) => (
                                  <th
                                    key={eu}
                                    className="px-2 py-2 text-center font-numeric font-semibold"
                                  >
                                    {scale} {convertEuSize(eu, scale, style.group)}
                                  </th>
                                ))
                              : sizeCols.map((lbl) => (
                                  <th key={lbl} className="px-2 py-2 text-center font-semibold">
                                    {lbl}
                                  </th>
                                ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F3F5]">
                          {style.widths.map((w) => (
                            <tr key={w}>
                              <td className="px-3 py-2 font-medium text-[#111827]">
                                {w}{' '}
                                {(WIDTH_SHORT_CODES as Record<string, string>)[w]
                                  ? `(${(WIDTH_SHORT_CODES as Record<string, string>)[w]})`
                                  : ''}
                              </td>
                              {isFootwear
                                ? style.euSizes.map((eu) => {
                                    const v = vars.find(
                                      (x) =>
                                        x.colorway === color && x.width === w && x.euSize === eu,
                                    );
                                    if (!v)
                                      return (
                                        <td key={eu} className="text-center text-[#9CA3AF]">
                                          —
                                        </td>
                                      );
                                    const isLow = v.stockQty <= v.reorderPoint;
                                    const isOut = v.stockQty === 0;
                                    return (
                                      <td key={v.id} className="p-1 text-center">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setAdjusting(v);
                                            setAdjDelta('1');
                                          }}
                                          title={`Adjust ${v.sku}`}
                                          className={`w-full min-h-[38px] rounded font-numeric font-semibold transition-colors ${
                                            isOut
                                              ? 'bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]'
                                              : isLow
                                                ? 'bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                                                : 'bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7]'
                                          }`}
                                        >
                                          {v.stockQty}
                                        </button>
                                      </td>
                                    );
                                  })
                                : sizeCols.map((lbl) => {
                                    const v = vars.find(
                                      (x) =>
                                        x.colorway === color &&
                                        x.width === w &&
                                        (x.sizeLabel || 'One Size') === lbl,
                                    );
                                    if (!v)
                                      return (
                                        <td key={lbl} className="text-center text-[#9CA3AF]">
                                          —
                                        </td>
                                      );
                                    const isLow = v.stockQty <= v.reorderPoint;
                                    const isOut = v.stockQty === 0;
                                    return (
                                      <td key={v.id} className="p-1 text-center">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setAdjusting(v);
                                            setAdjDelta('1');
                                          }}
                                          title={`Adjust ${v.sku}`}
                                          className={`w-full min-h-[38px] rounded font-numeric font-semibold transition-colors ${
                                            isOut
                                              ? 'bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]'
                                              : isLow
                                                ? 'bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                                                : 'bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7]'
                                          }`}
                                        >
                                          {v.stockQty}
                                        </button>
                                      </td>
                                    );
                                  })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      </>
      )}

      {/* Stock Adjustment Modal */}
      {adjusting && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Adjust variant stock"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const delta = Number.parseInt(adjDelta, 10) || 0;
              const target = adjusting;
              const note = adjNote;
              runManagerAction(
                'Manager Approval Required',
                `Enter manager PIN to adjust stock for ${target.sku}.`,
                () => {
                  adjustVariantStock(target.id, delta, 'MANUAL_ADJUST', note);
                  setAdjusting(null);
                },
              );
            }}
            className="w-full max-w-sm bg-white border border-[#E2E6EC] rounded-xl shadow-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">Adjust Stock Count</h2>
                <p className="text-xs font-numeric text-[#6B7280] mt-0.5">
                  {adjusting.sku} · Current: {adjusting.stockQty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjusting(null)}
                aria-label="Close adjustment modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="adj-delta" className="block text-xs font-medium text-[#4B5563] mb-1">
                Quantity Change (use negative to subtract)
              </label>
              <input
                id="adj-delta"
                type="number"
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                className="w-full min-h-[42px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div>
              <label htmlFor="adj-note" className="block text-xs font-medium text-[#4B5563] mb-1">
                Audit Reason
              </label>
              <input
                id="adj-note"
                type="text"
                value={adjNote}
                onChange={(e) => setAdjNote(e.target.value)}
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-[#E2E6EC]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjusting(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] text-xs font-medium text-[#4B5563]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
              >
                Post Adjustment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Product Modal (Footwear, Bags, Handbags, Accessories) */}
      {showAddStyle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add new product"
        >
          <form
            onSubmit={handleCreateStyle}
            className="w-full max-w-lg bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <h2 className="text-base font-semibold text-[#111827]">
                {editingStyleId ? 'Edit Product Details' : 'Add Product & Auto-Generate Variants'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowAddStyle(false);
                  setEditingStyleId(null);
                }}
                aria-label="Close product modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-2 gap-4 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1.5">Product Type</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['FOOTWEAR', 'BAG', 'ACCESSORY'] as ProductType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleProductTypeChange(t)}
                      className={`min-h-[38px] px-2.5 rounded-lg border font-medium ${
                        newProductType === t
                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                          : 'bg-white text-[#4B5563] border-[#E2E6EC]'
                      }`}
                    >
                      {PRODUCT_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">Product Name</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={
                    newProductType === 'BAG'
                      ? 'e.g. Kandy Crossbody Handbag'
                      : newProductType === 'FOOTWEAR'
                        ? 'e.g. Ridge Trail Mid Boot'
                        : 'e.g. Full-Grain Leather Belt'
                  }
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Brand</label>
                <input
                  value={newBrand}
                  onChange={(e) => setNewBrand(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">SKU Prefix Code</label>
                <input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="KCB"
                  className="w-full min-h-[40px] px-3 font-numeric uppercase rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as ShoeCategory)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  {ALL_RETAIL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Group</label>
                <select
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value as ShoeGroup)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                >
                  {(['Unisex', 'Men', 'Women', 'Kids'] as ShoeGroup[]).map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Cost Price ({db.settings.currencyCode})
                </label>
                <input
                  value={newCost}
                  onChange={(e) => setNewCost(e.target.value)}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  Retail Price ({db.settings.currencyCode})
                </label>
                <input
                  value={newRetail}
                  onChange={(e) => setNewRetail(e.target.value)}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#4B5563] mb-1">
                  Colors (comma separated)
                </label>
                <input
                  value={newColors}
                  onChange={(e) => setNewColors(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div className="col-span-2">
                <span className="block font-medium text-[#4B5563] mb-1.5">
                  {newProductType === 'FOOTWEAR' ? 'Active Widths' : 'Material / Finish Options'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {(newProductType === 'FOOTWEAR' ? ALL_WIDTHS : MATERIAL_OPTIONS).map((w) => {
                    const active = newWidths.includes(w);
                    return (
                      <button
                        key={w}
                        type="button"
                        onClick={() =>
                          setNewWidths((prev) =>
                            prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w],
                          )
                        }
                        className={`min-h-[34px] px-3 rounded-md border font-medium ${
                          active
                            ? 'bg-[#111827] text-white border-[#111827]'
                            : 'bg-white text-[#4B5563] border-[#E2E6EC]'
                        }`}
                      >
                        {w}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">
                  {newProductType === 'FOOTWEAR'
                    ? 'EU Sizes (comma separated)'
                    : 'Size Labels (e.g. One Size, S, M, L)'}
                </label>
                <input
                  value={newProductType === 'FOOTWEAR' ? newSizes : newSizeLabels}
                  onChange={(e) =>
                    newProductType === 'FOOTWEAR'
                      ? setNewSizes(e.target.value)
                      : setNewSizeLabels(e.target.value)
                  }
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Opening Qty / SKU</label>
                <input
                  type="number"
                  min={0}
                  value={newOpeningQty}
                  onChange={(e) => setNewOpeningQty(e.target.value)}
                  className="w-full min-h-[40px] px-3 font-numeric rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setShowAddStyle(false)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
              >
                {editingStyleId ? 'Save Changes' : 'Create Product & Barcodes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Inter-Branch Transfer Modal */}
      {showTransferModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="New inter-branch stock transfer"
        >
          <form
            onSubmit={handleSubmitTransfer}
            className="w-full max-w-xl bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E6EC]">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">New Inter-Branch Transfer</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Deduct stock immediately from source branch and mark in transit to destination.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                aria-label="Close transfer modal"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">From Branch</label>
                  <select
                    value={trFromStoreId}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setTrFromStoreId(nextFrom);
                      setTrLines([]);
                      const firstInStock = db.variants.find(
                        (v) => (v.branchStock?.[nextFrom] ?? v.stockQty) > 0,
                      );
                      setTrDraftVariantId(firstInStock?.id ?? db.variants[0]?.id ?? '');
                    }}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                  >
                    {db.settings.stores.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#4B5563] mb-1">To Branch</label>
                  <select
                    value={trToStoreId}
                    onChange={(e) => setTrToStoreId(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white"
                  >
                    {db.settings.stores.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-[#E2E6EC] bg-[#F6F7F9] p-3 space-y-2">
                <div className="font-semibold text-[#111827]">Add SKU Line</div>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={trDraftVariantId}
                    onChange={(e) => setTrDraftVariantId(e.target.value)}
                    className="flex-1 min-w-[200px] min-h-[38px] px-2.5 rounded-lg border border-[#E2E6EC] bg-white font-numeric"
                  >
                    {db.variants.map((v) => {
                      const st = db.styles.find((s) => s.id === v.styleId);
                      const avail = v.branchStock?.[trFromStoreId] ?? v.stockQty;
                      return (
                        <option key={v.id} value={v.id}>
                          {v.sku} — {st?.name ?? ''} (Avail: {avail})
                        </option>
                      );
                    })}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={trDraftQty}
                    onChange={(e) => setTrDraftQty(e.target.value)}
                    aria-label="Transfer quantity"
                    className="w-20 min-h-[38px] px-2.5 font-numeric rounded-lg border border-[#E2E6EC] bg-white"
                  />
                  <button
                    type="button"
                    onClick={addDraftTransferLine}
                    className="min-h-[38px] px-3.5 rounded-lg bg-[#111827] text-white font-semibold"
                  >
                    Add
                  </button>
                </div>
              </div>

              {trLines.length > 0 && (
                <div className="border border-[#E2E6EC] rounded-lg divide-y divide-[#F1F3F5]">
                  {trLines.map((line) => (
                    <div key={line.variantId} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-numeric font-semibold text-[#111827]">
                          {line.sku} · {line.qty} unit{line.qty === 1 ? '' : 's'}
                        </div>
                        <div className="text-[11px] text-[#6B7280]">
                          {line.styleName} ({line.sizeLabel})
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setTrLines((prev) => prev.filter((l) => l.variantId !== line.variantId))
                        }
                        className="p-1 text-[#6B7280] hover:text-[#DC2626]"
                        aria-label={`Remove ${line.sku}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block font-medium text-[#4B5563] mb-1">Dispatch Note (optional)</label>
                <input
                  value={trNote}
                  onChange={(e) => setTrNote(e.target.value)}
                  placeholder="e.g. Weekend restock via courier"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E6EC] bg-white font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={trLines.length === 0 || trFromStoreId === trToStoreId}
                className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white font-semibold disabled:opacity-40"
              >
                Dispatch Transfer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Transfer Slip Modal */}
      {printingTransfer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Stock transfer slip"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-xl shadow-xl overflow-hidden">
            <div className="no-print flex items-center justify-between px-5 py-3.5 border-b border-[#E2E6EC]">
              <h2 className="text-sm font-semibold text-[#111827]">Transfer Slip Preview</h2>
              <button
                type="button"
                onClick={() => setPrintingTransfer(null)}
                aria-label="Close transfer slip"
                className="p-1.5 text-[#6B7280] hover:bg-[#EEF1F5] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="print-sheet p-6 space-y-4 text-xs text-[#111827]">
              <div className="text-center border-b border-dashed border-[#CBD5E1] pb-3">
                <div className="text-sm font-bold">{db.settings.shopName || 'SoleDesk'}</div>
                <div className="font-semibold tracking-wider uppercase mt-0.5">Stock Transfer Slip</div>
                <div className="font-numeric font-bold text-[#0F766E] mt-1">
                  {printingTransfer.transferNo}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-[#6B7280] block">From Branch</span>
                  <span className="font-semibold">{printingTransfer.fromStoreName}</span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">To Branch</span>
                  <span className="font-semibold">{printingTransfer.toStoreName}</span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">Status</span>
                  <span className="font-semibold">{printingTransfer.status.replace('_', ' ')}</span>
                </div>
                <div>
                  <span className="text-[#6B7280] block">Date</span>
                  <span className="font-numeric">{new Date(printingTransfer.createdAt).toLocaleString()}</span>
                </div>
              </div>
              <div className="border-t border-b border-dashed border-[#CBD5E1] py-2 space-y-1.5">
                {printingTransfer.lines.map((l) => (
                  <div key={l.variantId} className="flex justify-between gap-2">
                    <div>
                      <div className="font-semibold">{l.styleName}</div>
                      <div className="font-numeric text-[10px] text-[#6B7280]">
                        {l.sku} · {l.sizeLabel}
                      </div>
                    </div>
                    <span className="font-numeric font-bold">× {l.qty}</span>
                  </div>
                ))}
              </div>
              {printingTransfer.note && (
                <div className="text-[11px] text-[#4B5563]">Note: {printingTransfer.note}</div>
              )}
              <div className="grid grid-cols-2 gap-6 pt-6 text-[10px] text-[#6B7280] text-center">
                <div className="border-t border-[#9CA3AF] pt-1">Dispatched By</div>
                <div className="border-t border-[#9CA3AF] pt-1">Received By</div>
              </div>
            </div>
            <div className="no-print flex justify-end gap-2 px-5 py-3.5 border-t border-[#E2E6EC] bg-[#F6F7F9]">
              <button
                type="button"
                onClick={() => setPrintingTransfer(null)}
                className="min-h-[38px] px-4 rounded-lg border border-[#E2E6EC] bg-white text-xs font-medium"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Slip
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingMgrAction && (
        <ManagerPinModal
          title={pendingMgrAction.title}
          description={pendingMgrAction.description}
          verifyPin={verifyManagerPin}
          onApproved={() => {
            const fn = pendingMgrAction.action;
            setPendingMgrAction(null);
            fn();
          }}
          onClose={() => setPendingMgrAction(null)}
        />
      )}
    </div>
  );
};
