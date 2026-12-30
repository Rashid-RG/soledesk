"""Exercise the publisher with real counter requests and browser downloads."""
from contextlib import contextmanager
import subprocess


@contextmanager
def publisher(browser, env, work):
    service = subprocess.Popen(['node', 'scripts/admin.mjs'], env=env, stdout=subprocess.PIPE, text=True)
    session = browser.new_context(viewport={'width': 1280, 'height': 850})
    try:
        service.stdout.readline()
        page = session.new_page()
        page.set_default_timeout(7000)
        errors = []
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(service.stdout.readline().strip())
        assert '#' not in page.url
        ui = Publisher(page, work)
        ui.click('Set up new issuer')
        ui.check('newIssuer')
        ui.click('Create issuer')
        ui.click('Done')
        yield ui
        ui.click('End session')
        page.get_by_text('Session closed').wait_for()
        assert service.wait(timeout=5) == 0
        assert not errors, errors
    finally:
        session.close()
        if service.poll() is None:
            service.terminate()
            service.wait()


class Publisher:
    def __init__(self, page, work):
        self.page = page
        self.work = work

    def click(self, name):
        self.page.get_by_role('button', name=name, exact=True).click()

    def check(self, name):
        self.page.locator(f'input[name="{name}"]').check()

    def download(self, name, file):
        with self.page.expect_download() as result:
            self.click(name)
        result.value.save_as(self.work / file)

    def issue(self, request, shop, revision):
        page = self.page
        if revision == 1:
            self.click('Start onboarding')
            page.get_by_label('Shop name').fill('Sample Shoes')
            page.get_by_label('Owner name').fill('Test Owner')
        else:
            self.click('Manage Sample Shoes')
            if revision == 2:
                self.click('Renew plan')
                page.get_by_label('Subscription plan').select_option('annual')
            else:
                self.click('Replace device')
                page.get_by_label('Current owner transfer file').set_input_files(self.work / 'transfer-1.soletransfer')
        page.locator('input[name=request]').set_input_files(request)
        self.click('Review request')
        page.get_by_text(shop, exact=True).wait_for()
        if revision == 1:
            self.click('Back')
            self.click('Review request')
        page.get_by_text('TEST prices · Examples only', exact=True).wait_for()
        page.get_by_text('Estimated total', exact=True).wait_for()
        if revision == 3:
            page.get_by_text('LKR 0', exact=True).wait_for()
        self.check('verified')
        self.check('retired' if revision == 3 else 'paid')
        self.click('Issue license')
        page.get_by_text('License issued.', exact=False).wait_for()
        license_file = f'counter-{revision}.solelicense'
        self.download('Download license', license_file)
        if revision != 2:
            self.click('Get owner transfer file')
            self.check('separate')
            self.download('Download transfer file', f'transfer-{revision}.soletransfer')
        if revision == 3:
            self.download('Old device retirement', 'retired.solelicense')
            assert (self.work / 'transfer-1.soletransfer').read_bytes() != (self.work / 'transfer-3.soletransfer').read_bytes()
        return self.work / license_file

    def confirm(self, revision):
        page = self.page
        self.click('Confirm installation')
        self.check('handedOver')
        self.click('Mark confirmed')
        page.get_by_text('Installation confirmed by owner.').wait_for()
        if revision == 1:
            self.click('Edit details')
            page.get_by_label('Email or phone').fill('owner@example.org')
            self.click('Save details')
            page.get_by_text('Shop details saved.').wait_for()
        self.click('Close')
        page.reload()
        page.get_by_text('Confirmed', exact=True).wait_for()
        if revision == 1:
            page.set_viewport_size({'width': 390, 'height': 844})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.get_by_label('Search shops').fill('Missing')
            page.get_by_text('No matching shops').wait_for()
            page.get_by_label('Search shops').fill('owner@example.org')
            page.get_by_text('Sample Shoes', exact=True).wait_for()
            page.get_by_label('Filter by plan').select_option('annual')
            self.click('Clear filters')
            page.set_viewport_size({'width': 1280, 'height': 850})
        print('PASS publisher confirmation and reload, revision', revision)
