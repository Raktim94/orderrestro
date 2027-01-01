// Run against a running web app whose server is ALREADY set up (a restaurant exists):
//   STAFF_URL=http://localhost:3055 CHROME=/usr/bin/google-chrome NODE_PATH=... node e2e/signup-closed.mjs
// Checks the closed-registration UI, the fail-closed behaviour when the backend
// is unreachable, and the noindex headers/meta on representative pages.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const base = process.env.STAFF_URL ?? 'http://localhost:3055';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });

try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(`${base}/signup`);
    await page.getByRole('heading', { name: 'Registration is closed' }).waitFor();
    const text = await page.locator('main').innerText();
    assert.match(text, /already been set up/);
    assert.equal(await page.locator('form').count(), 0, 'no registration form');
    assert.equal(await page.locator('input:not([type=hidden])').count(), 0, 'no inputs');
    await page.getByRole('link', { name: 'Sign in' }).click();
    await page.waitForURL('**/login');
    assert.equal(await page.getByRole('link', { name: /create account/i }).count(), 0, 'no create-account link on login');
    await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/login-${width}.png` : undefined });
    await page.close();
  }

  // Backend unreachable: the status call fails, and the form must NOT appear.
  const page = await browser.newPage();
  await page.route('**/api/v1/auth/setup-status', (route) => route.abort());
  await page.goto(`${base}/signup`);
  await page.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 15000 });
  assert.equal(await page.locator('form').count(), 0, 'no form when status is unavailable');
  await page.close();

  // noindex: header and meta on instance pages; robots.txt does not disallow.
  for (const path of ['/', '/login', '/signup', '/order/x', '/kiosk/x', '/track/x', '/bill/x', '/missing-page', '/manifest.json']) {
    const res = await fetch(base + path);
    assert.match(res.headers.get('x-robots-tag') ?? '', /noindex/, `${path} noindex header`);
  }
  const html = await (await fetch(`${base}/login`)).text();
  assert.match(html, /<meta name="robots" content="noindex/);
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.doesNotMatch(robots, /Disallow:\s*\//);
  assert.doesNotMatch(robots, /Sitemap:/i);
  console.log('signup-closed: OK');
} finally {
  await browser.close();
}
