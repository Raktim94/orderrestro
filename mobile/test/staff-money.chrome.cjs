// The real phone POS screens (headless Chrome), with invented data: staff lock, erase, discounts, KOT reprint, layout.
// Run:  CHROME=/usr/bin/google-chrome node mobile/test/staff-money.chrome.cjs   (needs playwright-core)
const { chromium } = require('playwright-core');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '../www');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png' };

const srv = http.createServer((q, r) => {
  fs.readFile(path.join(root, q.url.split('?')[0]), (e, d) => {
    if (e) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', types[path.extname(q.url.split('?')[0])] || 'application/octet-stream');
    r.end(d);
  });
});

async function open(browser, { staff = false, dark = false, cap = 100 } = {}) {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, colorScheme: dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`http://localhost:${srv.address().port}/pos/index.html`);
  await page.evaluate(async ({ staff, cap }) => {
    const L = await import('./lib/local.js');
    const { kv } = await import('./lib/store.js');
    const snap = await L.createLocalAccount({ name: 'Owner', restaurant: 'Test Cafe', password: 'secret1', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata' });
    snap.restaurant.maxManualDiscountPercent = cap;
    await L.upsertDish(snap, { name: 'Paneer Tikka', price: 250, taxRate: 0 });
    await kv.set('setupDismissed', true);
    if (staff) {
      const { hashPin } = await import('./lib/staff.js');
      await kv.set('staff', [
        { id: 'm', name: 'Meera', manager: true, pin: await hashPin('4826') },
        { id: 'c', name: 'Ravi', manager: false, pin: await hashPin('7391') },
      ]);
    }
  }, { staff, cap });
  await page.reload();
  const unlock = async () => {
    if (staff) await page.click('#owner');
    await page.fill('#p', 'secret1');
    await page.click('#go');
    await page.waitForSelector('nav.nav');
  };
  const add = async (n) => {
    for (let i = 0; i < n; i++) await page.locator('#view button', { hasText: 'Paneer Tikka' }).click();
    await page.click('#cartbtn');
  };
  const count = (store) => page.evaluate(async (s) => (await (await import('./lib/store.js'))[s].all()).length, store);
  return { page, unlock, add, count, close: () => context.close() };
}

const total = (page) => page.locator('#sheet .tot.big').first().innerText().then((t) => t.replace(/[^\d.]/g, ''));

const kots = (page) => page.evaluate(async () => (await (await import('./lib/store.js')).kots.all()).sort((a, b) => a.number - b.number));
const rows = (page, name) => page.evaluate(async (n) => (await (await import('./lib/store.js'))[n].all()), name);

const tests = {
  async 'an emptied order is kept as a removed record'(browser) {
    const t = await open(browser);
    await t.unlock();
    await t.add(2);
    await t.page.waitForTimeout(400);
    for (let i = 0; i < 2; i++) { await t.page.locator('#sheet [data-dec]').click(); await t.page.waitForTimeout(400); }
    const [o] = await rows(t.page, 'orders');
    assert.deepEqual([o?.status, o?.items[0].qty], ['VOID', 2]);
    await t.close();
  },
  async 'a dish added after the KOT reaches the kitchen when the bill is paid'(browser) {
    const t = await open(browser);
    await t.unlock();
    await t.add(1);
    await t.page.click('#kot');
    await t.page.locator('#sheet [data-inc]').click();
    await t.page.click('#charge');
    await t.page.click('#done');
    await t.page.waitForSelector('#newsale');
    assert.deepEqual((await kots(t.page)).map((k) => k.add[0].qty), [1, 1]);
    await t.close();
  },
  async 'cancelling after a KOT makes a cancel ticket'(browser) {
    const t = await open(browser);
    await t.unlock();
    await t.add(1);
    await t.page.click('#kot');
    await t.page.click('#void');
    await t.page.click('#yes');
    await t.page.waitForTimeout(600);
    assert.deepEqual((await kots(t.page)).map((k) => k.cancel.length), [0, 1]);
    await t.close();
  },
  async 'a cashier needs a manager to record an expense'(browser) {
    const t = await open(browser, { staff: true });
    await t.page.fill('#pin', '7391');
    await t.page.click('#pl button[type=submit]');
    await t.page.click('[data-tab=sales]');
    await t.page.click('#books');
    await t.page.locator('#sheet button', { hasText: /expense/i }).first().click();
    await t.page.fill('#ea', '900');
    await t.page.fill('#en', 'gas');
    await t.page.click('#add');
    await t.page.waitForSelector('.pinlayer', { timeout: 3000 });
    assert.equal(await t.count('expenses'), 0);
    await t.page.fill('#pin-in', '4826');
    await t.page.click('.pinlayer button[type=submit]');
    await t.page.waitForTimeout(500);
    assert.equal(await t.count('expenses'), 1);
    await t.close();
  },
  async 'closing the day again keeps the first count'(browser) {
    const t = await open(browser);
    await t.unlock();
    for (const counted of ['40', '100']) {
      await t.page.click('[data-tab=sales]');
      await t.page.click('#books');
      await t.page.locator('#sheet button', { hasText: /close/i }).first().click();
      await t.page.fill('#cc', counted);
      await t.page.click('#close');
      await t.page.waitForTimeout(600);
      await t.page.locator('#sheet [data-close]').click();
    }
    const [day] = await rows(t.page, 'shifts');
    assert.deepEqual([day.countedCash, day.history?.map((h) => h.countedCash)], [100, [40]]);
    await t.close();
  },
  async 'signing in to a server from the lock screen needs a manager'(browser) {
    const t = await open(browser, { staff: true });
    await t.page.click('#owner');
    await t.page.click('#srv');
    await t.page.waitForSelector('.pinlayer', { timeout: 3000 });
    await t.close();
  },
  async 'switching user after an owner unlock asks for a PIN'(browser) {
    const t = await open(browser, { staff: true });
    await t.unlock();
    await t.page.click('#who');
    await t.page.waitForSelector('#pl, #uf', { timeout: 3000 });
    await t.close();
  },
  async 'erasing from the lock screen needs a manager'(browser) {
    const t = await open(browser, { staff: true });
    t.page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'ERASE' : undefined));
    await t.page.click('#owner');
    await t.page.click('#forgot');
    await t.page.waitForSelector('.pinlayer', { timeout: 3000 });
    await t.page.fill('#pin-in', '7391');
    await t.page.click('.pinlayer button[type=submit]');
    await t.page.waitForSelector('#pin-err:not([hidden])');
    assert.equal(await t.page.evaluate(async () => !!(await (await import('./lib/store.js')).kv.get('localAccount'))), true);
    await t.page.fill('#pin-in', '4826');
    await t.page.click('.pinlayer button[type=submit]');
    await t.page.waitForSelector('#sf');
    await t.close();
  },
  async 'removing dishes shrinks a flat discount, on screen and on the sale'(browser) {
    const t = await open(browser, { cap: 10 });
    await t.unlock();
    await t.add(4);
    await t.page.fill('#df', '100');
    await t.page.locator('#df').dispatchEvent('change');
    for (let i = 0; i < 3; i++) await t.page.locator('#sheet [data-dec]').click();
    assert.equal(await total(t.page), '225.00');
    assert.equal(await t.page.inputValue('#df'), '25');
    await t.page.click('#charge');
    await t.page.click('#done');
    await t.page.waitForSelector('#newsale');
    const sale = await t.page.evaluate(async () => (await (await import('./lib/store.js')).sales.all())[0]);
    assert.deepEqual([sale.discountFlat, sale.bill.total], [25, 225]);
    await t.close();
  },
  async 'a ticket that never printed is not marked REPRINT'(browser) {
    const t = await open(browser);
    await t.unlock();
    await t.page.evaluate(() => {
      localStorage.setItem('orderrestro.btPrinter', JSON.stringify({ address: 'x', name: 'x' }));
      window.__sent = [];
      let fail = true;
      window.Capacitor = { Plugins: { NativePrinter: { btPrint: async (a) => { if (fail) { fail = false; throw new Error('off'); } window.__sent.push(atob(a.data)); } } } };
    });
    await t.add(1);
    await t.page.click('#kot');
    await t.page.click('#kotre');
    await t.page.waitForFunction(() => window.__sent.length === 1);
    assert.doesNotMatch(await t.page.evaluate(() => window.__sent[0]), /REPRINT/i);
    await t.page.click('#kotre');
    await t.page.waitForFunction(() => window.__sent.length === 2);
    assert.match(await t.page.evaluate(() => window.__sent[1]), /REPRINT/i);
    await t.close();
  },
  async 'large text does not cover the dish name in the cart'(browser) {
    const t = await open(browser);
    await t.unlock();
    await t.page.addStyleTag({ content: 'html{font-size:26px}' });
    await t.add(1);
    const covered = await t.page.evaluate(() => {
      const q = document.querySelector('#sheet .qty');
      const range = document.createRange();
      range.selectNodeContents(q.closest('.row').querySelector('.grow b'));
      const b = q.getBoundingClientRect();
      return [...range.getClientRects()].some((a) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1);
    });
    assert.equal(covered, false);
    await t.close();
  },
  async 'dark mode text is readable and cart targets are 48px'(browser) {
    const t = await open(browser, { dark: true });
    await t.unlock();
    await t.add(1);
    const r = await t.page.evaluate(() => {
      const lum = (c) => c.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) return c; } return 'rgb(20,17,16)'; };
      const ratio = (s) => { const e = document.querySelector(s); const [a, b] = [lum(getComputedStyle(e).color), lum(bg(e))].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
      const height = (s) => document.querySelector(s).getBoundingClientRect().height;
      return { ratios: ['.notebtn', '#void', 'nav.nav [aria-current]'].map(ratio), heights: ['.notebtn', '#sheet .x', '.chip'].map(height) };
    });
    assert.ok(r.ratios.every((x) => x >= 4.5), JSON.stringify(r));
    assert.ok(r.heights.every((x) => x >= 48), JSON.stringify(r));
    await t.close();
  },
};

srv.listen(0, async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(browser); console.log('ok  ', name); }
    catch (e) { failed++; console.log('FAIL', name, '-', e.message.split('\n')[0]); }
  }
  await browser.close();
  srv.close();
  process.exit(failed ? 1 : 0);
});
