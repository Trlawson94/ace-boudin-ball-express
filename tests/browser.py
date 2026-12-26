"""Optional Chromium smoke test: pip install playwright; set CHROMIUM_PATH if needed."""
import os, subprocess, tempfile, time, urllib.request, urllib.error
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    env={**os.environ,'PORT':'3137','PUBLIC_URL':'http://localhost:3137','DEMO_MODE':'true','DB_PATH':tmp+'/orders.sqlite','ADMIN_TOKEN':'local-demo-admin','TAX_BPS':'0'}
    server=subprocess.Popen(['node','server/index.js'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for i in range(60):
            try: urllib.request.urlopen('http://localhost:3137/api/menu',timeout=1); break
            except OSError: time.sleep(.1)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
            for width,height in [(1440,900),(390,844)]:
                page=browser.new_page(viewport={'width':width,'height':height}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto('http://localhost:3137/');expect(page.get_by_role('heading',name='Full Menu')).to_be_visible();expect(page.get_by_role('button',name='Select The ACE Classic')).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.get_by_role('button',name='Combos & Platters',exact=True).click();expect(page.get_by_role('button',name='High Roller Platter — not available to order')).to_be_disabled()
                page.get_by_role('button',name='Signature Balls',exact=True).click();page.get_by_role('button',name='Select The ACE Classic').click();page.get_by_role('button',name='Add to Cart',exact=True).click();page.get_by_role('button',name='Cart (1)',exact=True).click();page.get_by_role('button',name='Add one The ACE Classic').click();page.get_by_role('button',name='Remove one The ACE Classic').click()
                page.reload();page.get_by_role('button',name='Cart (1)',exact=True).click();expect(page.get_by_role('button',name='Continue to checkout')).to_be_enabled();page.get_by_role('button',name='Continue to checkout').click();expect(page.get_by_role('heading',name='Guest checkout')).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('alert')).to_contain_text('Enter your email');page.get_by_label('Mobile number').fill('7135550123');page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('alert')).to_contain_text('Agree to receive');
                if width>500: page.get_by_label('Mobile number').fill('');page.get_by_label('Email address').fill('qa@example.com')
                else: page.get_by_role('checkbox').check()
                page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('heading',name='Awaiting payment')).to_be_visible();page.get_by_role('button',name='Simulate successful payment').click();expect(page.get_by_role('heading',name='Payment confirmed')).to_be_visible();tracking=page.url
                page.goto('http://localhost:3137/admin');page.get_by_label('Staff access token').fill('local-demo-admin');page.get_by_role('button',name='Load orders').click();card=page.locator('.admin-order').first;card.get_by_role('button',name='Mark In the kitchen').click();card.get_by_role('button',name='Mark Ready for pickup').click();page.goto(tracking);expect(page.get_by_role('heading',name='Ready for pickup')).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth');assert not errors,errors;page.close();print(f'PASS {width}x{height}: filtering, cart persistence, required contact, consent, payment, staff status and tracking')
            browser.close()
    finally: server.terminate();server.wait(timeout=10)
