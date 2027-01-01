"""Built-app drill. Run from the repo root after npm run build.
Requires Python Playwright, Chromium, PyMuPDF, Pillow and zxing-cpp.
Only a new temporary browser profile on a private loopback origin is used.
"""
import functools
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading

import pymupdf
import zxingcpp
from PIL import Image
from playwright.sync_api import Error, sync_playwright


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def inventory():
    script = """
    import {createSeedDatabase} from './src/data/seedData.ts';
    const {styles, variants, customers} = createSeedDatabase();
    for(const s of styles) Object.assign(s, {retailPriceCents:100000, active:true, taxRateBps:0});
    for(const v of variants) Object.assign(v, {stockQty:20, branchStock:{'store-main':20}, priceOverrideCents:100000});
    console.log(JSON.stringify({styles,variants,customers:customers.slice(0,1)}));
    """
    return json.loads(subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e', script]))


def verify_paper(page, width, height, barcode, expected, pages=1, copies_per_page=None):
    page.locator('#sole-paper').wait_for(state='attached')
    pdf = page.pdf(width=f'{width}mm', height=f'{height}mm', prefer_css_page_size=True)
    page.evaluate("window.dispatchEvent(new Event('afterprint'))")
    with pymupdf.open(stream=pdf, filetype='pdf') as doc:
        assert len(doc) == pages, len(doc)
        text = ' '.join(' '.join(pg.get_text().split()) for pg in doc)
        for phrase in expected:
            assert phrase in text, (phrase, text[:400])
        assert 'Open backups' not in text and 'New Sale' not in text
        for pg in doc:
            if copies_per_page is not None:
                assert pg.get_text().count(barcode) == copies_per_page, pg.number
            assert abs(pg.rect.width * 25.4 / 72 - width) < 1, pg.rect
            assert abs(pg.rect.height * 25.4 / 72 - height) < 1, pg.rect
            pix = pg.get_pixmap(dpi=203, colorspace=pymupdf.csGRAY)
            image = Image.frombytes('L', (pix.width, pix.height), pix.samples)
            found = [r.text for r in zxingcpp.read_barcodes(image)]
            assert barcode in found, (width, height, pg.number, barcode, found)
        print('PASS paper', width, height, 'mm, pages', len(doc), 'barcode decoded at 203 dpi')


def run(pw, directory, url):
    full_crash = '--browser-crash' in sys.argv
    errors = []

    def profile():
        context = pw.chromium.launch_persistent_context(directory, executable_path=os.getenv('CHROMIUM'),
            args=['--disable-dev-shm-usage', '--disable-background-networking'],
            has_touch='--navigation' in sys.argv, viewport={'width': 1440, 'height': 920})
        context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
        return context

    ctx = profile()

    def launch():
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script("window.print = () => {}")
        page.goto(url)
        return page

    def btn(label):
        p.get_by_role('button', name=label, exact=isinstance(label, str)).first.click()

    def visible(label):
        p.get_by_text(label, exact=True).first.wait_for()

    def login():
        visible('Sign in to open register')
        p.keyboard.type('492713', delay=15)
        p.keyboard.press('Enter')

    def db():
        return p.evaluate("""async () => {
          const read = req => new Promise((res,rej) => {req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error)});
          const db = await read(indexedDB.open('soledesk-pos-db'));
          const names=['sales','variants','customers','creditPayments','exchanges','shifts','heldSales'];
          const tx = db.transaction([...names,'meta']);
          const values = await Promise.all(names.map(n=>read(tx.objectStore(n).getAll())));
          const state = Object.fromEntries(names.map((n,i)=>[n,values[i]]));
          db.close();
          return state;
        }""")

    def scan(code, search=False):
        if search:
            p.keyboard.press('F2')
        else:
            p.evaluate('document.activeElement.blur()')
        p.keyboard.type(code, delay=5)
        p.keyboard.press('Enter')

    def tender(method='Cash', amount=None):
        btn(method)
        if amount:
            p.locator('#tender-amount-input').fill(amount)
        btn('Add Payment Line')

    def complete():
        btn(re.compile('^Complete Sale'))
        visible('New Sale')
        return p.locator('.receipt-print-target [aria-label^="Barcode "]').get_attribute('aria-label')[8:]

    def charge():
        p.keyboard.press('F9')
        visible('Payment & Split Tender')

    def crash():
        nonlocal ctx
        if full_crash:
            # Crash only this disposable Chromium instance. Reopen its profile from disk.
            print('Interrupting test browser')
            import psutil
            owned = []
            for child in psutil.Process().children(recursive=True):
                try:
                    args = child.cmdline()
                except psutil.NoSuchProcess:
                    continue
                if ('--user-data-dir=' + directory in args and '--remote-debugging-pipe' in args
                        and not any(arg.startswith('--type=') for arg in args)):
                    owned.append(child)
            if len(owned) != 1:
                raise RuntimeError('Cannot identify exactly one private test browser')
            with ctx.expect_event('close', timeout=10000):
                owned[0].kill()
            ctx = profile()
            ctx.set_offline(True)
            print('Test browser restarted offline')
            return
        print('Interrupting renderer')
        with p.expect_event('crash'):
            try:
                p.goto('chrome://crash', timeout=1500)
            except Error:
                pass
        p.close()
        print('Renderer crashed')

    p = launch()
    try:
        visible('Set up your shop')
        for label, value in [('Shop name','TEST Shoes'),('Owner name','Test Owner'),
                             ('Owner PIN','492713'),('Confirm PIN','492713')]:
            p.get_by_label(label, exact=True).fill(value)
        if '--setup' in sys.argv:
            from setup_day import configure, check
            configure(p)
        if '--trial' in sys.argv or '--soak' in sys.argv:
            p.locator('summary').first.click()
            p.get_by_label('Default sizes').select_option('UK')
            p.get_by_label('Receipt paper').select_option('58mm')
        if '--experience' in sys.argv:
            for lang in ('si', 'ta', 'en'):
                p.locator('.language-picker').select_option(lang)
                assert p.locator('input[autocomplete="organization"]').input_value() == 'TEST Shoes'
        btn('Create shop')
        visible('Your catalog is empty')
        if '--setup' in sys.argv:
            ctx.set_offline(True)
            check(p, btn, visible, db, login, verify_paper)
            assert not errors, errors
            return
        if '--experience' in sys.argv:
            btn('Protect your records · Shop trial')
            visible('Prepare this counter')
            btn('Register')
            visible('Your catalog is empty')
        data = inventory()
        if '--business' in sys.argv:
            for style in data['styles']:
                style['costPriceCents'] = 60000
            data['purchaseOrders'] = json.loads(subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e',
                """import {createSeedDatabase} from './src/data/seedData.ts';
                const po = createSeedDatabase().purchaseOrders[0];
                Object.assign(po, {storeId:'store-main',status:'PARTIAL',tracksPayments:true});
                po.lines[0].receivedQty = 1;
                po.lines[0].unitCostCents = 60000;
                console.log(JSON.stringify([po]));"""]))
        if '--large' in sys.argv:
            from shop_trial import large_catalog
            large_catalog(data)
        product = data['variants'][0]
        code = product['barcode']
        p.evaluate("""async data => {
          const db = await new Promise(resolve => {const r=indexedDB.open('soledesk-pos-db'); r.onsuccess=()=>resolve(r.result)});
          const tx = db.transaction(Object.keys(data),'readwrite');
          for(const [name,rows] of Object.entries(data)) for(const row of rows) tx.objectStore(name).put(row);
          await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject});
          db.close();
          await Promise.race([navigator.serviceWorker.ready,
            new Promise((_, reject) => setTimeout(() => reject(Error('Offline cache unavailable')), 15000))]);
        }""", data)
        if '--trial' in sys.argv or '--soak' in sys.argv:
            p.clock.install()
        p.reload()
        login()
        if '--workflows' in sys.argv:
            from workflows import check
            ctx.set_offline(True)
            check(p, btn, visible, db, charge, complete, product, verify_paper)
            assert not errors, errors
            return
        if '--navigation' in sys.argv:
            from navigation import check
            ctx.set_offline(True)
            check(p, btn, visible, scan, code, login)
            assert not errors, errors
            return
        if '--experience' in sys.argv:
            from experience import check
            ctx.set_offline(True)
            check(p,btn,visible,db,scan,code,charge,tender,complete)
            assert not errors, errors
            return
        if '--trial' in sys.argv or '--soak' in sys.argv:
            from shop_trial import check
            ctx.set_offline(True)
            check(p,btn,visible,db,scan,code,charge,tender,complete,url,pw,days=3 if '--soak' in sys.argv else 1)
            assert not errors, errors
            return
        if '--large' in sys.argv:
            from shop_trial import large_checkout
            ctx.set_offline(True)
            large_checkout(p,btn,visible,scan,charge,tender,complete,data)
            assert not errors, errors
            return
        if '--security' in sys.argv:
            from security_day import check
            ctx.set_offline(True)
            check(p, btn, visible, db, data, scan, tender, complete)
            assert not errors, errors
            return
        if '--corrections' in sys.argv:
            from corrections import check
            ctx.set_offline(True)
            check(p, btn, visible, db, scan, code, tender, complete, login)
            assert not errors, errors
            return
        if '--counter' in sys.argv:
            from counter_day import check
            ctx.set_offline(True)
            check(p, btn, visible, db)
            assert not errors, errors
            return
        btn('Reports')
        p.get_by_label('Opening float').fill('5000')
        btn('Open Shift')
        visible('Expected Drawer Cash')
        if '--customers' in sys.argv:
            p.clock.install()
            from customer_day import check
            ctx.set_offline(True)
            check(p, btn, visible, db, scan, code, charge, tender, complete, login)
            assert not errors, errors
            return
        p.get_by_placeholder('Amount',exact=True).fill('200')
        p.get_by_placeholder(re.compile('Reason')).fill('Safe drop')
        btn('Log')
        visible('Rs. 4,800.00')
        btn('Register')
        visible('Attach customer by phone')
        scan(code)
        scan(code, True)
        btn(re.compile('^Charge Rs. 2,000.00'))
        tender(amount='2500')
        receipt = complete()
        if '--business' in sys.argv:
            from business_day import check
            btn('New Sale')
            ctx.set_offline(True)
            check(p,btn,visible,login,db)
            assert not errors, errors
            return
        for mode, width, height in [('58MM',58,260),('80MM',80,260),('A4',210,297)]:
            btn(re.compile('^' + mode + '$', re.I))
            btn(re.compile('Print ' + mode, re.I))
            verify_paper(p, width, height, receipt, ['TEST Shoes','2,000.00','2,500.00','500.00','Change Returned','Powered by RS Nextward'])
        btn('New Sale')
        btn('Labels')
        p.locator('#label-style-select').select_option(product['styleId'])
        btn(re.compile(re.escape(product['sku'])))
        for mode, width, height in [('50×30mm',50,30),('60×40mm',60,40),('A4 Sheet',210,297)]:
            btn(re.compile('^' + mode + '$', re.I))
            btn('Print 1 Label')
            verify_paper(p, width, height, code, [code, product['sku']])
        btn(re.compile('50×30mm', re.I))
        p.get_by_label('Copies for ' + product['sku']).fill('2')
        btn('Print 2 Labels')
        verify_paper(p, 50, 30, code, [code], pages=2)
        btn('Clear')
        assert p.get_by_role('button', name='Print 0 Labels').is_disabled()
        btn('Register')
        visible('Attach customer by phone')
        scan(code)
        p.keyboard.press('F8')
        btn('Held (1)')
        btn('Resume')
        charge()
        tender(amount='400')
        session = ctx.new_cdp_session(p)
        session.send('Page.setWebLifecycleState', {'state':'frozen'})
        session.send('Page.setWebLifecycleState', {'state':'active'})
        tender('Card', '700')
        visible('Amount exceeds the remaining balance. Check the payment before continuing.')
        tender('Card', '600')
        complete()
        btn('New Sale')
        print('PASS park, resume, freeze/wake with split tender')
        print('Switching offline')
        ctx.set_offline(True)
        p.reload()
        login()
        btn('Attach customer by phone')
        visible(data['customers'][0]['name'])
        p.get_by_text(data['customers'][0]['name'],exact=True).first.click()
        scan(code)
        charge()
        tender('Credit Acct')
        complete()
        btn('New Sale')
        print('Credit sale saved')
        btn('Customers')
        btn('Record Payment')
        p.get_by_role('dialog').locator('input[inputmode=decimal]').fill('300')
        btn('Confirm Payment')
        p.get_by_role('dialog').wait_for(state='hidden')
        print('Repayment saved')
        btn('Exchanges')
        btn(re.compile(re.escape(receipt)))
        p.get_by_role('checkbox').first.check()
        p.get_by_role('checkbox', name=re.compile('Issue Store Credit')).uncheck()
        btn('Cash')
        btn('Process Refund')
        visible('History (1)')
        btn('Reports')
        btn('Sales Analytics')
        visible('Payment reconciliation')
        assert '3,000.00' in p.get_by_text('Net sales including VAT',exact=True).locator('..').inner_text()
        cash = p.get_by_role('row').filter(has=p.get_by_role('cell', name='Cash', exact=True)).inner_text()
        for value in ['2,400.00','-Rs. 1,000.00','1,400.00','300.00','1,700.00']:
            assert value in cash, cash
        p.get_by_text('Compare provider statements',exact=True).click()
        p.get_by_label('Card statement total',exact=True).fill('599.99')
        visible('Difference -Rs. 0.01')
        p.get_by_label('Card statement total',exact=True).fill('600')
        visible('Matched')
        print('PASS offline refund, net sales, repayment and drawer activity')
        btn('Register')
        visible('Attach customer by phone')
        scan(code)
        charge()
        tender('Card')
        crash()
        p = launch()
        login()
        visible('Check interrupted payment')
        assert len(db()['sales']) == 3
        btn('Review payment')
        tender('Card')
        complete()
        crash()
        p = launch()
        login()
        visible('Attach customer by phone')
        state = db()
        assert len(state['sales']) == len({s['receiptNo'] for s in state['sales']}) == 4
        assert not state['heldSales']
        assert next(v for v in state['variants'] if v['id'] == product['id'])['stockQty'] == 16
        assert state['customers'][0]['creditBalanceCents'] == 70000
        assert len(state['creditPayments']) == 1 and len(state['exchanges']) == 1
        print('PASS offline recovery before and after checkout commit')
        btn('Reports')
        visible('Rs. 6,500.00')
        p.get_by_placeholder(re.compile('Counted cash')).fill('6500')
        btn(re.compile('^Close Register'))
        visible('No Open Register Shift')
        shift = db()['shifts'][0]
        assert shift['expectedCashCents'] == 650000 and shift['varianceCents'] == 0
        assert not errors, errors
        print('PASS opening 5000 - drop 200 + cash 2000 + split 400 + repayment 300 - refund 1000 = 6500')
        if full_crash:
            return
        # Spread an additional 96 sales over eight simulated hours on a fresh shift.
        # Advance timers between baskets, including the wake check. Reopen after
        # installing the test clock so that all interval handlers use the same clock.
        p.clock.install()
        p.reload()
        login()
        btn('Reports')
        p.get_by_label('Opening float').fill('5000')
        btn('Open Shift')
        visible('Expected Drawer Cash')
        btn('Register')
        visible('Attach customer by phone')
        for i in range(96):
            # A late timer interrupting a focused scan must preserve input.
            barcode = data['variants'][1 + i % 8]['barcode']
            p.keyboard.press('F2')
            p.keyboard.type(barcode[:5], delay=5)
            p.clock.fast_forward('05:00')
            p.keyboard.type(barcode[5:], delay=5)
            p.keyboard.press('Enter')
            charge()
            tender('Card' if i % 2 else 'Cash')
            complete()
            btn('New Sale')
            if (i+1) % 12 == 0:
                print('Completed simulated hour', (i+1)//12)
        btn('Reports')
        visible('Rs. 53,000.00')
        btn('Count LKR Notes & Coins')
        p.get_by_label('Rs. 5,000 count').fill('10')
        p.get_by_label('Rs. 1,000 count').fill('3')
        btn(re.compile('^Close Register'))
        visible('No Open Register Shift')
        p.reload()
        login()
        visible('Attach customer by phone')
        end = db()
        assert len(end['sales']) == len({s['receiptNo'] for s in end['sales']}) == 100
        assert len(end['shifts']) == 2 and all(s['varianceCents'] == 0 for s in end['shifts'])
        assert not end['heldSales']
        for variant in data['variants'][1:9]:
            assert next(v for v in end['variants'] if v['id'] == variant['id'])['stockQty'] == 8
        assert sum(s['grandTotalCents'] for s in end['sales']) == 10100000
        assert not errors, errors
        print('PASS eight simulated hours, 96 additional offline sales, Rs. 53,000 drawer, zero variance')
        if '--candidate' in sys.argv:
            from shop_trial import recover_closed_shift
            btn('Settings')
            recover_closed_shift(p,btn,visible,url,pw)
            assert not errors, errors
    except Exception:
        if not p.is_closed():
            print(p.locator('body').inner_text(timeout=1000)[-1200:])
        raise
    finally:
        ctx.close()


if __name__ == '__main__':
    handler = functools.partial(Handler, directory='dist')
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
            run(pw, tmp, f'http://127.0.0.1:{server.server_port}/')
