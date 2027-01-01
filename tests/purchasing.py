"""Offline stock and purchasing drill, called by inventory.py after a real checkout."""
import os
import re


def drill(page, click, visible, state):
    def capture(name):
        if os.getenv('SOLE_SCREENSHOTS'):
            page.screenshot(path='build/stock-' + name + '.png')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('main').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), name

    def field(name):
        return page.get_by_label(name, exact=True).first

    def value(sku):
        return next(v for v in state()['variants'] if v['sku'] == sku)['stockQty']

    initial = state()
    shoe = next(v for v in initial['variants'] if v.get('sizeLabel') == 'UK 6.5' and v['width'] == 'Standard')
    code = shoe['sku']
    assert value(code) == 1
    click('New Sale')
    click(re.compile('^Suppliers'))
    click('Add your first supplier')
    page.get_by_placeholder('Company name').fill('Galle Footwear')
    field('Lead time in days').fill('4')
    click('Save Supplier')
    page.get_by_role('dialog').wait_for(state='hidden')
    click('Inventory')
    click('Bulk edit')
    field('Find products for bulk edit').fill('ISL')
    click('Select matching (1)')
    page.get_by_role('combobox', name='Preferred supplier').select_option(label='Galle Footwear')
    field('Or change selling price by %').fill('10')
    field('Reorder point per SKU').fill('3')
    click('Preview changes')
    visible('Rs. 3,500.00 → Rs. 3,850.00')
    click('Apply across branches')
    visible('Catalogue updated across branches')
    assert value(code) == 1 and state()['sales'] == initial['sales']
    click('Stock planner')
    field('Find footwear or SKU').fill('UK 6.5 standard')
    visible('Reorder · 1')
    field('Find footwear or SKU').fill(code)
    click('By size')
    visible('UK 6.5')
    click('By colour')
    visible('Tan')
    click('Reorder · 1')
    page.get_by_role('button', name='Review reorder').scroll_into_view_if_needed()
    capture('planner')
    page.set_viewport_size({'width': 360, 'height': 740})
    page.locator('.stock-cards').scroll_into_view_if_needed()
    capture('small')
    page.set_viewport_size({'width': 1366, 'height': 768})
    click('Review reorder')
    order = field('Order quantity for ' + code)
    assert order.input_value() == '3'
    field('Unit cost for ' + code).fill('2,100.50')
    click('Issue Purchase Order')
    page.get_by_role('dialog').wait_for(state='hidden')
    visible('Reorder · 0')
    assert value(code) == 1
    click(re.compile('^Suppliers'))
    visible('ORDERED')
    click('New PO')
    search = field('Find order items')
    search.fill(shoe['barcode'])
    search.press('Enter')
    page.wait_for_function("sku=>document.activeElement.getAttribute('aria-label')==='Order quantity for '+sku", arg=code)
    assert not field('Order quantity for ' + code).input_value()
    page.get_by_role('dialog').get_by_role('button', name='Cancel', exact=True).click()
    field('This branch').check()
    field('Partially received').check()
    visible('No matching purchase orders.')
    click('Clear filters')
    assert state()['purchaseOrders'][0]['totalCostCents'] == 630150
    click('Receive Shipment')
    qty = field('Receive quantity for ' + code)
    assert not qty.input_value()
    field('Delivery note or unique reference').fill('GL-001')
    delivery = field('Scan delivery box')
    for item in [shoe['barcode'], code.lower()]:
        delivery.fill(item)
        delivery.press('Enter')
    assert qty.input_value() == '2' and value(code) == 1
    click('Undo last scan')
    assert qty.input_value() == '1'
    delivery.fill('wrong-code')
    delivery.press('Enter')
    assert qty.input_value() == '1'
    assert page.get_by_role('button', name='Review receipt').is_disabled()
    click('Clear scan')
    qty.fill('4')
    assert page.get_by_role('button', name='Review receipt').is_disabled()
    qty.fill('2')
    click('Review receipt')
    capture('delivery')
    click('Post to Stock Ledger')
    visible('PARTIAL')
    field('Partially received').check()
    assert page.get_by_role('progressbar').get_attribute('value') == '2'
    click('Clear filters')
    assert value(code) == 3
    click('Receive Shipment')
    field('Delivery note or unique reference').fill('gl-001')
    click('Fill all remaining')
    click('Review receipt')
    click('Post to Stock Ledger')
    visible('Delivery already recorded for this supplier. Check receipt history.')
    assert value(code) == 3
    click('Edit receipt')
    field('Delivery note or unique reference').fill('GL-002')
    click('Review receipt')
    click('Post to Stock Ledger')
    visible('RECEIVED')
    assert value(code) == 4
    click('Labels for GL-001')
    visible('Print 2 Labels')
    click(re.compile('^Suppliers'))
    click('Labels for GL-002')
    visible('Print 1 Label')
    click(re.compile('^Suppliers'))
    click('Labels')
    page.get_by_role('combobox', name='Goods received').select_option(index=2)
    click('Load delivery labels')
    visible('Print 2 Labels')
    field('Copies for ' + code).fill('51')
    visible('Batch 1 of 2 · Print each batch separately')
    click('Next batch')
    visible('Print 1 Label')
    click('Inventory')
    click('Stock count')
    scan = field('Count search')
    for _ in range(2):
        scan.fill(shoe['barcode'])
        scan.press('Enter')
    assert field('Count ' + code).input_value() == '2'
    click('Undo last scan')
    assert field('Count ' + code).input_value() == '1'
    click('Differences 1')
    field('Count ' + code).fill('0')
    assert field('Count ' + code).input_value() == '0'
    click(re.compile('^Uncounted '))
    assert not field('Count ' + code).count()
    click('Differences 1')
    field('Count ' + code).fill('2')
    assert value(code) == 4
    click('Review differences')
    field('Reason for differences').fill('Shelf recount')
    page.set_viewport_size({'width': 390, 'height': 844})
    field('Reason for differences').scroll_into_view_if_needed()
    capture('mobile')
    click('Post physical count')
    visible('Download count CSV')
    assert value(code) == 2
    with page.expect_download() as d:
        click('Download count CSV')
    csv = d.value.path().read_text(encoding='utf-8-sig')
    assert 'Shelf recount' in csv and 'UK 6.5' in csv and ',4,2,-2,' in csv
    finished = state()
    assert all(v in finished['variants'] for v in initial['variants'] if v['styleId'] != shoe['styleId'])
    assert len(finished['movements']) == len(initial['movements']) + 3
    assert finished['sales'] == initial['sales']
    page.set_viewport_size({'width': 1366, 'height': 768})
    page.reload()
    visible('Sign in to open register')
    page.keyboard.type('492713', delay=20)
    page.keyboard.press('Enter')
    visible('Attach customer by phone')
    assert state() == finished
    print('PASS offline reorder, receiving, duplicate delivery, labels, count, CSV, mobile, restart and original invoice')
