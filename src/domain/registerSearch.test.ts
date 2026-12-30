import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeedDatabase } from '../data/seedData';
import { findProducts, indexRegister } from './registerSearch';

function fixture() {
  const { styles, variants } = createSeedDatabase();
  const shoe = { ...styles[0], name:'Coast Runner', active:true, styleCode:'CRS' };
  const navy = { ...variants[0], id:'n', styleId:shoe.id, sku:'CRS-N', colorway:'Navy', sizeLabel:'UK 6½', stockQty:3 };
  const tan = { ...navy, id:'t', sku:'CRS-T', colorway:'Tan', sizeLabel:'UK 7', stockQty:0, barcode:'0034567890123' };
  return { shoe, navy, tan };
}

test('register combines terms on the same variant and distinguishes whole and half sizes', () => {
  const {shoe, navy, tan} = fixture();
  const index = indexRegister([shoe],[{...navy, priceOverrideCents: 310000},{...tan, priceOverrideCents: 420000}]);
  const find = (q:string, available=false) => findProducts(index,q,'All',available);
  assert.equal(find(' 6.5 UK navy runner ')[0].first?.id, navy.id);
  assert.equal(find('UK 6½')[0].total,3);
  assert.equal(find('UK 6½')[0].price,310000);
  assert.equal(find('runner')[0].pricesVary,true);
  assert.equal(find('runner',true)[0].pricesVary,false);
  assert.equal(find('navy 7').length,0);
  assert.equal(find('UK 6').length,0);
  assert.equal(find('Tan 7')[0].total,0);
  assert.equal(find('Tan 7',true).length,0);
  assert.equal(findProducts(index,'CRS','Bags',false).length,0);
});

test('exact scan lookup keeps leading zeros and catches archived cross-field collisions', () => {
  const {shoe, navy, tan} = fixture();
  const old = { ...shoe, id:'old', active:false };
  const index = indexRegister([shoe, old], [navy,tan,{ ...navy,id:'x',styleId:old.id,sku:tan.barcode }]);
  assert.equal(index.codes.get('crs-n')?.[0].id,'n');
  assert.equal(index.codes.get('0034567890123')?.length,2);
  assert.equal(findProducts(index,'','All',false).length,1);
});

test('original box sizes and widths take priority over numbers in a style name or SKU', () => {
  const { shoe, navy } = fixture();
  const index = indexRegister([{ ...shoe, name: 'UK Runner 42' }], [
    { ...navy, sizeLabel: 'EU 42⅔', sku: 'UK-42', width: 'Extra-Wide' },
  ]);
  const count = (q: string) => findProducts(index, q, 'All', true).length;
  assert.equal(count('EU42'), 0);
  assert.equal(count('UK 42⅔'), 0);
  assert.equal(count('wide'), 0);
  assert.equal(count('EU42 2/3 extra wide'), 1);
  assert.equal(count('42⅔ navy'), 1);
});
