"""Offline setup and preview checks in a disposable profile."""
import os
import re
from playwright.sync_api import expect


def capture(page, name):
    if os.getenv('SOLE_SCREENSHOTS'):
        page.screenshot(path=f'build/{name}.png')


def configure(page):
    page.set_viewport_size(dict(width=1366, height=768))
    confirmation = page.get_by_label('Confirm PIN', exact=True)
    confirmation.fill('492714')
    expect(page.get_by_text('The PINs do not match.', exact=True)).to_be_visible()
    confirmation.fill('492713')
    page.locator('summary').first.click()
    page.get_by_label('Default sizes').select_option('UK')
    page.get_by_label('Receipt paper').select_option('58mm')
    page.get_by_label('Receipt address (optional)').fill('12 Test Road')
    page.get_by_label('Shop phone (optional)').fill('0110000000')
    capture(page, 'welcome')
    page.set_viewport_size(dict(width=360, height=740))
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')


def check(page, click, visible, db, login, verify_paper):
    def field(label):
        return page.get_by_label(label, exact=True)

    def counters():
        return page.evaluate("""async () => {
          const read = req => new Promise((res,rej) => {req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error)});
          const db = await read(indexedDB.open('soledesk-pos-db'));
          const result=await read(db.transaction('meta').objectStore('meta').get('counters'));
          db.close();
          return result;
        }""")

    def layout(name):
        capture(page, name)
        assert page.locator('main.counter-work').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), name

    page.set_viewport_size(dict(width=1366, height=768))
    initial = db(), counters()
    click('Settings')
    visible('Shop settings')
    layout('settings')
    field('Find a branch').fill('unknown')
    visible('0 of 1 branch')
    click('Show all branches')
    field('Find a setting').fill('printer')
    click('Receipt and printer')
    expect(field('Receipt paper')).to_be_focused()
    expect(field('Receipt paper')).to_have_value('58mm')
    expect(field('Shoe size scale')).to_have_value('UK')
    field('Tax rate (%)').fill('101')
    click('Save changes')
    expect(page.get_by_role('alert').filter(has_text='Enter tax rates')).to_be_visible()
    field('Tax rate (%)').fill('8.25')
    field('Receipt paper').select_option('80mm')
    field('Default Receipt Footer').fill('Preview footer')
    click('Branches & Stores')
    click('Edit')
    expect(field('Branch address')).to_have_value('12 Test Road')
    expect(field('Branch phone')).to_have_value('0110000000')
    field('Branch address').fill('88 Draft Lane')
    click('Preview branch')
    target = page.locator('.receipt-print-target')
    for phrase in ['UK 8','88 Draft Lane', '8.25%', 'Preview footer', 'SAMPLE']:
        expect(target).to_contain_text(phrase)
    expect(page.get_by_role('button', name='Copy Text')).to_have_count(0)
    expect(page.get_by_role('button', name='Print 80MM', exact=True)).to_be_visible()
    barcode = target.locator('[aria-label^="Barcode "]').get_attribute('aria-label')[8:]
    capture(page, 'preview')
    for mode, width, height in [('58MM',58,260), ('80MM',80,260), ('A4',210,297)]:
        click(re.compile('^' + mode + '$', re.I))
        click(re.compile('Print ' + mode, re.I))
        verify_paper(page, width, height, barcode, ['SAMPLE','88 Draft Lane','Preview footer','Powered by RS Nextward'])
    click('Done')
    expect(field('Branch address')).to_have_value('88 Draft Lane')
    click('Close branch modal')
    click('Sri Lanka Tax & Receipts')
    click('Discard edits')
    expect(field('Receipt paper')).to_have_value('58mm')
    expect(field('Tax rate (%)')).to_have_value('0.00')
    assert initial == (db(), counters())
    print('PASS isolated setup, combined draft preview, printed samples, cancellation, unchanged records and counters')
    field('Default Receipt Footer').fill('Saved footer')
    click('Save changes')
    visible('Store settings saved')
    page.reload()
    login()
    click('Settings')
    click('Print Test Receipt')
    expect(target).to_contain_text('Saved footer')
    expect(target).to_contain_text('12 Test Road')
    expect(page.get_by_role('button', name='Print 58MM', exact=True)).to_be_visible()
    click('Done')
    for width, height in [(1024,614), (768,1024), (360,740)]:
        page.set_viewport_size(dict(width=width, height=height))
        for tab, name in [('Staff','staff'), ('License','plan'), ('Windows App & Backups','protection'),
                          ('Shop trial','practice'), ('Products & Categories','categories'),
                          ('Sri Lanka Tax & Receipts','tax'), ('Branches & Stores','shop')]:
            click(tab)
            layout(name+str(width))
    click('Edit')
    expect(field('Branch address')).to_have_value('12 Test Road')
    click('Preview branch')
    expect(target).to_contain_text('SAMPLE')
    click('Done')
    click('Close branch modal')
    click('Staff')
    click('Add Staff')
    field('Staff PIN').fill('782435')
    page.set_viewport_size(dict(width=640, height=360))
    cancel = page.get_by_role('dialog').get_by_role('button', name='Cancel', exact=True)
    cancel.scroll_into_view_if_needed()
    expect(cancel).to_be_in_viewport()
    cancel.click()
    page.set_viewport_size(dict(width=360, height=740))
    field('Filter staff role').select_option('cashier')
    visible('No staff match these filters.')
    click('Clear filters')
    field('Find staff').fill('Test Owner')
    expect(page.get_by_role('button',name='Edit Test Owner')).to_be_visible()
    click('License')
    click('Review backup protection')
    visible('Create recovery key')
    field('Find a setting').fill('rehearse')
    field('Find a setting').press('Enter')
    visible('Emergency recovery drill')
    assert initial == (db(), counters())
    print('PASS saved settings after offline restart, seven tabs, search, filters and five screen sizes')
