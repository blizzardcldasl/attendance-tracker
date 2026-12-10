// Tests for the tracker's pure logic: compliance math, holiday rules, settings
// sync and backup import. No dependencies — run with:
//
//   node --test tests/*.test.mjs
//
// The app is a single HTML file, so this loads index.html's inline <script>
// into a Node `vm` context with a minimal stand-in DOM and a fixed "today".
// Top-level declarations (calcStats, COUNTRY_RULES, settings, Store, …) are
// then reachable through run().

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const SCRIPT = HTML.match(/<script>([\s\S]*?)<\/script>/)[1];

// "Today" for every test: Thursday 2026-12-10, midday local time.
const FIXED_NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
class FixedDate extends Date {
  constructor(...a){ if (a.length) super(...a); else super(FIXED_NOW); }
  static now(){ return FIXED_NOW; }
}

function fakeEl(){
  return {
    style: {}, dataset: {}, options: [], textContent: '', innerHTML: '', value: '', disabled: false,
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    appendChild(c){ return c; }, append(){}, remove(){}, addEventListener(){}, setAttribute(){},
    querySelectorAll(){ return []; }, querySelector(){ return null; }, scrollIntoView(){}, click(){},
  };
}

function load(){
  const els = {};
  const store = new Map();
  const ctx = {
    console: { log(){}, warn(){}, error(){}, info(){} },
    Date: FixedDate,
    alert(){}, confirm(){ return true; },
    setTimeout, clearTimeout,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
      clear: () => store.clear(),
    },
    document: {
      getElementById: id => (els[id] ||= fakeEl()),
      createElement: () => fakeEl(),
      createTextNode: () => ({}),
      addEventListener(){}, querySelector(){ return null; },
      head: fakeEl(), body: fakeEl(), visibilityState: 'visible',
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SCRIPT, ctx);
  // Values cross back as plain JSON: objects made inside the vm have other
  // prototypes, which assert.deepStrictEqual treats as different.
  const run = code => {
    const v = vm.runInContext(code, ctx);
    return v && typeof v === 'object' && typeof v.then !== 'function' ? JSON.parse(JSON.stringify(v)) : v;
  };
  // Boot leaves settings null (first run → onboarding). Give it a local profile.
  run(`settings = ensureDefaults({...DEFAULTS, storageMode:'local'}); refreshDerived();`);
  return { run, ctx, ls: store };
}

// Run fn inside the context with `settings` overridden, then rebuild derived state.
function withSettings(run, patch){
  run(`Object.assign(settings, ${JSON.stringify(patch)}); refreshDerived();`);
}

// ---------------------------------------------------------------- holidays
test('US holiday rules land on the right 2026 dates', () => {
  const { run } = load();
  const keys = run(`COUNTRY_RULES.US(2026).map(h => h.key + ' ' + h.name)`);
  for (const want of [
    '2026-01-01 New Year\'s Day',
    '2026-01-19 MLK Day',
    '2026-02-16 Presidents\' Day',
    '2026-05-25 Memorial Day',
    '2026-06-19 Juneteenth',
    '2026-07-03 Independence Day (obs.)',   // July 4 2026 is a Saturday
    '2026-09-07 Labor Day',
    '2026-10-12 Columbus Day',
    '2026-11-26 Thanksgiving',
    '2026-11-27 Day After Thanksgiving',
    '2026-12-25 Christmas',
  ]) assert.ok(keys.includes(want), `missing ${want}`);
});

test('Easter-based holidays (UK 2026, DE 2027)', () => {
  const { run } = load();
  const uk = run(`COUNTRY_RULES.UK(2026).map(h => h.key)`);
  assert.ok(uk.includes('2026-04-03'), 'Good Friday');
  assert.ok(uk.includes('2026-04-06'), 'Easter Monday');
  const de = run(`COUNTRY_RULES.DE(2027).map(h => h.key + ' ' + h.name)`);
  assert.ok(de.includes('2027-03-26 Karfreitag'));
  assert.ok(de.includes('2027-05-06 Christi Himmelfahrt'));
  assert.ok(de.includes('2027-05-17 Pfingstmontag'));
});

