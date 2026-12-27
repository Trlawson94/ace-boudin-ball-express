"""Optional Chromium smoke test: pip install playwright; set CHROMIUM_PATH if needed."""
import os, subprocess, tempfile, time, urllib.request, urllib.error
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
# Optional evidence directory outside the checkout; screenshots contain synthetic demo data only.
SCREENSHOT_DIR=os.environ.get('ACE_SCREENSHOT_DIR')
if SCREENSHOT_DIR:
    SCREENSHOT_DIR=Path(SCREENSHOT_DIR).resolve()
    if SCREENSHOT_DIR==ROOT or ROOT in SCREENSHOT_DIR.parents:
        raise ValueError('ACE_SCREENSHOT_DIR must be outside the repository')
    SCREENSHOT_DIR.mkdir(parents=True,exist_ok=True)

def capture(page,width,height,state,frame=False):
    if not SCREENSHOT_DIR:
        return
    page.evaluate('document.fonts.ready')
    path=SCREENSHOT_DIR/f'{width}x{height}-{state}.png'
    if frame:
        page.locator('.figma-menu').screenshot(path=str(path),animations='disabled')
    else:
        page.screenshot(path=str(path),full_page=True,animations='disabled')

with tempfile.TemporaryDirectory() as tmp:
    env={**os.environ,'PORT':'3137','PUBLIC_URL':'http://localhost:3137','DEMO_MODE':'true','DB_PATH':tmp+'/orders.sqlite','ADMIN_TOKEN':'local-demo-admin','TAX_BPS':'0'}
    server=subprocess.Popen(['node','server/index.js'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for i in range(60):
            try: urllib.request.urlopen('http://localhost:3137/api/menu',timeout=1); break
            except OSError: time.sleep(.1)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
            for width,height in [(1440,900),(1006,694),(390,844),(320,740)]:
                page=browser.new_page(viewport={'width':width,'height':height},reduced_motion='reduce'); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto('http://localhost:3137/')
                expect(page.get_by_role('heading',name='Full Menu')).to_be_visible()
                product=page.get_by_role('button',name='Select The ACE Classic')
                expect(product).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                capture(page,width,height,'menu-frame',frame=True)
                capture(page,width,height,'menu-page')
                cart=page.get_by_role('button',name='Cart (0)',exact=True)
                expect(cart).to_have_attribute('aria-expanded','false')
                assert cart.get_attribute('aria-controls') is None
                page.keyboard.press('Tab')
                expect(cart).to_be_focused()
                page.keyboard.press('Enter')
                expect(page.get_by_role('heading',name='The good stuff.')).to_be_focused()
                expect(cart).to_have_attribute('aria-controls','basket')
                page.get_by_role('button',name='Combos & Platters',exact=True).click()
                expect(page.get_by_role('button',name='High Roller Platter — not available to order')).to_be_disabled()
                capture(page,width,height,'combos-frame',frame=True)
                page.get_by_role('button',name='Signature Balls',exact=True).click()
                product.focus()
                page.keyboard.press('Space')
                expect(product).to_have_attribute('aria-pressed','true')
                expect(page.get_by_role('dialog')).to_be_visible()
                capture(page,width,height,'selected-dialog')
                add=page.get_by_role('button',name='Add to Cart',exact=True)
                add.focus()
                page.keyboard.press('Enter')
                expect(page.locator('.figma-status')).to_contain_text('The ACE Classic added to cart.')
                page.get_by_role('button',name='Cart (1)',exact=True).click()
                expect(page.get_by_role('heading',name='The good stuff.')).to_be_focused()
                page.get_by_role('button',name='Edit The ACE Classic').click()
                page.get_by_role('button',name='Increase quantity').click()
                page.get_by_role('button',name='Save changes').click()
                expect(page.get_by_role('button',name='Cart (2)',exact=True)).to_be_visible()
                page.get_by_role('button',name='Remove one The ACE Classic').click()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                capture(page,width,height,'basket')
                page.reload()
                page.get_by_role('button',name='Cart (1)',exact=True).click()
                page.get_by_role('button',name='Review order').click()
                expect(page.get_by_role('heading',name='Review your order')).to_be_focused()
                checkout=page.get_by_role('button',name='Continue to checkout')
                expect(checkout).to_be_enabled()
                checkout.click()
                expect(page.get_by_role('heading',name='When do you want to eat?')).to_be_focused()
                if width==1006:
                    expect(page.get_by_text('There are no published pickup windows.',exact=False)).to_be_visible()
                    manager=browser.new_page()
                    try:
                        manager.goto('http://localhost:3137/admin')
                        manager.get_by_label('Staff access token').fill('local-demo-admin')
                        manager.get_by_role('button',name='Load orders').click()
                        manager.get_by_role('button',name='Pickup windows',exact=True).click()
                        expect(manager.get_by_role('heading',name='Pickup windows')).to_be_focused()
                        editor=manager.get_by_role('region',name='Pickup windows')
                        for start,end in [('11:00','11:30'),('11:30','12:00'),('12:00','12:30')]:
                            editor.get_by_label('Window start (Houston)').fill('2099-06-02T'+start)
                            editor.get_by_label('Window end (Houston)').fill('2099-06-02T'+end)
                            editor.get_by_role('button',name='Publish pickup window').click()
                            expect(editor.get_by_role('status')).to_contain_text('Window published')
                        page.evaluate("window.dispatchEvent(new Event('focus'))")
                        expect(page.get_by_role('radio')).to_have_count(3)
                        page.locator('.pickup-window-choice').first.click()
                        editor.get_by_role('button',name='Withdraw').first.click()
                        expect(editor.get_by_role('status')).to_contain_text('Window withdrawn')
                        page.get_by_role('button',name='Refresh pickup windows').click()
                        expect(page.get_by_role('radio')).to_have_count(2)
                        expect(page.get_by_role('button',name='Next ›',exact=True)).to_be_disabled()
                        expect(page.get_by_role('alert')).to_contain_text('The selected window is no longer available.')
                        editor.get_by_label('Window start (Houston)').fill('2099-06-02T11:00')
                        editor.get_by_label('Window end (Houston)').fill('2099-06-02T11:30')
                        editor.get_by_role('button',name='Publish pickup window').click()
                        expect(editor.get_by_role('status')).to_contain_text('Window published')
                        page.get_by_role('button',name='Refresh pickup windows').click()
                        expect(page.get_by_role('radio')).to_have_count(3)
                    finally:
                        manager.close()
                if width<=1006:
                    page.locator('.pickup-window-choice').first.click()
                    expect(page.get_by_role('radio').first).to_be_checked()
                    capture(page,width,height,'pickup-window',frame=True)
                page.get_by_role('button',name='Next ›',exact=True).click()
                expect(page.get_by_role('heading',name='Guest checkout')).to_be_focused()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                capture(page,width,height,'checkout')
                page.get_by_role('button',name='← Back to review').click()
                expect(page.get_by_role('heading',name='Review your order')).to_be_focused()
                checkout.click()
                page.get_by_role('button',name='Next ›',exact=True).click()
                expect(page.get_by_role('heading',name='Guest checkout')).to_be_focused()
                page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('alert')).to_contain_text('Enter your email');capture(page,width,height,'checkout-validation');page.get_by_label('Mobile number').fill('7135550123');page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('alert')).to_contain_text('Agree to receive');
                if width>500: page.get_by_label('Mobile number').fill('');page.get_by_label('Email address').fill('qa@example.com')
                else: page.get_by_role('checkbox').check()
                page.get_by_role('button',name='Continue to demo payment').click();expect(page.get_by_role('heading',name='Awaiting payment')).to_be_visible();page.get_by_role('button',name='Simulate successful payment').click();expect(page.get_by_role('heading',name='Payment confirmed')).to_be_visible();tracking=page.url
                page.goto('http://localhost:3137/admin')
                page.get_by_label('Staff access token').fill('local-demo-admin')
                page.get_by_role('button',name='Load orders').click()
                card=page.locator('.admin-order').first
                if width<=1006:
                    expect(card.get_by_text('Requested window:',exact=False)).to_contain_text('11:00 AM')
                    expect(card.get_by_label('Pickup time (Houston)')).to_have_value('2099-06-02T11:00')
                card.get_by_label('Pickup time (Houston)').fill('2099-06-02T12:30')
                card.get_by_role('button',name='Save and notify customer').click()
                expect(card.locator('time')).to_have_attribute('datetime','2099-06-02T17:30:00.000Z')
                card.get_by_role('button',name='Mark In the kitchen').click()
                card.get_by_role('button',name='Mark Ready for pickup').click()
                page.goto(tracking)
                expect(page.get_by_role('heading',name='Ready for pickup')).to_be_visible()
                expect(page.locator('time')).to_have_attribute('datetime','2099-06-02T17:30:00.000Z')
                expect(page.get_by_text('Requested pickup window',exact=False)).to_have_count(0)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                assert not errors,errors
                page.close()
                print(f'PASS {width}x{height}: storefront, checkout, payment, staff pickup time and private tracking')
            browser.close()
    finally: server.terminate();server.wait(timeout=10)
