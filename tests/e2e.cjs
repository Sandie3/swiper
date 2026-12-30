// Phone-sized browser test with mocked TMDB. Needs Playwright: node tests/e2e.cjs [screenshot folder]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const SITE = path.join(__dirname, '../site'), SHOTS = process.argv[2];
const GOOD = 'good.' + 'a'.repeat(60), BAD = 'bad.' + 'b'.repeat(60);
const SHORT = 'c'.repeat(32);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let version = 'v1';
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (!p.startsWith('/swiper/')) { r.writeHead(404).end(); return; }
  p = path.join(SITE, p.slice(8) || 'index.html');
  if (!fs.existsSync(p)) { r.writeHead(404).end(); return; }
  let body = fs.readFileSync(p);
  if (p.endsWith('sw.js')) body = String(body).replace('__VERSION__', version);
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] }).end(body);
});

const mode = { offline: false, revoked: false, limited: 0 };
const apiCalls = [], problems = [];
const GENRES = [28, 18, 27, 35, 37, 878, 53];
const movie = (id, extra = {}) => ({
  id, title: `Mock Film ${id}`, release_date: '1999-03-31', genre_ids: [GENRES[id % 7], GENRES[(id + 2) % 7]],
  poster_path: id % 9 === 0 ? null : `/p${id}.jpg`, vote_average: 7.8, vote_count: 2000,
  overview: 'A <b>quiet</b> projectionist finds a reel that should not exist, and follows it across the city before the last show ends. Then the lights go out.', ...extra,
});
async function mock(ctx) {
  await ctx.route('https://image.tmdb.org/**', route => {
    if (mode.offline) return route.abort();
    const hue = Number(route.request().url().match(/p(\d+)/)?.[1] || 0) * 47 % 360;
    route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><rect width="500" height="750" fill="hsl(${hue} 45% 45%)"/><circle cx="250" cy="280" r="130" fill="hsl(${hue + 40} 80% 70%)"/></svg>` });
  });
  await ctx.route('https://api.themoviedb.org/**', route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'Retry-After' };
    const json = (body, status = 200, headers = {}) => route.fulfill({ status, headers: { ...cors, ...headers }, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return json({});
    if (mode.offline) return route.abort();
    apiCalls.push(p + url.search);
    if (mode.revoked || (req.headers().authorization !== `Bearer ${GOOD}` && url.searchParams.get('api_key') !== SHORT)) return json({ status_code: 7, success: false }, 401);
    if (mode.limited > 0) { mode.limited--; return json({ status_code: 25 }, 429, { 'Retry-After': '1' }); }
    const page = Number(url.searchParams.get('page') || 1);
    const list = (from, g) => json({ page, total_pages: 9, results: Array.from({ length: 20 }, (_, i) => movie(from + page * 20 + i, g ? { genre_ids: g } : {})) });
    if (p === '/3/authentication') return json({ success: true, status_code: 1 });
    if (p === '/3/genre/movie/list') return json({ genres: [{ id: 28, name: 'Action' }, { id: 18, name: 'Drama' }] });
    if (p === '/3/search/movie') return json({ page: 1, total_pages: 1, results: [movie(27205, { title: 'Inception <img src=x onerror=alert(1)>', genre_ids: [28, 878] })] });
    if (/recommendations$/.test(p)) return list(50000 + Number(p.split('/')[3]) % 1000 * 200);
    if (p === '/3/discover/movie') { const g = url.searchParams.get('with_genres'); return list(g ? 1000 * parseInt(g) : 100, g && g.split(',').map(Number)); }
    if (/^\/3\/movie\/\d+$/.test(p)) return json({ ...movie(Number(p.split('/')[3])), genre_ids: undefined, genres: [{ id: 28, name: 'Action' }], runtime: 136,
      videos: { results: [{ site: 'YouTube', key: 'abc_123', type: 'Trailer', official: true }] },
      'watch/providers': { results: { DK: { link: 'https://www.themoviedb.org/movie/1/watch?locale=DK', flatrate: [{ provider_name: 'Mock Stream', logo_path: '/p5.jpg' }] } } } });
    return json({}, 404);
  });
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/swiper/`;
  const browser = await chromium.launch();
  const phone = { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true };
  const ctx = await browser.newContext(phone);
  await mock(ctx);
  ctx.setDefaultTimeout(6000);
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (/Content Security|Refused/.test(m.text())) problems.push(m.text()); if (m.text().includes(GOOD)) problems.push('token logged'); });
  page.on('dialog', d => { problems.push('script ran from API text'); d.dismiss(); });
  const shot = async n => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
  const step = async (name, fn) => {
    try { await fn(); console.log('ok  ', name); }
    catch (e) { console.error('at:', name, problems, apiCalls.slice(-5), (await page.locator('main').innerText()).slice(0, 300)); throw e; }
  };
  const top = () => page.locator('.card[data-depth="0"]:not(.flying)');
  const title = () => top().locator('h2').textContent();
  const tab = n => page.click(`nav [data-tab=${n}]`);
  const counts = async () => { await tab('lists'); const t = await page.locator('.count').allTextContents(); await tab('swipe'); return t.join(); };
  const cdp = await ctx.newCDPSession(page);
  const swipe = async dx => {      // real touch events, so touch-action and pointercancel are exercised
    const b = await page.locator('#cards').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    const send = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === null ? [] : [{ x: x + at, y: y + Math.abs(at) / 5 }] });
    await send('touchStart', 0);
    for (let i = 1; i <= 8; i++) await send('touchMove', dx * i / 8);
    return () => send('touchEnd', null);
  };
  const fits = async () => {
    const o = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight, s: scrollY }));
    assert.ok(o.x <= 0 && o.y <= 0 && o.s === 0, JSON.stringify(o));
  };

  await page.goto(base);
  await step('invalid token is explained and not saved', async () => {
    await page.fill('#deck-message #token', BAD); await page.click('#deck-message .token-form .btn');
    await page.getByText('doesn’t accept this key').waitFor();
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    await fits(); await shot('1-token');
    await page.fill('#deck-message #token', 'f'.repeat(31)); await page.click('#deck-message .token-form .btn');
    await page.getByText('complete key').waitFor();
    mode.offline = true;
    await page.fill('#deck-message #token', GOOD); await page.click('#deck-message .token-form .btn');
    await page.getByText('Can’t reach TMDB').waitFor(); mode.offline = false;
  });
  await step('valid token starts the deck', async () => {
    await page.click('#deck-message .token-form .btn'); await top().waitFor();
    assert.equal(await top().locator('.reason').textContent(), 'Popular with lots of people');
    assert.equal(await page.locator('.card b').count(), 0);
    await fits(); await shot('2-deck');
  });
  await step('next three posters are preloaded', async () => {
    const n = await page.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.includes('/w500/')).length);
    assert.ok(n >= 3, String(n));
  });
  let first;
  await step('swipe right, left, later; short drag returns', async () => {
    first = await title();
    const release = await swipe(40); await page.waitForTimeout(200); await release();
    await page.waitForTimeout(300); assert.equal(await title(), first);
    const end = await swipe(170); await shot('3-dragging'); await end();
    await page.waitForTimeout(400); assert.notEqual(await title(), first); await fits();
    await (await swipe(-170))(); await page.waitForTimeout(400);
    await page.click('#later'); await page.waitForTimeout(400);
    assert.equal(await counts(), '1,1,1');
  });
  await step('undo steps back through all three', async () => {
    for (let i = 0; i < 3; i++) await page.click('#undo');
    assert.equal(await title(), first); assert.equal(await counts(), '0,0,0');
    assert.ok(await page.locator('#undo').isDisabled());
  });
  await step('buttons and arrow keys', async () => {
    await page.click('#watched'); await page.click('#skip'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await page.click('#later');
    assert.equal(await counts(), '1,2,2');
  });
  await step('details: trailer, Denmark, JustWatch', async () => {
    await top().tap(); await page.getByText('Mock Stream').waitFor();
    assert.equal(await page.getByText('Watch trailer').getAttribute('href'), 'https://www.youtube.com/watch?v=abc_123');
    assert.ok(await page.locator('#details').getByText('JustWatch').isVisible());
    await shot('4-details'); await page.click('#details-close');
  });
  await step('search adds to a list; love steers the reasons', async () => {
    await tab('search'); await page.fill('#search', 'inception');
    await page.locator('#search-rows .chip.watched').click(); await shot('5-search');
    assert.equal(await page.locator('#search-rows img[src=x]').count(), 0);
    await tab('lists'); await page.click('[data-list=watched]');
    await page.getByLabel('Love Inception', { exact: false }).click();
    await page.fill('#list-search', 'INCEP'); assert.equal(await page.locator('#list-rows .row').count(), 1);
    await page.fill('#list-search', ''); await shot('6-lists'); await tab('swipe');
    const reasons = [];
    for (let i = 0; i < 8; i++) { await page.waitForTimeout(150); reasons.push(await top().locator('.reason').textContent()); await page.click('#skip'); }
    assert.ok(reasons.some(r => r.startsWith('Because you loved Inception')), reasons.join('|'));
    await shot('7-reason');
  });
  await step('Later has Watched; remove puts back and can be undone', async () => {
    await tab('lists'); await page.click('[data-list=later]'); await page.locator('#list-rows .chip.watched').first().click();
    assert.equal(await page.locator('#list-rows .row').count(), 0);
    await page.click('[data-list=watched]'); const n = await page.locator('#list-rows .row').count();
    await page.locator('#list-rows [aria-label^="Remove"]').first().click(); assert.equal(await page.locator('#list-rows .row').count(), n - 1);
    await page.locator('#toast button').click(); assert.equal(await page.locator('#list-rows .row').count(), n);
  });
  await step('Seen it grid: tap marks, tap again unmarks, scrolling loads more', async () => {
    await tab('seen'); await page.locator('.tile').first().waitFor(); await shot('11-seen');
    const n = await page.locator('.tile').count(), old = (await counts()).split(',').map(Number); await tab('seen');
    for (const i of [0, 1, 2, 4]) await page.locator('.tile').nth(i).tap();
    await page.locator('.tile').nth(1).tap(); await shot('12-seen-marked');
    assert.equal(await page.locator('.tile[aria-pressed=true]').count(), 3); assert.equal(+(await counts()).split(',')[1], old[1] + 3);
    await tab('seen'); await page.evaluate(() => { const s = document.querySelector('#view-seen .scroll'); s.scrollTop = s.scrollHeight; });
    await page.waitForFunction(x => document.querySelectorAll('.tile').length > x, n);
    await page.selectOption('#seen-filter', { label: 'Comedy' }); await page.locator('.tile').first().waitFor();
    assert.ok(apiCalls.some(c => /with_genres=35&sort_by=vote_count.desc&vote_count.gte=100&/.test(c)));
  });
  await step('genre filter', async () => {
    await tab('swipe'); await page.selectOption('#filter', { label: 'Horror' }); await page.waitForTimeout(500);
    for (let i = 0; i < 4; i++) { assert.match(await top().locator('.meta').textContent(), /Horror/); await page.click('#skip'); await page.waitForTimeout(100); }
    await page.selectOption('#filter', '0');
  });
  let before;
  await step('reload keeps lists, listed films stay out of the deck', async () => {
    before = await counts(); await page.reload(); await top().waitFor(); assert.equal(await counts(), before);
    const listed = await page.evaluate(() => new Promise(r => { indexedDB.open('movieswipe').onsuccess = e => { e.target.result.transaction('films').objectStore('films').getAll().onsuccess = x => r(x.target.result.map(f => f.title)); }; }));
    for (let i = 0; i < 25; i++) { await top().waitFor(); const t = await title(); assert.ok(!listed.includes(t), t); listed.push(t); await page.click('#skip'); await page.waitForTimeout(30); }
    before = await counts();
  });
  let file;
  await step('export has no token; import into a fresh phone; conflicts ask first', async () => {
    await tab('settings'); await shot('8-settings');
    assert.equal(await page.locator('.settings a[href="https://www.themoviedb.org/about"]').count(), 1);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
    file = fs.readFileSync(await dl.path(), 'utf8'); assert.ok(!file.includes(GOOD) && !/token|bearer/i.test(file));
    const other = await browser.newContext(phone); await mock(other); const p2 = await other.newPage(); await p2.goto(base);
    await p2.click('[data-tab=settings]');
    await p2.setInputFiles('#import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(file) });
    await p2.getByText(/films added/).waitFor(); await p2.click('[data-tab=lists]');
    assert.equal((await p2.locator('.count').allTextContents()).join(), before); await other.close();
    const changed = JSON.parse(file); const loved = changed.films.find(f => f.loved); loved.list = 'skipped'; loved.loved = false;
    const put = () => page.setInputFiles('#import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(changed)) });
    await put(); await page.getByText('1 film differs').waitFor(); await shot('9-conflict');
    await page.click('text=Keep mine'); await page.getByText('kept as on this device').waitFor(); assert.equal(await counts(), before);
    await tab('settings'); await page.setInputFiles('#import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('oops') });
    await page.getByText('valid JSON').waitFor();
  });
  await step('app opens offline from the cached shell, lists work', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await top().waitFor();
    mode.offline = true; await ctx.setOffline(true); await page.reload();
    await page.getByText('You’re offline').waitFor(); assert.equal(await counts(), before); await shot('10-offline');
    mode.offline = false; await ctx.setOffline(false); await top().waitFor({ timeout: 9000 });
  });
  await step('429 is retried', async () => { mode.limited = 2; await page.reload(); await top().waitFor({ timeout: 8000 }); });
  await step('a new version reaches an installed app', async () => {
    version = 'v2'; await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.getByText('A new version is ready').waitFor();
    await Promise.all([page.waitForEvent('load'), page.locator('#toast button').click()]);
    await top().waitFor(); await page.waitForFunction(async () => (await caches.keys()).join() === 'movieswipe-shell-v2');
    // Ignoring the message: the next launch switches by itself.
    version = 'v3'; await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.getByText('A new version is ready').waitFor();
    // This reload, then one by the app itself. Wait until navigation has been quiet, and check it isn't looping.
    let navs = 0, lastNav = Date.now(); page.on('framenavigated', () => { navs++; lastNav = Date.now(); });
    await page.reload().catch(() => {});
    await page.waitForFunction(async () => (await caches.keys()).join() === 'movieswipe-shell-v3');
    while (Date.now() - lastNav < 1500) await page.waitForTimeout(100);
    assert.ok(navs <= 2, `reloaded ${navs} times`);
    await top().waitFor(); assert.equal(await counts(), before);
  });
  await step('revoked token returns to setup, lists survive, token removed', async () => {
    // Chrome may hold back the takeover event until this reload; the app's own reload then replaces it.
    mode.revoked = true; await page.reload().catch(() => {}); await page.getByText('Your key stopped working').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('movieswipe.token')), null); assert.equal(await counts(), before); mode.revoked = false;
    await page.fill('#deck-message #token', SHORT); await page.click('#deck-message .token-form .btn'); await top().waitFor();     // the short key works too
    await tab('settings'); await page.click('#token-remove'); assert.equal(await page.evaluate(() => localStorage.getItem('movieswipe.token')), null);
  });
  await step('no layout overflow on any tab at 360, 390 and 844 wide', async () => {
    for (const [width, height] of [[360, 560], [390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      for (const t of ['swipe', 'seen', 'lists', 'search', 'settings']) { await tab(t); await fits(); }
    }
  });
  assert.ok(apiCalls.every(c => !c.includes(GOOD)), 'token in a URL');
  assert.deepEqual(problems, []);
  console.log('All passed.');
  await browser.close(); server.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
