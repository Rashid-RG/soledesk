"""Three disposable browser profiles and a real loopback relay. No external accounts."""
import functools
import http.server
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
from playwright.sync_api import sync_playwright
from branches import click, wait, login, counter, data, deliver, setup, link, sync, sell
from trading_day import Handler, inventory


def protect(p,pin):
    click(p,'Windows App & Backups')
    click(p,'Create recovery key')
    key=p.locator('code').inner_text()
    p.get_by_label('Confirm the last 8 characters').fill(key[-8:])
    click(p,'Activate recovery')
    p.get_by_label('Owner PIN',exact=True).fill(pin)
    click(p,'Approve')
    wait(p,'Choose backup folder')
    click(p,'Branches & Stores')
    return key


def activate(p,pin,relay,ticket):
    key=protect(p,pin)
    p.context.set_offline(False)
    wait(p,'Sync now')
    click(p,'Set up cloud')
    register=p.get_by_label('Register ID for relay administrator').input_value()
    p.get_by_label('Relay URL').fill(relay)
    p.get_by_label('One-use register ticket').fill(ticket('register',register))
    p.get_by_label('Owner PIN for cloud sync').fill(pin)
    click(p,'Enable cloud sync')
    p.get_by_text(re.compile('Cloud backup · Revision')).first.wait_for()
    wait(p,'Sync now')
    return register,key


