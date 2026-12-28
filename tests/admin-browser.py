"""Run the catalog editor smoke test using Python Playwright and CHROMIUM_PATH."""
import base64
import os
import re
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://localhost:3143'

with tempfile.TemporaryDirectory() as tmp:
    env = {'PATH': os.environ['PATH'], 'PORT': '3143', 'PUBLIC_URL': URL,
           'DEMO_MODE': 'true', 'DB_PATH': tmp + '/orders.sqlite'}
    server = subprocess.Popen(['node', 'server/index.js'], cwd=ROOT, env=env)
    try:
        for attempt in range(50):
            try:
                with urllib.request.urlopen(URL + '/api/menu', timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError('The isolated demo server did not start')
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),
                args=['--no-sandbox'])
            for width, motion in [(1280, 'no-preference'), (360, 'reduce')]:
                page = browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion=motion)
                photo = page.evaluate("""() => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 300;
                  canvas.height = 200;
                  const ctx = canvas.getContext('2d');
                  ctx.fillStyle = '#a23b13';
                  ctx.fillRect(0, 0, 300, 200);
                  return canvas.toDataURL('image/png').split(',')[1];
                }""")
                fixture = {'name': 'fixture.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(photo)}
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(URL + '/admin')
                expect(page.get_by_role('link', name='View storefront')).to_be_visible()
                page.get_by_label('Staff access token').fill('local-demo-admin')
                page.get_by_role('button', name='Load orders').click()
                nav = page.get_by_role('navigation', name='Admin sections')
                nav.get_by_role('button', name='Food & prices').click()
                expect(nav.get_by_role('button', name='Food & prices')).to_have_attribute('aria-current', 'page')
                expect(page.get_by_role('heading', name='Food & prices')).to_be_focused()
                expect(page.locator('.kitchen-section-view')).to_have_css(
                    'animation-name', 'ace-workspace-enter' if motion == 'no-preference' else 'none')
                page.get_by_role('button', name='Add food item').click()
                expect(page.get_by_label('Item name')).to_be_focused()
                name = f'Fixture Bite {width}'
                page.get_by_label('Item name').fill(name)
                page.get_by_label('Menu code (for SMS)').fill('fixturewide' if width == 1280 else 'fixturenarrow')
                page.get_by_label('Category', exact=True).select_option('Sides')
                page.get_by_label('Serving size').fill('1 serving')
                page.get_by_label('Price (USD)').fill('7.25')
                page.get_by_label('Product image', exact=True).set_input_files(fixture)
                expect(page.get_by_alt_text('Product image preview')).to_be_visible()
                page.get_by_role('button', name='Save item').click()
                expect(page.get_by_role('status').filter(has_text='Menu item saved.')).to_be_visible()
                page.get_by_role('button', name='Edit ' + name).click()
                page.get_by_label('Price (USD)').fill('8.50')
                page.get_by_role('button', name='Save item').click()
                expect(page.get_by_role('listitem').filter(has_text=name)).to_contain_text('$8.50')
                shopper = browser.new_page()
                shopper.goto(URL + '/')
                shopper.get_by_role('button', name='Sides', exact=True).click()
                product = shopper.get_by_role('button', name='Select ' + name)
                expect(product).to_be_visible()
                image = product.locator('img')
                image_path = image.get_attribute('src')
                assert image_path.startswith('/product-images/')
                response = shopper.request.get(URL + image_path)
                assert response.ok and response.headers['content-type'] == 'image/jpeg'
                assert image.evaluate('image => image.decode().then(() => image.naturalWidth)') == 300
                product.click()
                expect(shopper.get_by_role('dialog').locator('img')).to_have_attribute('src', image_path)
                shopper.keyboard.press('Escape')

                page.once('dialog', lambda dialog: dialog.accept())
                page.get_by_role('button', name='Archive ' + name).click()
                expect(page.get_by_role('listitem').filter(has_text=name)).to_contain_text('Archived')
                with shopper.expect_response(lambda response: response.url.endswith('/api/menu') and response.ok):
                    shopper.reload()
                shopper.get_by_role('button', name='Sides', exact=True).click()
                expect(shopper.get_by_text(name, exact=True)).to_have_count(0)
                page.get_by_role('button', name='Restore ' + name).click()
                rerendered = page.get_by_role('listitem').filter(has_text=name)
                expect(rerendered.locator('img')).to_have_attribute('src', image_path)
                page.get_by_role('button', name='Change photo for ' + name).click()
                field = page.get_by_label('Product image', exact=True)
                expect(field).to_be_focused()
                replacement = page.evaluate("""() => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 160;
                  canvas.height = 120;
                  const ctx = canvas.getContext('2d');
                  ctx.fillStyle = '#3c713b';
                  ctx.fillRect(0, 0, 160, 120);
                  return canvas.toDataURL('image/jpeg').split(',')[1];
                }""")
                field.set_input_files({'name': 'replacement.jpg', 'mimeType': 'image/jpeg',
                                       'buffer': base64.b64decode(replacement)})
                expect(page.get_by_alt_text('Product image preview')).to_have_attribute('src', re.compile('^data:image/jpeg'))
                page.get_by_role('button', name='Save item').click()
                expect(page.get_by_role('status').filter(has_text='Menu item saved.')).to_be_visible()
                replacement_path = rerendered.locator('img').get_attribute('src')
                assert image_path != replacement_path
                assert shopper.request.get(URL + image_path).status == 404
                image_path = replacement_path
                page.get_by_role('button', name='Change photo for ' + name).click()
                page.get_by_role('button', name='Remove image', exact=True).click()
                page.get_by_role('button', name='Undo photo change').click()
                expect(page.get_by_alt_text('Product image preview')).to_have_attribute('src', image_path)
                page.get_by_role('button', name='Remove image', exact=True).click()
                page.get_by_role('button', name='Save item').click()
                expect(rerendered).to_contain_text('Add photo')
                assert shopper.request.get(URL + image_path).status == 404
                shopper.close()
                page.get_by_label('Search catalog').fill(name)
                expect(page.get_by_role('listitem')).to_have_count(1)
                nav.get_by_role('button', name='Audit history').click()
                expect(page.get_by_text('catalog restore · ' + name, exact=False)).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                assert not errors, errors
                page.close()
                print(f'PASS {width}px admin sidebar, upload, storefront image, archive, restore, removal, search and audit')
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
