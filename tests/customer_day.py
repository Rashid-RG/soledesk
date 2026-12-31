"""Local synthetic profile. Inspect generated links only, without opening WhatsApp."""
import os
import re
from urllib.parse import unquote


def check(page, click, visible, db, scan, code, charge, tender, complete, login):
    def field(label):
        return page.get_by_label(label, exact=True)

    def layout(name):
        assert page.locator('main').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), name
        if os.getenv('SOLE_SCREENSHOTS'):
            page.screenshot(path='build/customer-' + name + '.png')

    click('Customers')
    visible('Silver')
    assert not page.get_by_text('Preview WhatsApp offer').count()
    baseline = db()
    click('Add Customer')
    field('Full Name').fill('TEST Walk-in')
    field('Phone (for lookup & WhatsApp)').fill('+94 77 312 7741')
    visible('This number is already on file. Check the existing profile before saving.')
    assert not page.get_by_label('Customer agreed to receive WhatsApp offers at this number').is_checked()
    click('Cancel')
    assert db() == baseline
    click('Edit')
    field('Preferred box size').fill('UK 7/8')
    field('Brand, colour or style preferences').fill('Black sandals')
    field('Credit days for new invoices').fill('0')
    page.get_by_placeholder(re.compile('e.g. 50000')).fill('900')
    consent = page.get_by_label(re.compile('Customer agreed'))
    assert not consent.is_checked()
    consent.check()
    click('Save Customer')
    visible('WhatsApp offers · Opted in')
    page.get_by_text(re.compile('Promotions ·')).first.click()
    field('Offer name').fill('Season sale')
    field('Discount %').fill('10')
    page.get_by_role('combobox', name='Eligible customers').select_option('Silver')
    click('Publish offer')
    visible('Season sale · 10% off')
    page.get_by_text('Preview WhatsApp offer').click()
    page.evaluate("window.open = url => { window.draftUrl = url; }")
    click(re.compile('Review in WhatsApp'))
    page.wait_for_function('!!window.draftUrl')
    link = page.evaluate('window.draftUrl')
    assert link.startswith('https://wa.me/94773127741?') and 'STOP' in link and 'Season sale' in unquote(link)
    layout('profile')
    page.set_viewport_size({'width': 360, 'height': 740})
    layout('small')
    page.set_viewport_size({'width': 1366, 'height': 768})
    click('Register')
    visible('Attach customer by phone')
    scan(code)
    click('Attach customer by phone')
    page.get_by_text('Tariq Mahmood', exact=True).first.click()
    field('Offer').select_option(label='Season sale · 10% off')
    click(re.compile('^Redeem 480 pts'))
    layout('basket')
    charge()
    tender('Credit Acct')
    complete()
    after = db()
    sale = after['sales'][0]
    assert sale['memberTier'] == 'Silver' and sale['promotion']['bps'] == 1000
    assert sale['grandTotalCents'] == 42000 and sale['creditDueDay']
    assert sale['cartDiscountCents'] == 10000 and sale['loyaltyDiscountCents'] == 48000
    assert after['customers'][0]['loyaltyPoints'] == 4 and after['customers'][0]['creditBalanceCents'] == 42000
    click('New Sale')
    click('Customers')
    page.clock.fast_forward(86400000)
    visible('Overdue accounts · 1')
    click('Overdue accounts · 1')
    visible('Show all customers')
    click('Exchange or warranty')
    page.get_by_text(re.compile('Warranty claims ·')).click()
    field('Fault reported').fill('Loose seam')
    click('Open warranty claim')
    visible('Warranty claims · 1 open')
    layout('warranty')
    field('Resolution note').fill('Seam repaired')
    click('Resolve claim')
    visible('Seam repaired')
    page.reload()
    login()
    click('Customers')
    visible('Preferences · Black sandals')
    click('Edit')
    page.locator('input[type=tel]').fill('0771234567')
    assert not consent.is_checked()
    click('Save Customer')
    visible('WhatsApp offers · Off')
    assert not page.get_by_role('button',name=re.compile('Review in WhatsApp')).count()
    final = db()
    for key in ('sales','exchanges','variants','creditPayments'):
        assert after[key] == final[key], key
    assert final['customers'][0]['boxSize'] == 'UK 7/8'
    assert final['customers'][0]['loyaltyPoints'] == 4
    click('Record Payment')
    click('Confirm Payment')
    page.get_by_role('dialog').wait_for(state='hidden')
    assert not page.get_by_text(re.compile('Overdue accounts')).count()
    assert db()['customers'][0]['creditBalanceCents'] == 0
    print('PASS offline profile, consent and revocation, responsive layout, Silver offer, redemption, credit, warranty and reload')
