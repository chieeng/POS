// A Google Sheets small enough to read, for the tests only (never deployed: index.ts does not
// import it). It keeps to what the real one does where it matters here; what its pages do not say
// (a new line beside a closed group) was tried on a real file on Jan 2, 2027: the group widens
// only with inheritFromBefore, stays closed, and the new line is not hidden.
type Cell = string | number;
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
interface Look {
  numberFormat?: { pattern: string };
  horizontalAlignment?: string;
  textFormat?: { bold: boolean };
}
interface Line {
  cells: Cell[];
  looks: Look[];
  hidden: boolean;
}
interface Group {
  start: number;
  end: number;
  collapsed: boolean;
}
interface Tab {
  sheetId: number;
  title: string;
  columnCount: number;
  lines: Line[];
  widths: number[];
  groups: Group[];
}

const column = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const line = (): Line => ({ cells: [], looks: [], hidden: false });
const empty = (sheetId: number, title: string, rows: number, columnCount: number): Tab => ({
  sheetId,
  title,
  columnCount,
  lines: Array.from({ length: rows }, line),
  widths: [],
  groups: [],
});

export class FakeGoogle {
  tabs: Tab[] = [empty(0, 'Sheet1', 1000, 26)];
  /** Notes an app leaves on a file; people do not see them. */
  notes: Record<string, string> = {};
  calls: string[] = [];
  /** The last changes asked for. */
  asked: Json[] = [];
  /** What the next calls that match answer instead. */
  fail: { match: RegExp; status: number; body?: unknown; after?: boolean } | null = null;

  tab(title: string): Tab {
    const tab = this.tabs.find((t) => t.title === title);
    if (!tab) throw new Error(`no tab ${title}`);
    return tab;
  }

  /** The cells of a line, counted from 1 as people see it. */
  row(title: string, row: number): Cell[] {
    const tab = this.tab(title);
    return Array.from({ length: tab.columnCount }, (_, c) => tab.lines[row - 1].cells[c] ?? '');
  }

  /** The lines with something in them, without their number. */
  shown(title: string): Cell[][] {
    const { lines, columnCount } = this.tab(title);
    return lines
      .filter((l) => l.cells.some((c) => c !== undefined && c !== ''))
      .map((_, i) => this.row(title, i + 1).slice(0, columnCount - 1));
  }

  look(title: string, row: number, c: number): Look {
    return this.tab(title).lines[row - 1].looks[c - 1] ?? {};
  }