test('UK Christmas on a Saturday gives both substitute days', () => {
  const { run } = load();
  const keys = run(`COUNTRY_RULES.UK(2027).map(h => h.key)`);
  assert.ok(keys.includes('2027-12-27'));
  assert.ok(keys.includes('2027-12-28'));
});

test('hiding a holiday by date affects one year; by name, every year', () => {
  const { run } = load();
  withSettings(run, { country: 'US', hiddenHolidays: ['2026-10-12'], hiddenHolidayNames: [] });
  assert.equal(run(`isHol('2026-10-12')`), false);
  assert.equal(run(`isHol('2027-10-11')`), true, '2027 Columbus Day still on');
  withSettings(run, { hiddenHolidays: [], hiddenHolidayNames: ['Columbus Day', 'Independence Day'] });
  assert.equal(run(`isHol('2026-10-12')`), false);
  assert.equal(run(`isHol('2027-10-11')`), false);
  assert.equal(run(`isHol('2026-07-03')`), false, 'observed day hidden with its holiday');
});

test('custom holidays always count, even on a hidden region date', () => {
  const { run } = load();
  withSettings(run, { hiddenHolidays: ['2026-12-25'], customHolidays: [{ date: '2026-12-25', name: 'Office closed', type: 'Company' }] });
  assert.equal(run(`holidayName('2026-12-25')`), 'Office closed');
});

// ---------------------------------------------------------------- stats
test('December 2026 has 22 eligible days after US holidays', () => {
  const { run } = load();
  // 23 weekdays, minus Christmas (Fri 25th).
  assert.equal(run(`calcStats(2026, 11).elig`), 22);
});

test("an office day planned for today stays in the projection (bug 1)", () => {
  const { run } = load();
  run(`entries = {'2026-12-10': {type:'p-office', note:''}}`);
  const s = run(`calcStats(2026, 11)`);
  assert.equal(s.pOff, 1);
  assert.equal(s.cOff, 0);
  run(`entries = {'2026-12-11': {type:'p-office', note:''}}`);
  assert.equal(run(`calcStats(2026, 11).need`), s.need, 'today and tomorrow plans count the same');
});

test('past planned days do not count; confirmed office does', () => {
  const { run } = load();
  run(`entries = {
    '2026-12-08': {type:'p-office', note:''},
    '2026-12-09': {type:'s-office', note:''},
    '2026-12-14': {type:'s-office', note:''},
    '2026-12-15': {type:'s-pto', note:''},
  }`);
  const s = run(`calcStats(2026, 11)`);
  assert.equal(s.cOff, 1, 'only the confirmed past day');
  assert.equal(s.pOff, 1, 'future confirmed office counts as planned');
  assert.equal(s.elig, 21, 'PTO is excluded');
  assert.equal(s.need, Math.ceil(21 * 0.6) - 2);
});

test('custom status behaviours drive the math', () => {
  const { run } = load();
  run(`settings.statuses.push({key:'client', label:'Client Site', color:'#123456', behavior:'office'}); buildStatusIndex();`);
  run(`entries = {'2026-12-01': {type:'s-client', note:''}}`);
  assert.equal(run(`calcStats(2026, 11).cOff`), 1);
});

