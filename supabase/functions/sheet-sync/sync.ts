import {
  type Cell,
  type GoogleTab,
  type Problem,
  SheetProblem,
  signIn,
  Spreadsheet,
} from './google.ts';

// SYS-05: writes the waiting rows to the store's Google files. The database keeps the lines and
// what waits (20270102000100_sheet_rows.sql); this only looks, then writes each row on its line.

export interface Row {
  tab: number;
  row: number;
  hash: string;
  /** Google has not had this line yet. */
  new: boolean;
  cells: Cell[];
}
export interface Tab {
  tab: number;
  name: string;
  columns: [string, string][];
  /** The lowest line Google has; 0 for none. */
  last: number;
}
export interface Job {
  file: number;
  kind: string;
  ready: boolean;
  spreadsheet: string;
  tabs: Tab[];
}
export interface Database {
  claim(ticket: string): Promise<Job[] | null>;
  batch(file: number, kind: string, limit: number): Promise<Row[]>;
  sent(file: number, rows: { tab: number; row: number; hash: string }[]): Promise<void>;
  markReady(file: number, kind: string): Promise<void>;
  report(file: number, kind: string, problem: Problem | null): Promise<void>;
}

const BATCH = 2000;
/** No new batch after this long: the free plan ends a call at 150 seconds. */
const STOP_AFTER_MS = 60_000;
const MARK = 'Line';

/** 1 → A, 27 → AA. */
function letter(column: number): string {
  let out = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  }
  return out;
}

const range = (tab: Tab, from: number, first: number, to: number, last: number) =>
  `'${tab.name}'!${letter(from)}${first}:${letter(to)}${last}`;
/** The hidden column after the last one, where every line keeps its own number. */
const markColumn = (tab: Tab) => tab.columns.length + 1;
const marks = (tab: Tab, first: number, last: number) =>
  range(tab, markColumn(tab), first, markColumn(tab), last);

const FORMATS: Record<string, unknown> = {
  date: { type: 'DATE', pattern: 'mmm d, yyyy' },
  month: { type: 'DATE', pattern: 'mmm yyyy' },
  money: { type: 'NUMBER', pattern: '#,##0.00' },
};

/** How the numbers of one column show, from one line on or on that line only. */
const showAs = (tab: Tab, column: number, numberFormat: unknown, line = 2, only = false) => ({
  repeatCell: {
    range: {
      sheetId: tab.tab,
      startRowIndex: line - 1,
      ...(only && { endRowIndex: line }),
      startColumnIndex: column,
      endColumnIndex: column + 1,
    },
    cell: { userEnteredFormat: { numberFormat } },
    fields: 'userEnteredFormat(numberFormat)',
  },
});

/** Dates and money are shown as such on every line the tab has now. */
const formats = (tab: Tab) =>
  tab.columns.flatMap(([, type], i) => (FORMATS[type] ? [showAs(tab, i, FORMATS[type])] : []));

/** Summary is money, but for two counts: "Number of sales" and "Sale lines without a cost". */
const COUNT_LINES = [4, 13];
const COUNT = { type: 'NUMBER', pattern: '#,##0' };
const summaryFormats = (tab: Tab) =>
  tab.columns.flatMap(([, type], i) =>
    type === 'any'
      ? [
          showAs(tab, i, FORMATS.money),
          ...COUNT_LINES.map((line) => showAs(tab, i, COUNT, line, true)),
        ]
      : [],
  );

/** Left on a file that has the looks below. Change the number when they change: every file then
 * gets them once more. In between, a width somebody set by hand stays. */
const LOOKS = 'pos-looks-2';

/** In pixels, with room for the usual longest cell and for the heading in bold. */
const WIDTHS: Record<string, number> = { date: 110, month: 90, money: 110, number: 90, any: 120 };
const TEXT_WIDTHS: Record<string, number> = {
  Total: 190,
  Receipt: 200,
  Time: 90,
  Seller: 200,
  'Paid by': 170,
  Status: 120,
  Product: 260,
  SKU: 130,
  Category: 170,
  Unit: 80,
  Active: 80,
  Store: 240,
  Name: 260,
  In: 90,
  Out: 150,
  Day: 140,
  Customer: 260,
  Method: 90,
  Phone: 130,
  Reference: 170,
  Type: 320,
  'Reason or note': 520,
  By: 200,
  'Late rule': 190,
  Flags: 380,
  Reason: 320,
};

