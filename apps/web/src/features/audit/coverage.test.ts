import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COLUMNS } from '@/features/store/data';
import { ACTION_LABELS, describeAudit, FIELD_LABELS } from './describe';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const sources = (folder: string, ending: string) =>
  readdirSync(path(folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith(ending) && !name.endsWith(`.test${ending}`))
    .map((name) => readFileSync(`${path(folder)}/${name}`, 'utf8'));

/** Every action code ('sale.void') in the migrations and the Edge Functions. */
const recorded = [
  ...new Set(
    [
      ...sources('../../../../../supabase/migrations', '.sql'),
      ...sources('../../../../../supabase/functions', '.ts'),
    ].flatMap((text) =>
      [...text.matchAll(/'([a-z][A-Za-z]*\.[a-z][A-Za-z]*)'/g)].map((match) => match[1]!),
    ),
  ),
].sort();

const entry = {
  id: 'a1',
  actorId: 'u1',
  targetId: 't1',
  deviceTag: 'A1B2',
  before: null,
  after: null,
  reason: null,
  createdAt: new Date('2026-12-12T15:03:00Z'),
};

describe('every action the server records has words (SYS-03)', () => {
  it('finds the codes in the database and the functions', () => {
    expect(recorded).toEqual(expect.arrayContaining(['sale.void', 'user.create', 'branch.update']));
  });

  it.each(recorded)('%s has a filter label and a sentence', (action) => {
    expect(ACTION_LABELS[action], `add '${action}' to ACTION_LABELS`).toBeTruthy();
    const code = readFileSync(path('./describe.ts'), 'utf8');
    expect(code.includes(`case '${action}':`), `add '${action}' to describeAudit`).toBe(true);
  });

  it('names every store setting', () => {
    const settings = COLUMNS.split(', ').filter((key) => key !== 'id' && key !== 'features');
    expect(settings.filter((key) => !FIELD_LABELS[key])).toEqual([]);
  });
});

describe('the sentences that were raw codes (found Dec 12, 2026)', () => {
  it('a feature turned on or off', () => {
    const action = 'branch.setFeature';
    expect(
      describeAudit(
        { ...entry, action, before: { reports: false }, after: { reports: true } },
        'x',
      ),
    ).toMatchObject({ what: 'turned Reports on', change: 'Off → On' });
    expect(
      describeAudit(
        { ...entry, action, before: { reports: true }, after: { reports: false } },
        'x',
      ),
    ).toMatchObject({ what: 'turned Reports off', change: 'On → Off' });
  });

  it('a second store added, and its settings changed (ATT-17)', () => {
    const after = { name: 'Second store', radius_m: 100, store: 'Second store' };
    expect(describeAudit({ ...entry, action: 'place.create', after }, 'x')).toMatchObject({
      what: 'added the store Second store',
    });
    expect(
      describeAudit(
        {
          ...entry,
          action: 'place.update',
          before: { grace_minutes: 15 },
          after: { grace_minutes: 5, store: 'Second store' },
        },
        'x',
      ),
    ).toMatchObject({
      what: 'changed the settings of Second store',
      change: 'Grace (min): 15 → 5',
    });
  });

  it('a person moved to the other store (ATT-17)', () => {
    expect(
      describeAudit(
        {
          ...entry,
          action: 'user.setPlace',
          before: { store: null },
          after: { store: 'Second store' },
        },
        'Ana',
      ),
    ).toMatchObject({ what: 'changed the store of Ana', change: 'Main store → Second store' });
  });

  it('an own latest time in, set and cleared', () => {
    const action = 'user.setOwnClockIn';
    expect(
      describeAudit(
        { ...entry, action, before: { clockIn: null }, after: { clockIn: '07:00' } },
        'Test Two',
      ),
    ).toMatchObject({ what: 'set Test Two’s own latest time in', change: 'none → 7:00 AM' });
    expect(
      describeAudit(
        { ...entry, action, before: { clockIn: '07:00' }, after: { clockIn: null } },
        'Test Two',
      ).change,
    ).toBe('7:00 AM → back to the store’s time');
  });

  it('a GCash reference used twice by an offline sale', () => {
    expect(
      describeAudit(
        {
          ...entry,
          action: 'sale.duplicateReference',
          after: {
            receiptNo: 'A1B2-0007',
            method: 'gcash',
            reference: '123456',
            amount: 45,
            others: ['A1B2-0003'],
          },
        },
        'x',
      ),
    ).toMatchObject({
      what: 'sent offline sale A1B2-0007 with a GCash reference already used',
      change: 'Reference 123456 · ₱45.00 · also on sale A1B2-0003',
    });
  });

  it('the newer attendance settings, with their times', () => {
    expect(
      describeAudit(
        {
          ...entry,
          action: 'branch.update',
          before: { earliest_out: '17:00:00' },
          after: { earliest_out: '18:00' },
        },
        'x',
      ).change,
    ).toBe('Earliest time out: 5:00 PM → 6:00 PM');
  });
});