def test(browser,url,relay,ticket):
    errors=[]
    a=counter(browser,url,'Colombo','492713',errors)
    b=counter(browser,url,'Outlet','928514',errors)
    new=browser.new_page(viewport={'width':390,'height':860})
    new.set_default_timeout(9000)
    new.on('pageerror',lambda e:errors.append(str(e)))
    try:
        seed=inventory()
        seed['variants']=seed['variants'][:1]
        seed['styles']=[s for s in seed['styles'] if s['id']==seed['variants'][0]['styleId']]
        a.evaluate("""async rows=>{
          const db=await new Promise(resolve=>{const r=indexedDB.open('soledesk-pos-db');r.onsuccess=()=>resolve(r.result)});
          const t=db.transaction(Object.keys(rows),'readwrite');
          for(const [k,v] of Object.entries(rows)) for(const row of v) t.objectStore(k).put(row);
          await new Promise(resolve=>t.oncomplete=resolve);db.close();
        }""",seed)
        login(a,'492713')
        click(a,'Settings')
        click(a,'Add Branch')
        a.get_by_label('Branch name',exact=True).fill('Kandy')
        a.get_by_label('Branch code',exact=True).fill('KDY')
        click(a,'Save Branch')
        a.get_by_role('dialog').wait_for(state='hidden')
        req=setup(b)
        resp=setup(a)
        link(a,req,'492713')
        deliver(a,b)
        link(b,resp,'928514')
        deliver(b,a)
        sync(a)
        activate(a,'492713',relay,ticket)
        register,key=activate(b,'928514',relay,ticket)
        sync(a)
        sync(b)
        print('PASS cloud activation and first verified uploads for two paired registers')
        click(a,'Inventory')
        click(a,'New Transfer')
        a.get_by_label('Transfer quantity').fill('4')
        click(a,'Add')
        click(a,'Dispatch Transfer')
        wait(a,'DISPATCHED')
        click(a,'Settings')
        sync(a)
        sync(b)
        click(b,'Inventory')
        click(b,re.compile('^Transfers'))
        click(b,'Receive')
        wait(b,'RECEIVED')
        b.context.set_offline(True)
        sell(b,seed['variants'][0]['barcode'])
        click(b,'Sync now')
        wait(b,'Sync now')
        b.get_by_text(re.compile('Relay unavailable')).first.wait_for()
        assert len(data(a)['sales'])==0
        b.context.set_offline(False)
        b.get_by_text(re.compile('Relay unavailable')).first.wait_for(state='hidden')
        wait(b,'Sync now')
        sync(a)
        sync(b)
        sync(b)
        assert len(data(a)['sales'])==1
        assert data(a)['customers'][0]['loyaltyPoints']==490
        print('PASS cloud transfer, offline sale, automatic reconnect, stock and points delivered once')
        replacement=ticket('replace',register)
        click(b,'Sync now')
        wait(b,'Device replaced')
        b.reload()
        wait(b,'Device replaced')
        new.goto(url)
        click(new,'Recover an existing shop')
        click(new,'Cloud backup')
        new.get_by_label('Relay URL').fill(relay)
        new.get_by_label('Replacement ticket').fill(replacement)
        new.get_by_label('Recovery key').fill(key)
        click(new,'Verify backup')
        wait(new,'Branch · Kandy')
        new.get_by_role('checkbox').check()
        new.get_by_label('New owner name').fill('New owner')
        new.get_by_label('New owner PIN',exact=True).fill('584129')
        new.get_by_label('Confirm new PIN').fill('584129')
        def lose_ack(route):
            if route.request.method=='POST':
                assert route.fetch().status==204
                route.abort()
            else:
                route.continue_()
        new.route('**/v1/claim',lose_ack)
        click(new,'Restore and claim device')
        wait(new,'Finish device activation')
        new.unroute('**/v1/claim')
        click(new,'Retry activation')
        print('PASS interrupted claim resumed with the same credential')
        wait(new,'Sign in to open register')
        new.set_viewport_size({'width':1366,'height':840})
        login(new,'584129')
        click(new,'Settings')
        sync(new)
        sync(a)
        for p in [a,new]:
            db=data(p)
            assert len(db['sales'])==1
            assert db['customers'][0]['loyaltyPoints']==490
            assert sorted(db['variants'][0]['branchStock'].values())==[3,16]
        assert data(new)['settings']['operators'][0]['name']=='New owner'
        assert not errors,errors
        print('PASS revocation survives restart, fresh-device restore, independent PIN and continuing cloud sync')

        # Inject a mismatched SKU only in the disposable source fixture.
        def publish_fixture(sku):
            new.evaluate("""async sku=>{
              const db=await new Promise(resolve=>{const r=indexedDB.open('soledesk-pos-db');r.onsuccess=()=>resolve(r.result)});
              const t=db.transaction(['meta','variants'],'readwrite');
              const variants=t.objectStore('variants'),meta=t.objectStore('meta');
              const read=variants.getAll(),rev=meta.get('revision');
              read.onsuccess=()=>variants.put({...read.result[0],sku});
              rev.onsuccess=()=>meta.put(rev.result+1,'revision');
              await new Promise(resolve=>t.oncomplete=resolve);db.close();
            }""",sku)
            login(new,'584129')
            click(new,'Settings')
            sync(new)

        original=data(new)['variants'][0]['sku']
        publish_fixture('FIXTURE-MISMATCH')
        click(a,'Sync now')
        wait(a,'Held deliveries · 1')
        wait(a,'Sync now')
        assert data(a)['variants'][0]['sku']==original
        publish_fixture(original)
        field=a.get_by_label('Owner PIN for cloud sync')
        field.fill('492713')
        click(a,'Review latest upload')
        wait(a,'Approve verified delivery')
        field.fill('492713')
        click(a,'Approve verified delivery')
        a.get_by_text('Held deliveries · 1').wait_for(state='hidden')
        wait(a,'Sync now')
        assert len(data(a)['sales'])==1 and data(a)['customers'][0]['loyaltyPoints']==490
        assert not errors,errors
        print('PASS held stock conflict, verified correction, owner approval and no duplicate sale')
    except Exception:
        for p in [a,b,new]:
            print(p.locator('body').inner_text()[:900])
        print(errors)
        raise


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp, http.server.ThreadingHTTPServer(
            ('127.0.0.1',0),functools.partial(Handler,directory='dist')) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        url=f'http://127.0.0.1:{server.server_port}'
        embedded=os.getenv('SOLE_EMBEDDED')
        if embedded:
            url='http://127.0.0.1:48761'
        env=dict(os.environ,SOLEDESK_RELAY_DB=str(Path(tmp)/'test.sqlite'),PORT='0',SOLEDESK_ORIGINS=url)
        cmd=['node','--disable-warning=ExperimentalWarning','scripts/relay.mjs']

        def issue(action,register):
            return subprocess.check_output([*cmd,action,register],env=env,text=True).strip()

        with subprocess.Popen([*cmd,'serve'],env=env,stdout=subprocess.PIPE,text=True) as proc:
            relay='http://'+proc.stdout.readline().strip().split()[-1]
            app=None
            try:
                if embedded:
                    app=subprocess.Popen([str(Path('build/smoke-Evaluation').resolve())],cwd=tmp,stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE,text=True,env=dict(os.environ,SOLEDESK_TEST_RELAY=relay))
                    assert app.stdout.readline().strip()==url+'/'
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
                    test(browser,url,relay,issue)
                    browser.close()
            finally:
                if app:
                    app.communicate(chr(10),timeout=5)
                    assert app.returncode==0
                proc.terminate()