/** A number is short, but its heading may not be. */
export const widthOf = (name: string, type: string) =>
  type in WIDTHS ? Math.max(WIDTHS[type], name.length * 7 + 24) : (TEXT_WIDTHS[name] ?? 170);

/** Every column wide enough, with its heading on the same side as its cells. */
const looks = (tabs: Tab[]): unknown[] => [
  ...tabs.flatMap(summaryFormats),
  ...tabs.flatMap((tab) =>
    tab.columns.flatMap(([name, type], i) => [
      {
        updateDimensionProperties: {
          range: { sheetId: tab.tab, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
          properties: { pixelSize: widthOf(name, type) },
          fields: 'pixelSize',
        },
      },
      {
        repeatCell: {
          range: { sheetId: tab.tab, startColumnIndex: i, endColumnIndex: i + 1 },
          cell: { userEnteredFormat: { horizontalAlignment: type === 'text' ? 'LEFT' : 'RIGHT' } },
          fields: 'userEnteredFormat(horizontalAlignment)',
        },
      },
    ]),
  ),
  {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: LOOKS,
        location: { spreadsheet: true },
        visibility: 'DOCUMENT',
      },
    },
  },
];

/** The tabs of a new file, in one request: all of them or none. */
function newTabs(tabs: Tab[], old: GoogleTab): unknown[] {
  return [
    ...tabs.flatMap((tab, index) => {
      const sheetId = tab.tab;
      return [
        {
          addSheet: {
            properties: {
              sheetId,
              title: tab.name,
              index,
              gridProperties: { rowCount: 1000, columnCount: markColumn(tab), frozenRowCount: 1 },
            },
          },
        },
        {
          updateCells: {
            start: { sheetId, rowIndex: 0, columnIndex: 0 },
            fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
            rows: [
              {
                values: [...tab.columns.map(([name]) => name), MARK].map((stringValue) => ({
                  userEnteredValue: { stringValue },
                  userEnteredFormat: { textFormat: { bold: true } },
                })),
              },
            ],
          },
        },
        ...formats(tab),
        {
          updateDimensionProperties: {
            range: {
              sheetId,
              dimension: 'COLUMNS',
              startIndex: tab.columns.length,
              endIndex: tab.columns.length + 1,
            },
            properties: { hiddenByUser: true },
            fields: 'hiddenByUser',
          },
        },
        // Google asks "are you sure?" before somebody types in it or sorts it.
        { addProtectedRange: { protectedRange: { range: { sheetId }, warningOnly: true } } },
      ];
    }),
    { deleteSheet: { sheetId: old.sheetId } },
  ];
}

/** Finds our tabs by number and name; makes them in a file that is still empty. */
async function openTabs(sheet: Spreadsheet, job: Job): Promise<Map<number, GoogleTab>> {
  let there = await sheet.tabs();
  const ours = () => job.tabs.filter((t) => there.some((g) => g.sheetId === t.tab));
  // None of ours in a new file. (All of them: they were made and the answer was lost.)
  if (!job.ready && !ours().length) {
    const only = there[0];
    if (there.length !== 1) throw new SheetProblem('not_empty');
    const title = only.title.replaceAll("'", "''");
    const [cells] = await sheet.read([`'${title}'!A1:Z${Math.min(only.rowCount, 1000)}`]);
    if (cells.some((r) => r.some((c) => c !== ''))) throw new SheetProblem('not_empty');
    await sheet.change(newTabs(job.tabs, only));
    there = await sheet.tabs();
  }
  if (ours().length < job.tabs.length) throw new SheetProblem('tab_missing');
  const found = new Map(there.map((g) => [g.sheetId, g]));
  if (job.tabs.some((t) => found.get(t.tab)!.title !== t.name)) {
    throw new SheetProblem('tab_renamed');
  }
  return found;
}

/** Every line must still carry its own number: a sorted sheet is left alone. */
async function checkLines(sheet: Spreadsheet, tabs: Tab[]): Promise<void> {
  const ranges = tabs.flatMap((t) => [
    marks(t, 1, 1),
    ...(t.last ? [marks(t, t.last, t.last)] : []),
  ]);
  const cells = (await sheet.read(ranges)).map((r) => r[0]?.[0] ?? '');
  const expected = tabs.flatMap((t) => [MARK, ...(t.last ? [t.last] : [])]);
  if (expected.some((value, i) => cells[i] !== value)) throw new SheetProblem('lines_moved');
}

