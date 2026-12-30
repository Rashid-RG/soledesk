"""Two isolated Chromium profiles with separate private folders. No real cloud or shop access."""
import functools
import http.server
import os
import re
import threading
from playwright.sync_api import sync_playwright
from trading_day import Handler, inventory


def click(page, name):
    page.get_by_role('button', name=name, exact=isinstance(name,str)).first.click()


def wait(page, text):
    page.get_by_text(text, exact=True).first.wait_for()


def login(page, pin):
    page.reload()
    wait(page, 'Sign in to open register')
    page.keyboard.type(pin, delay=15)
    page.keyboard.press('Enter')
    wait(page,'Attach customer by phone')


def counter(browser, url, name, pin, errors):
    page=browser.new_page(viewport={'width':1366,'height':840})
    page.set_default_timeout(9000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script('window.showDirectoryPicker=()=>navigator.storage.getDirectory()')
    page.goto(url)
    for label, value in [('Shop name',name),('Owner name',name),('Owner PIN',pin),('Confirm PIN',pin)]:
        page.get_by_label(label,exact=True).fill(value)
    click(page,'Create shop')
    wait(page,'Your catalog is empty')
    page.evaluate('navigator.serviceWorker.ready.then(()=>true)')
    page.context.set_offline(True)
    return page


def data(page):
    return page.evaluate("""async()=>{
      const read=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=reject});
      const db=await read(indexedDB.open('soledesk-pos-db'));
      const out={};
      for(const store of ['sales','customers','variants','stockTransfers','movements'])
        out[store]=await read(db.transaction(store).objectStore(store).getAll());
      out.settings=await read(db.transaction('meta').objectStore('meta').get('settings'));
      db.close();
      return out;
    }""")


def deliver(source, destination):
    files=source.evaluate("""async()=>{
      const dir=await navigator.storage.getDirectory(), result={};
      for await(const [name,handle] of dir.entries()) if(name.endsWith('.solebranch'))
        result[name]=Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
      return result;
    }""")
    assert files
    for contents in files.values():
        assert b'Tariq' not in bytes(contents)
    destination.evaluate("""async files=>{
      const dir=await navigator.storage.getDirectory();
      for(const [name,bytes] of Object.entries(files)) {
        const handle=await dir.getFileHandle(name,{create:true});
        const output=await handle.createWritable();
        await output.write(Uint8Array.from(bytes));
        await output.close();
      }
    }""",files)


def setup(page):
    click(page,'Settings')
    click(page,'Connect registers')
    return page.get_by_label('This register code').input_value()


def link(page,code,pin):
    page.get_by_label('Other register code').fill(code)
    page.get_by_label('Owner PIN for branch sync').fill(pin)
    click(page,'Choose folder and link')
    wait(page,'Sync now')
    page.get_by_text(re.compile('Last folder check')).first.wait_for()


def sync(page):
    click(page,'Sync now')
    wait(page,'Sync now')
    assert not page.get_by_text(re.compile('Sync needs attention')).count(),page.locator('main').inner_text()[:600]


def sell(page,code):
    click(page,'Reports')
    page.get_by_label('Opening float').fill('1000')
    click(page,'Open Shift')
    wait(page,'Expected Drawer Cash')
    click(page,'Register')
    click(page,'Attach customer by phone')
    page.get_by_text('Tariq Mahmood',exact=True).first.click()
    page.keyboard.press('F2')
    page.keyboard.type(code,delay=6)
    page.keyboard.press('Enter')
    click(page,re.compile('^Charge Rs. 1,000'))
    click(page,'Cash')
    click(page,'Add Payment Line')
    click(page,re.compile('^Complete Sale'))
    click(page,'New Sale')
    click(page,'Settings')


def test(browser,url):
    errors=[]
    main=counter(browser,url,'Main owner','492713',errors)
    outlet=counter(browser,url,'Outlet owner','928514',errors)
    try:
        seed=inventory()
        seed['variants']=seed['variants'][:1]
        seed['styles']=[s for s in seed['styles'] if s['id']==seed['variants'][0]['styleId']]
        main.evaluate("""async rows=>{
          const db=await new Promise(resolve=>{const r=indexedDB.open('soledesk-pos-db');r.onsuccess=()=>resolve(r.result)});
          const t=db.transaction(Object.keys(rows),'readwrite');
          for(const [k,v] of Object.entries(rows)) for(const row of v) t.objectStore(k).put(row);
          await new Promise(resolve=>t.oncomplete=resolve);db.close();
        }""",seed)
        login(main,'492713')
        click(main,'Settings')
        click(main,'Add Branch')
        main.get_by_label('Branch name',exact=True).fill('Kandy')
        main.get_by_label('Branch code',exact=True).fill('KDY')
        click(main,'Save Branch')
        main.get_by_role('dialog').wait_for(state='hidden')
        request=setup(outlet)
        response=setup(main)
        link(main,request,'492713')
        deliver(main,outlet)
        link(outlet,response,'928514')
        assert data(outlet)['settings']['operators'][0]['name']=='Outlet owner'
        assert data(outlet)['variants'][0]['stockQty']==0
        print('PASS independent owners, protected folder pairing, no main stock copied into outlet')
        click(main,'Inventory')
        click(main,'New Transfer')
        main.get_by_label('Transfer quantity').fill('4')
        click(main,'Add')
        click(main,'Dispatch Transfer')
        wait(main,'DISPATCHED')
        click(main,'Settings')
        sync(main)
        click(outlet,'Inventory')
        click(outlet,re.compile('^Transfers'))
        deliver(main,outlet)
        outlet.get_by_text('DISPATCHED',exact=True).first.wait_for(timeout=45000)
        print('PASS automatic folder check between baskets')
        click(outlet,'Receive')
        wait(outlet,'RECEIVED')
        click(outlet,'Settings')
        sync(outlet)
        deliver(outlet,main)
        sync(main)
        sync(main)
        assert data(main)['stockTransfers'][0]['status']=='RECEIVED'
        assert sorted(data(main)['variants'][0]['branchStock'].values())==[4,16]
        assert len(data(outlet)['movements'])==1
        print('PASS dispatch, destination receipt, replay, conservation of 20 units')
        barcode=seed['variants'][0]['barcode']
        sell(outlet,barcode)
        sell(main,barcode)
        assert len(data(main)['sales'])==len(data(outlet)['sales'])==1
        sync(outlet)
        deliver(outlet,main)
        sync(main)
        deliver(main,outlet)
        sync(outlet)
        sync(outlet)
        for page,pin in [(main,'492713'),(outlet,'928514')]:
            login(page,pin)
            click(page,'Settings')
            sync(page)
            snapshot=data(page)
            assert len(snapshot['sales'])==len(set(s['receiptNo'] for s in snapshot['sales']))==2
            assert snapshot['customers'][0]['loyaltyPoints']==500
            assert sorted(snapshot['variants'][0]['branchStock'].values())==[3,15]
            for width in [1366,360]:
                page.set_viewport_size({'width':width,'height':800})
                assert page.locator('main').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
                if os.getenv('SOLE_SCREENSHOTS'):
                    page.screenshot(path='build/linked-'+str(width)+'.png')
        assert not errors,errors
        print('PASS two disconnected sales, 2 unique receipts, shared 500 points, 18 units, reload, mobile and desktop')
    except Exception:
        for page in [main,outlet]: print(page.locator('body').inner_text()[:1050])
        print(errors)
        raise


if __name__=='__main__':
    with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory='dist')) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            test(browser,f'http://127.0.0.1:{server.server_port}/')
            browser.close()
