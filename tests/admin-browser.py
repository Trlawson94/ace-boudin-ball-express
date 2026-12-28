"""Run the catalog editor smoke test using Python Playwright and CHROMIUM_PATH."""
import os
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
            for width in [1280, 360]:
                page = browser.new_page(viewport={'width': width, 'height': 900})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(URL + '/admin')
                page.get_by_label('Staff access token').fill('local-demo-admin')
                page.get_by_role('button', name='Load orders').click()
                nav = page.get_by_role('navigation', name='Admin sections')
                nav.get_by_role('button', name='Food & prices').click()
                expect(nav.get_by_role('button', name='Food & prices')).to_have_attribute('aria-current', 'page')
                expect(page.get_by_role('heading', name='Food & prices')).to_be_focused()
                page.get_by_role('button', name='Add food item').click()
                expect(page.get_by_label('Item name')).to_be_focused()
                name = f'Fixture Bite {width}'
                page.get_by_label('Item name').fill(name)
                page.get_by_label('Menu code (for SMS)').fill('fixturewide' if width == 1280 else 'fixturenarrow')
                page.get_by_label('Category', exact=True).select_option('Sides')
                page.get_by_label('Serving size').fill('1 serving')
                page.get_by_label('Price (USD)').fill('7.25')
                page.get_by_role('button', name='Save item').click()
                expect(page.get_by_role('status').filter(has_text='Menu item saved.')).to_be_visible()
                page.get_by_role('button', name='Edit ' + name).click()
                page.get_by_label('Price (USD)').fill('8.50')
                page.get_by_role('button', name='Save item').click()
                expect(page.get_by_role('listitem').filter(has_text=name)).to_contain_text('$8.50')
                shopper = browser.new_page()
                shopper.goto(URL + '/')
                shopper.get_by_role('button', name='Sides', exact=True).click()
                expect(shopper.get_by_role('button', name='Select ' + name)).to_be_visible()
                page.once('dialog', lambda dialog: dialog.accept())
                page.get_by_role('button', name='Archive ' + name).click()
                expect(page.get_by_role('listitem').filter(has_text=name)).to_contain_text('Archived')
                with shopper.expect_response(lambda response: response.url.endswith('/api/menu') and response.ok):
                    shopper.reload()
                shopper.get_by_role('button', name='Sides', exact=True).click()
                expect(shopper.get_by_text(name, exact=True)).to_have_count(0)
                shopper.close()
                page.get_by_role('button', name='Restore ' + name).click()
                expect(page.get_by_role('button', name='Edit ' + name)).to_be_visible()
                nav.get_by_role('button', name='Audit history').click()
                expect(page.get_by_text('catalog restore · ' + name, exact=False)).to_be_visible()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                assert not errors, errors
                page.close()
                print(f'PASS {width}px admin sidebar, create, reprice, storefront, archive, restore and audit')
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
