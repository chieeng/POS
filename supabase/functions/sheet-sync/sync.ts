import {
  type Cell,
  type GoogleTab,
  type Group,
  type Problem,
  SheetProblem,
  signIn,
  Spreadsheet,
} from './google.ts';

// SYS-05: writes the waiting rows to the store's Google files. The database keeps the lines and
// what waits (20270102000100_sheet_rows.sql, 20270102000500_sheet_months.sql); this only looks,
// then sends all changes of one look in a single request, which Google does whole or not at all.

export interface Row {
  tab: number;
  /** The line's own number, for good. In a list with months: the month times a million, plus its
   * place in that month; 0 is the month's own line, with its name and totals. */
  row: number;
  hash: string;
  cells: Cell[];
}
export interface Tab {
  tab: number;
  name: string;
  columns: [string, string][];
  /** A long list, where each month folds open and closed under its own line. */
  months: boolean;
  /** The last line the database knows Google has: of each month, or the only one. */
  lines: number[];
}
export interface Job {
  file: number;
  kind: string;
  ready: boolean;
  spreadsheet: string;
  /** The month that stays open; 13 when all months of the file are over. */
  month: number;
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

// ---- Where a line stands ------------------------------------------------------------------------

const MONTH = 1_000_000;
const monthOf = (row: number) => Math.floor(row / MONTH);
/** The first number of its month; without months the first line stands under the headings. */
const firstOf = (row: number) => monthOf(row) * MONTH || 2;

/** The line of the sheet, from 1, when `lines` are the last numbers of the months there. */
function placeOf(lines: number[], row: number): number {
  const above = lines.filter((last) => monthOf(last) < monthOf(row));
  return above.reduce((sum, last) => sum + last - firstOf(last) + 1, 2) + row - firstOf(row);
}

/** What the file says about itself, in a note that changes in the same request as its lines. So
 * after a lost answer the file still tells what it has. */
interface Note {
  /** The last month this app closed. It closes each month once; then it is up to people. */
  closed: number;
  /** The last line of each month, by tab. */
  lines: Record<string, number[]>;
}
const NOTE = 'pos-lines';

interface File {
  tabs: Map<number, GoogleTab>;
  note: Note;
}
const linesOf = (file: File, tab: Tab) => file.note.lines[tab.tab] ?? [];

/** 1 → A, 27 → AA. */
function letter(column: number): string {
  let out = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  }
  return out;
}
/** The hidden column after the last one, where every line keeps its own number. */
const marks = (tab: Tab, first: number, last: number) => {
  const column = letter(tab.columns.length + 1);
  return `'${tab.name}'!${column}${first}:${column}${last}`;
};

// ---- Looks --------------------------------------------------------------------------------------

const FORMATS: Record<string, unknown> = {
  date: { type: 'DATE', pattern: 'mmm d, yyyy' },
  month: { type: 'DATE', pattern: 'mmm yyyy' },
  money: { type: 'NUMBER', pattern: '#,##0.00' },
  // Summary is money, but for two counts: "Number of sales" and "Sale lines without a cost".
  any: { type: 'NUMBER', pattern: '#,##0.00' },
};
const SUMMARY = 1;
const COUNT_LINES = [4, 13];
const COUNT = { type: 'NUMBER', pattern: '#,##0' };
const LIGHT_BLUE = { rgbColor: { red: 0.85, green: 0.92, blue: 1 } };

const rowsOf = (tab: Tab, from: number, count: number) => ({
  sheetId: tab.tab,
  dimension: 'ROWS' as const,
  startIndex: from,
  endIndex: from + count,
});

/** One look for these lines (from 0) of one column, or of all. */
const look = (tab: Tab, from: number, count: number, format: unknown, column?: number) => ({
  repeatCell: {
    range: {
      sheetId: tab.tab,
      startRowIndex: from,
      endRowIndex: from + count,
      startColumnIndex: column ?? 0,
      endColumnIndex: (column ?? tab.columns.length) + 1,
    },
    cell: { userEnteredFormat: format },
    fields: 'userEnteredFormat',
  },
});

/** Dates and money shown as such, on the side of their heading. A new line says everything about
 * its looks: Google gives it those of a line beside it, which can be a month's. */
