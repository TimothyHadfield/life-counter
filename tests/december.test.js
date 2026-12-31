// Run: node tests/december.test.js   (2026-12-01 audit; made-up people only)
process.env.TZ = process.env.TZ || 'America/Denver';
const assert = require('assert');
const fs = require('fs'), path = require('path');
const S = require('../sync.js'), L = require('../lifecalc.js');
let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const eq = assert.deepStrictEqual;
const NOW = new Date(2026, 11, 1, 15);
const ev = (id, summary, start, extra = {}) => ({ id, summary, start: { date: start }, recurrence: ['RRULE:FREQ=YEARLY'], created: '2020-05-01T12:00:00Z', ...extra });

test('names: every way a family writes a birthday', () => {
  const want = { "James' birthday": 'James', "Wes's Birthday": 'Wes', 'Happy Birthday Mom': 'Mom', 'Happy birthday, Aunt Jo!': 'Aunt Jo',
    "Grandma’s 80th Birthday": 'Grandma', 'Birthday of Sam': 'Sam', 'Birthday - Dad': 'Dad', 'Dad bday': 'Dad', '🎂 Lily': 'Lily', "Chris B-Day": 'Chris' };
  eq(Object.keys(want).map(S.nameFrom), Object.values(want));
});
test('birth year in the title', () => {
  eq(S.parseBirthdays([ev('a', "Mom's Birthday (1970)", '2020-04-03')], NOW), [{ googleId: 'a', name: 'Mom', date: '1970-04-03', noYear: false }]);
});
test('a title year that is just this party is not a birth year', () => {
  eq(S.parseBirthdays([ev('a', "Mom's Birthday 2020", '2020-04-03')], NOW)[0].noYear, true);
});
test('same birthday in two calendars: the one with the year wins, either order', () => {
  const a = ev('a', "Wes's birthday", '2024-11-08', { created: '2024-01-01T12:00:00Z' }), b = ev('b', 'Wes birthday', '2022-11-08', { description: 'Born November 8, 2001', created: '2022-01-01T12:00:00Z' });
  eq(S.parseBirthdays([a, b], NOW), [{ googleId: 'b', name: 'Wes', date: '2001-11-08', noYear: false }]);
  eq(S.parseBirthdays([b, a], NOW), [{ googleId: 'b', name: 'Wes', date: '2001-11-08', noYear: false }]);
});
test('a birthday made with "every 12 months" counts', () => {
  eq(S.parseBirthdays([ev('a', 'Ann birthday', '1980-01-02', { recurrence: ['RRULE:FREQ=MONTHLY;INTERVAL=12'] })], NOW).length, 1);
});
test('one moved occurrence of a series is not a second person', () => {
  eq(S.parseBirthdays([ev('a', 'Ann', '1980-01-02', { _bdayCal: true }), ev('a_x', 'Ann', '2024-01-05', { _bdayCal: true, recurringEventId: 'a' })], NOW).length, 1);
});
test('Feb 29 and dates still to come never get a made-up birth year', () => {
  eq(S.parseBirthdays([ev('a', 'Leap birthday', '2020-02-29', { description: 'Born 2001' })], NOW)[0].noYear, true);
  eq(S.parseBirthdays([ev('b', 'Baby birthday', '2026-12-25', { created: undefined })], NOW)[0].noYear, true);
  eq(S.parseBirthdays([ev('c', 'Leap birthday', '1996-02-29')], NOW)[0], { googleId: 'c', name: 'Leap', date: '1996-02-29', noYear: false });
});
test('born today, before noon, no birth time: zero, not minus a year', () => {
  const b = L.birthDate({ date: '2026-12-01' }), now = new Date(2026, 11, 1, 9);
  eq([L.ages(b, now).seconds, L.calendarAge(b, now).years, L.calendarAge(b, now).months, L.facts(b, now).heartbeats], [0, 0, 0, 0]);
});
test('sync keeps milestones already reached, drops ones that no longer apply', () => {
  const p = [{ id: 'a', name: 'A', date: '2000-01-01', time: null }];
  const all = S.desiredEvents(p, NOW, 'UTC', true), next = S.desiredEvents(p, NOW, 'UTC');
  const past = all.filter(e => !next.some(n => n.id === e.id));
  assert(past.length > 5);
  eq(S.planCalendar(next, all, all).remove, []);
  eq(S.planCalendar([], all, []).remove.length, all.length);
  const moved = [{ ...past[0], start: { date: '1999-01-01' }, end: { date: '1999-01-02' } }];
  eq(S.planCalendar(next, moved, all).remove, [past[0].id]);
});

