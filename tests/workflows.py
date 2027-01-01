"""Phase 7P on disposable stock. Run trading_day.py --workflows."""
import os
import re


def check(page, click, visible, db, charge, complete, product, verify_paper):
    def field(label):
        return page.get_by_label(label, exact=True).first

    click('Open shift')
    page.get_by_label(re.compile('Starting cash')).fill('0')
    click('Start shift')
    page.get_by_text(re.compile('Shift open ·')).first.wait_for()
    search = field('Search footwear catalog or scan barcode')
    query = 'runner grey 42 wide'
    search.fill('runner')
    assert not page.locator('.quick-pair').count()
    search.fill(query)
    page.locator('.quick-pair').click()
    page.locator('.qty-button').click()
    dialog = page.get_by_role('dialog', name='Basket quantity')
    dialog.locator('input').fill('21')
    assert dialog.get_by_role('button', name='Update quantity').is_disabled()
    dialog.locator('input').fill('2')
    click('Update quantity')
    search.fill(query)
    search.press('Enter')
    page.get_by_role('combobox', name='Box size').select_option('EU 42')
    page.get_by_role('combobox', name='Width').select_option('Wide')
    page.get_by_role('button', name=re.compile('Slate Grey EU 42 .*18 left · Wide')).wait_for()
    click('Close variant matrix')
    before = db()
    charge()
    # Opening payment must persist the existing crash-recovery draft only.
    pending = db()
    assert len(pending['heldSales']) == 1 and pending['heldSales'][0]['checkout']
    assert {**pending, 'heldSales': []} == before
    amount = page.locator('#tender-amount-input')
    amount.fill('400')
    visible('Due after cash')
    click('Exact')
    assert amount.input_value().replace(',', '') == '2000.00'
    assert db() == pending
    amount.fill('400')
    click('Card')
    assert float(amount.input_value()) == 400
    click('Cash')
    click('Add Payment Line')
    assert amount.input_value().replace(',', '') == '1600.00'
    amount.fill('2000')
    visible('Rs. 400.00')
    click('Add Payment Line')
    assert db() == pending
    complete()
    click('New Sale')
    after = db()
    assert len(after['sales']) == 1 and not after['heldSales']
    assert sum(v['stockQty'] for v in before['variants']) - sum(v['stockQty'] for v in after['variants']) == 2
    print('PASS exact pair, reserved stock, quantity limits, split cash and single sale')
    click('Inventory')
    field('Filter inventory').fill(query)
    assert field('Show matching boxes only').is_checked()
    field('Show matching boxes only').uncheck()
    click('Labels')
    code, sku = product['barcode'], product['sku']
    field('Scan label code').fill(code)
    field('Scan label code').press('Enter')
    assert page.locator('#label-style-select').input_value() == product['styleId']
    field('Copies for ' + sku).fill('55')
    click('A4 Sheet')
    click('Sheet 3')
    visible('Label 37 of 55')
    click('View preview')
    if os.getenv('SOLE_SCREENSHOTS'):
        page.screenshot(path='build/labels-a4.png')
    click('Print one sample')
    verify_paper(page, 210, 297, code, [code, sku], copies_per_page=1)
    click('Print 54 Labels')
    verify_paper(page, 210, 297, code, [code, sku], pages=3, copies_per_page=18)
    click('Next batch')
    visible('Print 1 Label')
    visible('Label 55 of 55')
    page.set_viewport_size({'width': 360, 'height': 740})
    assert page.locator('main').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    assert db() == after
    print('PASS inventory filters, A4 proof, three sheets and final batch, unchanged records')
