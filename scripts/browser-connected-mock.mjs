import { chromium } from 'playwright';
import fs from 'fs';
const base = 'http://127.0.0.1:3000';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
let passed = 0, failed = 0;
function check(condition, message) {
  if (condition) { passed += 1; console.log('PASS:', message); }
  else { failed += 1; console.error('FAIL:', message); }
}
const statuses = [
  ['NEW','#64748B'], ['IN PLANNING','#F59E0B'], ['REQUEST','#9333EA'], ['PENDING FORM','#EC4899'],
  ['READY','#2563EB'], ['RUNNING','#16A34A'], ['PAUSE','#D97706'], ['KILL','#DC2626'], ['COMPLETE','#0D9488'],
  ['FUTURE STATUS','#7C3AED'], ['ZERO STATUS','#64748B']
].map(([name,color], index) => ({ id:String(index+1), status:name, color, orderindex:index, type:'custom' }));
function person(id, username, name) { return { id, username, name }; }
function marketer(key, name) { return { key, name, username:key, id:'', method:'fixture' }; }
function task(id, name, status, my, sg, marketerValue, assignees, sku) {
  const statusMeta = statuses.find(s => s.status === status) || statuses[0];
  return {
    id, name, status, status_color:statusMeta.color, status_type:'custom',
    marketer:marketerValue, matched_marketers:marketerValue ? [marketerValue] : [],
    task_assignees:marketerValue ? [person('999', marketerValue.username, marketerValue.name)] : [],
    website_assignees:assignees, my_link:my, sg_link:sg, sku, product_cost:12.5,
    niche:'Fixture Niche', state_status:'Separate State', total_variants:3,
    html_order_form:'Yes', pixel_order_form:'No', date_created:'2026-01-01T00:00:00.000Z',
    date_updated:'2026-02-01T00:00:00.000Z', clickup_url:'https://app.clickup.com/t/' + id,
    assets:{}
  };
}
const helmi = marketer('helmi','Helmi'), qisaidi = marketer('qisaidi','Qi Saidi'), zulalif = marketer('zulalif','Zul Alif'), akhmal = marketer('akhmal','Akhmal');
const allTasks = [
  task('run1','Running Fixture','RUNNING','https://purehairtonic.kedaisini.com','https://sgpureairtonic.kedaisini.com',helmi,[person('1','hasnul','Hasnul')],'SKU-RUN'),
  task('ready1','Ready Fixture','READY','https://ready-fixture.kedaisini.com','https://sg-ready-fixture.kedaisini.com',qisaidi,[person('2','iskandar','Iskandar')],'SKU-READY'),
  task('pause1','Pause Fixture','PAUSE','http://kunyitgummies.kedaisini.com','https://sgkunyitgummies.kedaisini.com',zulalif,[],'SKU-PAUSE'),
  task('kill1','Kill Fixture','KILL','https://keyholderislamic.kedaisini.com','https://sgkeyholderislamic.kedaisini.com',akhmal,[],'SKU-KILL'),
  task('req1','Request Fixture','REQUEST',null,null,helmi,[],null),
  task('new1','New Fixture','NEW',null,null,null,[],null),
  task('plan1','Planning Fixture','IN PLANNING',null,null,qisaidi,[],null),
  task('pending1','Pending Fixture','PENDING FORM',null,null,zulalif,[],'SKU-PENDING'),
  task('complete1','Complete Fixture','COMPLETE','https://acvgummies.kedaisini.com','https://sgacvgummies.kedaisini.com',akhmal,[],'SKU-COMPLETE'),
  task('future1','Future Fixture','FUTURE STATUS',null,null,null,[],null)
];
const assetManifest = JSON.parse(fs.readFileSync('PLNT-FlipHub/ASSET_MANIFEST.json', 'utf8'));
allTasks[0].sg_link = assetManifest.entries.find(entry => entry.websiteUrl.includes('sgpure')).websiteUrl;

