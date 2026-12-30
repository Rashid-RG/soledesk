import type { POSDatabaseSnapshot, ShoeStyle, ShoeVariant, SizeScale, StockMovement } from '../types/pos';
import { buildEan13, buildSku, parseMoneyToCents } from './posMath';
import { SCALE_LABELS } from './sizes';

export class CatalogError extends Error {}

export interface ProductInput {
  editId: string | null;
  name: string;
  brand: string;
  code: string;
  category: ShoeStyle['category'];
  group: ShoeStyle['group'];
  productType: ShoeStyle['productType'];
  cost: string;
  retail: string;
  colors: string;
  widths: ShoeStyle['widths'];
  sizes: string;
  scale: SizeScale;
  opening: string;
}

const key = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toUpperCase();
const split = (raw: string) => raw.split(',').map(s => s.trim().normalize('NFC'));
function distinct(values: string[], field: string) {
  if (!values.length || values.some(s => !s.trim())) throw new CatalogError('Enter each ' + field + ' without empty entries.');
  if (new Set(values.map(key)).size !== values.length) throw new CatalogError('Duplicate ' + field + '. Enter each once.');
}

// Preserve the printed label. The number is only a lookup key within the original scale.
export function shoeSize(raw: string, scale: SizeScale) {
  const label = raw.trim();
  const normalized = label.replace(/[½⅓⅔¼¾]/gu, c =>
    ' ' + ({ '½':'1/2', '⅓':'1/3', '⅔':'2/3', '¼':'1/4', '¾':'3/4' } as Record<string, string>)[c]);
  // A combined sandal size is one box label, never two independent stock cells.
  const pair = /^(\d{1,2})\s*[-/–]\s*(\d{1,2})$/.exec(label);
  const match = /^(\d{1,2})(?:\.(\d{1,2})|\s+(1\/2|1\/3|2\/3|1\/4|3\/4))?$/.exec(normalized);
  const invalid = () => new CatalogError('Check ' + SCALE_LABELS[scale] + ' size “' + label + '”. Use numbers such as 42, 42.5 or 42 2/3 for EU.');
  const minimum = scale === 'EU' ? 15 : 0;
  const maximum = scale === 'EU' ? 60 : 25;
  if (pair) {
    const lo = Number(pair[1]), hi = Number(pair[2]);
    if (lo < minimum || hi > maximum || hi !== lo + 1) throw invalid();
    return { value: lo, paired: true, label: SCALE_LABELS[scale] + ' ' + label };
  }
  if (!match) throw invalid();
  const [num, den] = (match[3] ?? '0/1').split('/').map(Number);
  const value = Number(match[1]) + (match[2] ? Number('0.' + match[2]) : num / den);
  if (value < minimum || value > maximum) throw invalid();
  return { value, paired: false, label: SCALE_LABELS[scale] + ' ' + label };
}

function money(value: string, field: string) {
  const cents = parseMoneyToCents(value);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value.trim()) || !Number.isSafeInteger(cents))
    throw new CatalogError('Check ' + field + ' price. Enter an amount such as 6,500.00.');
  return cents;
}

export function matrix(input: ProductInput) {
  const colors = split(input.colors);
  const labels = split(input.sizes);
  distinct(colors, 'colour');
  distinct(labels, 'size');
  distinct(input.widths, 'width or finish');
  const count = colors.length * labels.length * input.widths.length;
  if (count > 2000) throw new CatalogError('Use at most 2,000 variants per product.');
  const opening = Number(input.opening);
  if (!/^\d+$/.test(input.opening) || !Number.isSafeInteger(count * opening))
    throw new CatalogError('Opening quantity must be a whole number of zero or more.');
  const footwear = input.productType === 'FOOTWEAR';
  const sizes = footwear
    ? labels.map(label => shoeSize(label, input.scale)).sort((a,b) => a.value - b.value)
    : labels.map(label => ({ value: 0, paired: false, label }));
  if (footwear) distinct(sizes.map(s => (s.paired ? 'pair-' : '') + s.value), 'shoe size');
  return { colors, sizes, count, opening, eu: footwear && input.scale === 'EU' && !sizes.some(s => s.paired) };
}

