import { chromium } from 'playwright';
const base = 'http://127.0.0.1:3000';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const results = [];
function check(cond, msg) { results.push({ ok: !!cond, msg }); if (!cond) console.error('FAIL:', msg); else console.log('PASS:', msg); }
async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  return { context, page, errors };
}
// English first visit on the actual preview
{
  const { context, page, errors } = await newPage();
  await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lang-card[data-set-lang="en"]', { timeout: 5000 });
  await page.click('.lang-card[data-set-lang="en"]');
  await page.waitForTimeout(250);
  check(await page.locator('html').getAttribute('lang') === 'en', 'English button selects English immediately');
  check(await page.evaluate(() => localStorage.getItem('fliphub.lang')) === 'en', 'English preference persisted');
  check(await page.locator('#lang-overlay .lang-screen').count() === 0, 'English closes language overlay');
  check(errors.length === 0, 'No runtime error after English selection: ' + errors.join('; '));
  await context.close();
}
// Bahasa first visit on the actual preview
{
  const { context, page, errors } = await newPage();
  await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lang-card[data-set-lang="bm"]', { timeout: 5000 });
  await page.click('.lang-card[data-set-lang="bm"]');
  await page.waitForTimeout(250);
  check(await page.locator('html').getAttribute('lang') === 'ms', 'Bahasa Melayu button selects Malay immediately');
  check(await page.evaluate(() => localStorage.getItem('fliphub.lang')) === 'bm', 'Malay preference persisted');
  check(await page.locator('#lang-overlay .lang-screen').count() === 0, 'Malay closes language overlay');
  check(errors.length === 0, 'No runtime error after Malay selection: ' + errors.join('; '));
  // Switch back through navigation without reload
  await page.click('[data-set-lang="en"]');
  await page.waitForTimeout(150);
  check(await page.locator('html').getAttribute('lang') === 'en', 'Navigation language switch works without reload');
  check(await page.locator('#lang-overlay .lang-screen').count() === 0, 'Language overlay stays closed after switching');
  await context.close();
}
// Storage-disabled fallback
{
  const { context, page, errors } = await newPage();
  await page.addInitScript(() => {
    Storage.prototype.getItem = function () { throw new Error('storage disabled'); };
    Storage.prototype.setItem = function () { throw new Error('storage disabled'); };
  });
  await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.lang-card[data-set-lang="bm"]', { timeout: 5000 });
  await page.click('.lang-card[data-set-lang="bm"]');
  await page.waitForTimeout(200);
  check(await page.locator('html').getAttribute('lang') === 'ms', 'Malay works when LocalStorage is unavailable');
  check(await page.locator('#lang-overlay .lang-screen').count() === 0, 'Storage-disabled selection still closes overlay');
  check(errors.length === 0, 'No runtime error in storage-disabled mode: ' + errors.join('; '));
  await context.close();
}
// Employee Access on actual preview where new Worker routes are not deployed
{
  const { context, page, errors } = await newPage();
  const started = Date.now();
  await page.goto(base + '/login.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#login-retry', { timeout: 7000 });
  const elapsed = Date.now() - started;
  check(elapsed < 6500, `Employee Access stops loading in ${elapsed}ms`);
  check(await page.locator('#login-retry').count() === 1, 'Employee Access shows Retry on unavailable session');
  check(!(await page.locator('body').innerText()).includes('Demo Access'), 'No Demo Access option remains');
  check(!(await page.locator('body').innerText()).includes('FlipHubDemo2026'), 'No demo password is displayed');
  check(await page.locator('#login-root .spinner').count() === 0, 'No infinite authentication spinner remains');
  check(errors.length === 0, 'No login runtime errors: ' + errors.join('; '));
  await page.click('#login-retry');
  await page.waitForSelector('#login-retry', { timeout: 7000 });
  check(await page.locator('#login-root .spinner').count() === 0, 'Retry also terminates cleanly');
  await context.close();
}
// Public catalogue unavailable state is honest
{
  const { context, page, errors } = await newPage();
  await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.setItem('fliphub.lang', 'en'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#public-retry', { timeout: 7000 });
  const text = await page.locator('body').innerText();
  check(text.includes('Connection unavailable') || text.includes('Catalogue unavailable'), 'Public catalogue shows honest unavailable state');
  check(!text.includes("Pure's Hair Tonic"), 'No hardcoded demonstration campaigns are displayed');
  check(errors.length === 0, 'No public catalogue runtime errors: ' + errors.join('; '));
  await context.close();
}
await browser.close();
const failed = results.filter(r => !r.ok);
console.log(`Smoke tests: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