const calls = { taskPages:[], mapPut:null, cache:0, maxActive:0, active:0 };
function permittedTasks(role) {
  if (role === 'marketer') return allTasks.filter(t => t.marketer && t.marketer.key === 'helmi');
  if (role === 'website_team') return allTasks.filter(t => !t.website_assignees.length || t.website_assignees.some(a => a.username === 'hasnul'));
  return allTasks;
}
async function mockRoute(route, role) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== base) {
    if (/fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) return route.continue();
    return route.abort();
  }
  if (!url.pathname.startsWith('/api/fh/')) return route.continue();
  const path = url.pathname;
  const json = (data, status=200) => route.fulfill({ status, contentType:'application/json', body:JSON.stringify(data) });
  if (path === '/api/fh/health') return json({ success:true, service:'plnt-fliphub-api', configured:{ clickup:true, access:true, roles:true, assets:true, r2:true, images:false } });
  if (path === '/api/fh/private/session' || path === '/api/fh/me') {
    const user = role === 'admin'
      ? { email:'admin@example.test', name:'Admin Fixture', role:'admin', marketerKey:'helmi', teamMemberKey:'hasnul' }
      : role === 'marketer'
        ? { email:'marketer@example.test', name:'Marketer Fixture', role:'marketer', marketerKey:'helmi', teamMemberKey:'' }
        : { email:'developer@example.test', name:'Developer Fixture', role:'website_team', marketerKey:'', teamMemberKey:'hasnul' };
    return json({ success:true, user });
  }
  if (path === '/api/fh/private/meta') return json({ success:true, statuses, team:[], definitionsSource:'clickup-list' });
  if (path === '/api/fh/private/tasks' || path === '/tasks') {
    calls.active += 1; calls.maxActive = Math.max(calls.maxActive, calls.active);
    const page = Number(url.searchParams.get('page') || '0');
    calls.taskPages.push(page);
    const list = permittedTasks(role);
    const batch = list.slice(page * 5, page * 5 + 5);
    const last = page * 5 + 5 >= list.length;
    calls.active -= 1;
    return json({ success:true, service:'plnt-fliphub-api', mode:'connected', page, last_page:last, next_page:last ? null : page+1, tasks:batch, synced_at:new Date().toISOString(), summary:{} });
  }
  if (path === '/api/fh/public/catalogue') {
    return json({ success:true, publicationApproved:true, partial:false, products:[allTasks[0],allTasks[1],allTasks[2]].map(t => ({ id:t.id, name:t.name, status:t.status, publicApproved:true, markets:{ MY:{url:t.my_link || ''}, SG:{url:t.sg_link || ''} }, assets:{} })), synced_at:new Date().toISOString() });
  }
  if (path === '/api/fh/private/assets') return json({ success:true, assets:[{ taskId:'run1', market:'MY', websiteUrl:allTasks[0].my_link, sourceUrl:'https://cdn.example.test/hero.webp', r2Key:'heroes/run1/my/original-image.webp', format:'webp', size:204800, extractionStatus:'stored', lastUpdated:new Date().toISOString(), thumbnailKind:'original-fallback' }], truncated:false, r2Configured:true, imagesConfigured:false, updatedAt:new Date().toISOString() });
  if (path === '/api/fh/private/marketer-map') {
    if (request.method() === 'PUT') { calls.mapPut = request.postDataJSON(); return json({ success:true, mapping:calls.mapPut.mapping }); }
    return json({ success:true, mapping:{ helmi:'123' }, stats:{ matched:9, unmatched:1, total:10 }, unresolvedAssignees:[{ id:'999', username:'unknown', name:'Unknown Fixture' }], partial:false, failedPages:[], r2Configured:true });
  }
  if (path === '/api/fh/private/verify-https') return json({ success:true, verified:false, url:null, reason:'MOCK_UNAVAILABLE', responseStatus:503, responseMs:12, checkedAt:new Date().toISOString() });
  if (path === '/api/fh/private/hero/candidates') return json({ success:true, candidates:[], pageUrl:'', note:'No static hero in mock HTML' });
  if (path === '/api/fh/private/hero/cache') { calls.cache += 1; return json({ success:false, code:'R2_NOT_CONFIGURED', error:'Mock storage unavailable' }, 501);
  }
  return json({ success:false, code:'NOT_FOUND', error:'Mock route not found' }, 404);
}
async function makePage(role='admin', viewport={ width:1440, height:900 }) {
  const context = await browser.newContext({ viewport, permissions:['clipboard-read','clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => mockRoute(route, role));
  await page.addInitScript(() => { try { localStorage.setItem('fliphub.lang','en'); } catch (e) {} });
  return { context, page, errors };
}
async function goto(page, path, selector, timeout=10000) {
  await page.goto(base + path, { waitUntil:'domcontentloaded' });
  if (selector) await page.waitForSelector(selector, { timeout });
}

// Administrator dashboard and dynamic statuses
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/dashboard.html', '.status-breakdown-row');
  check(await page.locator('.status-breakdown-row').count() === 11, 'Dashboard shows every official status plus future/zero statuses');
  check((await page.locator('.kpi-card').first().innerText()).includes('10'), 'Dashboard total comes from two synchronized pages');
  check(calls.taskPages.includes(0) && calls.taskPages.includes(1), 'Pagination retrieved page 0 and page 1');
  const nav = await page.locator('.app-sidebar-nav').innerText();
  check(!/Messages|Notifications|Requests|Campaigns|Reports/.test(nav), 'Duplicate collaboration and reporting navigation removed');
  check(/Integration/.test(nav) && /Asset Library/.test(nav), 'Admin Integration and Asset Library navigation present');
  check(errors.length === 0, 'No administrator dashboard runtime errors: ' + errors.join('; '));
  await page.screenshot({ path:'/tmp/fliphub-v21-dashboard.png', fullPage:false });
  await context.close();
}

// Status-aware directory, filtering and restoration
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/websites.html', '.status-showcase');
  check(await page.locator('.status-showcase').count() === 2, 'Visual View shows one Running and one Ready wide showcase');
  check(await page.locator('.product-rows > .product-row').count() === 2, 'Exactly one wide showcase per horizontal row');
  check((await page.locator('.status-showcase').first().innerText()).includes('SKU-RUN'), 'Running card shows authorised SKU');
  check((await page.locator('.status-showcase').first().innerText()).includes('Helmi'), 'Running card shows responsible marketer');
  check(await page.locator('.status-showcase iframe').count() === 2, 'Only eligible Running/Ready iframes initialise');
  await page.selectOption('#directory-status', '');
  await page.waitForTimeout(250);
  check(await page.locator('.compact-record').count() === 2, 'Pause and Kill use compact records on the first visual page');
  check(await page.locator('.compact-record.is-archived').count() === 1, 'Kill uses one compact archived record');
  check(await page.locator('[data-record-id="kill1"] img').count() === 0, 'Kill record loads no image or iframe');
  check(await page.locator('#directory-pages [data-page-number]').count() >= 3, 'Large datasets paginate instead of rendering every iframe');
  await page.click('#directory-pages [data-page-number="2"]');
  await page.waitForSelector('[data-record-id="req1"]');
  check((await page.locator('[data-record-id="req1"]').innerText()).includes('Awaiting Website'), 'Request without URL shows Awaiting Website');
  const pendingText = await page.locator('[data-record-id="pending1"]').innerText();
  check(pendingText.includes('HTML:') && pendingText.includes('Pixel:'), 'Pending Form shows both order-form states');
  await page.click('[data-directory-view="compact"]');
  await page.waitForSelector('.data-table tbody tr');
  check(await page.locator('.data-table tbody tr').count() === 10, 'Compact View lists the full synchronised dataset');
  await page.fill('#directory-q', 'SKU-RUN');
  await page.waitForTimeout(300);
  check(await page.locator('.data-table tbody tr').count() === 1, 'Global search finds SKU across the dataset');
  await page.locator('.data-table tbody tr .cell-main').first().click();
  await page.waitForSelector('.detail-layout');
  check(page.url().includes('task-details.html') && page.url().includes('from=websites'), 'Task link preserves originating directory');
  const detailText = await page.locator('body').innerText();
  check(detailText.includes('SKU-RUN') && detailText.includes('12.5'), 'Task details show approved SKU and cost');
  check(!detailText.includes('secret-password-value'), 'Task details expose no password value');
  const back = page.locator('a[href="websites.html?restore=1"]').first();
  check(await back.count() === 1, 'Task details provides filtered directory return');
  await back.click();
  await page.waitForSelector('#directory-q');
  check(await page.locator('#directory-q').inputValue() === 'SKU-RUN', 'Directory filters persist after returning from record');
  check(errors.length === 0, 'No directory/task-detail runtime errors: ' + errors.join('; '));
  await context.close();
}

// Health, preview, comparison and Quick QA
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/task-details.html?id=pause1&market=MY&from=websites', '[data-check-health]');
  await page.click('[data-check-health="MY"]');
  await page.waitForTimeout(250);
  check((await page.locator('body').innerText()).includes('503'), 'Website health displays verified HTTP response status from mock check');
  await goto(page, '/preview.html?id=run1&market=MY&from=websites', '#pv-shell');
  await page.click('[data-pv-device="phone"]');
  check(await page.locator('#pv-shell').evaluate(el => el.style.width) === '390px', 'Phone preview uses real 390px iframe viewport');
  await page.click('[data-pv-device="tablet"]');
  check(await page.locator('#pv-shell').evaluate(el => el.style.width) === '768px', 'Tablet preview uses real 768px iframe viewport');
  await page.click('[data-pv-device="desktop"]');
  check(await page.locator('#pv-shell').evaluate(el => el.style.width) === '1440px', 'Desktop preview uses real 1440px iframe viewport');
  await page.click('[data-pv-market="SG"]');
  check(page.url().includes('market=SG'), 'MY/SG switch updates preview market');
  check(await page.locator('a[href*="app.clickup.com/t/run1"]').count() >= 1, 'Preview links to the original ClickUp task');
  check(await page.locator('a[href^="qa.html"]').count() >= 1, 'Preview provides direct Quick QA access');
  await goto(page, '/compare.html?id=run1&from=websites', '.compare-column');
  check(await page.locator('.compare-column').count() === 2, 'MY and SG render independent comparison columns');
  await page.setViewportSize({ width:390, height:844 });
  await page.click('[data-cmp-tab="SG"]');
  check(!(await page.locator('[data-cmp-col="SG"]').getAttribute('class')).includes('compare-col-hidden'), 'Mobile SG tab shows Singapore preview');
  check((await page.locator('[data-cmp-col="MY"]').getAttribute('class')).includes('compare-col-hidden'), 'Mobile tabs hide the other market cleanly');
  await page.screenshot({ path:'/tmp/fliphub-v21-compare-mobile.png', fullPage:false });
  await page.setViewportSize({ width:1440, height:900 });
  await goto(page, '/qa.html?id=run1&market=MY', '[data-quick-item]');
  check(await page.locator('[data-quick-item]').count() === 6, 'Quick QA contains exactly six essential checks');
  const items = page.locator('[data-quick-item]');
  for (let i=0;i<4;i+=1) await items.nth(i).locator('[data-quick-status="pass"]').click();
  await items.nth(4).locator('[data-quick-status="issue"]').click();
  check((await page.locator('#qa-summary-text').innerText()).includes('4 Passed · 1 Issue · 1 Unchecked'), 'Quick QA summary reads 4 Passed · 1 Issue · 1 Unchecked');
  check(await page.locator('#quick-notes').count() === 1, 'Quick QA provides one optional notes field');
  await page.fill('#quick-notes', 'Fixture note');
  await page.click('#quick-copy');
  await page.waitForTimeout(150);
  check((await page.locator('body').innerText()).includes('Review summary copied.'), 'Copy Review Summary action works');
  check(!(await page.locator('body').innerText()).includes('Manual QA Score'), 'Old elaborate QA scoring removed');
  check(errors.length === 0, 'No preview/compare/QA runtime errors: ' + errors.join('; '));
  await context.close();
}