function formats(tab: Tab, from: number, count: number, rest: Record<string, unknown> = {}) {
  return [
    look(tab, from, count, rest),
    ...tab.columns.map(([, type], i) =>
      look(
        tab,
        from,
        count,
        {
          ...rest,
          // A month's name stands left, also over dates.
          horizontalAlignment: type === 'text' || ('textFormat' in rest && !i) ? 'LEFT' : 'RIGHT',
          ...(FORMATS[type] !== undefined && { numberFormat: FORMATS[type] }),
        },
        i,
      ),
    ),
    ...(tab.tab === SUMMARY
      ? COUNT_LINES.filter((line) => line > from && line <= from + count).flatMap((line) =>
          tab.columns.flatMap(([, type], i) =>
            type === 'any'
              ? [look(tab, line - 1, 1, { horizontalAlignment: 'RIGHT', numberFormat: COUNT }, i)]
              : [],
          ),
        )
      : []),
  ];
}
const monthLook = (tab: Tab, at: number) =>
  formats(tab, at, 1, { textFormat: { bold: true }, backgroundColorStyle: LIGHT_BLUE });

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

// ---- A new file ---------------------------------------------------------------------------------

/** The month's line has its name in the column of the dates. */
const heading = (tab: Tab, i: number) =>
  tab.months && !i && tab.columns[0][0] === 'Date' ? 'Month / Date' : tab.columns[i][0];

/** The tabs of a new file and its note, in one request: all of them or none. */
const newTabs = (tabs: Tab[], old: GoogleTab, note: Note): unknown[] => [
  ...tabs.flatMap((tab, index) => {
    const sheetId = tab.tab;
    const count = tab.columns.length;
    const column = (i: number, properties: Record<string, unknown>) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
        properties,
        fields: Object.keys(properties)[0],
      },
    });
    return [
      {
        addSheet: {
          properties: {
            sheetId,
            title: tab.name,
            index,
            gridProperties: {
              rowCount: 1000,
              columnCount: count + 1,
              frozenRowCount: 1,
              // The + and − stand at the month's line, which is above its lines.
              rowGroupControlAfter: false,
            },
          },
        },
      },
      {
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          fields: 'userEnteredValue,userEnteredFormat',
          rows: [
            {
              values: [...tab.columns.map((_, i) => heading(tab, i)), MARK].map(
                (stringValue, i) => ({
                  userEnteredValue: { stringValue },
                  userEnteredFormat: {
                    textFormat: { bold: true },
                    horizontalAlignment: tab.columns[i]?.[1] === 'text' ? 'LEFT' : 'RIGHT',
                  },
                }),
              ),
            },
          ],
        },
      },
      // Once: a width somebody sets by hand stays.
      ...tab.columns.map(([, type], i) => column(i, { pixelSize: widthOf(heading(tab, i), type) })),
      column(count, { hiddenByUser: true }),
      // Google asks "are you sure?" before somebody types in it or sorts it.
      { addProtectedRange: { protectedRange: { range: { sheetId }, warningOnly: true } } },
    ];
  }),
  { deleteSheet: { sheetId: old.sheetId } },
  {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataKey: NOTE,
        metadataValue: JSON.stringify(note),
        location: { spreadsheet: true },
        visibility: 'DOCUMENT',
      },
    },
  },
];

/** Finds our tabs by number and name; makes them in a file that is still empty. */
async function open(sheet: Spreadsheet, job: Job): Promise<File> {
  let there = await sheet.look(NOTE);
  const ours = () => job.tabs.filter((t) => there.tabs.some((g) => g.sheetId === t.tab));
  // None of ours in a new file. (All of them: they were made and the answer was lost.)
  if (!job.ready && !ours().length) {
    const only = there.tabs[0];
    if (there.tabs.length !== 1) throw new SheetProblem('not_empty');
    const title = only.title.replaceAll("'", "''");
    const [cells] = await sheet.read([`'${title}'!A1:Z${Math.min(only.rowCount, 1000)}`]);
    if (cells.some((r) => r.some((c) => c !== ''))) throw new SheetProblem('not_empty');
    await sheet.change(newTabs(job.tabs, only, { closed: job.month - 1, lines: {} }));
    there = await sheet.look(NOTE);
  }
  if (ours().length < job.tabs.length) throw new SheetProblem('tab_missing');
  const tabs = new Map(there.tabs.map((g) => [g.sheetId, g]));
  if (job.tabs.some((t) => tabs.get(t.tab)!.title !== t.name)) {
    throw new SheetProblem('tab_renamed');
  }
  // Made before the months: its lines stand elsewhere.
  if (there.note === null) throw new SheetProblem('old_form');
  return { tabs, note: JSON.parse(there.note) };
}

