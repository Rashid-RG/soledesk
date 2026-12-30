"""Disposable offline owner checks, invoked by trading_day.py --business."""
import csv
import os


def check(page, btn, visible, login, db):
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
    btn('Reports')
    visible('Rs. 6,674.50')
    page.reload()
    login()
    btn('Owner dashboard')
    visible('Rs. 674.50')
    btn('Accountant exports')
    for name in ['Profit and loss','Sales and VAT','Business journal','Customer balances','Customer activity','Supplier balances']:
        with page.expect_download() as file:
            btn('Download ' + name)
        with open(file.value.path(), encoding='utf-8-sig', newline='') as stream:
            rows = list(csv.reader(stream))
        assert len(rows) and all(len(row) == len(rows[0]) for row in rows), name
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
    print('PASS offline owner reporting, supplier payment, six exports, drawer reversal, restart and mobile layout')
