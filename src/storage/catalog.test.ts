import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { CatalogError, inventoryIssues, matchesStock, matrix, saveProduct, type ProductInput } from '../domain/catalog';
import { buildInventoryCsv } from '../domain/csv';
import { formatVariantBadge } from '../domain/posMath';
import { sizeColumns } from '../domain/sizes';
import { enroll, issueCode, prepareRestore, seal } from './backup';
import { commitSnapshot, loadLocalSnapshot, normalizeSnapshot } from './idbStore';
import { RegisterWriter } from './registerWriter';

const fixture = () => normalizeSnapshot(structuredClone(createSeedDatabase()));
const input: ProductInput = {
  editId: null, productType: 'FOOTWEAR', name: 'First shoe', code: 'FIT', category: 'Casual',
  brand: 'Coast', group: 'Unisex', cost: '2,000.25', retail: '3500', colors: 'Navy',
  sizes: '40', widths: ['Standard', 'Wide'], scale: 'EU', opening: '4',
};
function save(db: ReturnType<typeof fixture>, patch: Partial<ProductInput> = {}) {
  return saveProduct(db, { ...input, ...patch }, db.settings.activeStoreId, db.settings.activeOperatorId);
}

test('repeat FIT/Navy/40 cannot move eight pairs, even after archive', () => {
  const { snapshot, style } = save(fixture());
  const rows = snapshot.variants.filter(v => v.styleId === style.id);
  assert.equal(rows.reduce((n, v) => n + v.stockQty, 0), 8);
  for (const active of [true, false]) {
    style.active = active;
    const before = structuredClone(snapshot);
    assert.throws(() => save(snapshot, { name: 'Second shoe', code: ' fit ', opening: '1' }), /already belongs/);
    assert.deepEqual(snapshot, before);
  }
  const next = save(snapshot, { code: '', name: 'Fitness' });
  assert.equal(next.style.styleCode, 'FIT2');
  assert.ok(rows.every(v => next.snapshot.variants.includes(v)));
});

test('42, 42.5, thirds, and shared colour prefixes survive in the matrix and inventory CSV', () => {
  const { snapshot, style } = save(fixture(), { colors: 'Black, Black Ink', sizes: '42.5, 42, 42 2/3, 43⅓' });
  const rows = snapshot.variants.filter(v => v.styleId === style.id);
  assert.equal(style.costPriceCents, 200025);
  assert.deepEqual(style.euSizes, [42, 42.5, 42 + 2/3, 43 + 1/3]);
  for (const attr of ['id', 'sku', 'barcode'] as const) assert.equal(new Set(rows.map(v => v[attr])).size, 16);
  assert.ok(rows.every(v => !v.id.includes(v.sku.toLowerCase()) && /^20\d{11}$/.test(v.barcode)));
  const csv = buildInventoryCsv([style], rows);
  for (const col of sizeColumns(style, 'UK', rows)) {
    const variants = rows.filter(col.matches);
    assert.equal(variants.length, 4);
    assert.ok(csv.includes(col.label));
    assert.equal(col.guide, col.label === 'EU 42' ? '≈ UK 8' : '');
    for (const v of variants) assert.ok(formatVariantBadge(v.euSize, v.width, 'UK', v.sizeLabel).includes(col.label));
  }
  assert.deepEqual(inventoryIssues(snapshot), []);
});

test('UK half and paired sizes, US sizes and accessory labels retain the exact box description', () => {
  for (const scale of ['UK', 'US_M', 'US_W'] as const) {
    const { snapshot, style } = save(fixture(), { scale, sizes: '6, 6½, 7/8' });
    const rows = snapshot.variants.filter(v => v.styleId === style.id);
    assert.deepEqual(style.euSizes, []);
    assert.deepEqual(sizeColumns(style, 'EU', rows).map(c => c.label),
      ['6', '6½', '7/8'].map(s => scale.replace('_', ' ') + ' ' + s));
    assert.deepEqual(inventoryIssues(snapshot), []);
  }
  const { snapshot, style } = save(fixture(), { productType: 'BAG', sizes: 'Medium, Medium Plus', widths: ['Leather'] });
  assert.equal(new Set(snapshot.variants.filter(v => v.styleId === style.id).map(v => v.sku)).size, 2);
});