// ---- One look and one request -------------------------------------------------------------------

/** Every line must still carry its own number, or nothing is written: a sorted sheet is left
 * alone. Looked at are the headings, both sides of each place where a month ends, and every line
 * about to be written over. */
async function check(sheet: Spreadsheet, job: Job, file: File, batch: Row[]): Promise<void> {
  const ranges: string[] = [];
  const wanted: ((cells: Cell[]) => boolean)[] = [];
  for (const tab of job.tabs) {
    const lines = linesOf(file, tab);
    // The file must have at least what it took before.
    if (tab.lines.some((l) => !lines.some((h) => monthOf(h) === monthOf(l) && h >= l))) {
      throw new SheetProblem('lines_moved');
    }
    ranges.push(marks(tab, 1, 1));
    wanted.push(([cell]) => cell === MARK);
    lines.forEach((last, i) => {
      const at = placeOf(lines, last);
      const more = at < file.tabs.get(tab.tab)!.rowCount;
      ranges.push(marks(tab, at, more ? at + 1 : at));
      const next = i + 1 < lines.length ? firstOf(lines[i + 1]) : '';
      wanted.push((cells) => cells[0] === last && (cells[1] ?? '') === next);
      const over = batch.filter(
        (r) => r.tab === tab.tab && monthOf(r.row) === monthOf(last) && r.row <= last,
      );
      if (!over.length) return;
      const [first, end] = [over[0].row, over[over.length - 1].row];
      ranges.push(marks(tab, placeOf(lines, first), placeOf(lines, end)));
      wanted.push((cells) => over.every((r) => cells[r.row - first] === r.row));
    });
  }
  const found = await sheet.read(ranges);
  if (!wanted.every((right, i) => right(found[i].map((r) => r[0] ?? '')))) {
    throw new SheetProblem('lines_moved');
  }
}

/** Closes the months that are over, each once. The month of now is never closed here. */
function closeMonths(job: Job, file: File): unknown[] {
  const over = job.tabs.flatMap((tab) => {
    const lines = linesOf(file, tab);
    return lines
      .filter((last) => monthOf(last) > file.note.closed && monthOf(last) < job.month)
      .map((last) => groupAt(file.tabs.get(tab.tab)!, placeOf(lines, last) - 1))
      .filter((g) => g !== undefined && !g.collapsed) as Group[];
  });
  return over.map((group) => {
    group.collapsed = true;
    return fold(group.range);
  });
}
const fold = (range: Group['range']) => ({
  updateDimensionGroup: {
    dimensionGroup: { range, depth: 1, collapsed: true },
    fields: 'collapsed',
  },
});
/** The month's group around this line, from 0. None when somebody took it away. */
const groupAt = (tab: GoogleTab, at: number) =>
  tab.groups.find((g) => g.depth === 1 && g.range.startIndex <= at && at < g.range.endIndex);

/** New lines go in at the end of their month; Google moves what is below. From the last month to
 * the first, so that no place moves before its turn. */
