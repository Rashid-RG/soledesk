"""Offline cashier workflow with seeded stock. Run trading_day.py --counter."""
import os
import re


def check(page, click, visible, ledger):
    def viewport(width, height):
        page.set_viewport_size({'width': width, 'height': height})

    def screenshot(name):
        if os.getenv('SOLE_SCREENSHOTS'):
            page.screenshot(path='build/counter-' + name + '.png')

    def reachable(name):
        button = page.get_by_role('button', name=name, exact=isinstance(name, str)).first
        button.wait_for()
        assert button.evaluate("""b => {
          const r = b.getBoundingClientRect();
          const target = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
          return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
            r.height>=44 && b.contains(target) && document.documentElement.scrollWidth<=innerWidth
        }"""), name

    viewport(1366, 768)
    click('Open shift')
    page.get_by_label(re.compile('Starting cash')).fill('2,000.00')
    click('Start shift')
    page.get_by_text(re.compile('Shift open ·')).first.wait_for()
    assert ledger()['shifts'][0]['openingFloatCents'] == 200000
    search = page.get_by_label('Search footwear catalog or scan barcode')
    search.fill('No such product')
    visible('No matching products')
    click('Clear filters')
    click('In stock')
    search.fill('runner grey 42 wide')
    screenshot('search')
    search.press('Enter')
    variant = re.compile(r'Strider Knit Runner Slate Grey EU 42 .*Wide')
    page.get_by_role('button', name=variant).wait_for()
    viewport(390, 844)
    screenshot('matrix')
    click(variant)
    reachable('View Basket')
    screenshot('phone')
    viewport(1366, 768)
    reachable(re.compile('^Charge '))
    screenshot('desktop')
    viewport(1093, 614)
    reachable(re.compile('^Charge '))
    click(re.compile('^Charge '))
    visible('Payment & Split Tender')
    payment = page.get_by_role('dialog')
    payment.get_by_label(re.compile('Cash received')).fill('1,500.00')
    payment.get_by_text('Rs. 500.00', exact=True).wait_for()
    finish = re.compile('^Cash received · Finish sale')
    for w, h in [(1093, 614), (1024, 768), (768, 1024), (390, 844), (360, 640)]:
        viewport(w, h)
        screenshot('pay-' + str(w))
        reachable('Add Payment Line')
        reachable(finish)
    click(finish)
    visible('New Sale')
    reachable('New Sale')
    visible('Give change · Rs. 500.00')
    screenshot('receipt')
    phone = page.get_by_label('WhatsApp phone number')
    phone.fill('077')
    assert not payment.locator('a').first.get_attribute('href')
    phone.fill('077 123 4567')
    assert payment.locator('a').first.get_attribute('href').startswith('https://wa.me/94771234567?')
    state = ledger()
    assert len(state['sales']) == 1
    sale = state['sales'][0]
    assert sale['tenders'][0]['receivedCents'] == 150000 and sale['tenders'][0]['changeCents'] == 50000
    assert sale['items'][0]['width'] == 'Wide' and sale['items'][0]['euSize'] == 42
    assert next(v for v in state['variants'] if v['id'] == sale['items'][0]['variantId'])['stockQty'] == 19
    click('New Sale')
    visible('View Basket')
    click('Open navigation menu')
    viewport(1024, 768)
    page.wait_for_selector('main:not([inert])')
    viewport(360, 640)
    click('Open navigation menu')
    click('Owner dashboard')
    page.get_by_role('heading', name=re.compile('Shop actions')).wait_for()
    screenshot('dashboard')
    click(re.compile('^Review stock'))
    visible('Add Product')
    print('PASS offline shift, term search, visible actions, cash change, receipt, dashboard and mobile navigation')
