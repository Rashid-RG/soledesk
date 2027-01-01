"""Phase 7N. Synthetic offline register, no real customer data or hardware."""
import csv
import re
from io import StringIO
from playwright.sync_api import expect


def check(page, click, visible, db, scan, code, tender, complete, login):
    def field(name):
        return page.get_by_label(name, exact=True)

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def branch_footer(value):
        click('Edit')
        if value:
            field('Branch Receipt Footer').fill(value)
        else:
            click('Use shop footer')
        click('Save Branch')
        expect(field('Branch Receipt Footer')).to_have_count(0)

    def scroll_table(name):
        page.set_viewport_size({'width': 360, 'height': 640})
        region = page.get_by_role('region', name=name)
        expect(region).to_be_visible()
        assert region.evaluate("""el => {
          el.scrollLeft = el.scrollWidth;
          return el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 &&
            el.getBoundingClientRect().right <= innerWidth + 1;
        }""")
        assert page.locator('main').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        page.set_viewport_size({'width': 1280, 'height': 695})

    click('Settings')
    branch_footer('Branch policy')
    click('Sri Lanka Tax & Receipts')
    click('Preview Sri Lanka Profile')
    click('Use these values in form')
    field('Default Receipt Footer').fill('Shop policy')
    field('Loyalty earn per 100').fill('0')
    click('Save Tax & Receipt Defaults')
    visible('Store settings saved')
    page.reload()
    login()
    click('Settings')
    click('Sri Lanka Tax & Receipts')
    expect(field('Loyalty earn per 100')).to_have_value('0')
    expect(field('Default Receipt Footer')).to_have_value('Shop policy')
    assert '0.00% inclusive' in page.locator('main').inner_text()
    assert 'Simplified Retail Receipt' in page.locator('main').inner_text()
    click('Branches & Stores')
    click('Print Test Receipt')
    expect(page.locator('.receipt-end')).to_contain_text('Branch policy')
    click('Done')
    branch_footer('')
    click('Print Test Receipt')
    expect(page.locator('.receipt-end')).to_contain_text('Shop policy')
    click('Done')
    print('PASS profile, zero earn, two independent footers, restart and inheritance')

    click('Reports')
    expect(field('Opening float')).to_have_value('')
    expect(button('Open Shift')).to_be_disabled()
    field('Opening float').fill('0')
    click('Open Shift')
    visible('Expected Drawer Cash')
    assert db()['shifts'][0]['openingFloatCents'] == 0
    click('Register')
    scan(code)
    click(re.compile('^Charge Rs. 1,000'))
    tender(amount='1000')
    receipt = complete()
    click('New Sale')
    click('Exchanges')
    visible('Select a receipt to start an exchange')
    select = re.compile(re.escape(receipt))
    click(select)
    page.get_by_role('checkbox').first.check()
    click('Void Sale')
    field('Void reason').fill('   ')
    expect(button('Confirm Void')).to_be_disabled()
    before = db()
    field('Search receipts').fill('MISSING-9999')
    expect(button('Confirm Void')).to_have_count(0)
    expect(button('Process Return & Issue Credit')).to_have_count(0)
    field('Search receipts').fill(receipt)
    expect(button('View Receipt')).to_have_count(0)
    click(select)
    expect(page.get_by_role('checkbox').first).not_to_be_checked()
    assert db() == before
    click('Void Sale')
    field('Void reason').fill('Training duplicate')
    click('Confirm Void')
    visible('Select a receipt to start an exchange')
    assert db()['sales'][0]['status'] == 'VOIDED'
    assert not db()['exchanges']
    click(re.compile('^Store Credit'))
    scroll_table('Store credit vouchers')
    print('PASS explicit zero cash, stale selection blocked and void with actual reason')

    click('Reports')
    click('Sales Analytics')
    toggle = page.get_by_text('Compare provider statements', exact=True)
    toggle.click()
    field('Card statement total').fill('125')
    field('Filter report by branch').select_option(index=1)
    toggle.click()
    expect(field('Card statement total')).to_have_value('')
    field('Filter report by branch').select_option(index=0)
    toggle.click()
    expect(field('Card statement total')).to_have_value('125')
    click(re.compile('^Audit Log'))
    scroll_table('Audit activity')
    expect(field('Filter report by branch')).to_have_count(0)
    with page.expect_download() as pending:
        click('Export audit CSV')
    download = pending.value
    assert download.suggested_filename.startswith('soledesk-audit-all-')
    rows = list(csv.reader(StringIO(download.path().read_text(encoding='utf-8-sig'))))
    assert rows[0] == ['Time UTC', 'Operator', 'Role', 'Action', 'Details']
    assert len(rows) == page.get_by_role('region', name='Audit activity').locator('tbody tr').count() + 1
    assert any(r[3] == 'SALE_VOIDED' and 'Training duplicate' in r[4] for r in rows)
    field('Audit action').select_option('SALE_VOIDED')
    field('Audit operator').select_option(index=1)
    field('Search audit activity').fill('Training duplicate')
    field('Report period').select_option('Today')
    with page.expect_download() as pending:
        click('Export audit CSV')
    matched = list(csv.reader(StringIO(pending.value.path().read_text(encoding='utf-8-sig'))))
    assert len(matched) == 2 and matched[1][3] == 'SALE_VOIDED'
    field('Search audit activity').fill('No such action')
    visible('No matching audit records.')
    click('Reset filters')
    assert page.get_by_role('region', name='Audit activity').locator('tbody tr').count() == len(rows)-1
    print('PASS mobile tables, scoped comparison drafts, audit columns, row count and reason')
