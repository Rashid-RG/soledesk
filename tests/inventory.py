"""Run after npm run pack:windows with Playwright and Chromium. Only a disposable profile is used."""
from pathlib import Path
import os
import re
import subprocess
import tempfile
from playwright.sync_api import sync_playwright


def check(page):
    def click(name):
        page.get_by_role('button', name=name, exact=isinstance(name, str)).first.click()

    def visible(text):
        page.get_by_text(text, exact=True).first.wait_for()

    def state():
        return page.evaluate("""async () => {
          const read = r => new Promise((resolve,reject) => {
            r.onsuccess = () => resolve(r.result)
            r.onerror = () => reject(r.error)
          })
          const db = await read(indexedDB.open('soledesk-pos-db'))
          const names = ['styles','variants','movements','sales','purchaseOrders']
          const tx = db.transaction(names)
          const rows = await Promise.all(names.map(n => read(tx.objectStore(n).getAll())))
          db.close()
          return Object.fromEntries(names.map((n,i) => [n, rows[i]]))
        }""")

    def add(name, prefix, colours, sizes, opening, scale='EU', conflict=False):
        click('Add Product')
        form = page.get_by_role('dialog')
        assert form.get_by_label('Opening Qty / SKU').input_value() == '0'
        if scale != 'EU':
            form.get_by_role('button', name=scale, exact=True).click()
        for label, value in [('Product Name', name), ('SKU Prefix Code', prefix), ('Cost Price', '2,000.00'),
                             ('Retail Price', '3,500.00'), ('Colours (comma separated)', colours),
                             (scale + ' sizes (comma separated)', sizes), ('Opening Qty / SKU', opening)]:
            form.get_by_label(label).fill(value)
        click('Create Product & Barcodes')
        if conflict:
            form.get_by_text(re.compile('already belongs to')).wait_for()
            assert form.get_by_label('Product Name').input_value() == name
            click('Cancel')
        form.wait_for(state='hidden')

    visible('Set up your shop')
    for label, value in [('Shop name','TEST Coast Shoes'), ('Owner name','TEST Owner'),
                         ('Owner PIN','492713'), ('Confirm PIN','492713')]:
        page.get_by_label(label, exact=True).fill(value)
    click('Create shop')
    visible('Your catalog is empty')
    click('Inventory')
    add('Half pair', 'HAL', 'White', '42, 42.5, 42⅔', '1')
    add('Two colours', 'COL', 'Black, Black Ink', '41', '1')
    add('First shoe', 'FIT', 'Navy', '40', '4')
    before = state()
    add('Second shoe', 'fit', 'Navy', '40', '1', conflict=True)
    assert state() == before
    assert sum(v['stockQty'] for v in before['variants'] if v['sku'].startswith('FIT-')) == 8
    assert len(before['variants']) == len(before['movements']) == 12
    add('Island sandal', 'ISL', 'Tan', '6, 6.5, 7/8', '2', 'UK')
    search = page.get_by_label('Filter inventory')
    search.fill('island tan UK 6½')
    page.get_by_role('button', name='Edit Island sandal').wait_for()
    assert not page.get_by_role('button', name='Edit First shoe').count()
    click('Out of stock')
    visible('No matching products')
    click('Clear filters')
    click('Edit First shoe')
    form = page.get_by_role('dialog')
    assert form.get_by_label('SKU Prefix Code').is_editable() is False
    form.get_by_label('Product Name').fill('First pair')
    click('Save Changes')
    form.wait_for(state='hidden')
    saved = state()
    assert len(saved['variants']) == 18
    assert len(set(v['barcode'] for v in saved['variants'])) == 18
    assert all(v in saved['variants'] for v in before['variants'])
    assert not page.get_by_text(re.compile('Stock review needed')).count()
    page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    page.context.set_offline(True)
    page.reload()
    visible('Sign in to open register')
    page.keyboard.type('492713', delay=20)
    page.keyboard.press('Enter')
    visible('Attach customer by phone')
    assert state() == saved
    click('Reports')
    page.get_by_label('Opening float').fill('0')
    click('Open Shift')
    visible('Expected Drawer Cash')
    click('Register')
    click(re.compile('Island sandal'))
    click(re.compile('UK 6.5 .*Standard'))
    click(re.compile('Half pair'))
    click(re.compile('EU 42⅔ .*Wide'))
    click(re.compile('^Charge Rs. 7,000.00'))
    click('Cash')
    click('Add Payment Line')
    click(re.compile('^Complete Sale'))
    visible('New Sale')
    after = state()
    items = after['sales'][0]['items']
    assert {i['sizeLabel'] for i in items} == {'UK 6.5', 'EU 42⅔'}
    for v in after['variants']:
        qty = next(i['stockQty'] for i in saved['variants'] if i['id'] == v['id'])
        assert v['stockQty'] == qty - int(any(i['variantId'] == v['id'] for i in items))
    print('PASS conflicts, editing, offline reopen, UK and EU box sizes, LKR checkout and stock')
    from purchasing import drill
    drill(page, click, visible, state)


with tempfile.TemporaryDirectory() as folder, subprocess.Popen(
    [Path('build/smoke-Evaluation').resolve()], cwd=folder, stdin=subprocess.PIPE,
    stdout=subprocess.PIPE, text=True
) as server:
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            p = browser.new_page(viewport={'width': 1366, 'height': 768})
            p.set_default_timeout(10000)
            p.goto(server.stdout.readline().strip())
            try:
                check(p)
            except Exception:
                print(p.locator('body').inner_text()[-1200:])
                raise
            finally:
                browser.close()
    finally:
        server.communicate('\n', timeout=5)