async function writeRows(
  sheet: Spreadsheet,
  tabs: { tab: Tab; rows: Row[] }[],
  found: Map<number, GoogleTab>,
): Promise<void> {
  const grow = tabs.flatMap(({ tab, rows }) => {
    const grid = found.get(tab.tab)!;
    const need = rows[rows.length - 1].row - grid.rowCount;
    if (need <= 0) return [];
    // Some room to spare, so this is not needed every time.
    const length = need + 1000;
    grid.rowCount += length;
    return [{ appendDimension: { sheetId: tab.tab, dimension: 'ROWS', length } }, ...formats(tab)];
  });
  if (grow.length) await sheet.change(grow);

  // The numbers of the lines about to be written. A new line is empty, or has its own number when
  // Google took it before and the answer was lost.
  const now = await sheet.read(
    tabs.map(({ tab, rows }) => marks(tab, rows[0].row, rows[rows.length - 1].row)),
  );
  tabs.forEach(({ rows }, i) => {
    for (const row of rows) {
      const mark = now[i][row.row - rows[0].row]?.[0] ?? '';
      if (mark !== row.row && !(row.new && mark === '')) throw new SheetProblem('lines_moved');
    }
  });

  await sheet.write(
    tabs.flatMap(({ tab, rows }) => {
      // Lines that follow each other go as one block.
      const blocks: Row[][] = [];
      for (const row of rows) {
        const block = blocks[blocks.length - 1];
        if (block && block[block.length - 1].row === row.row - 1) block.push(row);
        else blocks.push([row]);
      }
      return blocks.map((block) => ({
        range: range(tab, 1, block[0].row, markColumn(tab), block[block.length - 1].row),
        values: block.map((row) => [...row.cells, row.row]),
      }));
    }),
  );
}

async function copyRows(
  db: Database,
  job: Job,
  sheet: Spreadsheet,
  found: Map<number, GoogleTab>,
  started: number,
): Promise<void> {
  while (Date.now() - started < STOP_AFTER_MS) {
    const batch = await db.batch(job.file, job.kind, BATCH);
    if (!batch.length) return;
    const tabs = job.tabs
      .map((tab) => ({ tab, rows: batch.filter((r) => r.tab === tab.tab) }))
      .filter((t) => t.rows.length);
    await writeRows(sheet, tabs, found);
    await db.sent(
      job.file,
      batch.map(({ tab, row, hash }) => ({ tab, row, hash })),
    );
    if (batch.length < BATCH) return;
  }
}

async function syncFile(
  db: Database,
  job: Job,
  token: string,
  send: typeof fetch,
  started: number,
): Promise<void> {
  const sheet = new Spreadsheet(job.spreadsheet, token, send);
  const found = await openTabs(sheet, job);
  if (!job.ready) await db.markReady(job.file, job.kind);
  await checkLines(sheet, job.tabs);
  await copyRows(db, job, sheet, found, started);
  // After the rows, so that looks never hold one back.
  if (!sheet.notes.includes(LOOKS)) await sheet.change(looks(job.tabs));
}

export async function handle(
  request: Request,
  { db, key, fetch: send }: { db: Database; key: string | undefined; fetch: typeof fetch },
): Promise<Response> {
  const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
  const ticket = body?.ticket;
  const jobs =
    typeof ticket === 'string' && /^[0-9a-f]{64}$/.test(ticket) ? await db.claim(ticket) : null;
  if (!jobs) return new Response(null, { status: 401 });

  const started = Date.now();
  let token: Promise<string> | undefined;
  for (const job of jobs) {
    let problem: Problem | null = null;
    try {
      token ??= signIn(key, send);
      await syncFile(db, job, await token, send, started);
    } catch (error) {
      problem = error instanceof SheetProblem ? error.problem : 'app_error';
      // One word, never what Google or the key says.
      console.error(`sheet-sync: ${job.kind} ${problem}`);
    }
    // One file in trouble does not stop the other.
    await db.report(job.file, job.kind, problem);
  }
  return new Response(null, { status: 200 });
}