test('reject ambiguous and incomplete input instead of truncating or inserting defaults', () => {
  for (const sizes of ['42,42.0', '42.5,42½', '42⅔,42 2/3', '41,', '', '42abc', '42.5.5', '14', '41-43', '40/41,40-41'])
    assert.throws(() => matrix({ ...input, sizes }), CatalogError);
  for (const patch of [{ colors: 'Black,  BLACK' }, { colors: '' }, { widths: [] }, { widths: ['Wide','Wide'] as const },
    { opening: '-2' }, { opening: '1.5' }, { opening: '1e3' }, { opening: '' }, { code: 'A/B' }, { retail: '2,5' }])
    assert.throws(() => save(fixture(), patch as Partial<ProductInput>), CatalogError);
});

test('legacy SKU, barcode, cross-field and last-row conflicts stop the whole save', () => {
  const db = fixture();
  const last = save(db).snapshot.variants.at(-1)!;
  for (const conflict of [{ sku: last.sku.toLowerCase() }, { barcode: last.barcode }, { sku: last.barcode }]) {
    const local = structuredClone(db);
    Object.assign(local.variants[0], conflict);
    const before = structuredClone(local);
    assert.throws(() => save(local), /SKU or barcode conflict/);
    assert.deepEqual(before, local);
  }
});

test('metadata edits and zero openings preserve branch stock, movements, IDs and prices on legacy variants', () => {
  const db = fixture();
  const { snapshot, style } = save(db, { opening: '0' });
  assert.equal(snapshot.movements.length, db.movements.length);
  assert.ok(snapshot.variants.filter(v => v.styleId === style.id).every(v => Object.values(v.branchStock!).every(n => n === 0)));
  const old = db.styles[0];
  const result = save(snapshot, { editId: old.id, code: 'FIT', productType: 'BAG', opening: '999' });
  assert.equal(result.style.styleCode, old.styleCode);
  assert.equal(result.style.productType, old.productType);
  assert.equal(result.snapshot.variants, snapshot.variants);
  assert.equal(result.snapshot.movements, snapshot.movements);
  assert.equal(result.snapshot.sales, snapshot.sales);
  assert.throws(() => save(snapshot, { editId: 'missing' }), /no longer/);
});

test('old conflicting records are reported without altering stock or relinking history', () => {
  const db = fixture();
  assert.deepEqual(inventoryIssues(db), []);
  db.styles[0].euSizes.push(db.styles[0].euSizes[0]);
  db.variants[0].barcode = db.variants[1].barcode;
  const line = db.sales[0].items[0];
  const item = db.variants.find(v => v.id === line.variantId)!;
  item.styleId = 'other';
  db.movements[0].variantId = 'missing';
  const before = structuredClone(db);
  const flags = inventoryIssues(db).join(' ');
  for (const text of ['scan code','repeated','stock history','receipt']) assert.ok(flags.includes(text));
  assert.ok(!matchesStock(item, line));
  assert.deepEqual(db, before);
});

test('abort during opening movements rolls back the entire product, then one retry survives restart and restore', async t => {
  const db = fixture();
  db.settings.ownerOperatorId = db.settings.activeOperatorId;
  const protection = await enroll(issueCode(), db.settings.activeOperatorId);
  const store = await commitSnapshot(null, db, { protection });
  const before = await loadLocalSnapshot();
  let published = 0;
  const writer = new RegisterWriter(store, () => { published++; }, () => {});
  const original = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, row: unknown, id?: IDBValidKey) {
    if (this.name === 'movements') throw new Error('Disk full');
    return original.call(this, row, id);
  });
  const submit = () => writer.transact(prev => save(prev, { scale: 'UK', sizes: '6.5, 7/8' }).snapshot);
  await assert.rejects(submit(), /Disk full/);
  mock.mock.restore();
  assert.equal(published, 0);
  assert.deepEqual((await loadLocalSnapshot())!.snapshot, before!.snapshot);
  assert.equal((await loadLocalSnapshot())!.revision, before!.revision);
  await submit();
  await assert.rejects(submit(), /already belongs/);
  assert.equal(published, 1);
  const reopened = (await loadLocalSnapshot())!;
  const { next } = await prepareRestore(reopened, await seal(reopened));
  assert.deepEqual(next.variants, reopened.snapshot.variants);
  assert.deepEqual(next.styles, reopened.snapshot.styles);
  assert.deepEqual(next.movements, reopened.snapshot.movements);
  const rows = next.variants.filter(v => v.sku.startsWith('FIT-'));
  assert.equal(rows.length, 4);
  for (const v of rows) {
    assert.equal(v.branchStock![db.settings.activeStoreId], 4);
    assert.equal(Object.values(v.branchStock!).reduce((a,b) => a+b), 4);
    assert.equal(next.movements.filter(m => m.variantId === v.id && m.delta === 4).length, 1);
  }
});