export function suggestCode(styles: ShoeStyle[], name: string) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'LK';
  const reserved = new Set(styles.map(s => key(s.styleCode)));
  let code = base;
  for (let i = 2; reserved.has(code); i++) code = base + i;
  return code;
}

export function saveProduct(db: POSDatabaseSnapshot, input: ProductInput, storeId: string, operatorId: string) {
  const now = new Date().toISOString();
  const store = db.settings.stores.find(s => s.id === storeId);
  if (!store || store.id !== db.settings.activeStoreId) throw new CatalogError('Branch changed. Reopen Inventory.');
  const details = {
    name: input.name.trim(), brand: input.brand.trim() || 'Independent',
    category: input.category, group: input.group, updatedAt: now,
    costPriceCents: money(input.cost, 'cost'), retailPriceCents: money(input.retail, 'retail'),
  };
  if (!details.name) throw new CatalogError('Enter a product name.');

  // Metadata edits never replay a stale copy of a variant, even after a branch change or count.
  if (input.editId !== null) {
    const current = db.styles.find(s => s.id === input.editId);
    if (!current) throw new CatalogError('Product no longer found. Reopen Inventory.');
    const style = { ...current, ...details };
    return { style, snapshot: { ...db, styles: db.styles.map(s => s === current ? style : s) } };
  }

  const styleCode = input.code.trim().toUpperCase() || suggestCode(db.styles, details.name);
  if (!/^[A-Z0-9][A-Z0-9-]{0,23}$/.test(styleCode))
    throw new CatalogError('Use up to 24 letters A–Z, digits or hyphens for the prefix, or leave it blank for an automatic code.');
  const owner = db.styles.find(s => key(s.styleCode) === styleCode);
  if (owner) throw new CatalogError(styleCode + ' already belongs to ' + owner.name +
    (owner.active === false ? ' (archived)' : '') + '. Choose another prefix or adjust the existing stock.');

  const { colors, sizes, opening, eu } = matrix(input);
  const style: ShoeStyle = {
    ...details, id: 'sty-' + crypto.randomUUID(), styleCode, productType: input.productType,
    description: details.name, taxRateBps: null, colorways: colors, widths: [...input.widths],
    euSizes: eu ? sizes.map(s => s.value) : [], sizeLabels: sizes.map(s => s.label),
    accentHex: input.productType === 'BAG' ? '#9A3412' : '#0F766E',
    supplierId: db.suppliers[0]?.id ?? '', active: true, createdAt: now,
  };
  if (db.styles.some(s => s.id === style.id)) throw new CatalogError('Product ID conflict. Try again.');
  const stock = Object.fromEntries(db.settings.stores.map(s => [s.id, s.id === store.id ? opening : 0]));
  const existing = new Set(db.variants.flatMap(v => [key(v.sku || ''), key(v.barcode || '')]));
  // Older builds allowed deletion. Keep codes printed on old receipts and open documents reserved.
  const reserve = (sku: string) => {
    if (!sku || existing.has(key(sku))) return;
    existing.add(key(sku));
    existing.add(buildEan13(sku));
  };
  for (const sale of db.sales) for (const line of sale.items) reserve(line.sku);
  for (const held of db.heldSales) for (const line of held.items) {
    reserve(line.sku);
    if (line.barcode) existing.add(key(line.barcode));
  }
  for (const exchange of db.exchanges) {
    for (const line of exchange.replacementLines) reserve(line.sku);
    for (const line of exchange.returnedLines) reserve(line.sku);
  }
  for (const order of db.purchaseOrders) for (const line of order.lines) reserve(line.sku);
  for (const transfer of db.stockTransfers ?? []) for (const line of transfer.lines) reserve(line.sku);
  const ids = new Set(db.variants.map(v => v.id));
  const assigned = new Set<string>();
  const variants: ShoeVariant[] = [];
  const movements: StockMovement[] = [];

  for (const colorway of colors) for (const width of style.widths) for (const size of sizes) {
    const euSize = eu ? size.value : 0;
    const token = size.label.replace('.', 'P').replace('½','H').replace('⅓','T1').replace('⅔','T2').replace('¼','Q1').replace('¾','Q3')
      .toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SZ';
    const skuSize = eu && Number.isInteger(euSize * 4) ? String(euSize) : token;
    const base = buildSku(styleCode, colorway, euSize, width, undefined, skuSize);
    // Short colour/finish tokens can coincide, including matching initials.
    // Disambiguate only within this new matrix. Never silently rename a code already in use.
    let sku = base;
    for (let i = 2; assigned.has(sku); i++) sku = base + '-' + i;
    const barcode = buildEan13(sku);
    if (existing.has(sku) || existing.has(barcode) || assigned.has(barcode))
      throw new CatalogError('SKU or barcode conflict for ' + sku + '. Choose a different prefix.');
    assigned.add(sku);
    assigned.add(barcode);
    const id = 'var-' + crypto.randomUUID();
    if (ids.has(id)) throw new CatalogError('Variant ID conflict. Try again.');
    ids.add(id);
    variants.push({ id, styleId: style.id, colorway, width, euSize, sizeLabel: size.label, sku, barcode,
      reorderPoint: 2, stockQty: opening, branchStock: { ...stock }, updatedAt: now });
    if (opening) movements.push({
      id: 'mov-' + crypto.randomUUID(), variantId: id, styleId: style.id, storeId, delta: opening,
      reason: 'OPENING_STOCK', referenceId: styleCode, operatorId,
      note: 'Initial variant stock (' + store.code + ')', createdAt: now,
    });
  }
  return { style, snapshot: { ...db, styles: [style, ...db.styles], variants: [...db.variants, ...variants],
    movements: [...movements, ...db.movements] } };
}

