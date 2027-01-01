"""Offline clock and emergency drills. Run trading_day.py --trial with disposable data."""
import json
import os
import re
from pathlib import Path
import tempfile


def records(page):
    # Compare the portable JSON representation. Playwright maps missing JS
    # optional fields (undefined) to Python None unless serialized on the page.
    return page.evaluate("""async ()=>{
      const names=['sales','variants','customers','creditPayments','exchanges','shifts','heldSales',
        'styles','movements','storeCredits','suppliers','purchaseOrders','stockTransfers'];
      const read=req=>new Promise(resolve=>req.onsuccess=()=>resolve(req.result));
      const db=await read(indexedDB.open('soledesk-pos-db'));
      const tx=db.transaction([...names,'meta']);
      const [counters,...rows]=await Promise.all([read(tx.objectStore('meta').get('counters')),
        ...names.map(n=>read(tx.objectStore(n).getAll()))]);
      db.close();
      return JSON.parse(JSON.stringify({counters,...Object.fromEntries(names.map((n,i)=>[n,rows[i]]))}));
    }""")


def check(p,btn,visible,db,scan,code,charge,tender,complete,url,pw,days=1):
    btn('Reports')
    p.get_by_label('Opening float').fill('3000')
    btn('Open Shift')
    visible('Expected Drawer Cash')
    btn('Register')
    visible('Attach customer by phone')
    scan(code)
    charge()
    tender(amount='400')
    before=db()
    assert len(before['heldSales'])==1 and not before['sales']
    p.evaluate("""()=>{
      const open = IDBDatabase.prototype.transaction;
      window.attempts=0; window.blocked=true;
      IDBDatabase.prototype.transaction=function(stores,...rest) {
        if(stores==='meta' && !rest[0]) {
          window.attempts++;
          if(window.blocked) throw Error('Disposable wake failure');
        }
        return open.call(this,stores,...rest);
      };
      document.dispatchEvent(new Event('resume'));
    }""")
    visible('Register temporarily unavailable')
    p.clock.fast_forward(1400)
    assert p.evaluate('attempts')>=2 and db()==before
    p.evaluate('window.blocked=false')
    p.clock.fast_forward(3500)
    p.get_by_text('Register temporarily unavailable',exact=True).wait_for(state='hidden')
    assert db()==before
    tender('Card','600')
    complete()
    btn('New Sale')
    print('PASS temporary wake outage retried automatically, split tender retained and posted once')
    after=db()
    assert len(after['sales'])==1 and not after['heldSales']
    baseline=p.evaluate('attempts')
    for day in range(days):
        for i in range(288):
            p.clock.fast_forward('05:00')
        p.wait_for_function('(n)=>window.attempts>=n',arg=baseline+288)
        if days>1:
            # A second interruption after the completed sale must never replay it.
            p.evaluate("window.blocked=true;document.dispatchEvent(new Event('resume'))")
            visible('Register temporarily unavailable')
            retry=p.evaluate('attempts')
            p.clock.fast_forward(1500)
            assert p.evaluate('attempts')>retry and db()==after
            p.evaluate('window.blocked=false')
            p.clock.fast_forward(3500)
            p.get_by_text('Register temporarily unavailable',exact=True).wait_for(state='hidden')
        assert db()==after
        baseline=p.evaluate('attempts')
    print('PASS',days*24,'simulated hours,',days*288,'wake probes, one invoice and unchanged stock')
    btn('Reports')
    p.get_by_placeholder(re.compile('Counted cash')).fill('3400')
    btn(re.compile('^Close Register'))
    visible('No Open Register Shift')
    assert db()['shifts'][0]['varianceCents']==0
    btn('Settings')
    btn('Shop trial')
    p.get_by_text('LKR · Asia/Colombo · UK · 58mm',exact=False).first.wait_for()
    p.set_viewport_size({'width':390,'height':844})
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p.set_viewport_size({'width':1440,'height':920})
    recover_closed_shift(p,btn,visible,url,pw,practice=True)