function addLines(
  job: Job,
  file: File,
  tab: Tab,
  rows: Row[],
): { requests: unknown[]; lines: number[] } {
  const had = linesOf(file, tab);
  const lastOf = (month: number) => had.find((l) => monthOf(l) === month);
  const months = new Map<number, Row[]>();
  for (const row of rows) {
    const month = monthOf(row.row);
    if (row.row <= (lastOf(month) ?? 0)) continue;
    months.set(month, [...(months.get(month) ?? []), row]);
  }
  const requests = [...months]
    .sort(([a], [b]) => b - a)
    .flatMap(([month, fresh]) => {
      const first = fresh[0].row;
      const count = fresh.length;
      const expected = (lastOf(month) ?? firstOf(first) - 1) + 1;
      if (fresh.some((r, i) => r.row !== expected + i)) throw new Error('a line is missing');
      const at = placeOf(had, first) - 1;
      const withMonth = tab.months && first === firstOf(first);
      // Lines after other lines of the month join their group. Google widens it only when the new
      // lines take after the line before them, and shows them even when the group is closed.
      const group =
        tab.months && first > firstOf(first) + 1
          ? groupAt(file.tabs.get(tab.tab)!, at - 1)
          : undefined;
      const out: unknown[] = [
        { insertDimension: { range: rowsOf(tab, at, count), inheritFromBefore: !!group } },
        ...formats(tab, at, count),
        ...(withMonth ? monthLook(tab, at) : []),
      ];
      if (group?.collapsed) {
        out.push({
          updateDimensionProperties: {
            range: rowsOf(tab, at, count),
            properties: { hiddenByUser: true },
            fields: 'hiddenByUser',
          },
        });
      }
      // The month's first lines: they make the group, closed when the month is over.
      const inside = count - (withMonth ? 1 : 0);
      if (tab.months && first <= firstOf(first) + 1 && inside) {
        const range = rowsOf(tab, at + count - inside, inside);
        out.push({ addDimensionGroup: { range } });
        if (month < job.month) out.push(fold(range));
      }
      return out;
    });
  const lines = [
    ...had.filter((l) => !months.has(monthOf(l))),
    ...[...months.values()].map((fresh) => fresh[fresh.length - 1].row),
  ].sort((a, b) => a - b);
  return { requests, lines };
}

/** As values, never as formulas: what starts with = stays that text. An empty one clears. */
const value = (cell: Cell) =>
  cell === ''
    ? {}
    : {
        userEnteredValue: typeof cell === 'number' ? { numberValue: cell } : { stringValue: cell },
      };

function writeCells(tab: Tab, lines: number[], rows: Row[]): unknown[] {
  // Lines that follow each other go as one block.
  const blocks: { at: number; rows: Row[] }[] = [];
  for (const row of rows) {
    const at = placeOf(lines, row.row) - 1;
    const block = blocks[blocks.length - 1];
    if (block && block.at + block.rows.length === at) block.rows.push(row);
    else blocks.push({ at, rows: [row] });
  }
  return blocks.map((block) => ({
    updateCells: {
      start: { sheetId: tab.tab, rowIndex: block.at, columnIndex: 0 },
      fields: 'userEnteredValue',
      rows: block.rows.map((row) => ({ values: [...row.cells, row.row].map(value) })),
    },
  }));
}

/** Everything one look leads to. The note goes with it, so the file always says what it has. */
function changes(job: Job, file: File, batch: Row[]): unknown[] {
  const note: Note = {
    closed: Math.max(file.note.closed, job.month - 1),
    lines: { ...file.note.lines },
  };
  const requests = closeMonths(job, file);
  for (const tab of job.tabs) {
    const rows = batch.filter((r) => r.tab === tab.tab);
    if (!rows.length) continue;
    const added = addLines(job, file, tab, rows);
    note.lines[tab.tab] = added.lines;
    requests.push(...added.requests, ...writeCells(tab, added.lines, rows));
  }
  if (!requests.length && note.closed === file.note.closed) return [];
  requests.push({
    updateDeveloperMetadata: {
      dataFilters: [{ developerMetadataLookup: { metadataKey: NOTE } }],
      developerMetadata: { metadataValue: JSON.stringify(note) },
      fields: 'metadataValue',
    },
  });
  return requests;
}

async function syncFile(
  db: Database,
  job: Job,
  token: string,
  send: typeof fetch,
  started: number,
): Promise<void> {
  const sheet = new Spreadsheet(job.spreadsheet, token, send);
  while (true) {
    const file = await open(sheet, job);
    if (!job.ready) await db.markReady(job.file, job.kind);
    job.ready = true;
    const batch = await db.batch(job.file, job.kind, BATCH);
    await check(sheet, job, file, batch);
    const requests = changes(job, file, batch);
    if (requests.length) await sheet.change(requests);
    if (batch.length) {
      await db.sent(
        job.file,
        batch.map(({ tab, row, hash }) => ({ tab, row, hash })),
      );
    }
    if (batch.length < BATCH || Date.now() - started >= STOP_AFTER_MS) return;
  }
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
