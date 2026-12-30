"""Two managed TEST releases, a disposable issuer and loopback-only storage."""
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


def run(browser, url, evaluation, first, second, public_key):
    Files.root = evaluation
    ctx = browser.new_context(viewport={'width':1440, 'height':960})
    page = ctx.new_page()
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script('window.showDirectoryPicker = async () => navigator.storage.getDirectory()')
    pin = '402815'
    manifest = second / 'release.json'
    signed = json.loads(manifest.read_text())
    v1 = json.loads((first / 'release.json').read_text())['version']
    v2 = signed['version']
    assert signed['signature'] and signed['issuer']

    def click(label):
        page.get_by_role('button', name=label, exact=True).first.click()

    def fill(label, value):
        page.get_by_label(label, exact=True).fill(value)

    def visible(text):
        page.get_by_text(text, exact=True).first.wait_for()

    def approve():
        fill('Owner PIN', pin)
        click('Approve')

    def settings():
        click('Settings')
        click('Windows App & Backups')
        visible('Offline files verified')

    def login(version):
        visible('Sign in to open register')
        page.get_by_text('SoleDesk ' + version, exact=True).first.wait_for(timeout=35000)
        page.get_by_text('Verifying shop and app files.', exact=False).wait_for(state='hidden')
        page.keyboard.type(pin, delay=20)
        page.keyboard.press('Enter')
        visible('Attach customer by phone')
        settings()

    try:
        page.goto(url)
        visible('Set up your shop')
        for label, value in [('Shop name','Galle Sandals'),('Owner name','Test Owner'),
                             ('Owner PIN',pin),('Confirm PIN',pin)]:
            fill(label, value)
        click('Create shop')
        visible('Your catalog is empty')
        settings()
        click('Create recovery key')
        code = page.locator('code').inner_text()
        fill('Confirm the last 8 characters', code[-8:])
        click('Activate recovery')
        approve()
        click('Choose backup folder')
        visible('Automatic backups on')
        click('Test recovery key')
        fill('Private recovery key', '0'*64)
        click('Verify key')
        visible('Incorrect recovery key. 4 attempts left.')
        fill('Private recovery key', code)
        click('Verify key')
        page.get_by_text('Key verified ·', exact=False).first.wait_for()
        Files.root = first
        click('Check for updates')
        pem = page.get_by_label('Publisher public key', exact=True)
        pem.set_input_files({'name':'wrong.pem','mimeType':'text/plain','buffer':b'not a key'})
        visible('Publisher verification failed. Check the separate public key and release.')
        pem.set_input_files(public_key)
        click('Update to '+v1)
        approve()
        login(v1)
        print('PASS owner enrollment from evaluation requires independent publisher verification')
        visible('Automatic backups on')
        visible('Automatic updates off')
        click('Enable automatic updates')
        approve()
        visible('Automatic updates on')
        print('PASS wrong key refused, encrypted recovery drill verified, owner opt-in')
        manifest.write_text(json.dumps({**signed, 'signature':'A'*86+'=='}))
        Files.root = second
        click('Check for updates')
        visible('Publisher signature unavailable or invalid. Keep the current version.')
        assert not page.get_by_text('Update to '+v2, exact=True).count()
        page.reload()
        visible('Sign in to open register')
        page.wait_for_timeout(15500)
        login(v1)
        page.get_by_text('Automatic update deferred.', exact=False).first.wait_for()
        print('PASS tampered update blocked manually and automatically')
        manifest.write_text(json.dumps(signed))
        page.reload()
        login(v2)
        visible('Automatic updates on')
        visible('Automatic backups on')
        click('Roll back to '+v1)
        approve()
        login(v1)
        visible('Automatic updates off')
        page.get_by_text('Key verified ·', exact=False).first.wait_for()
        assert not errors, errors
        print('PASS signed automatic update and rollback with original owner, key check and paused reinstall')
    except Exception:
        print(page.locator('body').inner_text()[-950:], errors)
        raise
    finally:
        ctx.close()


if __name__ == '__main__':
    Path('build').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory(dir='build') as scratch:
        project = Path(scratch).resolve()
        for name in ['package.json', 'vite.config.ts', 'index.html', 'tsconfig.json']:
            shutil.copy2(name, project / name)
        for name in ['scripts','src','public']:
            shutil.copytree(name, project / name)
        env = dict(os.environ, SOLEDESK_ISSUER_HOME=str(Path(tmp) / 'issuer'))
        npm = shutil.which('npm')
        subprocess.run([npm,'run','license','--','init'],cwd=project,env=env,check=True)
        for i in [0,1,2]:
            env['SOLEDESK_VERSION'] = '0.7.9-test.'+str(i+1)
            subprocess.run([npm,'run','build:licensed' if i else 'build'],cwd=project,env=env,check=True)
            (project/'dist').rename(project/str(i))
        with http.server.ThreadingHTTPServer(('127.0.0.1',0), Files) as server, sync_playwright() as pw:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            run(chromium,f'http://127.0.0.1:{server.server_port}/',project/'0',project/'1',project/'2',Path(tmp)/'issuer'/'public.pem')
            chromium.close()
