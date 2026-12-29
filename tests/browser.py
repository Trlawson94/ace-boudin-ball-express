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

def start_demo(db_path):
    env={**os.environ,'PORT':'3137','PUBLIC_URL':'http://localhost:3137','DEMO_MODE':'true','DB_PATH':db_path,'ADMIN_TOKEN':'local-demo-admin','TAX_BPS':'0'}
    process=subprocess.Popen(['node','server/index.js'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            with urllib.request.urlopen('http://localhost:3137/api/ready',timeout=1):
                return process
        except OSError:
            if process.poll() is not None:
                break
            time.sleep(.1)
    process.terminate()
    process.wait(timeout=10)
    raise RuntimeError('The SQLite browser demo did not start')

with tempfile.TemporaryDirectory() as tmp:
    server=start_demo(tmp+'/orders.sqlite')
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
            for width,height in [(1440,900),(1006,694),(390,844),(320,740)]:
                if width!=1440:
                    # Keep published windows but give each viewport its own request-rate budget.
                    server.terminate()
                    server.wait(timeout=10)
                    server=start_demo(tmp+'/orders.sqlite')
                page=browser.new_page(viewport={'width':width,'height':height},reduced_motion='reduce'); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto('http://localhost:3137/')
                expect(page.get_by_role('heading',name='Full Menu')).to_be_visible()
                product=page.get_by_role('button',name='Select The ACE Classic')
                expect(product).to_be_visible()
                page.wait_for_function("""() => {
                  const images = [...document.querySelectorAll('.figma-grid img')];
                  return images.length === 4 && images.every(image => image.complete && image.naturalWidth > 0);
                }""")
                assert page.evaluate("""async () => {
                  await document.fonts.load('400 42px Inter');
                  await document.fonts.load('700 12px "IBM Plex Mono"');
                  return [...document.fonts].some(font => font.family === 'Inter' && font.status === 'loaded') &&
                         [...document.fonts].some(font => font.family.replaceAll('"', '') === 'IBM Plex Mono' && font.status === 'loaded');
                }""")
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                frame=page.locator('.figma-menu')
                assert frame.evaluate("""frame => {
                  const {left, width} = frame.getBoundingClientRect();
                  const split = innerWidth <= 760 ? .94 : .85;
                  return Math.abs(width - innerWidth * split) < 2 &&
                         Math.abs(left - (innerWidth - width) / 2) < 2 &&
                         getComputedStyle(frame).backgroundColor === 'rgb(0, 0, 0)' &&
                         getComputedStyle(document.querySelector('.customer-flow')).backgroundColor === 'rgb(0, 0, 0)';
                }""")
                if width==1006:
                    page.get_by_role('button',name='Browse menu options').click()
                    expect(page.get_by_role('heading',name='Choose your selector')).to_be_focused()
                    expect(page.get_by_role('button',name='Daily Specials — not available')).to_be_disabled()
                    page.wait_for_function("""() => {
                      const icons = [...document.querySelectorAll('.figma-selector-card img')];
                      return icons.length === 2 && icons.every(icon => icon.complete && icon.naturalWidth > 0);
                    }""")
                    capture(page,width,height,'menu-selector',frame=True)
                    page.get_by_role('button',name='Next ›').click()
                    expect(page.get_by_role('heading',name='Full Menu')).to_be_focused()
                    page.get_by_role('heading',name='Full Menu').blur()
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
                platter=page.get_by_role('button',name='Preview High Roller Platter')
                expect(platter).to_be_enabled()
                capture(page,width,height,'combos-frame',frame=True)
                platter.click()
                expect(page.get_by_role('heading',name='High Roller Platter (Combos & Platters)')).to_be_focused()
                expect(page.get_by_role('button',name='Add to Cart',exact=True)).to_be_disabled()
                capture(page,width,height,'platter-detail',frame=True)
                page.get_by_role('button',name='By The BALL',exact=True).click()
                capture(page,width,height,'by-the-ball',frame=True)
                page.get_by_role('button',name='Preview By The Ball (1 ct.)',exact=True).click()
                capture(page,width,height,'ball-detail',frame=True)
                page.get_by_role('button',name='Scarlet-Fire',exact=True).click()
                expect(page.get_by_role('button',name='Scarlet-Fire',exact=True)).to_have_attribute('aria-pressed','true')
                expect(page.get_by_role('button',name='Add to Cart',exact=True)).to_be_disabled()
                expect(page.get_by_role('button',name='Cart (0)',exact=True)).to_be_visible()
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
                assert abs(page.locator('.checkout').bounding_box()['width']-page.locator('footer .wrap').bounding_box()['width'])<2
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
            server.terminate()
            server.wait(timeout=10)
            server=start_demo(tmp+'/availability.sqlite')
            page=browser.new_page(viewport={'width':390,'height':844},reduced_motion='reduce')
            url='http://localhost:3137'
            staff={'Authorization':'Bearer local-demo-admin'}
            settings=page.request.get(url+'/api/admin/settings',headers=staff).json()['settings']

            def set_disabled(ids):
                response=page.request.post(url+'/api/admin/settings',headers=staff,data={**settings,'disabledItems':ids})
                assert response.ok

            def add_product(name):
                page.get_by_role('button',name='Select '+name,exact=True).click()
                page.get_by_role('button',name='Add to Cart',exact=True).click()

            try:
                page.goto(url+'/')
                add_product('The ACE Classic')
                add_product('Bayou Bites')
                page.get_by_role('button',name='Cart (2)',exact=True).click()
                review=page.get_by_role('button',name='Review order',exact=True)
                set_disabled(['aceclassic'])
                review.click()
                basket=page.locator('#basket')
                expect(basket.get_by_role('heading')).to_be_focused()
                expect(basket.get_by_text('Currently unavailable.')).to_be_visible()
                expect(review).to_be_disabled()
                expect(basket.get_by_role('button',name='Add one The ACE Classic')).to_be_disabled()
                basket.get_by_role('button',name='Remove The ACE Classic',exact=True).click()
                expect(review).to_be_enabled()
                review.click()
                page.get_by_role('button',name='Continue to checkout').click()
                page.get_by_role('button',name='Next ›',exact=True).click()
                page.get_by_label('Email address').fill('qa@example.invalid')
                set_disabled(['aceclassic','bayoubites'])
                page.get_by_role('button',name='Continue to demo payment').click()
                expect(basket.get_by_role('heading')).to_be_focused()
                expect(basket.get_by_text('Currently unavailable.')).to_be_visible()
                expect(review).to_be_disabled()
                assert page.evaluate("sessionStorage.getItem('ace-checkout-attempt')") is None
                basket.get_by_role('button',name='Remove Bayou Bites',exact=True).click()
                expect(basket.get_by_text('Your bag is empty.')).to_be_visible()
                print('PASS unavailable items remain removable after both quote and checkout rejection')
            finally:
                set_disabled(settings['disabledItems'])
                page.close()

            for motion in ['no-preference','reduce']:
                page=browser.new_page(viewport={'width':390,'height':844},reduced_motion=motion)
                page.goto(url+'/')
                rail=page.locator('.figma-grid')
                tile=page.get_by_role('button',name='Select The ACE Classic')
                expect(tile).to_be_visible()
                assert rail.evaluate('(rail) => rail.scrollWidth > rail.clientWidth')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                assert rail.evaluate('(rail) => getComputedStyle(rail).overflowY')=='hidden'
                rail.evaluate('''rail => {
                  rail.style.scrollSnapType = 'none';
                  rail.scrollLeft = rail.firstElementChild.offsetWidth / 2;
                }''')
                if motion=='no-preference' and page.evaluate("CSS.supports('animation-timeline: view(inline)')"):
                    expect(tile).to_have_css('animation-name','ace-card-rise, ace-card-fall')
                    page.wait_for_function('''() => {
                      const tile = document.querySelector('.figma-tile');
                      const styles = getComputedStyle(tile);
                      return styles.translate !== 'none' && Number(styles.opacity) < 1;
                    }''')
                    if SCREENSHOT_DIR:
                        rail.screenshot(path=str(SCREENSHOT_DIR/'390x844-menu-rail-scrolled.png'))
                else:
                    expect(tile).to_have_css('animation-name','none')
                tile.focus()
                expect(tile).to_have_css('translate','none')
                print(f'PASS clipped menu rail and keyboard focus with {motion} motion preference')
                moving=motion=='no-preference'
                expect(page.locator('main')).to_have_css('animation-name','ace-screen-in' if moving else 'none')
                expect(rail).to_have_css('animation-name','ace-content-in' if moving else 'none')
                page.keyboard.press('Enter')
                dialog=page.get_by_role('dialog')
                expect(dialog).to_have_css('animation-name','ace-dialog-in' if moving else 'none')
                page.keyboard.press('Escape')
                expect(dialog).to_have_count(0)
                expect(tile).to_be_focused()
                page.keyboard.press('Enter')
                page.get_by_role('button',name='Add to Cart',exact=True).click()
                cart=page.get_by_role('button',name='Cart (1)',exact=True)
                expect(cart.locator('.figma-cart-count')).to_have_css('animation-name','ace-count-in' if moving else 'none')
                cart.click()
                basket=page.locator('#basket')
                expect(basket).to_have_css('animation-name','ace-content-in' if moving else 'none')
                expect(basket.get_by_role('heading')).to_be_focused()
                print(f'PASS screen, dialog, badge and cart micro-transitions with {motion} motion preference')
                page.close()

            for width,height,motion in [(1006,694,'no-preference'),(390,844,'reduce')]:
                page=browser.new_page(viewport={'width':width,'height':height},reduced_motion=motion)
                page.goto(url+'/')
                page.get_by_role('button',name='Browse by food',exact=True).click()
                expect(page.get_by_role('heading',name='Choose food')).to_be_focused()
                carousel=page.get_by_role('radiogroup',name='Food categories')
                wings=carousel.get_by_role('radio',name="Queen's Speciality Wings")
                boudin=carousel.get_by_role('radio',name='Boudin Balls')
                fries=carousel.get_by_role('radio',name='Cajun Fries')
                expect(wings).to_have_attribute('aria-checked','true')
                if page.evaluate("CSS.supports('animation-timeline', 'view(inline)')"):
                    expect(wings.locator('img')).to_have_css(
                        'animation-name','ace-carousel-pan' if motion == 'no-preference' else 'none')
                page.wait_for_function("""() => {
                  const art = [...document.querySelectorAll('.figma-food-card img')];
                  return art.length === 4 && art.every(image => image.complete && image.naturalWidth > 0);
                }""")
                assert carousel.evaluate('(rail) => rail.scrollWidth > rail.clientWidth')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                capture(page,width,height,'choose-food',frame=True)
                wings.focus()
                page.keyboard.press('ArrowLeft')
                expect(boudin).to_be_focused()
                expect(boudin).to_have_attribute('aria-checked','true')
                page.get_by_role('button',name='Next food category').click()
                expect(wings).to_have_attribute('aria-checked','true')
                carousel.evaluate('rail => rail.scrollTo({left: rail.scrollWidth})')
                expect(fries).to_have_attribute('aria-checked','true')
                page.get_by_role('button',name='Next ›',exact=True).click()
                expect(page.get_by_role('button',name='Sides',exact=True)).to_have_attribute('aria-pressed','true')
                page.get_by_role('button',name='Browse by food',exact=True).click()
                page.get_by_role('button',name='Previous food category').click()
                page.get_by_role('button',name='Next ›',exact=True).click()
                expect(page.get_by_role('button',name='Signature Balls',exact=True)).to_have_attribute('aria-pressed','true')
                page.get_by_role('button',name='Select The ACE Classic').click()
                page.get_by_role('button',name='Add to Cart',exact=True).click()
                expect(page.get_by_role('button',name='Cart (1)',exact=True)).to_be_visible()
                print(f'PASS {width}x{height}: choose food artwork, keyboard, scroll, and menu routing')
                page.close()

            # Use a separate demo process for the independent location scenario.
            server.terminate()
            server.wait(timeout=10)
            server=start_demo(tmp+'/location.sqlite')
            page=browser.new_page(viewport={'width':1006,'height':694},reduced_motion='reduce')
            page.route('https://www.openstreetmap.org/export/embed.html*',
                       lambda route:route.fulfill(content_type='text/html',body='<p>Map fixture</p>'))
            try:
                page.goto(url+'/')
                page.get_by_role('button',name='Location',exact=True).click()
                expect(page.get_by_text('The pickup address has not been configured.')).to_be_visible()
                expect(page.locator('iframe')).to_have_count(0)
                page.goto(url+'/admin')
                page.get_by_label('Staff access token').fill('local-demo-admin')
                page.get_by_role('button',name='Load orders').click()
                page.get_by_role('button',name='Operating settings').click()
                page.get_by_label('Pickup address',exact=True).fill('Fixture pickup entrance')
                page.get_by_label('Hours (approved text)',exact=True).fill('Fixture hours')
                page.get_by_label('Latitude',exact=True).fill('0')
                page.get_by_label('Longitude',exact=True).fill('-95')
                page.get_by_role('button',name='Save settings').click()
                expect(page.get_by_role('status').filter(has_text='Operating settings saved.')).to_be_visible()
                page.goto(url+'/')
                page.get_by_role('button',name='Location',exact=True).click()
                expect(page.get_by_role('heading',name='Location')).to_be_focused()
                expect(page.get_by_text('Fixture pickup entrance',exact=True)).to_be_visible()
                expect(page.get_by_text('Fixture hours',exact=True)).to_be_visible()
                expect(page.get_by_role('link',name='Get directions')).to_have_attribute(
                    'href','https://www.google.com/maps/dir/?api=1&destination=0%2C-95')
                frame=page.locator('iframe[title="Map showing the pickup entrance"]')
                assert 'marker=0%2C-95' in frame.get_attribute('src')
                expect(page.frame_locator('iframe').get_by_text('Map fixture')).to_be_visible()
                page.get_by_role('button',name='Back to menu').click()
                expect(page.get_by_role('heading',name='Full Menu')).to_be_focused()
                print('PASS unconfigured location, manager pin, embedded map, and directions')
            finally:
                response=page.request.post(url+'/api/admin/settings',headers=staff,data=settings)
                assert response.ok
                page.close()
            browser.close()
    finally: server.terminate();server.wait(timeout=10)