// Team mapping, integration and asset review
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/team.html', '#team-map-form');
  check(await page.locator('#team-map-form').count() === 1, 'Admin marketer mapping review loads');
  await page.fill('#map-helmi', '123');
  await page.click('#team-map-form button[type="submit"]');
  await page.waitForTimeout(350);
  check(calls.mapPut && calls.mapPut.mapping.helmi === '123', 'Marketer mapping saves through authenticated server endpoint');
  check(await page.evaluate(() => localStorage.getItem('fliphub.adminMarketerIds')) === null, 'Marketer permissions are not stored in LocalStorage');
  await goto(page, '/integration.html', '#integration-health');
  check(await page.locator('.data-table tbody tr').count() === 11, 'Integration status table includes zero-count official statuses');
  await page.click('#integration-health');
  await page.waitForSelector('.banner.is-ok');
  check((await page.locator('#integration-message').innerText()).includes('R2: Yes'), 'Integration health reports R2 configuration honestly');
  await goto(page, '/assets.html', '#assets-import');
  check(await page.locator('#assets-import').count() === 1, 'Admin Asset Library renders import action');
  await page.click('#assets-import');
  await page.waitForTimeout(500);
  check(calls.cache === 0, 'Ambiguous or missing candidates are not claimed as successful imports');
  check((await page.locator('body').innerText()).includes('Needs review'), 'Missing candidates remain honestly marked for review');
  check(errors.length === 0, 'No team/integration/assets runtime errors: ' + errors.join('; '));
  await context.close();
}

