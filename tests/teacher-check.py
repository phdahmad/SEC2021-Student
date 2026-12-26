"""Browser check of the teacher sign-in on a FAKE-data build (tests/demo.mjs).

Usage: python tests/teacher-check.py <data> <dist> <shots-dir>
"""
import csv, functools, http.server, os, sys, threading
from playwright.sync_api import sync_playwright

data, dist, shots = sys.argv[1:4]
os.makedirs(shots, exist_ok=True)
read = lambda f: list(csv.DictReader(open(os.path.join(data, f), encoding='utf-8-sig')))
T, S = read('teacher.csv')[0], read('tokens.csv')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=dist))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
results = []
def ok(c, label):
    results.append(bool(c)); print(('PASS ' if c else 'FAIL ') + label)
def login(pg, i, c):
    pg.fill('#sid', i); pg.fill('#code', ''); pg.type('#code', c); pg.click('#loginBtn')
    pg.wait_for_selector('#loginBtn:not([disabled])', state='attached', timeout=30000)
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth === innerWidth')
MID = {'ar': 'الاختبار النصفي', 'en': 'Midterm exam'}

with sync_playwright() as p:
    br = p.chromium.launch()
    for lang in ('ar', 'en'):
        for scheme in ('light', 'dark'):
            for w in (360, 1280):
                tag = f'{lang}-{scheme}-{w}'
                # no bypass_csp: the page runs under its real CSP
                ctx = br.new_context(viewport={'width': w, 'height': 860}, color_scheme=scheme, device_scale_factor=2 if w < 500 else 1)
                ctx.add_init_script(f"try{{localStorage.setItem('sec2021_portal_lang','{lang}')}}catch(e){{}}")
                pg = ctx.new_page(); errs = []
                pg.on('console', lambda m: m.type == 'error' and errs.append(m.text)); pg.on('pageerror', lambda e: errs.append(str(e)))
                pg.goto(URL); login(pg, T['id'], T['token'].lower())
                ok(pg.is_visible('#teacherView') and pg.locator('button.st-row').count() == len(S), f'{tag}: teacher sees all {len(S)} students')
                body = pg.inner_text('#teacherView')
                ok(all(s['name'] in body and s['id'] in body for s in S), f'{tag}: every name and ID is listed')
                ok(fits(pg) and pg.is_hidden('#teacherBar'), f'{tag}: list fits the width')
                pg.screenshot(path=f'{shots}/{tag}-list.png', full_page=True)
                pg.locator('button.st-row').nth(1).click(); pg.wait_for_selector('#homeView:not([hidden])')
                home = pg.inner_text('#homeView')
                ok(S[1]['name'] in home and S[0]['name'] not in home, f'{tag}: opens the chosen student only')
                ok(S[1]['name'] in pg.inner_text('#teacherBar') and fits(pg), f'{tag}: bar names the student, fits')
                pg.click(f'.item-btn:has-text("{MID[lang]}")'); pg.wait_for_selector('.page-thumb img')
                ok(pg.locator('section.adj').count() == 1 and fits(pg), f'{tag}: midterm page with feedback and scans')
                ok(pg.evaluate("async()=>{const i=document.querySelector('.page-thumb img');await i.decode();return i.naturalWidth>0}"), f'{tag}: scan image loads')
                pg.screenshot(path=f'{shots}/{tag}-item.png', full_page=True)
                if w == 1280 and scheme == 'light':
                    pg.locator('.st-step').nth(1).click(); pg.wait_for_function('n => document.querySelector("#homeView").innerText.includes(n)', arg=S[2]['name'])
                    ok(pg.is_visible('#homeView') and S[1]['name'] not in pg.inner_text('#homeView'), f'{tag}: next student')
                    pg.locator('.st-step').nth(0).click(); pg.wait_for_function('n => document.querySelector("#homeView").innerText.includes(n)', arg=S[1]['name'])
                    pg.click('.st-all'); ok(pg.is_visible('#teacherView'), f'{tag}: back to all students')
                    pg.go_back(); pg.wait_for_selector('#homeView:not([hidden])')
                    ok(S[1]['name'] in pg.inner_text('#homeView'), f'{tag}: browser Back returns to the student')
                    pg.click('#langBtn'); ok(pg.is_visible('#teacherBar') and S[1]['name'] in pg.inner_text('#teacherBar'), f'{tag}: language switch keeps the student')
                    pg.click('#langBtn')
                pg.click('#signOutBtn')
                ok(pg.is_visible('#loginView') and pg.evaluate("document.querySelector('#teacherView').childElementCount + document.querySelector('#homeView').childElementCount + document.querySelector('#teacherBar').childElementCount") == 0, f'{tag}: sign-out clears everything')
                pg.go_back() if pg.evaluate('history.length > 2') else None
                pg.wait_for_timeout(200)
                if pg.url.startswith('http'): ok(pg.is_visible('#loginView'), f'{tag}: Back after sign-out shows nothing')
                ok(not errs, f'{tag}: no console errors {errs[:2]}')
                if tag == 'ar-light-360':
                    pg.goto(URL); login(pg, T['id'], T['token'][:-1] + ('2' if T['token'][-1] != '2' else '3')); ok(pg.is_visible('#loginError'), 'wrong teacher code refused')
                    login(pg, T['id'], S[0]['token']); ok(pg.is_visible('#loginError'), 'a student code with the teacher ID is refused')
                    login(pg, S[0]['id'], S[0]['token'])
                    ok(pg.is_visible('#homeView') and pg.is_hidden('#teacherBar') and pg.is_hidden('#teacherView') and S[1]['name'] not in pg.content(), 'a student still sees only their own page')
                ctx.close()
    br.close()
print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
