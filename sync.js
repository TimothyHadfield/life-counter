// Life Counter — pure sync + Google Calendar planning. No network here, so Node tests can load it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lifecalc.js'));
  else root.LifeSync = factory(root.LifeCalc);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  // ---------- account data merge ----------
  // A doc is {people: [{id, ..., updated}], deleted: {id: ms}}.
  // Newest edit of each person wins; a delete newer than the person's last edit removes them.
  function mergeDocs(a, b) {
    a = a || {}; b = b || {};
    const deleted = { ...(a.deleted || {}) };
    for (const [id, t] of Object.entries(b.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
    const byId = new Map();
    for (const p of [...(a.people || []), ...(b.people || [])]) {
      const cur = byId.get(p.id);
      if (!cur || (p.updated || 0) > (cur.updated || 0)) byId.set(p.id, p);
    }
    const order = [...(a.people || []), ...(b.people || [])].map(p => p.id);
    const people = [...new Set(order)].map(id => byId.get(id)).filter(p => !(deleted[p.id] >= (p.updated || 0)));
    return { people, deleted };
  }

  function sameDoc(a, b) {
    return JSON.stringify(mergeDocs(a, {}).people) === JSON.stringify(mergeDocs(b, {}).people)
      && JSON.stringify(sortKeys(a.deleted || {})) === JSON.stringify(sortKeys(b.deleted || {}));
  }
  function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort()); }

  // ---------- calendar events ----------
  // Google event ids: lowercase a–v and 0–9, 5–1024 chars. Hex is a subset.
  function hash32(s, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
  function eventId(personId, key) {
    const s = personId + '|' + key;
    return 'lc' + hash32(s, 2166136261) + hash32(s, 3735928559) + hash32(s, 374761393);
  }

  function pad(n) { return String(n).padStart(2, '0'); }
  function dayStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

  // Every future milestone (including "would have" ones) as a Google event body.
  function desiredEvents(people, now, timeZone, withPast) {
    const out = [];
    for (const p of people) {
      if (p.noYear) continue;
      const birth = L.birthDate(p);
      for (const m of L.milestones(birth)) {
        if (!withPast && m.date <= now) continue;
        const ev = {
          id: eventId(p.id, m.key),
          summary: L.eventTitle(p, m),
          description: 'From Life Counter',
          extendedProperties: { private: { lc: '1', person: p.id, key: m.key } },
          transparency: 'transparent',
        };
        if (m.timed && p.time) {
          ev.start = { dateTime: m.date.toISOString(), timeZone };
          ev.end = { dateTime: new Date(m.date.getTime() + 15 * 60000).toISOString(), timeZone };
        } else {
          ev.start = { date: dayStr(m.date) };
          ev.end = { date: dayStr(L.addDays(m.date, 1)) };
        }
        out.push(ev);
      }
    }
    return out;
  }

  function startKey(s) {
    if (!s) return '';
    return s.date || new Date(s.dateTime).toISOString();
  }

  // Compare what's in the Life Counter calendar with what should be there.
  // Only events carrying our private "lc" mark are ever touched. `all` (desiredEvents with past ones)
  // keeps milestones already reached: without it every sync deleted them from the calendar.
  function planCalendar(desired, existing, all) {
    const reached = new Map((all || []).map(e => [e.id, e]));
    const mine = existing.filter(e => e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private.lc === '1');
    const have = new Map(mine.map(e => [e.id, e]));
    const want = new Map(desired.map(e => [e.id, e]));
    const insert = [], update = [], remove = [];
    for (const e of desired) {
      const cur = have.get(e.id);
      if (!cur) insert.push(e);
      else if (cur.summary !== e.summary || startKey(cur.start) !== startKey(e.start)) update.push(e);
    }
    for (const e of mine) {
      const r = reached.get(e.id);
      if (!want.has(e.id) && !(r && startKey(r.start) === startKey(e.start))) remove.push(e.id);
    }
    return { insert, update, remove };
  }

  // ---------- birthdays found in Google Calendar ----------
  const BIRTHDAY_WORDS = ['birthday', 'bday', 'b-day', '🎂'];
  const BDAY = /\b(?:birthday|bday|b-day)\b|🎂/i;
  const NAME_RE = /^(.*?)\s+(?:birthday|bday|b-day)\b.*$/i;
  const ORDINAL = /\s+(?:\d{1,3}(?:st|nd|rd|th)|sweet sixteen)$/i;
  const own = s => s.replace(/['’]s$/i, '').replace(/(s)['’]$/i, '$1'); // Wes's -> Wes, James' -> James
  function nameFrom(summary) {
    // Drop emoji and decoration ("🎂 Wes's Birthday!!") but keep letters, digits, apostrophes, dots, hyphens.
    const s = (summary || '').replace(/[^\p{L}\p{N}'’.\- ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const of = s.match(/^(?:happy\s+)?(?:birthday|bday|b-day)\s+(?:of|for)\s+(.+)$/i);
    if (of) return own(of[1].trim());
    const m = s.match(NAME_RE);
    const before = m ? own(m[1].trim().replace(ORDINAL, '').trim()) : '';
    if (before && !/^happy$/i.test(before)) return before;
    const n = s.replace(/^happy\s+/i, '').replace(/\b(?:birthday|bday|b-day)\b/i, '').replace(/^[\s\-–.]+|[\s\-–.]+$/g, '').trim();
    return n || null;
  }

  // Birth year written in the description, e.g. "Born November 8, 2001".
  function yearFromText(text, now) {
    const m = String(text || '').match(/\bborn\b[^\n]*?\b(1[89]\d\d|20\d\d)\b/i);
    const y = m && Number(m[1]);
    return y && y <= now.getFullYear() ? y : null;
  }

  // Birth year in the title, e.g. "Mom's Birthday (1970)". Only a year before the event was made.
  function yearFromTitle(summary, createdYear, now) {
    const m = String(summary || '').match(/\b(19\d\d|20\d\d)\b/);
    const y = m && Number(m[1]);
    return y && y < (createdYear || now.getFullYear()) ? y : null;
  }

  // items: Calendar API events (series masters). An item with _bdayCal came from a calendar
  // named for birthdays, so every event in it counts. Returns [{googleId, name, date, noYear}].
  function parseBirthdays(items, now) {
    const seen = new Map(), out = [];
    for (const e of items || []) {
      if (!e || e.status === 'cancelled' || !e.start || e.recurringEventId) continue;
      const isBirthdayType = e.eventType === 'birthday';
      if (isBirthdayType && e.birthdayProperties && e.birthdayProperties.type && e.birthdayProperties.type !== 'birthday') continue;
      if (!isBirthdayType && !e._bdayCal) {
        if (!BDAY.test(e.summary || '')) continue;
        if (!(e.recurrence || []).some(r => /FREQ=YEARLY|FREQ=MONTHLY(?=.*INTERVAL=12\b)/.test(r))) continue;
      }
      let raw = e.start.date || (e.start.dateTime || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) continue;
      const name = nameFrom(e.summary);
      if (!name) continue;
      let year = Number(raw.slice(0, 4));
      const createdYear = e.created ? new Date(e.created).getFullYear() : null;
      const written = yearFromText(e.description, now) || yearFromTitle(e.summary, createdYear, now);
      let noYear;
      if (written) { year = written; raw = written + raw.slice(4); noYear = false; }
      else {
        // A series that starts the year it was made (or later), or before 1900, has no real birth year.
        noYear = year < 1900 || year > now.getFullYear() || (createdYear !== null && year >= createdYear);
      }
      // Feb 29 with a year that has none, or a day still to come, can't be the birth date.
      if (!noYear && (!realDate(raw) || L.isFutureDay(raw, now))) noYear = true;
      const key = name.toLowerCase() + raw.slice(4);
      // The same birthday from two calendars: keep the one that knows the year.
      const had = seen.get(key);
      if (had) { if (had.noYear && !noYear) Object.assign(had, { googleId: e.id, date: raw, noYear }); continue; }
      const row = { googleId: e.id, name, date: raw, noYear };
      seen.set(key, row);
      out.push(row);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // Is this found birthday already in the app?
  function alreadyHave(people, found) {
    return people.some(p => (p.googleId && p.googleId === found.googleId)
      || (p.name.toLowerCase() === found.name.toLowerCase() && p.date.slice(5) === found.date.slice(5)));
  }

  // Which of the user's calendars to search, and how. Skips holidays/sports (#…v.calendar.google.com)
  // and the app's own calendar. 'all' = a calendar named for birthdays; 'search' = look for "birthday".
  function birthdayCalendars(list, ownId) {
    return (list || []).filter(c => c && c.id && c.id !== ownId && c.id !== 'primary' && !c.primary
      && !/#.*@group\.v\.calendar\.google\.com$/.test(c.id))
      .map(c => ({ id: c.id, mode: /birthdays?\b|bdays?\b|🎂/i.test(c.summaryOverride || c.summary || '') ? 'all' : 'search' }));
  }

  // ---------- JSON backup import ----------
  // A backup file can come from anyone, so only well-formed fields get in (ids, times and dates
  // end up inside HTML attributes). Same rules as the add/edit form. Returns the people to add.
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/, ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  function realDate(s) {
    if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number), t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
  }
  function cleanImport(data, haveIds, now, makeId) {
    const have = new Set(haveIds), out = [];
    for (const p of (data && Array.isArray(data.people) ? data.people : [])) {
      if (!p || !p.name || !realDate(p.date) || L.isFutureDay(p.date, now)) continue;
      const id = typeof p.id === 'string' && ID_RE.test(p.id) ? p.id : makeId();
      if (have.has(id)) continue;
      have.add(id);
      const time = typeof p.time === 'string' && TIME_RE.test(p.time) ? p.time : null;
      const died = realDate(p.died) && p.died >= p.date && !L.isFutureDay(p.died, now) ? p.died : null;
      out.push({ id, name: String(p.name).slice(0, 40), date: p.date, time, died });
    }
    return out;
  }

  return { mergeDocs, sameDoc, eventId, desiredEvents, planCalendar, nameFrom, parseBirthdays, alreadyHave, birthdayCalendars, BIRTHDAY_WORDS, realDate, cleanImport };
});