// Settings and contrast across every theme and mode
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/settings.html', '#settings-theme');
  const contrast = await page.evaluate(async () => {
    const themes = ['botanical','ocean','purple','amber','rose','navy','graphite','mint'];
    const modes = ['light','dark'];
    const parse = value => (value.match(/[\d.]+/g) || []).slice(0,3).map(Number);
    const luminance = rgb => {
      const values = rgb.map(v => { const c=v/255; return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4); });
      return 0.2126*values[0]+0.7152*values[1]+0.0722*values[2];
    };
    const ratio = (a,b) => { const l1=luminance(parse(a)),l2=luminance(parse(b)); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); };
    const bg = el => {
      let node=el;
      while(node){ const value=getComputedStyle(node).backgroundColor; if(value && value!=='rgba(0, 0, 0, 0)' && value!=='transparent') return value; node=node.parentElement; }
      return getComputedStyle(document.body).backgroundColor;
    };
    const results=[];
    for(const theme of themes){ for(const mode of modes){
      FH.theme.setTheme(theme); FH.theme.setMode(mode);
      await new Promise(r=>setTimeout(r,400));
      const bodyStyle=getComputedStyle(document.body);
      const sub=document.querySelector('.t-sub')||document.body;
      const meta=document.querySelector('.t-meta')||document.body;
      const button=document.querySelector('.btn-primary')||document.body;
      results.push({ theme, mode,
        body:ratio(bodyStyle.color,bodyStyle.backgroundColor),
        sub:ratio(getComputedStyle(sub).color,bg(sub)),
        meta:ratio(getComputedStyle(meta).color,bg(meta)),
        button:ratio(getComputedStyle(button).color,getComputedStyle(button).backgroundColor)
      });
    }}
    return results;
  });
  const failures = contrast.filter(row => row.body < 4.5 || row.sub < 4.5 || row.meta < 4.5 || row.button < 4.5);
  check(failures.length === 0, 'All 8 themes × light/dark meet 4.5:1 for body, supporting, muted and primary-button text' + (failures.length ? ': '+JSON.stringify(failures) : ''));
  await page.evaluate(() => { FH.theme.setTheme('botanical'); FH.theme.setMode('dark'); });
  check(await page.locator('html').getAttribute('data-color-mode') === 'dark', 'Dark Mode applies correctly');
  await page.click('[data-set-lang="bm"]');
  check(await page.locator('html').getAttribute('lang') === 'ms', 'Settings language switch works immediately');
  await page.selectOption('#set-density','compact');
  check(await page.locator('html').getAttribute('data-density') === 'compact', 'Display density preference applies');
  await page.selectOption('#set-sync','0');
  check(await page.evaluate(() => localStorage.getItem('fliphub.syncIntervalMs')) === '0', 'Manual-only sync preference persists');
  check(errors.length === 0, 'No settings runtime errors: ' + errors.join('; '));
  await context.close();
}

