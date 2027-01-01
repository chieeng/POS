// A Google Sheets small enough to read, for the tests only (never deployed: index.ts does not
// import it). It keeps to what the real one does where it matters here: cells past the grid are
// refused, a tab is found by its name, trailing empty cells are left out, RAW text stays text.
type Cell = string | number;
interface Tab {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
  cells: Map<string, Cell>;
  widths: number[];
  sides: string[];
  /** How numbers show, by the lines and the column they were asked for. */
  patterns: { from: number; to: number; column: number; pattern: string }[];
}

/** The changes to tabs that the function asks for, as far as the fake follows them. */
interface Change {
  addSheet?: {
    properties: {
      sheetId: number;
      title: string;
      gridProperties: { rowCount: number; columnCount: number };
    };
  };
  deleteSheet?: { sheetId: number };
  updateCells?: {
    start: { sheetId: number };
    rows: { values: { userEnteredValue: { stringValue: string } }[] }[];
  };
  appendDimension?: { sheetId: number; length: number };
  updateDimensionProperties?: {
    range: { sheetId: number; startIndex: number };
    properties: { pixelSize?: number };
  };
  repeatCell?: {
    range: {
      sheetId: number;
      startRowIndex?: number;
      endRowIndex?: number;
      startColumnIndex: number;
    };
    cell: {
      userEnteredFormat: { horizontalAlignment?: string; numberFormat?: { pattern: string } };
    };
  };
  createDeveloperMetadata?: { developerMetadata: { metadataKey: string } };
}

const column = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

export class FakeGoogle {
  tabs: Tab[] = [
    {
      sheetId: 0,
      title: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: new Map(),
      widths: [],
      sides: [],
      patterns: [],
    },
  ];
  /** Notes an app leaves on a file; people do not see them. */
  notes: string[] = [];
  calls: string[] = [];
  /** What the next calls that match answer instead. */
  fail: { match: RegExp; status: number; body?: unknown; after?: boolean } | null = null;

  tab(title: string): Tab {
    const tab = this.tabs.find((t) => t.title === title);
    if (!tab) throw new Error(`no tab ${title}`);
    return tab;
  }

  /** How a number in this cell shows: what was asked last wins. */
  pattern(title: string, row: number, column: number): string | undefined {
    return this.tab(title).patterns.findLast(
      (p) => p.column === column && p.from <= row && row <= p.to,
    )?.pattern;
  }

  row(title: string, row: number): Cell[] {
    const tab = this.tab(title);
    return Array.from(
      { length: tab.columnCount },
      (_, c) => tab.cells.get(`${row}:${c + 1}`) ?? '',
    );
  }

  #range(a1: string) {
    const match = /^'(.+)'!([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(a1);
    const tab = match && this.tabs.find((t) => t.title === match[1]);
    if (!match || !tab) return null;
    const range = { tab, c1: column(match[2]), r1: +match[3], c2: column(match[4]), r2: +match[5] };
    return range.r2 > tab.rowCount || range.c2 > tab.columnCount ? null : range;
  }

  #batchUpdate(requests: Change[]): boolean {
    for (const request of requests) {
      if (request.addSheet) {
        const p = request.addSheet.properties;
        if (this.tabs.some((t) => t.title === p.title || t.sheetId === p.sheetId)) return false;
        this.tabs.push({
          sheetId: p.sheetId,
          title: p.title,
          rowCount: p.gridProperties.rowCount,
          columnCount: p.gridProperties.columnCount,
          cells: new Map(),
          widths: [],
          sides: [],
          patterns: [],
        });
      } else if (request.deleteSheet) {
        const { sheetId } = request.deleteSheet;
        this.tabs = this.tabs.filter((t) => t.sheetId !== sheetId);
      } else if (request.updateCells) {
        const { start, rows } = request.updateCells;
        const tab = this.tabs.find((t) => t.sheetId === start.sheetId)!;
        rows[0].values.forEach((v, i: number) =>
          tab.cells.set(`1:${i + 1}`, v.userEnteredValue.stringValue),
        );
      } else if (request.appendDimension) {
        const { sheetId, length } = request.appendDimension;
        this.tabs.find((t) => t.sheetId === sheetId)!.rowCount += length;
      } else if (request.updateDimensionProperties) {
        const { range, properties } = request.updateDimensionProperties;
        const tab = this.tabs.find((t) => t.sheetId === range.sheetId)!;
        if (properties.pixelSize) tab.widths[range.startIndex] = properties.pixelSize;
      } else if (request.repeatCell) {
        const { range, cell } = request.repeatCell;
        const tab = this.tabs.find((t) => t.sheetId === range.sheetId)!;
        const side = cell.userEnteredFormat.horizontalAlignment;
        if (side) tab.sides[range.startColumnIndex] = side;
        const pattern = cell.userEnteredFormat.numberFormat?.pattern;
        if (pattern) {
          tab.patterns.push({
            from: (range.startRowIndex ?? 0) + 1,
            to: range.endRowIndex ?? Infinity,
            column: range.startColumnIndex + 1,
            pattern,
          });
        }
      } else if (request.createDeveloperMetadata) {
        this.notes.push(request.createDeveloperMetadata.developerMetadata.metadataKey);
      }
    }
    return true;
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
          const values: Cell[][] = [];
          for (let row = r!.r1; row <= r!.r2; row++) {
            const cells: Cell[] = [];
            for (let c = r!.c1; c <= r!.c2; c++) cells.push(r!.tab.cells.get(`${row}:${c}`) ?? '');
            while (cells.length && cells.at(-1) === '') cells.pop();
            values.push(cells);
          }
          while (values.length && !values.at(-1)!.length) values.pop();
          return values.length ? { values } : {};
        }),
      });
    }
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (url.pathname.endsWith('/values:batchUpdate')) {
      // A formula would be worked out here: the tests must never see that.
      if (body.valueInputOption !== 'RAW') throw new Error('not RAW');
      const all = body.data.map((d: { range: string }) => this.#range(d.range));
      if (all.includes(null)) return bad();
      body.data.forEach((d: { values: Cell[][] }, i: number) =>
        d.values.forEach((cells, r) =>
          cells.forEach((cell, c) => {
            const key = `${all[i].r1 + r}:${all[i].c1 + c}`;
            if (cell === '') all[i].tab.cells.delete(key);
            else all[i].tab.cells.set(key, cell);
          }),
        ),
      );
      return Response.json({});
    }
    if (url.pathname.endsWith(':batchUpdate')) {
      return this.#batchUpdate(body.requests) ? Response.json({}) : bad();
    }
    return Response.json({
      // Google leaves an empty list out.
      ...(this.notes.length && {
        developerMetadata: this.notes.map((metadataKey) => ({ metadataKey })),
      }),
      sheets: this.tabs.map((t) => ({
        properties: {
          sheetId: t.sheetId,
          title: t.title,
          gridProperties: { rowCount: t.rowCount, columnCount: t.columnCount },
        },
      })),
    });
  }
}
