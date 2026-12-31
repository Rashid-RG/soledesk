"""Run with trading_day.py --experience in an isolated offline profile."""
import json
import os
import re
from pathlib import Path


def check(page, click, visible, ledger, scan, code, charge, tender, complete):
    messages = json.loads(Path('src/i18n/messages.json').read_text())

    def picker(language):
        page.locator('.language-picker:visible').first.select_option(language)
        page.locator('html[lang="' + language + '"]').wait_for(state='attached')

    def fit(name):
        if os.getenv('SOLE_SCREENSHOTS'):
            page.screenshot(path='build/experience-' + name + '.png')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), name
        assert page.locator('main').first.evaluate('m=>m.scrollWidth<=m.clientWidth+1'), name

    click('Open shift')
    page.get_by_label(re.compile('Starting cash')).fill('1000')
    click('Start shift')
    visible('Ready to sell')
    scan(code)
    charge()
    tender()
    complete()
    click('New Sale')
    pair = page.locator('.recent-pairs button')
    pair.wait_for()
    assert pair.count() == 1
    before = ledger()
    assert len(before['sales']) == 1
    assert before['sales'][0]['items'][0]['sku'] in pair.inner_text()
    pair.click()
    for lang, script, text, pos in [('si','SoleSinhala','සිංහල',0),('ta','SoleTamil','தமிழ்',1)]:
        def local(key):
            return messages[key][pos]
        picker(lang)
        visible(local('Recent sales'))
        assert page.evaluate("async ([font,text])=>(await document.fonts.load('14px '+font,text)).length", [script,text])
        fit(lang + '-desktop')
        page.set_viewport_size({'width':360,'height':640})
        fit(lang + '-phone')
        menu = page.get_by_role('button', name=local('Open navigation menu'))
        menu.click()
        assert page.locator('#mobile-navigation button:focus').count() == 1
        page.keyboard.press('Escape')
        assert menu.evaluate('b=>b===document.activeElement')
        click(local('View Basket'))
        fit(lang + '-basket')
        page.keyboard.press('F9')
        visible(local('Payment & Split Tender'))
        page.locator('[data-cash="1500"]').click()
        assert page.locator('#tender-amount-input').input_value() == '1500.00'
        visible('Rs. 500.00')
        fit(lang + '-cash')
        finish = page.get_by_role('button',name=re.compile('^'+re.escape(local('Cash received · Finish sale'))))
        assert finish.evaluate('b=>b.getBoundingClientRect().bottom<=innerHeight')
        click(local('Back to Basket'))
        assert ledger() == before
        click(local('← Back to Catalog'))
        page.set_viewport_size({'width':1366,'height':768})
    print('PASS offline Sinhala and Tamil fonts, 360px menu focus, repeat pair and LKR change preview, unchanged records')
    page.reload()
    visible(messages['Sign in to open register'][1])
    picker('en')
    page.keyboard.type('492713', delay=15)
    page.keyboard.press('Enter')
    visible('Recent sales')
    assert ledger() == before
    print('PASS language survived offline restart, switched back to English and verified original ledger')
    # Finish a repeat sale in Tamil and check the receipt against the original box.
    picker('ta')
    pair.click()
    page.keyboard.press('F9')
    visible(messages['Payment & Split Tender'][1])
    page.locator('[data-cash="1500"]').click()
    page.get_by_role('button', name=re.compile('^' + re.escape(messages['Cash received · Finish sale'][1]))).click()
    visible(messages['New Sale'][1])
    original = before['sales'][0]['items'][0]
    assert original['styleName'] in page.locator('.receipt-print-target').inner_text()
    after = ledger()
    assert len(after['sales']) == 2 and before['sales'][0] in after['sales']
    repeat = next(sale for sale in after['sales'] if sale['id'] != before['sales'][0]['id'])
    assert repeat['items'][0]['variantId'] == original['variantId']
    assert repeat['grandTotalCents'] == 100000
    assert repeat['tenders'][0]['changeCents'] == 50000
    assert next(v for v in after['variants'] if v['id'] == original['variantId'])['stockQty'] == 18
    print('PASS Tamil repeat sale, original receipt intact, Rs. 500 change, two pairs deducted exactly once')
