// Run: node tests/ui.test.mjs [root folder, default = this repo]
// Browser tests in Safari's engine (Playwright WebKit, iPhone size) against a local server.
// Needs Playwright: uses the copy in ~/.claude/tools if this folder has none; skips otherwise.
// Never touches Firebase: cloud.js is served as an empty module, or with a stand-in Firebase. LC_SHOTS=<dir> saves screenshots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(here, '..'));

let pw;
try { pw = await import('playwright'); }
catch {
  try { pw = createRequire(path.join(os.homedir(), '.claude', 'tools', 'package.json'))('playwright'); }
  catch { console.log('SKIP: Playwright not installed'); process.exit(0); }
}

const html = fs.readFileSync(path.join(ROOT, 'LifeCounter.html'), 'utf8');
const CUR = (html.match(/const BUILD = '([^']+)';/) || [])[1] || 'none';
const asBuild = b => html.replace(/const BUILD = '[^']+';/, `const BUILD = '${b}';`).replace(/\?v=[\w.-]+"/g, `?v=${b}"`);

// cloud.js with its three Firebase imports replaced by a stand-in the tests drive through window.fb.
const FB = `
  const fb = window.fb = { server: null, auth: null, snap: () => {} };
  const snapOf = d => ({ exists: () => !!d, data: () => JSON.parse(JSON.stringify(d)), metadata: { fromCache: false } });
  const initializeApp = () => ({}), getAuth = () => ({}), signInWithPopup = async () => {}, reauthenticateWithPopup = async () => ({}), signOut = async () => fb.auth(null);
  class GoogleAuthProvider {}
  const onAuthStateChanged = (_, f) => { fb.auth = f; };
  const initializeFirestore = () => ({}), persistentLocalCache = () => ({}), doc = (_, ...p) => p.join('/'), serverTimestamp = () => 0;
  const onSnapshot = (_, o, f) => { fb.snap = () => f(snapOf(fb.server)); return () => { fb.snap = () => {}; }; };
  const getDocFromServer = async () => snapOf(fb.server);
  const runTransaction = async (_, fn) => fn({ get: async () => snapOf(fb.server), set: (_, d) => { fb.server = JSON.parse(JSON.stringify(d)); } });
`;
const realCloud = () => FB + fs.readFileSync(path.join(ROOT, 'cloud.js'), 'utf8').replace(/import [\s\S]*?from '[^']+';/g, '');

