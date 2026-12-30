"""Exercise two built TEST releases with a temporary Chromium profile and local-only server."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading

from playwright.sync_api import sync_playwright


class Files(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(self.root), **kwargs)

    def log_message(self, *args):
        pass


def run(browser, url, old, new, tmp):
    Files.root = old
    v1, v2 = [json.loads((path / 'release.json').read_text())['version'] for path in (old, new)]
    assert (old / 'sw.js').read_bytes() == (new / 'sw.js').read_bytes()
    ctx = browser.new_context(viewport={'width': 1440, 'height': 960})
    p = ctx.new_page()
    p.set_default_timeout(12000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.add_init_script('window.showDirectoryPicker = async () => navigator.storage.getDirectory()')
    pin = '402815'

    def button(name):
        return p.get_by_role('button', name=name, exact=True).first

    def click(name):
        button(name).click()

    def fill(label, value):
        p.get_by_label(label, exact=True).fill(value)

    def visible(label):
        p.get_by_text(label, exact=True).first.wait_for()

    def login(version):
        visible('Sign in to open register')
        visible('SoleDesk ' + version)
        p.get_by_text('Verifying shop and app files.', exact=False).wait_for(state='hidden')
        p.keyboard.type(pin, delay=20)
        p.keyboard.press('Enter')
        visible('Attach customer by phone')

    def settings(version):
        click('Settings')
        click('Windows App & Backups')
        visible('SoleDesk ' + version)
        visible('Offline files verified')

    def approve(value=pin):
        fill('Owner PIN', value)
        click('Approve')

    def ledger():
        return p.evaluate("""async () => {
          const read = req => new Promise((resolve,reject) => {
            req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
          });
          const db = await read(indexedDB.open('soledesk-pos-db'));
          const stores = ['sales','variants','shifts','movements','customers','heldSales'];
          const tx = db.transaction([...stores,'meta']);
          const rows = await Promise.all(stores.map(n=>read(tx.objectStore(n).getAll())));
          const counters = await read(tx.objectStore('meta').get('counters'));
          db.close();
          return {...Object.fromEntries(stores.map((n,i)=>[n,rows[i]])),counters};
        }""")

    def next_version():
        click('Check for updates')
        visible('Available · ' + v2)

    update = 'Update to ' + v2
    try:
        p.goto(url)
        visible('Set up your shop')
        # An installation offer received before the register renders is single-use.
        p.evaluate("""() => {
          window.prompts=0;
          const e = new Event('beforeinstallprompt', {cancelable:true});
          e.prompt=async()=>{window.prompts++};
          e.userChoice=Promise.resolve({outcome:'dismissed'});
          window.dispatchEvent(e);
        }""")
        for label, value in [('Shop name', 'TEST Shoes'), ('Owner name', 'Test Owner'),
                             ('Owner PIN', pin), ('Confirm PIN', pin)]:
            fill(label, value)
        click('Create shop')
        visible('Your catalog is empty')
        settings(v1)
        click('Install SoleDesk')
        visible('Installation cancelled. You can install later from the browser menu.')
        assert p.evaluate('window.prompts') == 1
        click('Check for updates')
        visible('This version is up to date.')
        Files.root = new
        next_version()
        assert button(update).is_disabled()
        click('Create recovery key')
        fill('Confirm the last 8 characters', p.locator('code').inner_text()[-8:])
        click('Activate recovery')
        approve()
        click('Choose backup folder')
        visible('Automatic backups on')
        print('PASS early install offer, dismissal and recovery prerequisite')

        script = """
        import {createSeedDatabase} from './src/data/seedData.ts';
        const {styles, variants} = createSeedDatabase();
        const item = variants[0];
        Object.assign(item,{stockQty:10, branchStock:{'store-main':10}, priceOverrideCents:100000});
        const style = styles.find(s=>s.id===item.styleId);
        Object.assign(style,{active:true, taxRateBps:0});
        console.log(JSON.stringify({styles:style,variants:item}));
        """
        data = json.loads(subprocess.check_output(['node','--import','tsx','--input-type=module','-e',script]))
        p.evaluate("""async data => {
          const db = await new Promise(resolve => {const r=indexedDB.open('soledesk-pos-db'); r.onsuccess=()=>resolve(r.result)});
          const tx = db.transaction(Object.keys(data),'readwrite');
          for(const [name,row] of Object.entries(data)) tx.objectStore(name).put(row);
          await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject});
          db.close();
        }""", data)
        p.reload()
        login(v1)
        click('Reports')
        fill('Opening float','0')
        click('Open Shift')
        visible('Expected Drawer Cash')
        settings(v1)
        next_version()
        visible('Close all register shifts in Reports first.')
        assert button(update).is_disabled()
        click('Reports')
        p.get_by_placeholder('Counted cash', exact=False).fill('0')
        click('Close Register')
        visible('No Open Register Shift')
        settings(v1)
        visible('Automatic backups on')
        next_version()
        click(update)
        approve('575215')
        visible('Incorrect PIN. 4 attempts left.')
        click('Cancel')
        print('PASS waiting release leaves current version active, shift gate and incorrect PIN')

        # Refuse stale success metadata if the latest backup cannot be written.
        p.evaluate('''() => {
          window.originalHandle = FileSystemDirectoryHandle.prototype.getFileHandle;
          FileSystemDirectoryHandle.prototype.getFileHandle = () => { throw new DOMException('Removed'); };
        }''')
        click(update)
        approve()
        visible('A fresh backup could not be verified. Check your backup folder and try again.')
        click('Cancel')
        p.evaluate('() => { FileSystemDirectoryHandle.prototype.getFileHandle = window.originalHandle }')
        click('Back up now')
        visible('Automatic backups on')
        print('PASS a failed backup blocks activation despite an earlier verified copy')

        # Substitute damaged deployment bytes after discovery.
        corrupt = tmp / 'corrupt'
        shutil.copytree(new, corrupt)
        (corrupt / 'index.html').write_text('truncated')
        Files.root = corrupt
        before = ledger()
        click(update)
        approve()
        visible('App file verification failed for /index.html')
        click('Cancel')
        assert before == ledger()
        ctx.set_offline(True)
        p.reload()
        login(v1)
        print('PASS corrupted download preserves running version offline')

        ctx.set_offline(False)
        Files.root = new
        settings(v1)
        next_version()
        click(update)
        approve()
        login(v2)
        assert before == ledger()
        print('PASS verified update and locked restart on the existing shop')

        click('Reports')
        fill('Opening float','0')
        click('Open Shift')
        visible('Expected Drawer Cash')
        click('Register')
        p.keyboard.press('F2')
        p.keyboard.type(data['variants']['barcode'], delay=5)
        p.keyboard.press('Enter')
        p.keyboard.press('F9')
        click('Add Payment Line')
        p.get_by_text('Complete Sale', exact=False).first.click()
        click('New Sale')
        click('Reports')
        p.get_by_placeholder('Counted cash', exact=False).fill('1000')
        click('Close Register')
        visible('No Open Register Shift')
        sale = ledger()
        assert len(sale['sales']) == 1 and sale['variants'][0]['stockQty'] == 9
        ctx.set_offline(True)
        settings(v2)
        click('Roll back to ' + v1)
        approve()
        login(v1)
        assert ledger() == sale
        p.reload()
        login(v1)
        assert ledger() == sale
        print('PASS offline app rollback preserves later sale, balances, stock movements and sequence')
        assert not errors, errors

        # A complete but unbootable release must never become the startup default.
        ctx.set_offline(False)
        bad = tmp / 'bad'
        shutil.copytree(new, bad)
        manifest = json.loads((bad / 'release.json').read_text())
        entry = next(path for path in manifest['files'] if path.startswith('/assets/index-') and path.endswith('.js'))
        payload = b'/* Simulated startup failure */'
        (bad / entry[1:]).write_bytes(payload)
        manifest['files'][entry] = hashlib.sha256(payload).hexdigest()
        (bad / 'release.json').write_text(json.dumps(manifest))
        Files.root = bad
        settings(v1)
        next_version()
        click(update)
        approve()
        p.wait_for_url('**/?sole-try=*')
        ctx.set_offline(True)
        p.wait_for_url('**/?update=interrupted', timeout=45000)
        login(v1)
        assert ledger() == sale
        print('PASS startup watchdog returns to the working app offline')
    except Exception:
        print('Counter view', p.url.split('?')[0], p.locator('[role=alert]').all_text_contents(), errors[:2])
        raise
    finally:
        ctx.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as work, sync_playwright() as pw:
        with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Files) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            run(chromium, f'http://127.0.0.1:{server.server_port}/', Path(sys.argv[1]), Path(sys.argv[2]), Path(work))
            chromium.close()
