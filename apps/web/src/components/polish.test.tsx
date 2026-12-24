import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import { RecentDays } from '@/features/attendance/RecentDays';
import { isStaging } from '@/features/backups/staging';
import type { AuditRecord } from '@/features/users/data';
import { forgetDeviceNotes } from '@/lib/deviceNotes';
import { rememberedStoreName, rememberStoreName } from './storeName';

vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
vi.mock('@/features/attendance/report', async (original) => ({
  ...(await original<object>()),
  useDays: () => ({ data: [], loading: false, error: false }),
}));

/** docs/POLISH.md, the findings that needed behaviour. */
describe('polish', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps the store name for offline, until sign-out', () => {
    expect(rememberedStoreName()).toBeNull();
    rememberStoreName('Aling Rosa Store');
    expect(rememberedStoreName()).toBe('Aling Rosa Store');
    forgetDeviceNotes();
    expect(rememberedStoreName()).toBeNull();
  });

  it('the auto-close audit line is true after a counted drawer was reopened too', () => {
    const line = describeAudit(
      {
        action: 'drawer.notCounted',
        before: null,
        after: { businessDate: '2026-12-18', expected: 1000 },
        reason: null,
      } as unknown as AuditRecord,
      '',
    );
    expect(line.what).toContain('was closed without a count');
    expect(line.what).not.toContain('never');
  });

  it('a day with a fix request waiting says "Fix asked" instead of "Fix"', () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T04:00:00Z'), toFake: ['Date'] });
    render(
      <RecentDays
        uid="u1"
        version="1"
        person={{ since: '2026-12-01', firstIn: '2026-12-01', restWeekday: null } as never}
        onAskFix={() => undefined}
        asked={['2026-12-17']}
      />,
    );
    expect(screen.getAllByText('Fix asked')).toHaveLength(1);
    const days = screen.getAllByRole('button', { name: /^Ask to fix/ });
    expect(days.some((button) => button.getAttribute('aria-label')?.includes('17'))).toBe(false);
  });

  it('today stays in the list while its fix request waits, and is left out otherwise', () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T04:00:00Z'), toFake: ['Date'] });
    const days = (asked: string[]) => (
      <RecentDays
        uid="u1"
        version="1"
        person={{ since: '2026-12-01', firstIn: '2026-12-01', restWeekday: null } as never}
        onAskFix={() => undefined}
        asked={asked}
      />
    );
    const { rerender } = render(days([]));
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    rerender(days(['2026-12-19']));
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Fix asked');
  });

  it('only staging leaves out "has been notified"', () => {
    expect(isStaging('dev.pos-duz.pages.dev')).toBe(true);
    expect(isStaging('pos-duz.pages.dev')).toBe(false);
    expect(isStaging('localhost')).toBe(false);
  });
});
