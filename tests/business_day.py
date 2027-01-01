"""Disposable offline owner checks, invoked by trading_day.py --business."""
import csv
import os
import re
import pymupdf


def check(page, btn, visible, login, db):
    def field(name):
        return page.get_by_label(name, exact=True)

    def export(name):
        with page.expect_download() as pending:
            btn(name)
        with open(pending.value.path(), encoding='utf-8-sig', newline='') as stream:
            return list(csv.reader(stream))

    def mobile():
        page.set_viewport_size({'width': 360, 'height': 740})
        assert page.locator('main').evaluate('e=>e.scrollWidth<=e.clientWidth+1')

    def wide():
        page.set_viewport_size({'width': 1366, 'height': 768})

    prior = db()['sales']
    btn('Owner dashboard')
    visible('Net profit')
    visible('Rs. 800.00')
    assert not page.get_by_text('Estimated SSCL is unavailable for this period.').count()
    if os.getenv('SOLE_SCREENSHOTS'):
        page.screenshot(path='build/owner.png')
    btn('Add expense')
    form = page.get_by_role('dialog')
    form.get_by_label('Payment source').select_option('DRAWER')
    form.get_by_label('Amount', exact=True).fill('125.50')
    form.get_by_label('Description').fill('Test rent')
    btn('Save expense')
    visible('Test rent')
    btn('Supplier balances')
    visible('Rs. 600.00')
    btn('Record payment')
    form.get_by_label('Amount', exact=True).fill('600.01')
    btn('Save supplier payment')
    visible('Check previous payments and the outstanding amount.')
    form.get_by_label('Amount', exact=True).fill('200')
    form.get_by_label('Reference (optional)').fill('DEMO-02')
    btn('Save supplier payment')
    form.wait_for(state='hidden')
    visible('Rs. 400.00')
    btn('Overview')
    visible('Rs. 674.50')
    saved = db()
    btn('Profit')
    assert '674.50' in page.locator('.daily-values').inner_text()
    btn('Earlier')
    assert '674.50' not in page.locator('.daily-values').inner_text()
    btn('Later')
    btn(re.compile('View day$'))
    assert page.locator('.day-bars button').count() == 1
    btn('Last 7 days')
    btn('Expense trend')
    btn(re.compile('^Rent '))
    assert field('Expense category').input_value() == 'Rent'
    field('Filter payment source').select_option('CARD')
    assert len(export('Export matching CSV')) == 1
    field('Filter payment source').select_option('DRAWER')
    rows = export('Export matching CSV')
    assert len(rows) == 2 and '125.50' in rows[1] and 'Test rent' in rows[1]
    mobile()
    btn('Customer balances')
    field('Balance status').select_option('due')
    assert len(export('Export matching CSV')) == 1
    btn('Supplier balances')
    field('Balance status').select_option('due')
    assert '400.00' in export('Export matching CSV')[1]
    field('Balance status').select_option('paid')
    assert len(export('Export matching CSV')) == 1
    mobile()
    wide()
    btn('Reports')
    visible('Rs. 6,674.50')
    rows = export('Drawer CSV')
    assert any('Cash out' in row and '-325.50' in row for row in rows)
    assert any('Rebuilt drawer total' in row and '6674.50' in row for row in rows)
    close = page.get_by_role('button', name='Close Register')
    assert close.is_disabled()
    field('Closing cash count').fill('6674.49')
    visible('Short by Rs. 0.01')
    btn('Count LKR Notes & Coins')
    assert close.is_disabled()
    field('Rs. 5,000 count').fill('1.5')
    assert close.is_disabled()
    field('Rs. 5,000 count').fill('0')
    assert close.is_enabled()
    btn('Enter Total Directly')
    visible('Short by Rs. 0.01')
    field('Closing cash count').fill('6674.50')
    visible('Drawer matches')
    if os.getenv('SOLE_SCREENSHOTS'):
        page.screenshot(path='build/reconciled.png')
    btn('Sales Analytics')
    field('Report period').select_option('Today')
    page.get_by_text('Compare provider statements',exact=True).click()
    field('Card statement total').fill('0.01')
    visible('Difference Rs. 0.01')
    assert any('Card' in row and row[-2:] == ['0.01','Difference'] for row in export('Export comparison CSV'))
    field('Report period').select_option('Custom')
    field('Through').fill('2020-01-01')
    assert page.get_by_role('button',name='Export sales CSV').is_disabled()
    field('From').fill('2020-01-01')
    assert len(export('Export sales CSV')) == 1
    field('Report period').select_option('Today')
    page.get_by_text('Compare provider statements',exact=True).click()
    assert field('Card statement total').input_value() == '0.01'
    assert len(export('Export sales CSV')) == 2
    assert db() == saved
    print('PASS daily drilldown, matching expenses and balances, cash count and scoped statements')
    page.reload()
    login()
    btn('Owner dashboard')
    visible('Rs. 674.50')
    btn('Accountant exports')
    btn('Print profit and loss')
    with pymupdf.open(stream=page.pdf(format='A4'), filetype='pdf') as doc:
        printed = ' '.join(' '.join(p.get_text().split()) for p in doc)
        assert len(doc) == 1 and '674.50' in printed and 'Profit and loss' in printed, printed
        assert 'Transaction approvals' not in printed and 'Download' not in printed
    for name in ['Daily performance','Profit and loss','Sales and VAT','Business journal','Customer balances','Customer activity','Supplier balances']:
        with page.expect_download() as file:
            btn('Download ' + name)
        with open(file.value.path(), encoding='utf-8-sig', newline='') as stream:
            rows = list(csv.reader(stream))
        assert len(rows) and all(len(row) == len(rows[0]) for row in rows), name
        if name == 'Daily performance':
            assert len(rows)==2 and rows[1][5:12]==['2000.00','0.00','2000.00','1200.00','800.00','125.50','674.50']
        if name == 'Sales and VAT':
            assert rows[1][-2:] == ['1200.00','800.00']
        if name == 'Business journal':
            assert len(rows) == 3
        if name == 'Profit and loss':
            assert any('674.50' in row for row in rows)
        if name == 'Supplier balances':
            assert len(rows) == 2 and '400.00' in rows[1]
    btn('Journal')
    page.get_by_role('row').filter(has_text='Test rent').get_by_role('button', name='Reverse').click()
    form.get_by_label('Reason for reversal').fill('Returned cash')
    btn('Confirm reversal')
    visible('Reversed')
    btn('Overview')
    visible('Rs. 800.00')
    btn('Custom')
    page.get_by_label('Through date').fill('2020-01-01')
    visible('Choose a valid period. The end date must follow or equal the start date.')
    btn('Today')
    visible('Rs. 800.00')
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth')
    page.set_viewport_size({'width':1440,'height':920})
    btn('Reports')
    visible('Rs. 6,800.00')
    assert db()['sales'] == prior
    print('PASS offline owner reporting, supplier payment, seven accountant exports and A4 print, drawer reversal, restart and mobile layout')
