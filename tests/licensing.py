"""TEST issuer and browser drill. Run from the project root in a disposable checkout."""
import http.server
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading

from playwright.sync_api import sync_playwright
from updates import Files
from publisher import publisher


def run(browser, work, url, admin):
    pin = '402815'

    def counter():
        profile = browser.new_context(viewport={'width': 1440, 'height': 960})
        page = profile.new_page()
        page.set_default_timeout(9000)
        page.clock.install()
        page.goto(url)
        page.get_by_text('Set up your shop', exact=True).wait_for()
        profile.set_offline(True)
        return page

    def visible(label):
        p.get_by_text(label, exact=True).first.wait_for()

    def click(label):
        p.get_by_role('button', name=label, exact=True).first.click()

    def fill(name, value):
        p.get_by_label(name, exact=True).fill(value)

    def approve():
        fill('Owner PIN', pin)
        click('Approve')

    def enroll(replacing=False):
        click('Windows App & Backups')
        click('Issue a new recovery key' if replacing else 'Create recovery key')
        code = p.locator('code').inner_text()
        fill('Confirm the last 8 characters', code[-8:])
        click('Activate recovery')
        approve()
        visible('Choose backup folder')
        return code

    def request(name):
        with p.expect_download() as download:
            click('Download counter request')
            approve()
        file = work / name
        download.value.save_as(file)
        envelope = json.loads(file.read_text())
        assert set(envelope) == {'body', 'signature'}
        assert set(json.loads(envelope['body'])) == {'type', 'shop', 'device', 'issuer', 'installed'}
        return file

    def apply(path):
        p.get_by_label('Select signed license').set_input_files(path)
        click('Apply license')
        approve()
        visible('Retirement saved. Use the replacement counter.' if path.name == 'retired.solelicense'
                else 'License saved on this counter. You can continue offline.')
        p.get_by_role('dialog').wait_for(state='hidden')

    def login():
        visible('Sign in to open register')
        p.keyboard.type(pin, delay=20)
        p.keyboard.press('Enter')
        visible('Your catalog is empty')

    p = counter()
    for field, value in [('Shop name', 'Sample Shoes'), ('Owner name', 'Test Owner'),
                         ('Owner PIN', pin), ('Confirm PIN', pin)]:
        fill(field, value)
    click('Create shop')
    visible('Your catalog is empty')
    click('Settings')
    click('License')
    visible('TEST trial')
    visible('Activate this counter')
    recovery = enroll()
    click('License')
    req = request('original.solerequest')
    shop = json.loads(json.loads(req.read_text())['body'])['shop']
    license1 = admin.issue(req, shop, 1)
    apply(license1)
    admin.confirm(1)
    visible('Active')
    p.reload()
    login()
    click('Settings')
    click('License')
    visible('Active')
    print('PASS offline shop activation, protected request and restart')

    # Run past the expiry and grace boundaries with an open shift.
    click('Reports')
    fill('Opening float', '0')
    click('Open Shift')
    visible('Expected Drawer Cash')
    end = json.loads(json.loads(license1.read_text())['body'])['until']
    day = 86400000
    p.clock.fast_forward(end - p.evaluate('Date.now()') - 9 * day + 5000)
    p.get_by_text('Renew within ', exact=False).first.wait_for()
    visible('Renew within 9 days.')
    p.clock.fast_forward(10 * day)
    p.get_by_text('Renew before ', exact=False).first.wait_for()
    p.clock.fast_forward(7 * day)
    visible('Activate or renew before opening a new shift.')
    p.get_by_placeholder('Counted cash', exact=False).fill('0')
    click('Close Register')
    visible('No Open Register Shift')
    assert p.get_by_role('button', name='Open Shift', exact=True).is_disabled()
    click('Settings')
    click('License')
    visible('Expired')
    license2 = admin.issue(request('renew.solerequest'), shop, 2)
    apply(license2)
    admin.confirm(2)
    visible('Active')
    p.get_by_label('Select signed license').set_input_files(license1)
    visible('This license is already installed or has been superseded.')
    click('Reports')
    fill('Opening float', '0')
    assert p.get_by_role('button', name='Open Shift', exact=True).is_enabled()
    print('PASS renewal reminders, grace, closing a shift after expiry, renewal and stale file rejection')

    click('Settings')
    click('Windows App & Backups')
    with p.expect_download() as download:
        click('Download encrypted backup')
    backup = work / 'shop.soledesk'
    download.value.save_as(backup)
    old = p
    p = counter()
    click('Recover an existing shop')
    p.get_by_label('Latest protected backup').set_input_files(backup)
    fill('Recovery key', recovery)
    click('Verify backup')
    fill('New owner name', 'New counter')
    fill('New owner PIN', pin)
    fill('Confirm new PIN', pin)
    click('Restore shop')
    login()
    click('Settings')
    click('License')
    visible('Replacement needed')
    visible('Move your subscription')
    enroll(True)
    click('License')
    p.get_by_label('Select signed license').set_input_files(license2)
    visible('License belongs to another device. Request a replacement.')
    apply(admin.issue(request('replacement.solerequest'), shop, 3))
    admin.confirm(3)
    visible('Active')
    new = p
    p = old
    click('License')
    apply(work / 'retired.solelicense')
    visible('Device retired')
    click('Reports')
    assert p.get_by_role('button', name='Open Shift', exact=True).is_disabled()
    old.context.close()
    new.context.close()
    print('PASS encrypted recovery onto a new device, old file refused, transfer and signed retirement')


if __name__ == '__main__':
    Path('build').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory(dir='build') as scratch:
        work = Path(tmp)
        project = Path(scratch).resolve()
        for name in ['package.json', 'vite.config.ts', 'index.html', 'tsconfig.json']:
            shutil.copy2(name, project / name)
        for name in ['scripts', 'src', 'public']:
            shutil.copytree(name, project / name)
        env = dict(os.environ, SOLEDESK_ISSUER_HOME=str(work / 'issuer'))
        npm = shutil.which('npm')
        Files.root = project / 'dist'
        with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Files) as server, sync_playwright() as pw:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            with publisher(chromium, env, work) as admin:
                subprocess.run([npm, 'run', 'build:licensed'], cwd=project, env=env, check=True)
                run(chromium, work, f'http://127.0.0.1:{server.server_port}/', admin)
            chromium.close()