def recover_closed_shift(p,btn,visible,url,pw,practice=False):
    btn('Windows App & Backups')
    btn('Create recovery key')
    key=p.locator('code').inner_text()
    p.get_by_label('Confirm the last 8 characters').fill(key[-8:])
    btn('Activate recovery')
    p.get_by_label('Owner PIN',exact=True).fill('492713')
    btn('Approve')
    with p.expect_download() as save:
        btn('Download encrypted backup')
    with tempfile.TemporaryDirectory() as folder:
        file=Path(folder)/'trial.soledesk'
        save.value.save_as(file)
        btn('Shop trial')
        source=records(p)
        def review():
            with p.expect_download() as report:
                btn('Save shift review')
            result=json.loads(report.value.path().read_text())
            assert not result['hardwareVerified'] and not result['commercialApproval']
            assert all(type(v) is bool for v in result['checks'].values())
            assert all(x not in str(result) for x in [source['sales'][0]['receiptNo'],key,'TEST Shoes'])
            return result
        if practice:
            preview=review()
            assert preview['result']=='Review required' and not preview['checks']['backup'],preview
        p.get_by_label('Trial backup file').set_input_files(file)
        p.get_by_label('Key for this backup').fill('0'*64)
        btn('Rehearse recovery')
        p.get_by_text('Incorrect key or file.',exact=False).wait_for()
        p.get_by_label('Key for this backup').fill(key)
        btn('Rehearse recovery')
        visible('File rebuilt in memory · Totals verified')
        visible('Business records match this counter.')
        report=review()
        if practice:
            assert all(report['checks'].values()) and report['result']=='Practice records match',report
            print('PASS split tender, invoice, stock movement, counted drawer and verified backup match')
        else:
            assert report['result']=='Review required' and not report['checks']['invoice'],report
        assert records(p)==source
        print('PASS owner setup, mobile panel, wrong key refusal and read-only recovery drill')
        # Stop the source before recovery on a completely separate empty browser.
        p.context.close()
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        try:
            target=browser.new_page()
            target.set_default_timeout(10000)
            target.goto(url)
            def click(text):
                target.get_by_role('button',name=text,exact=True).first.click()
            def fill(text,value):
                target.get_by_label(text,exact=True).fill(value)
            click('Recover an existing shop')
            target.context.set_offline(True)
            target.get_by_label('Latest protected backup').set_input_files(file)
            fill('Recovery key',key)
            click('Verify backup')
            fill('New owner name','Trial replacement')
            fill('New owner PIN','983026')
            fill('Confirm new PIN','983026')
            click('Restore shop')
            target.get_by_text('Sign in to open register').wait_for()
            target.keyboard.type('983026',delay=16)
            target.keyboard.press('Enter')
            target.get_by_text('Attach customer by phone').first.wait_for()
            restored=records(target)
            for name,rows in source.items():
                assert rows==restored[name],name
            print('PASS empty replacement, independent owner and exact restored trading records',len(restored['sales']),'invoices')
            # Prove that the first sale on the recovered, offline replacement
            # advances the original receipt sequence without rewriting history.
            item=next(v for v in restored['variants'] if v['stockQty']>0)
            click('Open shift')
            target.get_by_label(re.compile('Starting cash')).fill('0')
            click('Start shift')
            target.get_by_text('Ready to sell',exact=True).wait_for()
            target.keyboard.press('F2')
            target.keyboard.type(item['barcode'],delay=7)
            target.keyboard.press('Enter')
            target.keyboard.press('F9')
            target.get_by_text('Payment & Split Tender',exact=True).wait_for()
            click('Add Payment Line')
            target.get_by_role('button',name=re.compile('^Complete Sale')).click()
            target.get_by_text('New Sale',exact=True).wait_for()
            after=records(target)
            original={s['id']:s for s in restored['sales']}
            assert {s['id']:s for s in after['sales'] if s['id'] in original}==original
            assert len(after['sales'])==len({s['receiptNo'] for s in after['sales']})==len(original)+1
            assert next(v for v in after['variants'] if v['id']==item['id'])['stockQty']==item['stockQty']-1
            assert after['customers']==restored['customers'] and after['creditPayments']==restored['creditPayments']
            print('PASS next offline invoice after replacement, unique receipt, original debts and prior invoices unchanged')
        finally:
            browser.close()


def large_catalog(data):
    sample=data['styles'][0]
    base=data['variants'][0]
    styles=[]
    variants=[]
    for i in range(1000):
        style=dict(sample,id=f'trial-{i:04d}',name=f'Coast Runner {i:04d}',styleCode=f'TR-{i:04d}',imageUrl='')
        styles.append(style)
        for j in range(12):
            identifier=f'{i:04d}{j:02d}'
            variants.append(dict(base,id='v'+identifier,styleId=style['id'],sku='TR-'+identifier,
                barcode='78000'+identifier,colorway=['Tan','Black','White'][j//4],
                euSize=0,sizeLabel=['UK 6½','UK 7/8','EU 42⅔','US 9'][j%4]))
    data.update(styles=styles,variants=variants)


def large_checkout(page,btn,visible,scan,charge,tender,complete,data):
    page.set_default_timeout(20000)
    btn('Reports')
    page.get_by_label('Opening float').fill('5000')
    btn('Open Shift')
    visible('Expected Drawer Cash')
    btn('Register')
    visible('Attach customer by phone')
    btn('Show more styles · 952 remaining')
    visible('Show more styles · 904 remaining')
    search=page.get_by_label('Search footwear catalog or scan barcode')
    search.fill('TR-0999 UK 7/8 white')
    visible('Coast Runner 0999')
    search.fill('')
    visible('Show more styles · 952 remaining')
    # Scan the last style, which is outside the mounted group of product cards.
    item=data['variants'][-3]
    scan(item['barcode'])
    charge()
    tender()
    complete()
    btn('New Sale')
    result=page.evaluate("""async id=>{
      const read=req=>new Promise(resolve=>req.onsuccess=()=>resolve(req.result));
      const db=await read(indexedDB.open('soledesk-pos-db'));
      const tx=db.transaction(['variants','sales']);
      const [variant,rows]=await Promise.all([read(tx.objectStore('variants').get(id)),read(tx.objectStore('sales').getAll())]);
      db.close();
      return [variant.stockQty,rows.length,rows[0].items[0].sizeLabel,rows[0].items[0].variantId];
    }""",item['id'])
    assert result==[19,1,'UK 7/8',item['id']],result
    print('PASS 1,000 styles, 12,000 boxes, progressive grid, offline scan and exact UK 7/8 sale')
