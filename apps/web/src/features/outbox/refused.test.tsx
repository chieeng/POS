import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ResolveSheet } from '@/features/audit/ResolveSheet';
import type { AuditRecord } from '@/features/users/data';
import type { OutboxItem } from '@/lib/outbox';
import { useSession } from '@/stores/session';
import { RefusedSheet } from './RefusedSheet';

const mock = vi.hoisted(() => ({
  items: [] as unknown[],
  retry: vi.fn(() => Promise.resolve()),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc: mock.rpc } }));
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'OWN1' }));
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  watchRefused: (onChange: (items: unknown[]) => void) => {
    onChange(mock.items);
    return () => undefined;
  },
  retryRefused: mock.retry,
}));

const item = (over: Partial<OutboxItem>): OutboxItem => ({
  id: 's1',
  kind: 'sale',
  uid: 'u2',
  branchId: 'main',
  payload: { total: 121.5, receipt_no: 'TT-20261219-A1B2-3' },
  madeAt: Date.parse('2026-12-19T02:00:00Z'),
  status: 'needsAttention',
  attempts: 1,
  error: 'A product or account is gone.',
  ...over,
});

beforeEach(() => {
  mock.retry.mockClear();
  mock.rpc.mockReset();
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u2',
      email: 'u@x.co',
      displayName: 'Test Two',
      role: 'sales',
      branchId: 'main',
      secondFactor: false,
    },
  });
});

describe('refused entries on this phone (NFR-02, A4)', () => {
  test('each says what it is and why; only the person who made it can try again', async () => {
    mock.items = [
      item({}),
      item({ id: 'c1', kind: 'clock_in', uid: 'u5', payload: {}, error: 'already_clocked_in' }),
    ];
    render(<RefusedSheet open onOpenChange={() => undefined} />);
    const [mine, theirs] = screen.getAllByRole('listitem');
    expect(mine).toHaveTextContent('Sale · ₱121.50');
    expect(mine).toHaveTextContent('Dec 19, 10:00 AM · No. A1B2-3');
    expect(mine).toHaveTextContent('A product or account is gone.');
    expect(theirs).toHaveTextContent('Clock in');
    expect(theirs).toHaveTextContent('There was already a time in that day.');
    expect(theirs).toHaveTextContent("Someone else's. They sign in here to try again.");
    expect(within(theirs!).queryByRole('button')).toBeNull();
    await userEvent.setup().click(within(mine!).getByRole('button', { name: 'Try again' }));
    expect(mock.retry).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });
});

test('with nothing left, the list says only that', () => {
  mock.items = [];
  render(<RefusedSheet open onOpenChange={() => undefined} />);
  expect(screen.getByRole('status')).toHaveTextContent('Nothing left here.');
  expect(screen.queryByText(/Try again/)).toBeNull();
});

describe('the Admin marks one resolved (A4)', () => {
  const entry: AuditRecord = {
    id: 'a1',
    action: 'outbox.rejected',
    actorId: 'u2',
    targetId: 's1',
    deviceTag: 'A1B2',
    before: null,
    after: { kind: 'sale' },
    reason: 'x',
    createdAt: null,
  };

  test('a reason is needed; it is sent with the item', async () => {
    const onClose = vi.fn();
    mock.rpc.mockResolvedValue({ error: null });
    const user = userEvent.setup();
    render(<ResolveSheet entry={entry} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Mark as resolved' }));
    expect(screen.getByText('Enter a reason.')).toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Reason'), 'Entered by hand');
    await user.click(screen.getByRole('button', { name: 'Mark as resolved' }));
    expect(mock.rpc).toHaveBeenCalledWith('resolve_unsent', {
      p_item_id: 's1',
      p_reason: 'Entered by hand',
      p_device_tag: 'OWN1',
    });
    expect(onClose).toHaveBeenCalled();
  });

  test('a sale staff already sent again says so, so it is not entered twice', async () => {
    mock.rpc.mockResolvedValue({ error: { message: 'already_saved' } });
    const user = userEvent.setup();
    render(<ResolveSheet entry={entry} onClose={() => undefined} />);
    await user.type(screen.getByLabelText('Reason'), 'x');
    await user.click(screen.getByRole('button', { name: 'Mark as resolved' }));
    expect(await screen.findByText(/this sale was saved/)).toBeInTheDocument();
  });
});