  #range(a1: string) {
    const match = /^'(.+)'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(a1);
    const tab = match && this.tabs.find((t) => t.title === match[1]);
    if (!match || !tab) return null;
    const range = { tab, c1: column(match[2]), r1: +match[3], c2: column(match[4]), r2: +match[5] };
    return range.r2 > tab.lines.length || range.c2 > tab.columnCount ? null : range;
  }

  /** One change; false when Google would refuse it, and then all of them. */
  #change(request: Json): boolean {
    const [kind] = Object.keys(request);
    const asked = request[kind];
    const of = (sheetId: number) => this.tabs.find((t) => t.sheetId === sheetId)!;
    switch (kind) {
      case 'addSheet': {
        const { sheetId, title, gridProperties: grid } = asked.properties;
        if (this.tabs.some((t) => t.title === title || t.sheetId === sheetId)) return false;
        this.tabs.push(empty(sheetId, title, grid.rowCount, grid.columnCount));
        return true;
      }
      case 'deleteSheet':
        this.tabs = this.tabs.filter((t) => t.sheetId !== asked.sheetId);
        return true;
      case 'updateCells': {
        const { start, rows, fields } = asked;
        const tab = of(start.sheetId);
        if (start.rowIndex + rows.length > tab.lines.length) return false;
        rows.forEach(({ values }: Json, r: number) =>
          values.forEach((v: Json, c: number) => {
            const at = tab.lines[start.rowIndex + r];
            const given = v.userEnteredValue;
            // A formula would be worked out here: the tests must never see that.
            if (given?.formulaValue !== undefined) throw new Error('a formula');
            at.cells[c] = given?.stringValue ?? given?.numberValue ?? '';
            if (fields.includes('userEnteredFormat')) at.looks[c] = v.userEnteredFormat;
          }),
        );
        return true;
      }
      case 'insertDimension': {
        const { startIndex: at, endIndex: end, sheetId } = asked.range;
        const tab = of(sheetId);
        const count = end - at;
        if (at > tab.lines.length || (asked.inheritFromBefore && !at)) return false;
        const beside = tab.lines[asked.inheritFromBefore ? at - 1 : at];
        tab.lines.splice(
          at,
          0,
          ...Array.from({ length: count }, () => ({
            ...line(),
            looks: [...(beside?.looks ?? [])],
          })),
        );
        for (const g of tab.groups) {
          if (g.start >= at) g.start += count;
          if (g.end > at || (g.end === at && asked.inheritFromBefore)) g.end += count;
        }
        return true;
      }
      case 'addDimensionGroup': {
        const { startIndex: start, endIndex: end, sheetId } = asked.range;
        const tab = of(sheetId);
        // Here groups never touch or cover each other.
        if (end <= start || tab.groups.some((g) => start <= g.end && g.start <= end)) return false;
        tab.groups.push({ start, end, collapsed: false });
        tab.groups.sort((a, b) => a.start - b.start);
        return true;
      }
      case 'updateDimensionGroup': {
        const { range, collapsed, depth } = asked.dimensionGroup;
        const tab = of(range.sheetId);
        const group = tab.groups.find(
          (g) => g.start === range.startIndex && g.end === range.endIndex,
        );
        if (!group || depth !== 1) return false;
        group.collapsed = collapsed;
        for (let i = group.start; i < group.end; i++) tab.lines[i].hidden = collapsed;
        return true;
      }
      case 'updateDimensionProperties': {
        const { range, properties } = asked;
        const tab = of(range.sheetId);
        if (range.dimension === 'ROWS') {
          for (let i = range.startIndex; i < range.endIndex; i++) {
            tab.lines[i].hidden = properties.hiddenByUser;
          }
        } else if (properties.pixelSize) tab.widths[range.startIndex] = properties.pixelSize;
        return true;
      }
      case 'repeatCell': {
        const { range: r, cell, fields } = asked;
        if (fields !== 'userEnteredFormat') throw new Error('only whole looks');
        for (let i = r.startRowIndex; i < r.endRowIndex; i++) {
          for (let c = r.startColumnIndex; c < r.endColumnIndex; c++) {
            of(r.sheetId).lines[i].looks[c] = cell.userEnteredFormat;
          }
        }
        return true;
      }
      case 'createDeveloperMetadata':
        this.notes[asked.developerMetadata.metadataKey] = asked.developerMetadata.metadataValue;
        return true;
      case 'updateDeveloperMetadata': {
        const key = asked.dataFilters[0].developerMetadataLookup.metadataKey;
        if (!(key in this.notes)) return false;
        this.notes[key] = asked.developerMetadata.metadataValue;
        return true;
      }
      case 'addProtectedRange':
        return true;
      default:
        throw new Error(`the fake does not know ${kind}`);
    }
  }

  /** All or nothing. */
  #batchUpdate(requests: Json[]): boolean {
    const before = structuredClone({ tabs: this.tabs, notes: this.notes });
    if (requests.every((r) => this.#change(r))) return true;
    Object.assign(this, before);
    return false;
  }

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const call = `${init?.method ?? 'GET'} ${url.host}${url.pathname}`;
    this.calls.push(call);
    const planned = this.fail?.match.test(call) ? this.fail : null;
    if (planned && !planned.after) {
      if (planned.status === 0) return Promise.reject(new TypeError('network'));
      return Promise.resolve(Response.json(planned.body ?? {}, { status: planned.status }));
    }
    const answer = this.#answer(url, call, init);
    return Promise.resolve(planned ? Response.json({}, { status: planned.status }) : answer);
  };

  #answer(url: URL, call: string, init?: RequestInit): Response {
    const bad = () => Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 });
    if (call === 'POST oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'token', expires_in: 3600 });
    }
    if (url.pathname.endsWith('/values:batchGet')) {
      const ranges = url.searchParams.getAll('ranges').map((r) => this.#range(r));
      if (ranges.includes(null)) return bad();
      return Response.json({
        valueRanges: ranges.map((r) => {
          const values = r!.tab.lines.slice(r!.r1 - 1, r!.r2).map((l) => {
            const cells = Array.from(
              { length: r!.c2 - r!.c1 + 1 },
              (_, c) => l.cells[r!.c1 - 1 + c] ?? '',
            );
            while (cells.length && cells.at(-1) === '') cells.pop();
            return cells;
          });
          while (values.length && !values.at(-1)!.length) values.pop();
          return values.length ? { values } : {};
        }),
      });
    }
    if (url.pathname.endsWith(':batchUpdate')) {
      this.asked = JSON.parse(String(init?.body)).requests;
      return this.#batchUpdate(this.asked) ? Response.json({}) : bad();
    }
    const notes = Object.entries(this.notes);
    return Response.json({
      // Google leaves an empty list, a zero and a no out.
      ...(notes.length && {
        developerMetadata: notes.map(([metadataKey, metadataValue]) => ({
          metadataKey,
          metadataValue,
        })),
      }),
      sheets: this.tabs.map((t) => ({
        properties: {
          ...(t.sheetId && { sheetId: t.sheetId }),
          title: t.title,
          gridProperties: { rowCount: t.lines.length },
        },
        ...(t.groups.length && {
          rowGroups: t.groups.map((g) => ({
            range: {
              sheetId: t.sheetId,
              dimension: 'ROWS',
              startIndex: g.start,
              endIndex: g.end,
            },
            depth: 1,
            ...(g.collapsed && { collapsed: true }),
          })),
        }),
      })),
    });
  }
}