// ---------------------------------------------------------------- settings sync
function fakeSheet(run, remote){
  run(`
    __writes = [];
    __drops = 0;
    Store = {
      mode: 'appsscript', ready: true,
      remoteSettings: ${JSON.stringify(remote)},
      async writeSettings(p){ __writes.push(JSON.parse(JSON.stringify(p))); },
      async dropLegacySettings(){ __drops++; },
      async writeRow(k, type, note){ __writes.push({k, type, note}); return null; },
      loadWriteSeq: settingsWriteSeq,   // as if loadEntries() just ran
    };
    settings.storageMode = 'appsscript';
  `);
}
// What afterConnect() records when a fresh load of the Sheet starts.
function simulateLoad(run, remote){
  run(`Store.remoteSettings = ${JSON.stringify(remote)}; Store.loadWriteSeq = settingsWriteSeq;`);
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('Sheet settings win on load when nothing is pending', async () => {
  const { run, ls } = load();
  ls.set('az-tracker-holidays-synced-v1', 'x');
  ls.set('az-tracker-settings-synced-v1', 'x');
  fakeSheet(run, { legacy: false, data: { targetPct: 50, workdays: [1,2,3,4], hiddenHolidayNames: ['Columbus Day'] } });
  await run(`syncSettingsOnLoad()`);
  assert.equal(run(`settings.targetPct`), 50);
  assert.deepEqual(run(`settings.workdays`), [1,2,3,4]);
  assert.equal(run(`isHol('2026-10-12')`), false);
});

test('unsynced local edits are pushed, not reverted (bug 4)', async () => {
  const { run, ls } = load();
  ls.set('az-tracker-holidays-synced-v1', 'x');
  ls.set('az-tracker-settings-synced-v1', 'x');
  fakeSheet(run, { legacy: false, data: { targetPct: 60, hiddenHolidays: [] } });
  run(`settings.targetPct = 40; settings.hiddenHolidays = ['2026-10-12'];`);
  await run(`pushSettings().then(() => { Store.ready = true; })`);   // push succeeds → clears flag
  assert.equal(ls.has('az-tracker-settings-dirty-v1'), false);

  // Now a push that fails: the flag must survive, and the next load keeps local.
  run(`Store.writeSettings = async () => { throw new Error('offline'); }; settings.targetPct = 45;`);
  await run(`pushSettings()`);
  assert.equal(ls.has('az-tracker-settings-dirty-v1'), true);
  run(`Store.writeSettings = async p => { __writes.push(p); };`);
  simulateLoad(run, { legacy: false, data: { targetPct: 40 } });
  await run(`syncSettingsOnLoad()`);
  assert.equal(run(`settings.targetPct`), 45, 'local edit kept');
  assert.equal(run(`__writes.at(-1).targetPct`), 45, 'and written to the Sheet');
  assert.equal(ls.has('az-tracker-settings-dirty-v1'), false);
});

test('a legacy #holidays row is upgraded and removed (bug 6)', async () => {
  const { run, ls } = load();
  ls.set('az-tracker-holidays-synced-v1', 'x');
  fakeSheet(run, { legacy: true, data: { country: 'US', hiddenHolidays: ['2026-10-12'], customHolidays: [] } });
  run(`settings.targetPct = 70;`);
  await run(`syncSettingsOnLoad()`);
  const written = run(`__writes.at(-1)`);
  assert.equal(written.targetPct, 70, 'non-holiday fields come from this device');
  assert.deepEqual(written.hiddenHolidays, ['2026-10-12'], 'holiday fields come from the Sheet');
  assert.equal(run(`__drops`), 1);
});

test("a device's first sync adds its own custom statuses", async () => {
  const { run } = load();
  const remoteStatuses = run(`DEFAULT_STATUSES.concat([{key:'sA', label:'Client', color:'#111111', behavior:'office'}])`);
  fakeSheet(run, { legacy: false, data: { statuses: remoteStatuses } });
  run(`settings.statuses.push({key:'sB', label:'Lab', color:'#222222', behavior:'office'});`);
  await run(`syncSettingsOnLoad()`);
  const keys = run(`settings.statuses.map(s => s.key)`);
  assert.ok(keys.includes('sA') && keys.includes('sB'));
});

test('new status keys are random, not sequential', () => {
  const { run } = load();
  const a = run(`uniqueStatusKey('status', settings.statuses)`);
  const b = run(`uniqueStatusKey('status', settings.statuses)`);
  assert.match(a, /^status[a-z0-9]+$/);
  assert.notEqual(a, 'status1');
  assert.notEqual(a, b);
});

// ---------------------------------------------------------------- import
test('a backup imported in a Sheet mode is written to the Sheet (bug 3)', async () => {
  const { run } = load();
  fakeSheet(run, null);
  run(`entries = {'2026-12-01': {type:'s-office', note:''}, '2026-12-02': {type:'s-remote', note:''}};
       pendingImport = {'2026-12-01': {type:'s-office', note:''}, '2026-12-03': {type:'s-pto', note:'trip'}};`);
  await run(`applyPendingImport()`);
  const writes = run(`__writes`);
  assert.deepEqual(writes, [{ k: '2026-12-03', type: 's-pto', note: 'trip' }], 'unchanged days are skipped');
  assert.equal(run(`entries['2026-12-02'].type`), 's-remote', 'days only in the Sheet are kept');
  assert.equal(run(`entries['2026-12-03'].type`), 's-pto');
  assert.equal(run(`pendingImport`), null);
});

// ---------------------------------------------------------------- settings save race
// Codex review: an earlier save succeeding must not clear the "needs upload"
// flag for a later save that then fails.
test('overlapping saves: earlier success + later failure keeps the later edit', async () => {
  const { run, ls } = load();
  ls.set('az-tracker-holidays-synced-v1', 'x');
  ls.set('az-tracker-settings-synced-v1', 'x');
  fakeSheet(run, { legacy: false, data: { targetPct: 60 } });
  run(`__pending = [];
       Store.writeSettings = p => new Promise((res, rej) => __pending.push({t: p.targetPct, res, rej}));`);
  run(`settings.targetPct = 40; __j1 = pushSettings();`);
  await tick();                                     // first write (40) is now in flight
  assert.equal(run(`__pending[0].t`), 40);
  run(`settings.targetPct = 45; __j2 = pushSettings();`);
  await tick();
  assert.equal(run(`__pending.length`), 1, 'second write waits for the first');
  run(`__pending[0].res()`);
  await run(`__j1`);
  await tick();
  assert.equal(run(`__pending.length`), 2);
  assert.equal(run(`__pending[1].t`), 45, 'queued save sends the newest settings');
  run(`__pending[1].rej(new Error('offline'))`);
  await run(`__j2`);
  assert.ok(ls.has('az-tracker-settings-dirty-v1'), 'later edit still flagged for upload');

  // Next load sees the Sheet at 40: it must push 45, not revert to 40.
  run(`Store.writeSettings = async p => { __writes.push(p); };`);
  simulateLoad(run, { legacy: false, data: { targetPct: 40 } });
  await run(`syncSettingsOnLoad()`);
  assert.equal(run(`settings.targetPct`), 45);
  assert.equal(run(`__writes.at(-1).targetPct`), 45);
  assert.equal(ls.has('az-tracker-settings-dirty-v1'), false);
});

test('an edit made during a save stays flagged after that save succeeds', async () => {
  const { run, ls } = load();
  fakeSheet(run, { legacy: false, data: {} });
  run(`__pending = [];
       Store.writeSettings = p => new Promise((res, rej) => __pending.push({t: p.targetPct, res, rej}));`);
  run(`settings.targetPct = 40; __j1 = pushSettings();`);
  await tick();
  run(`settings.targetPct = 45; markSyncDirty();`);   // e.g. a push that couldn't start
  run(`__pending[0].res()`);
  await run(`__j1`);
  assert.ok(ls.has('az-tracker-settings-dirty-v1'));
});

test('background refresh waits while a settings save is pending', async () => {
  const { run } = load();
  fakeSheet(run, { legacy: false, data: {} });
  run(`__loads = 0; Store.loadEntries = async () => { __loads++; };
       __pending = []; Store.writeSettings = p => new Promise(res => __pending.push(res));
       lastLoadAt = 0; settings.targetPct = 40; __j = pushSettings();`);
  await run(`refreshFromSheet()`);
  assert.equal(run(`__loads`), 0, 'refresh skipped during the save');
  run(`__pending[0](); `);
  await run(`__j`);
  run(`Store.writeSettings = async () => {};`);   // later writes succeed at once
  await run(`refreshFromSheet()`);
  assert.equal(run(`__loads`), 1, 'refresh runs once the save has landed');
});

test('a load that overlapped a successful save does not revert it', async () => {
  const { run, ls } = load();
  ls.set('az-tracker-holidays-synced-v1', 'x');
  ls.set('az-tracker-settings-synced-v1', 'x');
  fakeSheet(run, { legacy: false, data: { targetPct: 60 } });
  simulateLoad(run, { legacy: false, data: { targetPct: 60 } });   // load began, saw 60
  run(`settings.targetPct = 45;`);
  await run(`pushSettings()`);                                     // save of 45 lands mid-load
  const writes = run(`__writes.length`);
  await run(`syncSettingsOnLoad()`);                               // load finishes
  assert.equal(run(`settings.targetPct`), 45);
  assert.equal(run(`__writes.length`), writes, 'nothing left to upload');
});
