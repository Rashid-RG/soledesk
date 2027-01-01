import type { ShoeStyle, ShoeVariant } from '../types/pos';

const normalize = (value: string) => value.toLowerCase().replace(/½/g, '.5')
  .replace(/⅔/g, ' 2/3').replace(/⅓/g, ' 1/3')
  .replace(/(\d)\s+([12]\/3)/g, '$1+$2').replace(/(\d)\s+1\/2/g, '$1.5')
  .replace(/\b(uk|us|eu)(?=\d)/g, '$1 ').replace(/extra wide/g, 'extra-wide').replace(/\s+/g, ' ').trim();

const isSize = (t: string) => /^(?:uk|eu|us|\d{1,2}(?:\.\d+|\+[12]\/3)?)$/.test(t);
const isWidth = (t: string) => /^(?:narrow|standard|wide|extra-wide)$/.test(t);

export function matchesBox(v:ShoeVariant, style:ShoeStyle, query:string) {
  if (!query.trim()) return true;
  const size = normalize(v.sizeLabel || (v.euSize ? 'EU ' + v.euSize : 'One Size'));
  const text = normalize([style.name,style.brand,style.styleCode,style.category,style.group,
    v.sku,v.barcode,v.colorway,size].join(' '));
  const sizes = size.split(' ');
  return normalize(query).split(' ').every(t => matchesTerm(v,sizes,text,t));
}

function matchesTerm(v:ShoeVariant, sizes:string[], text:string, term:string) {
  return isSize(term) ? sizes.includes(term) :
    isWidth(term) ? (v.width ?? '').toLowerCase() === term : text.includes(term) || (v.width ?? '').toLowerCase().startsWith(term);
}

// Register transactions replace changed variants. Reuse the normalized search fields
// of unchanged boxes without retaining discarded snapshots.
// Width matches must start at the beginning. For example, 'tan' is a colour, not Standard.
type SearchRow = {item:ShoeVariant; text:string; width:string; sizes:string[]};
const searchRows=new WeakMap<ShoeVariant,SearchRow>();
function searchRow(item:ShoeVariant) {
  let row=searchRows.get(item);
  if (!row) {
    const size=normalize(item.sizeLabel || (item.euSize ? 'EU '+item.euSize : 'One Size'));
    row={item,sizes:size.split(' '),width:(item.width ?? '').toLowerCase(),
      text:normalize([item.sku,item.barcode,item.colorway,size].join(' '))};
    searchRows.set(item,row);
  }
  return row;
}

export function indexRegister(styles: ShoeStyle[], variants: ShoeVariant[]) {
  const codes = new Map<string, ShoeVariant[]>();
  const catalog = new Map(styles.map(style => [style.id, {
    style,
    text: normalize([style.brand, style.name, style.category, style.styleCode, style.group].join(' ')),
    rows: [] as SearchRow[],
  }]));
  for (const item of variants) {
    // Include archived records in the ambiguity check. A label can still be on a box.
    for (const code of new Set([item.sku, item.barcode].map(s => s?.trim().toLowerCase()))) {
      if (!code) continue;
      const found = codes.get(code);
      if (found) found.push(item);
      else codes.set(code, [item]);
    }
    catalog.get(item.styleId)?.rows.push(searchRow(item));
  }
  return { codes, catalog };
}

export function findProducts(index: ReturnType<typeof indexRegister>, query: string, category: string, available: boolean) {
  const text = normalize(query);
  const terms = text.split(' ').filter(Boolean).map(term => ({
    term, size: isSize(term), width: isWidth(term),
  }));
  const results = [];
  for (const { style, text: description, rows } of index.catalog.values()) {
    if (!style.active || (category !== 'All' && category !== style.category)) continue;
    const remaining = terms.filter(t => t.size || t.width || !description.includes(t.term));
    // All requested attributes must belong to one real variant.
    // Avoid a per-style array and repeated scans for each keypress.
    let first: ShoeVariant | undefined;
    let matchCount = 0, total = 0, pricesVary = false;
    boxes: for (const row of rows) {
      const item = row.item;
      if (available && item.stockQty <= 0) continue;
      for (const {term,size,width} of remaining) {
        if (size ? !row.sizes.includes(term) :
            width ? row.width !== term : !row.text.includes(term) && !row.width.startsWith(term)) continue boxes;
      }
      matchCount++;
      total += item.stockQty;
      if (first && (first.priceOverrideCents ?? style.retailPriceCents) !==
        (item.priceOverrideCents ?? style.retailPriceCents)) pricesVary = true;
      if (!first || (first.stockQty <= 0 && item.stockQty > 0)) first = item;
    }
    if (!first && (available || remaining.length)) continue;
    const price = first?.priceOverrideCents ?? style.retailPriceCents;
    const rank = style.styleCode.toLowerCase() === text ? 0 :
      style.name.toLowerCase().startsWith(text) ? 1 : 2;
    results.push({ style, first, matchCount, total, rank, price, pricesVary, filtered: !!remaining.length || available });
  }
  return text ? results.sort((a,b) => a.rank - b.rank || Number(!a.total) - Number(!b.total)) : results;
}

// A text search never posts a sale or chooses between similar sizes. Offer an
// explicit shortcut only when both identifiers resolve to this one box.
export function quickPair(index: ReturnType<typeof indexRegister>, results: ReturnType<typeof findProducts>, query: string) {
  const item = results[0]?.first;
  if (!query.trim() || results.length !== 1 || results[0].matchCount !== 1 || !item || item.stockQty <= 0) return;
  const exact = index.codes.get(query.trim().toLowerCase());
  if (exact && (exact.length !== 1 || exact[0] !== item)) return;
  if ([item.barcode, item.sku].every(code => {
    const hits = index.codes.get(code?.trim().toLowerCase());
    return hits?.length === 1 && hits[0] === item;
  })) return item;
}
