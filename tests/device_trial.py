"""Offline HTML trial. Synthetic keyboard input and virtual paper, no physical device claims."""
import json
import os
import re
from pathlib import Path

from playwright.sync_api import sync_playwright
from trading_day import verify_paper


def run(browser):
    ctx=browser.new_context(offline=True,viewport={'width':390,'height':844})
    page=ctx.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(6000)
    page.add_init_script("""window.print=()=>{};
      window.dbOpened=false;
      IDBFactory.prototype.open=()=>{window.dbOpened=true;throw Error('Unexpected database access')};""")
    page.clock.install()
    page.goto(Path('build/SoleDesk-Device-Check.html').resolve().as_uri())

    def click(label):
        page.get_by_role('button', name=label, exact=isinstance(label,str)).first.click()

    def scan(value):
        page.keyboard.type(value, delay=6)
        page.keyboard.press('Enter')

    try:
        page.get_by_text('Ready to scan').wait_for()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.get_by_label('Shop name for this sample only').fill('Kandy Shoes')
        click('Open receipt')
        assert not page.get_by_text('WhatsApp',exact=True).count()
        assert not page.get_by_text('Copy Text',exact=True).count()
        for mode,width,height in [('58MM',58,260),('80MM',80,260),('A4',210,297)]:
            click(re.compile('^'+mode+'$',re.I))
            click(re.compile('Print '+mode,re.I))
            paper=page.locator('#sole-paper')
            assert paper.get_by_text('Kandy Shoes',exact=True).count()==1
            verify_paper(page,width,height,'TEST-7001',
                         ['SAMPLE','Kandy Shoes','TEST ONLY','2,500.00','500.00','UK 7/8','Powered by RS Nextward'])
        click('Done')
        for preset,width,height in [('60x40',60,40),('a4_grid',210,297),('50x30',50,30)]:
            page.get_by_label('Test label size').select_option(preset)
            click('Print test label')
            verify_paper(page,width,height,'78000780',['TEST sandal','UK 7/8','1,000.00'])
        scan('WRONG-CODE')
        page.get_by_text('Rejected · 1').wait_for()
        click('Reset checks')
        page.get_by_role('checkbox').check()
        for code in ['78000780','TEST-7001']*2:
            scan(code)
        click('Start timer')
        scan('TEST-7001')
        page.get_by_text('Wait at least',exact=False).wait_for()
        assert page.get_by_role('button',name='Start timer').is_disabled()
        click('Reset checks')
        page.get_by_role('checkbox').check()
        for code in ['78000780','TEST-7001']*2:
            scan(code)
        click('Start timer')
        page.clock.fast_forward(35000)
        scan('TEST-7001')
        page.get_by_text('Rescanned after',exact=False).wait_for()
        page.get_by_text('Checks pending').wait_for()
        page.get_by_role('checkbox').last.check()
        amount=page.get_by_label('Counted practice cash (LKR)')
        amount.fill('7500')
        page.get_by_text('Count again.',exact=False).wait_for()
        with page.expect_download() as pending:
            click('Save trial report')
        assert json.loads(pending.value.path().read_text())['result']=='Review required'
        amount.fill('7,000.00')
        page.get_by_label('I opened and closed',exact=False).check()
        amount.fill('7000')
        assert not page.get_by_label('I opened and closed',exact=False).is_checked()
        page.get_by_label('I opened and closed',exact=False).check()
        with page.expect_download() as download:
            click('Save trial report')
        report=json.loads(download.value.path().read_text())
        assert report['result']=='Operator checks complete'
        assert report['drawerBalanced'] and report['operatorConfirmedDrawer']
        assert '7000' not in str(report)
        scan('TEST-7001')
        page.get_by_text('Extra scan detected.',exact=False).wait_for()
        with page.expect_download() as rejected:
            click('Save trial report')
        failed=json.loads(rejected.value.path().read_text())
        assert failed['result']=='Review required' and not failed['operatorConfirmedSleep']
        assert not failed['drawerBalanced'] and not failed['operatorConfirmedDrawer']
        click('Reset checks')
        assert amount.is_disabled() and not amount.input_value()
        assert not report['commercialApproval'] and report['scans']=={'receipt':3,'label':2}
        assert all(s not in str(report) for s in ['TEST-7001','WRONG-CODE','78000780','Kandy Shoes'])
        assert not page.evaluate('dbOpened') and not errors,errors
        print('PASS offline standalone, mobile width, scanner refusal, counts, timer and minimal report')
    except Exception:
        print(errors,page.locator('body').inner_text()[-600:])
        raise
    finally:
        ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        run(browser)
        browser.close()