// srv.version = what version.json says; srv.page(query) = which HTML to serve.
const srv = { version: CUR, page: () => html, docs: [], notFound: [] };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/LifeCounter.html') {
    srv.docs.push(u.search);
    res.writeHead(200, { 'content-type': 'text/html' }); return res.end(srv.page(u.searchParams));
  }
  if (u.pathname === '/version.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ build: srv.version })); }
  if (u.pathname === '/cloud.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(srv.cloud ? realCloud() : '// no Firebase in tests'); }
  const f = path.join(ROOT, path.normalize(u.pathname));
  if (f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); return res.end(fs.readFileSync(f));
  }
  srv.notFound.push(u.pathname); res.writeHead(404); res.end();
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/LifeCounter.html`;

const browser = await pw.webkit.launch();
const PEOPLE = { people: [
  { id: 'a1', name: 'Alex', date: '2000-01-01', time: null, died: null, updated: 1 },
  { id: 'b2', name: 'Blair', date: '1995-06-15', time: null, died: null, updated: 1 },
], deleted: {} };

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ ...pw.devices['iPhone 15'], ...opts });
  if (opts.seed !== false) await ctx.addInitScript(s => { if (!localStorage.getItem('lifecounter.v1')) localStorage.setItem('lifecounter.v1', s); }, JSON.stringify(PEOPLE));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  return page;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const reset = () => { srv.cloud = false; srv.docs = []; srv.notFound = []; srv.version = CUR; srv.page = () => html; };

let passed = 0, failed = 0;
async function test(name, fn) {
  reset();
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n ', e.message); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); }

await test('old page + newer version.json moves to the new build once', async () => {
  srv.page = q => q.get('v') === CUR ? html : asBuild('OLD');
  const page = await newPage();
  await page.goto(BASE);
  await page.waitForURL(/[?&]v=/, { timeout: 5000 });
  await page.waitForLoadState('load'); await wait(1500);
  eq(await page.evaluate(() => BUILD), CUR, 'build after update');
  eq(srv.docs, ['', '?v=' + CUR], 'page loads');
  eq(page.errors, [], 'page errors');
  await page.context().close();
});

await test('never loops when the new page is still stale', async () => {
  srv.page = () => asBuild('OLD');
  const page = await newPage();
  await page.goto(BASE);
  await wait(3000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await wait(1500);
  eq(srv.docs.length, 2, 'page loads (first + one retry)');
  await page.context().close();
});

await test('keeps the query string the app was opened with', async () => {
  srv.page = q => q.get('v') === CUR ? html : asBuild('OLD');
  const page = await newPage();
  await page.goto(BASE + '?from=hub#x');
  await page.waitForURL(/[?&]v=/, { timeout: 5000 });
  const u = new URL(page.url());
  eq([u.searchParams.get('from'), u.searchParams.get('v'), u.hash], ['hub', CUR, '#x'], 'url after update');
  await page.context().close();
});

await test('waits while a sheet is open, updates after it closes', async () => {
  srv.page = q => q.get('v') === 'NEW' ? asBuild('NEW') : html;
  const page = await newPage();
  await page.goto(BASE); await wait(800);
  await page.click('[data-account]');
  srv.version = 'NEW';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await wait(1500);
  eq(srv.docs.length, 1, 'no reload while the account sheet is open');
  await page.click('#sheet [data-cancel]');
  await page.waitForURL(/[?&]v=NEW/, { timeout: 5000 });
  await page.waitForLoadState('load');
  eq(await page.evaluate(() => BUILD), 'NEW', 'build after closing the sheet');
  await page.context().close();
});

await test('account sheet shows the build stamp', async () => {
  const page = await newPage();
  await page.goto(BASE); await wait(500);
  await page.click('[data-account]');
  const t = await page.textContent('#sheet');
  if (!t.includes(CUR)) throw new Error('stamp missing: ' + t.trim().slice(0, 120));
  await page.context().close();
});

await test('edit saved even if a cloud update arrives while the form is open', async () => {
  const page = await newPage();
  await page.goto(BASE); await wait(500);
  await page.click('[data-people]');
  await page.click('#sheet [data-edit="a1"]');
  // Another device renamed Blair; the snapshot replaces state.people with new objects.
  await page.evaluate(() => { const d = LCApp.getDoc(); d.people[1].name = 'Blair2'; d.people[1].updated = 2; LCApp.applyDoc(d); });
  await page.fill('#sheet [name=name]', 'Alexis');
  await page.click('#sheet [data-save]');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lifecounter.v1')).people.map(p => p.name));
  eq(saved, ['Alexis', 'Blair2'], 'saved names');
  await page.context().close();
});

await test('tomorrow\'s birthday is refused at 8 pm in Utah', async () => {
  const page = await newPage({ timezoneId: 'America/Denver', seed: false });
  await page.clock.setFixedTime(new Date('2026-10-18T02:00:00Z')); // Oct 17, 8 pm MDT
  await page.goto(BASE); await wait(300);
  await page.fill('.welcome [name=name]', 'Me');
  await page.fill('.welcome [name=date]', '2026-10-18');
  await page.click('.welcome [data-save]');
  await wait(200);
  eq(await page.evaluate(() => localStorage.getItem('lifecounter.v1')), null, 'nothing saved');
  await page.context().close();
});

const field = (page, name, root = '.welcome') => page.textContent(`${root} label:has([name=${name}]) span`);
const savedPeople = page => page.evaluate(() => JSON.parse(localStorage.getItem('lifecounter.v1') || '{"people":[]}').people);

await test('Save says why a birthday is refused, and the reason goes once it is fixed', async () => {
  const page = await newPage({ seed: false });
  await page.goto(BASE); await wait(300);
  const y = () => page.evaluate(() => document.querySelector('.welcome [data-save]').getBoundingClientRect().top);
  const top = await y();
  await page.click('.welcome [data-save]');
  eq(await field(page, 'date'), 'Birthday · pick a date', 'empty');
  await page.fill('.welcome [name=date]', '2099-01-01');
  await page.click('.welcome [data-save]');
  eq(await field(page, 'date'), 'Birthday · can’t be in the future', 'future');
  await page.fill('.welcome [name=date]', '1700-01-01');
  await page.click('.welcome [data-save]');
  eq(await field(page, 'date'), 'Birthday · 1900 or later', 'too old');
  eq(await y(), top, 'Save button did not move');
  eq(await savedPeople(page), [], 'nothing saved');
  await page.fill('.welcome [name=date]', '1900-01-01');
  eq(await field(page, 'date'), 'Birthday', 'reason gone after a change');
  await page.click('.welcome [data-save]');
  eq((await savedPeople(page)).map(p => p.date), ['1900-01-01'], 'saved');
  eq(page.errors, [], 'page errors');
  await page.context().close();
});

await test('a wrong Passed date or an empty name also says why', async () => {
  const page = await newPage();
  await page.goto(BASE); await wait(300);
  await page.click('[data-add]');
  await page.fill('#sheet [name=date]', '1990-05-05');
  await page.click('#sheet [data-save]');
  eq(await field(page, 'name', '#sheet'), 'Name · needed', 'no name');
  await page.fill('#sheet [name=name]', 'Casey');
  await page.fill('#sheet [name=died]', '1980-01-01');
  await page.click('#sheet [data-save]');
  eq(await field(page, 'died', '#sheet'), 'Passed (optional) · can’t be before the birthday', 'before birth');
  await page.fill('#sheet [name=died]', '2099-01-01');
  await page.click('#sheet [data-save]');
  eq(await field(page, 'died', '#sheet'), 'Passed (optional) · can’t be in the future', 'future');
  eq((await savedPeople(page)).length, 2, 'nothing added');
  await page.context().close();
});

await test('someone already saved with an older year stays and can still be edited', async () => {
  const page = await newPage({ seed: false });
  await page.addInitScript(() => { if (!localStorage.getItem('lifecounter.v1')) localStorage.setItem('lifecounter.v1', JSON.stringify({ people: [{ id: 'g', name: 'Great', date: '1870-03-02', time: null, died: null, updated: 1 }] })); });
  await page.goto(BASE); await wait(300);
  await page.click('[data-people]');
  await page.click('#sheet [data-edit="g"]');
  await page.fill('#sheet [name=died]', '1940-01-01');
  await page.click('#sheet [data-save]');
  eq((await savedPeople(page)).map(p => [p.date, p.died]), [['1870-03-02', '1940-01-01']], 'edited');
  await page.context().close();
});

const isOpen = page => page.evaluate(() => document.body.classList.contains('open'));
await test('Back closes an open sheet instead of leaving the site', async () => {
  const page = await newPage();
  await page.goto(BASE + '?before'); await page.goto(BASE); await wait(300);
  await page.click('[data-people]');
  await page.click('#sheet [data-add]'); // a sheet opened from a sheet is still one Back
  await page.goBack({ timeout: 4000 }).catch(() => {}); await wait(400);
  eq([page.url(), await isOpen(page)], [BASE, false], 'after Back');
  // Closing it the usual ways uses the step up, so the next Back leaves at once.
  await page.click('[data-people]'); await page.evaluate(() => document.getElementById('sheetBg').click()); await wait(300);
  await page.click('[data-add]'); await page.click('#sheet [data-cancel]'); await wait(300);
  eq(await isOpen(page), false, 'closed');
  await page.goBack({ timeout: 4000 }).catch(() => {}); await wait(400);
  eq(page.url(), BASE + '?before', 'Back with nothing open');
  await page.context().close();
});

await test('a sheet opened right after another closes still closes with Back', async () => {
  const page = await newPage();
  await page.goto(BASE + '?before'); await page.goto(BASE); await wait(300);
  await page.click('[data-people]');
  await page.evaluate(() => { closeSheet(); peopleSheet(); }); await wait(400);
  eq(await isOpen(page), true, 'second sheet stays open');
  await page.goBack({ timeout: 4000 }).catch(() => {}); await wait(400);
  eq([page.url(), await isOpen(page)], [BASE, false], 'after Back');
  await page.context().close();
});

await test('a reload with a sheet open leaves no dead Back step', async () => {
  const page = await newPage();
  await page.goto(BASE + '?before'); await page.goto(BASE); await wait(300);
  await page.click('[data-people]');
  await page.reload(); await wait(600);
  eq(await isOpen(page), false, 'closed after a reload');
  await page.goBack({ timeout: 4000 }).catch(() => {}); await wait(400);
  eq(page.url(), BASE + '?before', 'Back');
  await page.context().close();
});

await test('no 404s (favicon) and no page errors on load', async () => {
  const page = await newPage();
  await page.goto(BASE); await wait(800);
  eq(srv.notFound, [], '404s');
  eq(page.errors, [], 'page errors');
  await page.context().close();
});

await test('a second tab never undoes what the first one saved', async () => {
  const one = await newPage();
  await one.goto(BASE); await wait(400);
  const two = await one.context().newPage();
  await two.goto(BASE); await wait(400);
  await one.evaluate(() => { state.people.push({ id: 'c3', name: 'Casey', date: '1990-01-01', time: null, died: null, updated: 5 }); save(); });
  await wait(300);
  await two.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await two.evaluate(() => setTab('ms'));
  eq(await one.evaluate(() => JSON.parse(localStorage.getItem('lifecounter.v1')).people.map(x => x.id).sort()), ['a1', 'b2', 'c3'], 'people kept');
  await one.context().close();
});

await test('age gaps come from the real dates (2001 to 2004 is 3 years)', async () => {
  const page = await newPage({ seed: false });
  await page.addInitScript(s => localStorage.setItem('lifecounter.v1', s), JSON.stringify({ people: [
    { id: 'a', name: 'A', date: '2001-01-01', time: null, updated: 1 }, { id: 'b', name: 'B', date: '2004-01-01', time: null, updated: 1 }] }));
  await page.goto(BASE); await wait(400);
  const t = await page.textContent('#v-friends');
  if (!t.includes('younger by 3y 0m')) throw new Error(t.slice(0, 120));
  await page.context().close();
});

await test('first screen can load a backup', async () => {
  const page = await newPage({ seed: false });
  await page.goto(BASE); await wait(400);
  const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 4000 }), page.click('[data-load]', { timeout: 4000 })]);
  await fc.setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PEOPLE)) });
  await page.waitForSelector('.chip', { timeout: 4000 });
  eq(await page.evaluate(() => state.people.length), 2, 'people loaded');
  await page.context().close();
});

await test('a long name never pushes Close off the compare sheet', async () => {
  const page = await newPage({ seed: false });
  await page.addInitScript(s => localStorage.setItem('lifecounter.v1', s), JSON.stringify({ people: [
    { id: 'a', name: 'Timmy', date: '2001-01-01', time: null, updated: 1 }, { id: 'b', name: 'Maximilian Featherstonehaugh', date: '2004-01-01', time: null, updated: 1 }] }));
  await page.goto(BASE); await wait(400);
  await page.evaluate(() => openCompare('a', 'b'));
  const r = await page.evaluate(() => { const b = document.querySelector('.cmp-head [data-cancel]').getBoundingClientRect(); return { right: b.right, w: innerWidth }; });
  if (r.right > r.w - 8) throw new Error(`Close ends at ${r.right} of ${r.w}`);
  await page.context().close();
});

// ---------- the real cloud.js on a stand-in Firebase (review 2026-12-31) ----------
// Sign-in resolves only when the test calls fb.auth(...), as on a slow connection. fb.server is the account.
const DANA = { id: 'd4', name: 'Dana', date: '1999-09-09', time: null, died: null, updated: 1 };
const uids = page => page.evaluate(() => state.people.map(p => p.name));
async function cloudPage(store) {
  srv.cloud = true;
  const page = await newPage({ seed: false });
  await page.addInitScript(s => { if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } }, store);
  page.asked = [];
  page.on('dialog', d => { page.asked.push(d.message()); d.accept(); });
  await page.goto(BASE); await wait(500);
  return page;
}
const addPerson = async (page, name) => {
  await page.click('[data-add]'); await page.fill('#sheet [name=name]', name); await page.fill('#sheet [name=date]', '1990-05-05'); await page.click('#sheet [data-save]'); await wait(200);
};
const signedIn = page => page.evaluate(async d => { fb.server = fb.server || d; fb.auth({ uid: 'u1', email: 'x@example.com' }); fb.snap(); await new Promise(r => setTimeout(r, 900)); }, { people: [DANA], deleted: {}, calendarId: null });
const inAccount = page => page.evaluate(() => fb.server.people.map(p => p.name));

await test('someone added before the account has loaded reaches the account', async () => {
  const page = await cloudPage({ 'lifecounter.v1': PEOPLE, 'lifecounter.acct.u1': { people: [DANA], deleted: {} }, 'lifecounter.last': 'u1', 'lifecounter.merged.u1': '1' });
  eq(await uids(page), ['Dana'], 'starts on the account list');
  await addPerson(page, 'Early');
  await signedIn(page);
  eq([await uids(page), await inAccount(page), page.asked], [['Dana', 'Early'], ['Dana', 'Early'], []], 'on screen, in the account, no question');
  eq((await savedPeople(page)).map(p => p.name), ['Alex', 'Blair'], 'guest list untouched');
  await page.context().close();
});

await test('first visit on this build: someone added too early is offered, the older ones are not', async () => {
  const page = await cloudPage({ 'lifecounter.v1': PEOPLE, 'lifecounter.acct.u1': { people: [DANA], deleted: {} }, 'lifecounter.merged.u1': '1' });
  await addPerson(page, 'Early');
  await signedIn(page);
  eq([await uids(page), await inAccount(page)], [['Dana', 'Early'], ['Dana', 'Early']], 'on screen and in the account');
  eq(page.asked, ['Add the 1 person saved on this device (Early) to this account?'], 'asked about Early only');
  await page.reload(); await wait(500);
  eq(await uids(page), ['Dana', 'Early'], 'next visit starts on the account list');
  await page.context().close();
});

await test('signed out after all: back to the guest list, with whoever was just added', async () => {
  const page = await cloudPage({ 'lifecounter.v1': PEOPLE, 'lifecounter.acct.u1': { people: [DANA], deleted: {} }, 'lifecounter.last': 'u1' });
  await addPerson(page, 'Early');
  await page.evaluate(() => fb.auth(null)); await wait(200);
  eq([await uids(page), await page.evaluate(() => localStorage.getItem('lifecounter.last'))], [['Alex', 'Blair', 'Early'], null], 'guest list');
  await page.context().close();
});

await test('signing out shows the guest list, now and on the next visit', async () => {
  const page = await cloudPage({ 'lifecounter.v1': PEOPLE, 'lifecounter.acct.u1': { people: [DANA], deleted: {} }, 'lifecounter.last': 'u1', 'lifecounter.merged.u1': '1' });
  await signedIn(page); await addPerson(page, 'Casey'); await wait(900);
  await page.evaluate(() => LCCloud.signOut()); await wait(200);
  eq(await uids(page), ['Alex', 'Blair'], 'after signing out');
  await page.reload(); await wait(500);
  eq(await uids(page), ['Alex', 'Blair'], 'next visit');
  await page.context().close();
});

await test('a half-typed first form survives the account loading', async () => {
  const page = await cloudPage({ 'lifecounter.last': 'u1' });
  await page.fill('.welcome [name=name]', 'Half');
  await page.evaluate(() => { fb.server = { people: [], deleted: {}, calendarId: null }; fb.auth({ uid: 'u1', email: '' }); fb.snap(); }); await wait(200);
  eq(await page.inputValue('.welcome [name=name]'), 'Half', 'still typed');
  await page.context().close();
});

if (process.env.LC_SHOTS) for (const [w, h] of [[393, 659], [1280, 800]]) {
  const page = await cloudPage({ 'lifecounter.v1': PEOPLE, 'lifecounter.acct.u1': { people: [DANA], deleted: {} }, 'lifecounter.last': 'u1' });
  await page.setViewportSize({ width: w, height: h }); await wait(300);
  await page.screenshot({ path: path.join(process.env.LC_SHOTS, `lc-start-${w}.png`) });
  await page.context().close();
}

await browser.close();
server.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
