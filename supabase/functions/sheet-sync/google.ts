// The few Google calls this needs, and what a refusal means. Nothing Google answers is passed on
// or logged: only one of these words.
export type Problem =
  | 'no_key'
  | 'key_refused'
  | 'api_off'
  | 'no_access'
  | 'not_found'
  | 'not_empty'
  | 'tab_missing'
  | 'tab_renamed'
  | 'lines_moved'
  | 'google_down'
  | 'refused'
  // Our own side, not Google's.
  | 'app_error';

export class SheetProblem extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

const TIMEOUT_MS = 30_000;

async function call(send: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await send(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new SheetProblem('google_down');
  }
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

/** A one-hour pass for the robot account, from the key kept in the function's secrets. */
export async function signIn(key: string | undefined, send: typeof fetch): Promise<string> {
  if (!key?.trim()) throw new SheetProblem('no_key');
  let assertion: string;
  try {
    const { client_email, private_key } = JSON.parse(key);
    const der = Uint8Array.from(
      atob(private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----|\s/g, '')),
      (c) => c.charCodeAt(0),
    );
    const signer = await crypto.subtle.importKey(
      'pkcs8',
      der,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const now = Math.floor(Date.now() / 1000);
    const text = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
    const claim = `${text({ alg: 'RS256', typ: 'JWT' })}.${text({
      iss: client_email,
      // Sheets only: not the rest of Drive.
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      signer,
      new TextEncoder().encode(claim),
    );
    assertion = `${claim}.${base64url(new Uint8Array(signature))}`;
  } catch {
    // The reason could quote the key.
    throw new SheetProblem('key_refused');
  }
  const response = await call(send, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const answer = await response.json().catch(() => null);
  if (response.ok && answer?.access_token) return answer.access_token;
  throw new SheetProblem(
    response.ok || response.status >= 500 || response.status === 429
      ? 'google_down'
      : 'key_refused',
  );
}

export type Cell = string | number;
export interface GoogleTab {
  sheetId: number;
  title: string;
  rowCount: number;
}

/** One Google Sheets file. */
export class Spreadsheet {
  #url: string;
  #token: string;
  #send: typeof fetch;

  constructor(id: string, token: string, send: typeof fetch) {
    this.#url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
    this.#token = token;
    this.#send = send;
  }

  async #call(path: string, body?: unknown) {
    const response = await call(this.#send, this.#url + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${this.#token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const answer = await response.json().catch(() => null);
    if (response.ok && answer) return answer;
    if (response.ok || response.status >= 500 || response.status === 429) {
      throw new SheetProblem('google_down');
    }
    if (response.status === 401) throw new SheetProblem('key_refused');
    if (response.status === 403) {
      const reasons = answer?.error?.details ?? [];
      throw new SheetProblem(
        Array.isArray(reasons) && reasons.some((d) => d?.reason === 'SERVICE_DISABLED')
          ? 'api_off'
          : 'no_access',
      );
    }
    throw new SheetProblem(response.status === 404 ? 'not_found' : 'refused');
  }

  /** The names of the notes this app left on the file. People do not see them. */
  notes: string[] = [];

  async tabs(): Promise<GoogleTab[]> {
    const fields =
      'developerMetadata.metadataKey,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))';
    const answer = await this.#call(`?fields=${encodeURIComponent(fields)}`);
    this.notes = (answer.developerMetadata ?? []).map(
      (note: { metadataKey: string }) => note.metadataKey,
    );
    return (answer.sheets ?? []).map(
      (s: {
        properties: { sheetId?: number; title: string; gridProperties?: { rowCount?: number } };
      }) => ({
        // Google leaves a zero out.
        sheetId: s.properties.sheetId ?? 0,
        title: s.properties.title,
        rowCount: s.properties.gridProperties?.rowCount ?? 0,
      }),
    );
  }

  /** The cells of each range, row by row; empty ones at the end are missing. */
  async read(ranges: string[]): Promise<Cell[][][]> {
    if (!ranges.length) return [];
    const query = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
    const answer = await this.#call(
      `/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&${query}`,
    );
    return ranges.map((_, i) => answer.valueRanges?.[i]?.values ?? []);
  }

  /** RAW: Google keeps what it is given and never works out a formula. All or nothing. */
  async write(data: { range: string; values: Cell[][] }[]): Promise<void> {
    await this.#call('/values:batchUpdate', { valueInputOption: 'RAW', data });
  }

  /** Changes to the tabs themselves. All or nothing. */
  async change(requests: unknown[]): Promise<void> {
    await this.#call(':batchUpdate', { requests });
  }
}
