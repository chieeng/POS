import { describe, expect, it } from 'vitest';
import { ACTION_GROUPS, ACTION_LABELS, describeAudit } from './describe';

const entry = {
  id: 'a1',
  action: 'outbox.rejected',
  actorId: 'u1',
  targetId: 'sale-1',
  deviceTag: 'A1B2',
  before: null,
  after: { kind: 'sale', madeAt: '2026-10-31T06:00:00Z', entry: { total: 45 } },
  reason: 'The drawer is closed.',
  createdAt: new Date('2026-10-31T06:05:00Z'),
};

describe('the action filter', () => {
  it('has every action once, under a heading', () => {
    const grouped = ACTION_GROUPS.flatMap((group) => group.actions.map(([action]) => action));
    expect([...grouped].sort()).toEqual(Object.keys(ACTION_LABELS).sort());
  });
});

describe('offline entries the server refused (NFR-02)', () => {
  it('reads as a sale or clock-in that was not saved, with why and where it is kept', () => {
    expect(ACTION_LABELS['outbox.rejected']).toBe('Offline entries not saved');
    expect(describeAudit(entry, 'x')).toMatchObject({
      what: 'made a sale offline that could not be saved',
      change: 'The drawer is closed. Kept on device A1B2.',
    });
    expect(describeAudit({ ...entry, after: { kind: 'clock_in' } }, 'x').what).toBe(
      'made a clock-in offline that could not be saved',
    );
    expect(describeAudit({ ...entry, after: { kind: 'clock_out' } }, 'x').what).toBe(
      'made a clock-out offline that could not be saved',
    );
  });
});

describe('a time in on a marked day (decision F, Nov 23)', () => {
  it('reads as clocking in over the mark, with the mark’s reason', () => {
    expect(
      describeAudit(
        {
          ...entry,
          action: 'attendance.mark',
          after: { name: 'Test Two', day: '2026-11-24', kind: 'replaced', was: 'absent' },
          reason: 'Did not show up',
        },
        'x',
      ),
    ).toMatchObject({
      what: 'clocked in on Nov 24, replacing the Absent mark',
      change: 'The mark’s reason: Did not show up',
    });
  });
});

describe('an asked attendance fix', () => {
  it('reads with clock times, not the way the database writes them', () => {
    const line = describeAudit(
      {
        ...entry,
        action: 'approval.request',
        after: { type: 'attendance_fix', changes: { in: '08:00:00', out: '18:00:00' } },
      },
      'x',
    );
    expect(line.change).toContain('in 8:00 AM, out 6:00 PM');
    expect(line.change).not.toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});