// Role enforcement in the UI (server enforcement is tested separately)
{
  const { context, page, errors } = await makePage('marketer');
  await goto(page, '/dashboard.html', '.kpi-card');
  check((await page.locator('.kpi-card').first().innerText()).includes('2'), 'Marketer receives only permitted mock records');
  const nav = await page.locator('.app-sidebar-nav').innerText();
  check(!nav.includes('Integration') && !nav.includes('Asset Library'), 'Marketer navigation hides administrator pages');
  await goto(page, '/integration.html', '.status-box');
  check((await page.locator('body').innerText()).includes('administrator') || (await page.locator('body').innerText()).includes('Admin'), 'Direct admin URL is denied for marketer');
  check(!(await page.locator('body').innerText()).includes('Running Fixture'), 'Denied page does not leak task records');
  check(errors.length === 0, 'No marketer role runtime errors: ' + errors.join('; '));
  await context.close();
}
{
  const { context, page, errors } = await makePage('website_team');
  await goto(page, '/team.html', '.panel');
  check(await page.locator('#team-map-form').count() === 0, 'Website team cannot open admin mapping form');
  await goto(page, '/assets.html', '.status-box');
  check(await page.locator('.status-box').count() === 1, 'Website team is denied admin Asset Library');
  check(errors.length === 0, 'No website-team role runtime errors: ' + errors.join('; '));
  await context.close();
}

