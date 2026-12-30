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
    v.sku,v.barcode,v.colorway,v.width,size].join(' '));
  return normalize(query).split(' ').every(t => matchesTerm(v,size,text,t));
}

function matchesTerm(v:ShoeVariant, size:string, text:string, term:string) {
  return isSize(term) ? size.split(' ').includes(term) :
    isWidth(term) ? v.width.toLowerCase() === term : text.includes(term);
}

// Register transactions replace changed variants. Reuse the normalized search fields
// of unchanged boxes without retaining discarded snapshots.
const searchRows=new WeakMap<ShoeVariant,{item:ShoeVariant;text:string;size:string}>();
function searchRow(item:ShoeVariant) {
  let row=searchRows.get(item);
  if (!row) {
    const size=normalize(item.sizeLabel || (item.euSize ? 'EU '+item.euSize : 'One Size'));
    row={item,size,text:normalize([item.sku,item.barcode,item.colorway,item.width,size].join(' '))};
    searchRows.set(item,row);
  }
  return row;
}

export function indexRegister(styles: ShoeStyle[], variants: ShoeVariant[]) {
  const codes = new Map<string, ShoeVariant[]>();
  const catalog = new Map(styles.map(style => [style.id, {
    style,
    text: normalize([style.brand, style.name, style.category, style.styleCode, style.group].join(' ')),
    rows: [] as { item: ShoeVariant; text: string; size: string }[],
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
  const terms = text.split(' ').filter(Boolean);
  const results = [];
  for (const { style, text: description, rows } of index.catalog.values()) {
    if (!style.active || (category !== 'All' && category !== style.category)) continue;
    const remaining = terms.filter(t => isSize(t) || isWidth(t) || !description.includes(t));
    // All requested attributes must belong to one real variant.
    const matches = rows.filter(({item, size, text}) => (!available || item.stockQty > 0) &&
      remaining.every(t => matchesTerm(item,size,text,t)));
    if (!matches.length && (available || remaining.length)) continue;
    const total = matches.reduce((n, row) => n + row.item.stockQty, 0);
    const first = (matches.find(row => row.item.stockQty > 0) ?? matches[0])?.item;
    const price = first?.priceOverrideCents ?? style.retailPriceCents;
    const pricesVary = matches.some(({ item }) => (item.priceOverrideCents ?? style.retailPriceCents) !== price);
    const rank = style.styleCode.toLowerCase() === text ? 0 :
      style.name.toLowerCase().startsWith(text) ? 1 : 2;
    results.push({ style, first, total, rank, price, pricesVary, filtered: !!remaining.length || available });
  }
  return text ? results.sort((a,b) => a.rank - b.rank || Number(!a.total) - Number(!b.total)) : results;
}
