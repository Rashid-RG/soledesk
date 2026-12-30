"""Run after packaging. Uses the embedded payload, with no shop or publisher data."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from playwright.sync_api import sync_playwright

edition = sys.argv[1] if len(sys.argv) == 2 else 'Evaluation'
assert edition in ('Evaluation', 'Licensed')
binary = Path('build', 'smoke-' + edition).resolve()
with tempfile.TemporaryDirectory() as tmp, subprocess.Popen(
    [binary], cwd=tmp, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
) as counter:
    try:
        url = counter.stdout.readline().strip()
        assert url == 'http://127.0.0.1:' + ('48762/' if edition == 'Licensed' else '48761/')
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            ctx = browser.new_context()
            p = ctx.new_page()
            errors = []
            p.on('pageerror', lambda error: errors.append(str(error)))
            p.set_default_timeout(15000)
            p.goto(url)
            p.get_by_text('Set up your shop', exact=True).wait_for()
            p.get_by_text('30-day trial' if edition == 'Licensed' else 'Evaluation only').wait_for()
            for width in [390, 1366]:
                p.set_viewport_size({'width': width, 'height': 840})
                assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
                if os.getenv('SOLE_SCREENSHOTS'):
                    p.screenshot(path=f'build/setup-{width}.png', full_page=True)
            ctx.set_offline(True)
            p.reload()
            for label, value in [('Shop name', 'TEST Shoes'), ('Owner name', 'Test Owner'),
                                 ('Owner PIN', '492713'), ('Confirm PIN', '492713')]:
                p.get_by_label(label, exact=True).fill(value)
            p.get_by_role('button', name='Create shop', exact=True).click()
            p.get_by_text('Your catalog is empty', exact=True).wait_for()
            p.get_by_role('button', name='Settings', exact=True).first.click()
            p.get_by_role('button', name='Windows App & Backups', exact=True).click()
            p.get_by_text('Offline files verified', exact=True).wait_for()
            p.get_by_text('Use your SoleDesk TEST shortcut', exact=False).wait_for()
            p.reload()
            p.get_by_text('Sign in to open register', exact=True).wait_for()
            assert not errors, errors
            browser.close()
            print('PASS', edition, 'embedded startup, offline registration and reload')
    finally:
        if counter.poll() is None:
            counter.communicate('\n', timeout=10)