// Public approved catalogue and public preview/compare
{
  const { context, page, errors } = await makePage('admin');
  await goto(page, '/index.html', '.product-row');
  check(await page.locator('.product-row').count() === 1, 'Public catalogue shows only approved Running record');
  const text = await page.locator('body').innerText();
  check(!text.includes('Helmi') && !text.includes('SKU-RUN') && !text.includes('Hasnul'), 'Public catalogue exposes no employee names, assignees or SKU');
  check(!text.includes('app.clickup.com/t/'), 'Public catalogue exposes no internal ClickUp task links');
  check(await page.locator('.product-hero-wrap img').count() >= 1, 'Approved public card displays original local hero artwork');
  await goto(page, '/public-preview.html?id=run1&market=MY', '#pv-shell');
  check(await page.locator('a[href*="app.clickup.com"]').count() === 0, 'Public preview has no ClickUp action');
  await page.click('[data-pv-device="phone"]');
  check(await page.locator('#pv-shell').evaluate(el => el.style.width) === '390px', 'Public preview supports phone viewport');
  await goto(page, '/public-compare.html?id=run1', '.compare-column');
  check(await page.locator('.compare-column').count() === 2, 'Public MY/SG comparison works with approved data');
  check(errors.length === 0, 'No public catalogue runtime errors: ' + errors.join('; '));
  await context.close();
}

// Responsive overflow audit at required widths
{
  const { context, page, errors } = await makePage('admin');
  const paths = ['/dashboard.html','/websites.html','/tasks.html','/task-details.html?id=run1&from=websites','/preview.html?id=run1&from=websites','/compare.html?id=run1&from=websites','/qa.html?id=run1&market=MY'];
  const widths = [360,390,430,768,1024,1440,1920];
  const overflows = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height:900 });
    for (const path of paths) {
      await page.goto(base + path, { waitUntil:'domcontentloaded' });
      await page.waitForTimeout(120);
      const dimensions = await page.evaluate(() => ({ scroll:document.documentElement.scrollWidth, inner:window.innerWidth }));
      if (dimensions.scroll > dimensions.inner + 1) overflows.push({ path, width, ...dimensions });
    }
  }
  check(overflows.length === 0, 'No horizontal page overflow at 360/390/430/768/1024/1440/1920' + (overflows.length ? ': '+JSON.stringify(overflows.slice(0,8)) : ''));
  check(errors.length === 0, 'No responsive runtime errors: ' + errors.join('; '));
  await context.close();
}

await browser.close();
console.log(`Connected mock browser tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