// The real cloud.js against a stand-in Firebase and Google Calendar.
function cloud() {
  const src = fs.readFileSync(process.env.LC_CLOUD || path.join(__dirname, '../cloud.js'), 'utf8').replace(/import [\s\S]*?from '[^']+';/g, '');
  let people = [], cal = null, authCb, snapCb, tx = [], calls = [], applied = [], hold = null, reply = () => ({ items: [] });
  const App = { cloudChanged() {}, enterAccount() {}, leaveAccount() { people = []; }, guestDoc: () => ({ people: [] }), getDoc: () => ({ people, deleted: {} }),
    applyDoc: d => { people = d.people; applied.push(d); }, calendarId: () => cal, setCalendarId: (i, s) => { cal = i; if (!s) win.LCCloud.push(); } };
  const win = { LifeSync: S, LCApp: App, addEventListener() {} };
  let server = null, serverDoc, offline = false, yes = false;
  const asked = [];
  class GoogleAuthProvider { addScope() {} setCustomParameters() {} static credentialFromResult() { return { accessToken: 't' }; } }
  const store = {}, storage = { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
  const fetch = async (url, o) => { calls.push((o.method || 'GET') + ' ' + decodeURIComponent(url)); const j = reply(url); return { status: j ? 200 : 500, ok: !!j, json: async () => j, clone: () => ({ text: async () => '' }) }; };
  const env = { window: win, document: { addEventListener() {}, hidden: false }, navigator: { onLine: true }, localStorage: storage, sessionStorage: storage, confirm: t => { asked.push(t); return yes; }, alert() {}, fetch,
    initializeApp: () => ({}), getAuth: () => ({}), GoogleAuthProvider, signInWithPopup() {}, reauthenticateWithPopup: async () => ({}),
    onAuthStateChanged: (_, f) => { authCb = f; }, signOut: async () => {}, initializeFirestore: () => ({}), persistentLocalCache() {}, doc: (_, ...p) => p.join('/'),
    onSnapshot: (_, o, f) => { snapCb = f; return () => {}; },
    runTransaction: async (_, fn) => { const r = await fn({ get: async () => ({ exists: () => !!server, data: () => server }), set: (_, d) => { server = d; tx.push(d); } }); if (hold) await hold; return r; },
    getDocFromServer: async () => { if (offline) throw new Error('unavailable'); const d = serverDoc === undefined ? server : serverDoc; return { exists: () => !!d, data: () => d }; },
    serverTimestamp: () => 0, console: { warn() {} } };
  new Function(...Object.keys(env), src)(...Object.values(env));
  const snap = (d, fromCache = false) => { server = d; snapCb({ exists: () => !!d, data: () => d, metadata: { fromCache } }); };
  return { store, asked, sayYes: () => { yes = true; }, win, App, setServer: d => { serverDoc = d; }, setOffline: () => { offline = true; }, login: u => authCb(u && { uid: u, email: 'x@example.com' }), snap, tx, calls, applied, setPeople: p => { people = p; }, setCal: c => { cal = c; }, cal: () => cal, people: () => people, setHold: p => { hold = p; }, reply: f => { reply = f; } };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const P = (id, updated = 1) => ({ id, name: id, date: '2000-01-01', time: null, died: null, updated });

// Review 2026-12-31: people added as a guest later were never offered to the account.
test('each guest person is offered once: a new one is asked about, alone', () => {
  const c = cloud(), acct = d => ({ people: d, deleted: {}, calendarId: null });
  const visit = guest => { c.App.guestDoc = () => ({ people: guest, deleted: { a: 99 } }); c.login('u'); c.snap(acct([...c.people(), P('z')])); c.login(null); };
  visit([P('a'), P('b')]);
  eq(c.asked.length, 1);
  visit([P('a'), P('b')]);
  eq(c.asked.length, 1, 'not asked again');
  c.sayYes();
  c.App.guestDoc = () => ({ people: [P('a'), P('b'), P('c')], deleted: { z: 99 } });
  c.login('u'); c.snap(acct([P('z')]));
  eq(c.asked.length, 2, 'asked about the new one');
  assert(/\(c\)/.test(c.asked[1]), c.asked[1]);
  eq(c.people().map(p => p.id), ['z', 'c'], 'only the new one is added, a guest delete removes nobody');
});
test('someone the account already has, or deleted, is not offered', () => {
  const c = cloud();
  c.App.guestDoc = () => ({ people: [P('a'), P('b')], deleted: {} });
  c.login('u'); c.snap({ people: [P('a')], deleted: { b: 9 }, calendarId: null });
  eq(c.asked, []);
});

test('two devices with different calendar ids do not overwrite each other forever', async () => {
  const c = cloud();
  c.login('u'); c.setPeople([P('a')]); c.setCal('mine');
  c.snap({ people: [P('a')], deleted: {}, calendarId: 'account' });
  await wait(700);
  eq([c.tx.length, c.cal()], [0, 'account']);
});
test('signing out while a save is on its way never puts account people in the guest list', async () => {
  const c = cloud();
  c.login('u'); c.snap({ people: [P('a')], deleted: {}, calendarId: null });
  let go; c.setHold(new Promise(r => { go = r; }));
  c.setPeople([P('a'), P('b', 5)]); c.win.LCCloud.push();
  await wait(700);
  c.login(null);
  go(); await wait(20);
  eq(c.people(), []);
});
test('syncing before the account has loaded touches nothing in the calendar', async () => {
  const c = cloud();
  c.login('u'); c.setCal('cal1');
  c.reply(() => ({ id: 'cal1', items: [{ id: 'lcx', start: { date: '2030-01-01' }, extendedProperties: { private: { lc: '1' } } }] }));
  await c.win.LCCloud.syncCalendar();
  eq(c.calls.filter(x => /^(DELETE|POST|PUT)/.test(x)), []);
});
test('Find birthdays searches bday and cake titles, hidden calendars', async () => {
  const c = cloud();
  c.login('u'); c.snap({ people: [], deleted: {}, calendarId: null });
  c.reply(url => /calendarList/.test(url) ? { items: [{ id: 'fam', summary: 'Family' }] }
    : /calendars\/fam/.test(url) && /q=bday/.test(url) ? { items: [ev('g', 'Grandpa bday', '1948-07-04')] }
    : /calendars\/fam/.test(url) && /q=b-day/.test(url) ? { items: [] }
    : /calendars\/fam/.test(url) && /q=birthday/.test(url) ? { items: [] }
    : /calendars\/fam/.test(url) ? { items: [ev('l', '🎂 Lily', '1999-03-03')] } : { items: [] });
  eq((await c.win.LCCloud.findBirthdays()).map(x => x.name), ['Grandpa', 'Lily']);
  assert(c.calls.some(x => /calendarList.*showHidden=true/.test(x)), 'hidden calendars');
});

// Cached snapshots: the list on screen can be empty or old while the account (server) has more.
const evs = (...ps) => S.desiredEvents(ps, new Date(), 'UTC');
const writes = c => c.calls.filter(x => /^(DELETE|POST|PUT)/.test(x));
const deletes = c => c.calls.filter(x => /^DELETE/.test(x)).length;
function calendarWith(snapDoc, serverDoc, events) {
  const c = cloud();
  c.login('u'); c.setCal('cal1'); c.snap(snapDoc, true); c.setServer(serverDoc);
  c.reply(() => ({ id: 'cal1', items: events }));
  return c;
}
const D = (people, deleted = {}) => ({ people, deleted, calendarId: 'cal1' });
test('cache miss on a fresh browser: no event is removed', async () => {
  const c = calendarWith(null, D([P('a')]), evs(P('a')));
  await c.win.LCCloud.syncCalendar();
  eq([writes(c), c.people().length], [[], 1]);
});
test('old cached list: a person added on another device keeps their events', async () => {
  const c = calendarWith(D([P('a')]), D([P('a'), P('b')]), evs(P('a'), P('b')));
  await c.win.LCCloud.syncCalendar();
  eq(writes(c), []);
});
test('account can not be read (offline): calendar untouched, and it says so', async () => {
  const c = calendarWith(D([P('a')]), null, evs(P('a'), P('b')));
  c.setOffline();
  await c.win.LCCloud.syncCalendar();
  eq(writes(c), []);
  assert(/reach your account/.test(c.win.LCCloud.calStatus), c.win.LCCloud.calStatus);
});
test('cache miss never makes a second calendar', async () => {
  const c = calendarWith(null, D([P('a')]), evs(P('a')));
  c.setCal(null);
  await c.win.LCCloud.syncCalendar();
  eq([writes(c), c.cal()], [[], 'cal1']);
});
test('nobody in the account but events in the calendar: refused', async () => {
  const c = calendarWith(D([]), D([]), evs(P('a')));
  await c.win.LCCloud.syncCalendar();
  eq(writes(c), []);
});
test('one deleted and one unknown person, list empty: refused', async () => {
  const c = calendarWith(D([]), D([], { a: 9 }), evs(P('a'), P('b')));
  await c.win.LCCloud.syncCalendar();
  eq(writes(c), []);
});
test('deleting the last person still clears their events', async () => {
  const c = calendarWith(D([], { a: 9 }), D([P('a')]), evs(P('a')));
  c.App.getDoc = () => ({ people: [], deleted: { a: 9 } });
  await c.win.LCCloud.syncCalendar();
  eq(deletes(c), evs(P('a')).length);
});
test('a person deleted on another device: their events go, the rest stay', async () => {
  const c = calendarWith(D([P('a'), P('b')]), D([P('a')], { b: 9 }), evs(P('a'), P('b')));
  const app = c.App.applyDoc; let del = {};
  c.App.applyDoc = d => { del = d.deleted; app(d); };
  c.App.getDoc = () => ({ people: c.people(), deleted: del });
  await c.win.LCCloud.syncCalendar();
  eq([deletes(c), writes(c).length], [evs(P('b')).length, evs(P('b')).length]);
});
test('auto sync after an edit still adds and removes', async () => {
  const c = calendarWith(D([P('a')]), undefined, evs(P('a')));
  await c.win.LCCloud.syncCalendar();
  c.setPeople([P('a'), P('b', 5)]); c.win.LCCloud.push();
  await wait(4300);
  eq(c.calls.filter(x => /^POST/.test(x)).length, evs(P('b')).length);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (e) { failed++; console.log('FAIL', name, '\n ', String(e.message).slice(0, 300)); }
  }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