type StockLine = Pick<ShoeVariant, 'styleId' | 'sku' | 'width' | 'colorway' | 'euSize'> & { variantId: string };

export function matchesStock(v: ShoeVariant | undefined, line: StockLine) {
  return !!v && v.id === line.variantId && v.styleId === line.styleId && v.sku === line.sku &&
    v.width === line.width && v.colorway === line.colorway && v.euSize === line.euSize;
}

// Inspect old catalogues without migrating, re-keying or inferring missing quantities.
export function inventoryIssues(db: POSDatabaseSnapshot) {
  const issues = new Set<string>();
  const styles = new Map(db.styles.map(s => [s.id, s]));
  const variants = new Map(db.variants.map(v => [v.id, v]));
  const prefixes = new Set<string>();
  const codes = new Set<string>();
  const cells = new Set<string>();
  const counts = new Map<string, number>();
  for (const v of db.variants) {
    for (const code of [v.sku, v.barcode]) {
      if (!code || codes.has(key(code))) issues.add('Missing or shared scan code · ' + v.sku + ' / ' + code);
      if (code) codes.add(key(code));
    }
    const size = v.euSize || v.sizeLabel || 'One Size';
    const cell = JSON.stringify([v.styleId, key(v.colorway), v.width, key(String(size))]);
    if (cells.has(cell)) issues.add('Duplicate variant · ' + v.sku);
    cells.add(cell);
    const s = styles.get(v.styleId);
    if (!s || !s.colorways.includes(v.colorway) || !s.widths.includes(v.width) ||
        (v.euSize ? !s.euSizes.includes(v.euSize) : s.sizeLabels && !s.sizeLabels.includes(String(size))))
      issues.add('Unmatched variant · ' + v.sku);
    counts.set(v.styleId, (counts.get(v.styleId) ?? 0) + 1);
  }
  for (const s of db.styles) {
    const prefix = key(s.styleCode);
    if (prefixes.has(prefix)) issues.add('Shared product prefix · ' + s.styleCode);
    prefixes.add(prefix);
    const sizes = s.euSizes.length ? s.euSizes.map(String) : s.sizeLabels ?? ['One Size'];
    if ([s.colorways, s.widths, sizes].some(list => new Set(list.map(key)).size !== list.length) ||
        (counts.get(s.id) ?? 0) !== s.colorways.length * s.widths.length * sizes.length)
      issues.add('Check missing or repeated colours, widths and sizes · ' + s.styleCode + ' · ' + s.name);
  }
  for (const m of db.movements) {
    if (variants.get(m.variantId)?.styleId !== m.styleId)
      issues.add('Unmatched stock history · ' + m.referenceId + ' · ' + m.variantId);
  }
  for (const sale of db.sales) for (const line of sale.items) {
    if (!matchesStock(variants.get(line.variantId), line))
      issues.add('Check receipt · ' + sale.receiptNo + ' · ' + line.sku);
  }
  return Array.from(issues);
}
