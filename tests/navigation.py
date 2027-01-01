"""Phase 7O. Offline layout, sidebar, keyboard, touch and record safety checks."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect
from shop_trial import records


def check(page, click, visible, scan, code, login):
    shell = page.locator('.counter-shell')
    main = page.locator('main')
    rail = page.locator('aside.counter-rail')
    drawer = page.locator('#mobile-navigation')

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def mode(value):
        expect(shell).to_have_attribute('data-sidebar', value)
        if value == 'hidden':
            expect(rail).to_have_count(0)
            assert main.evaluate('e => e.clientWidth === innerWidth')
        return main.evaluate('e => e.clientWidth')

    def fit(name):
        page.evaluate('document.fonts.ready.then(()=>true)')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), name
        assert main.evaluate('e=>e.scrollWidth <= e.clientWidth + 1'), name
        assert page.locator('.counter-bar').evaluate('e=>e.scrollWidth <= e.clientWidth + 1'), name
        if os.getenv('SOLE_SCREENSHOTS'):
            Path('build').mkdir(exist_ok=True)
            page.screenshot(path='build/navigation-' + name + '.png')

    visible('Open shift')
    before = records(page)
    page.set_viewport_size(dict(width=1093, height=614))
    full = mode('expanded')
    expect(button('Settings')).to_be_in_viewport(ratio=1)
    click('Open shift')
    cash = page.get_by_label(re.compile('Starting cash'))
    cash.fill('742')
    click('Compact sidebar')
    narrow = mode('compact')
    assert narrow > full
    button('Reports').hover()
    expect(page.get_by_role('tooltip')).to_have_text('Reports')
    button('Inventory').focus()
    expect(page.get_by_role('tooltip')).to_have_text('Inventory')
    page.keyboard.press('Escape')
    expect(page.get_by_role('tooltip')).to_have_count(0)
    fit('compact')
    click('Hide sidebar')
    assert mode('hidden') > narrow
    expect(cash).to_have_value('742')
    expect(page.locator('#rail-branch-select')).to_be_visible()
    expect(page.locator('header .language-picker')).to_be_visible()
    expect(button('Lock counter')).to_be_visible()
    click('Open navigation menu')
    expect(drawer.locator('button').first).to_be_focused()
    page.keyboard.press('Escape')
    expect(button('Open navigation menu')).to_be_focused()
    expect(cash).to_have_value('742')
    click('Cancel')
    fit('hidden')
    page.reload()
    login()
    mode('hidden')
    click('Open navigation menu')
    click('Inventory')
    visible('Add Product')
    mode('hidden')
    field = page.get_by_label('Filter inventory')
    field.fill('runner')
    click('Open navigation menu')
    click('Compact sidebar')
    mode('compact')
    expect(field).to_have_value('runner')
    page.reload()
    login()
    mode('compact')
    click('Expand sidebar')
    mode('expanded')
    assert before == records(page)
    print('PASS compact tooltips, hidden drawer, mode persistence, draft fields and unchanged records')

    names = ['Register', 'Invoices', 'Exchanges', 'Inventory', 'Labels', 'Customers',
             'Suppliers', 'Owner dashboard', 'Reports', 'Settings']
    for name in names:
        page.set_viewport_size(dict(width=1366, height=768))
        click(name)
        main.locator('.register-screen' if name == 'Register' else 'h1').first.wait_for()
        expect(rail.locator('[aria-current=page]')).to_have_accessible_name(name)
        for width, height in [(1366,768), (1093,614), (1024,600), (768,1024), (360,640)]:
            page.set_viewport_size(dict(width=width, height=height))
            fit(name.split()[0] + str(width))
    assert before == records(page)
    print('PASS ten sections at five sizes, no page overflow or changes to shop records')

    button('Open navigation menu').tap()
    drawer.get_by_role('button', name='Register', exact=True).tap()
    expect(drawer).to_have_count(0)
    page.set_viewport_size(dict(width=1366, height=768))
    mode('expanded')
    click('Open shift')
    cash.fill('0')
    click('Start shift')
    visible('Ready to sell')
    scan(code)
    charge = page.get_by_role('button', name=re.compile('^Charge Rs. 1,000'))
    expect(charge).to_be_enabled()
    held = records(page)
    button('Compact sidebar').tap()
    button('Hide sidebar').tap()
    button('Open navigation menu').tap()
    page.keyboard.press('F9')
    page.keyboard.press('F8')
    expect(drawer).to_be_visible()
    drawer.get_by_role('button', name='Expand sidebar', exact=True).tap()
    expect(charge).to_be_enabled()
    assert held == records(page)
    charge.tap()
    visible('Payment & Split Tender')
    expect(page.locator('.counter-bar')).to_have_attribute('inert', '')
    expect(rail).to_have_attribute('inert', '')
    assert len(records(page)['heldSales']) == 1
    print('PASS touch menu, basket preserved, drawer blocks shortcuts and payment locks navigation')
