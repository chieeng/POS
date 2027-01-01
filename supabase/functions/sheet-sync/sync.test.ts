import { assert, assertEquals } from '@std/assert';
import { FakeGoogle } from './fake-google.ts';
import { handle, type Database, type Job, type Row, widthOf } from './sync.ts';

const TICKET = 'a'.repeat(64);
const pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
// Made here for this run: a key that opens nothing.
const KEY = JSON.stringify({
  client_email: 'robot@example.test',
  private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----\n`,
});

const COLUMNS: Record<number, [string, string][]> = {
  1: [
    ['Total', 'text'],
    ['Today', 'any'],
    ['This month', 'any'],
  ],
  6: [
    ['Receipt', 'text'],
    ['Date', 'date'],
    ['Total', 'money'],
  ],
  8: [
    ['SKU', 'text'],
    ['Name', 'text'],
  ],
};
const NAMES: Record<number, string> = { 1: 'Summary', 6: 'Sales', 8: 'Products' };

/** The database's side, as its own tests hold it to (630_sheet_rows.sql). */
class FakeDatabase implements Database {
  ready = false;
  tabs = [6, 8];
  rows: Row[] = [];
  reports: (string | null)[] = [];
  claimed = 0;
  claim(ticket: string): Promise<Job[] | null> {
    this.claimed++;
    if (ticket !== TICKET) return Promise.resolve(null);
    return Promise.resolve([
      {
        file: 1,
        kind: 'store',
        ready: this.ready,
        spreadsheet: 'STOREFILE000000000000000',
        tabs: this.tabs.map((tab) => ({
          tab,
          name: NAMES[tab],
          columns: COLUMNS[tab],
          last: Math.max(0, ...this.rows.filter((r) => r.tab === tab && !r.new).map((r) => r.row)),
        })),
      },
    ]);
  }
  batch(_file: number, _kind: string, limit: number): Promise<Row[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.cells)
        .sort((a, b) => a.tab - b.tab || a.row - b.row)
        .slice(0, limit),
    );
  }
  sent(_file: number, taken: { tab: number; row: number; hash: string }[]): Promise<void> {
    for (const t of taken) {
      const row = this.rows.find((r) => r.tab === t.tab && r.row === t.row)!;
      row.new = false;
      if (row.hash === t.hash) row.cells = null as unknown as Row['cells'];
    }
    return Promise.resolve();
  }
  markReady(): Promise<void> {
    this.ready = true;
    return Promise.resolve();
  }
  report(_file: number, _kind: string, problem: string | null): Promise<void> {
    this.reports.push(problem);
    return Promise.resolve();
  }
  put(tab: number, row: number, cells: (string | number)[]) {
    const old = this.rows.find((r) => r.tab === tab && r.row === row);
    const hash = crypto.randomUUID();
    if (old) Object.assign(old, { cells, hash });
    else this.rows.push({ tab, row, hash, new: true, cells });
  }
}

const post = (body: unknown) =>
  new Request('http://x/sheet-sync', { method: 'POST', body: JSON.stringify(body) });

async function run(db: FakeDatabase, google: FakeGoogle, key: string | undefined = KEY) {
  const response = await handle(post({ ticket: TICKET }), { db, key, fetch: google.fetch });
  return { status: response.status, body: await response.text(), last: db.reports.at(-1) };
}

async function filled(...more: number[]) {
  const db = new FakeDatabase();
  db.tabs = [...more, ...db.tabs];
  const google = new FakeGoogle();
  db.put(6, 2, ['R-1', 46388, 150]);
  db.put(6, 3, ['R-2', 46388, 75.5]);
  db.put(8, 2, ['S1', 'Rice']);
  await run(db, google);
  return { db, google };
}

Deno.test('a call without the right ticket does nothing', async () => {
  const db = new FakeDatabase();
  const google = new FakeGoogle();
  for (const body of [{}, { ticket: 'short' }, { ticket: 7 }, null, { ticket: 'b'.repeat(64) }]) {
    const response = await handle(post(body), { db, key: KEY, fetch: google.fetch });
    assertEquals(response.status, 401);
  }
  assertEquals(
    (await handle(new Request('http://x/'), { db, key: KEY, fetch: google.fetch })).status,
    401,
  );
  assertEquals(db.claimed, 1, 'only a ticket of the right form reaches the database');
  assertEquals(google.calls, []);
});

Deno.test('the first time it makes the tabs and fills them', async () => {
  const { db, google } = await filled();
  assertEquals(
    google.tabs.map((t) => t.title),
    ['Sales', 'Products'],
    'the empty first tab is gone',
  );
  assertEquals(google.row('Sales', 1), ['Receipt', 'Date', 'Total', 'Line']);
  assertEquals(google.row('Sales', 2), ['R-1', 46388, 150, 2], 'each line carries its number');
  assertEquals(google.row('Products', 2), ['S1', 'Rice', 2]);
  assertEquals([db.ready, db.reports], [true, [null]]);
});

const looks = (google: FakeGoogle) =>
  google.tabs.map((t) => [t.title, t.widths.length, t.sides.join(' ')]);
const LOOKS = [
  ['Sales', 3, 'LEFT RIGHT RIGHT'],
  ['Products', 2, 'LEFT LEFT'],
];

Deno.test(
  'every column gets a width, and its heading stands on the side of its cells',
  async () => {
    const { google } = await filled();
    assertEquals(looks(google), LOOKS);
    assert(google.tabs.every((t) => t.widths.every((w) => w >= 80)));
  },
);

Deno.test('Summary: money with two decimals, its two counts whole, all on the right', async () => {
  const { db, google } = await filled(1);
  const shown = () =>
    [2, 3, 4, 5, 12, 13].map((row) =>
      [2, 3].map((column) => google.pattern('Summary', row, column)),
    );
  const money = ['#,##0.00', '#,##0.00'];
  const count = ['#,##0', '#,##0'];
  // Line 4 is "Number of sales", line 13 "Sale lines without a cost" (630_sheet_rows.sql).
  assertEquals(shown(), [money, money, count, money, money, count]);
  assertEquals(google.tab('Summary').sides, ['LEFT', 'RIGHT', 'RIGHT']);
  // A file from before gets it too.
  google.notes = [];
  google.tab('Summary').patterns = [];
  await run(db, google);
  assertEquals(shown(), [money, money, count, money, money, count]);
});

Deno.test('a file from before gets its looks once, also with nothing new to write', async () => {
  const { db, google } = await filled();
  google.notes = [];
  for (const tab of google.tabs) [tab.widths, tab.sides] = [[], []];
  assertEquals((await run(db, google)).last, null);
  assertEquals(looks(google), LOOKS);
  // A width somebody changed by hand stays.
  google.tab('Sales').widths[0] = 300;
  await run(db, google);
  assertEquals([google.tab('Sales').widths[0], google.notes.length], [300, 1]);
});

Deno.test('the rows go first: looks that Google refuses hold none back', async () => {
  const { db, google } = await filled();
  google.notes = [];
  db.put(6, 4, ['R-3', 46388, 20]);
  google.fail = { match: /[^s]:batchUpdate$/, status: 503 };
  assertEquals((await run(db, google)).last, 'google_down');
  assertEquals(google.row('Sales', 4), ['R-3', 46388, 20, 4]);
  google.fail = null;
  assertEquals((await run(db, google)).last, null);
  assertEquals(google.notes.length, 1);
});

Deno.test('a name like a formula stays that text', async () => {
  const { db, google } = await filled();
  db.put(8, 3, ['S2', '=1+1']);
  await run(db, google);
  assertEquals(google.row('Products', 3), ['S2', '=1+1', 3]);
});

Deno.test('a changed row is written over its own line, a gone one is emptied', async () => {
  const { db, google } = await filled();
  db.put(6, 2, ['R-1', 46388, 0]);
  db.put(6, 3, ['', '', '']);
  await run(db, google);
  assertEquals(google.row('Sales', 2), ['R-1', 46388, 0, 2]);
  assertEquals(google.row('Sales', 3), ['', '', '', 3]);
  assertEquals(google.row('Sales', 4), ['', '', '', '']);
});

Deno.test('nothing new is a good time too, and writes nothing', async () => {
  const { db, google } = await filled();
  google.calls = [];
  assertEquals((await run(db, google)).last, null);
  assert(!google.calls.some((c) => c.endsWith('batchUpdate')));
});

Deno.test('more rows than the tab has lines: it grows', async () => {
  const { db, google } = await filled();
  for (let i = 4; i <= 4500; i++) db.put(6, i, [`R-${i}`, 46388, i]);
  assertEquals((await run(db, google)).last, null);
  assertEquals(google.row('Sales', 4500), ['R-4500', 46388, 4500, 4500]);
});

Deno.test('Google took it but the answer was lost: the same lines are written again', async () => {
  const { db, google } = await filled();
  db.put(6, 4, ['R-3', 46388, 20]);
  google.fail = { match: /values:batchUpdate$/, status: 503, after: true };
  assertEquals((await run(db, google)).last, 'google_down');
  google.fail = null;
  assertEquals((await run(db, google)).last, null);
  assertEquals(google.row('Sales', 4), ['R-3', 46388, 20, 4]);
  assertEquals(google.row('Sales', 5), ['', '', '', '']);
});

Deno.test('the tabs were made but the answer was lost: they are used, not made again', async () => {
  const db = new FakeDatabase();
  const google = new FakeGoogle();
  google.fail = { match: /[^s]:batchUpdate$/, status: 503, after: true };
  assertEquals((await run(db, google)).last, 'google_down');
  google.fail = null;
  assertEquals((await run(db, google)).last, null);
  assertEquals([google.tabs.length, db.ready], [2, true]);
});

// What people do to a sheet. Each stops the copy, changes no cell, and it goes on once undone.
const swap = (google: FakeGoogle) => {
  const tab = google.tab('Sales');
  for (let c = 1; c <= 4; c++) {
    const [a, b] = [tab.cells.get(`2:${c}`)!, tab.cells.get(`3:${c}`)!];
    tab.cells.set(`2:${c}`, b).set(`3:${c}`, a);
  }
};
for (const [what, problem, change, undo] of [
  [
    'a renamed tab',
    'tab_renamed',
    (g) => void (g.tab('Sales').title = 'Benta'),
    (g) => void (g.tab('Benta').title = 'Sales'),
  ],
  [
    'two tabs that took each other’s name',
    'tab_renamed',
    (g) => {
      [g.tabs[0].title, g.tabs[1].title] = ['Products', 'Sales'];
    },
    (g) => {
      [g.tabs[0].title, g.tabs[1].title] = ['Sales', 'Products'];
    },
  ],
  ['a sorted tab', 'lines_moved', swap, swap],
  [
    'a deleted line',
    'lines_moved',
    (g) => void g.tab('Sales').cells.delete('3:4'),
    (g) => void g.tab('Sales').cells.set('3:4', 3),
  ],
  [
    'something typed below the last line',
    'lines_moved',
    (g) => void g.tab('Sales').cells.set('4:4', 99),
    (g) => void g.tab('Sales').cells.delete('4:4'),
  ],
  [
    'a changed first line',
    'lines_moved',
    (g) => void g.tab('Products').cells.delete('1:3'),
    (g) => void g.tab('Products').cells.set('1:3', 'Line'),
  ],
] as [string, string, (g: FakeGoogle) => void, (g: FakeGoogle) => void][]) {
  Deno.test(`${what} stops the copy and nothing is written`, async () => {
    const { db, google } = await filled();
    change(google);
    db.put(6, 2, ['R-1', 46388, 1]);
    db.put(6, 4, ['R-3', 46388, 20]);
    const before = JSON.stringify(google.tabs.map((t) => [t.title, [...t.cells]]));
    assertEquals((await run(db, google)).last, problem);
    assertEquals(JSON.stringify(google.tabs.map((t) => [t.title, [...t.cells]])), before);
    undo(google);
    assertEquals((await run(db, google)).last, null);
    assertEquals(google.row('Sales', 2), ['R-1', 46388, 1, 2]);
    assertEquals(google.row('Sales', 4), ['R-3', 46388, 20, 4]);
  });
}

Deno.test('a deleted tab stops the copy, and is not made again half empty', async () => {
  const { db, google } = await filled();
  google.tabs = google.tabs.filter((t) => t.title !== 'Products');
  db.put(6, 4, ['R-3', 46388, 20]);
  assertEquals((await run(db, google)).last, 'tab_missing');
  assertEquals([google.tabs.length, google.row('Sales', 4)[0]], [1, '']);
});

Deno.test('a file with something in it is never used', async () => {
  for (const spoil of [
    (g: FakeGoogle) => void g.tab('Sheet1').cells.set('3:2', 'my notes'),
    (g: FakeGoogle) =>
      void g.tabs.push({ ...g.tabs[0], sheetId: 9, title: 'Mine', cells: new Map() }),
  ]) {
    const db = new FakeDatabase();
    const google = new FakeGoogle();
    spoil(google);
    const tabs = google.tabs.length;
    assertEquals((await run(db, google)).last, 'not_empty');
    assertEquals(google.tabs.length, tabs);
  }
});

const disabled = { error: { details: [{ reason: 'SERVICE_DISABLED' }] } };
for (const [match, status, body, problem] of [
  [/token$/, 400, {}, 'key_refused'],
  [/token$/, 503, {}, 'google_down'],
  [/^GET sheets/, 403, {}, 'no_access'],
  [/^GET sheets/, 403, disabled, 'api_off'],
  [/^GET sheets/, 404, {}, 'not_found'],
  [/^GET sheets/, 401, {}, 'key_refused'],
  [/^GET sheets/, 429, {}, 'google_down'],
  [/^GET sheets/, 0, {}, 'google_down'],
  [/values:batchUpdate$/, 403, {}, 'no_access'],
  [/values:batchUpdate$/, 400, {}, 'refused'],
] as [RegExp, number, unknown, string][]) {
  Deno.test(
    `Google answers ${status} to ${match}: ${problem}, and the rows keep waiting`,
    async () => {
      const { db, google } = await filled();
      db.put(6, 4, ['R-3', 46388, 20]);
      google.fail = { match, status, body };
      assertEquals((await run(db, google)).last, problem);
      assertEquals((await db.batch(1, 'store', 10)).length, 1);
    },
  );
}

Deno.test('our own fault is not blamed on Google', async () => {
  const { db, google } = await filled();
  db.batch = () => Promise.reject(new Error('sheet_batch 57014'));
  assertEquals((await run(db, google)).last, 'app_error');
});

Deno.test('no key, or one that is not a key, is said and never shown', async () => {
  const lines: string[] = [];
  const { error, log } = console;
  console.error = console.log = (...parts: unknown[]) => void lines.push(parts.join(' '));
  try {
    for (const [key, problem] of [
      ['', 'no_key'],
      ['SECRET-TEXT', 'key_refused'],
      [JSON.stringify({ client_email: 'SECRET@x', private_key: 'SECRET' }), 'key_refused'],
    ]) {
      const db = new FakeDatabase();
      const result = await run(db, new FakeGoogle(), key);
      assertEquals([result.last, result.status], [problem, 200]);
      assert(!result.body.includes('SECRET'));
    }
    const { db, google } = await filled();
    google.fail = { match: /token$/, status: 400, body: { error: 'SECRET' } };
    await run(db, google);
  } finally {
    Object.assign(console, { error, log });
  }
  assert(!/SECRET|robot|PRIVATE/.test(lines.join()), lines.join());
});

Deno.test('a long heading over short numbers still fits', () => {
  assertEquals(widthOf('Amount', 'money'), 110);
  assert(widthOf('Pay before vale and additions', 'money') > 220);
  assertEquals(widthOf('Reason or note', 'text'), 520);
});
