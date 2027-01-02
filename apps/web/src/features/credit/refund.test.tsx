import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestContext } from '@/features/approvals/context';
import type { ApprovalRequest } from '@/features/approvals/data';
import { RequestDetails } from '@/features/approvals/RequestDetails';
import { describeAudit } from '@/features/audit/describe';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import type { AuditRecord } from '@/features/users/data';
import { useSession } from '@/stores/session';
import { rpcAnswer, sessionOf } from '@/test/rpc';
import { CustomerPage } from './CustomerPage';

// Utang money given back (CRED-03; Ritchie's decision of Dec 23, 2026): staff ask, the Owner
// approves or gives it back directly; cash from today's drawer, GCash and Maya with a reference.
const db = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'order', 'neq', 'in']) query[name] = () => query;
  query.limit = () => Promise.resolve({ data: [], error: null });
  return {
    env: {},
    supabase: {
      auth: { getSession: () => sessionOf('u1') },
      rpc: (...args: unknown[]) => rpcAnswer(db.rpc(...args)),
      from: () => query,
      channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
      removeChannel: () => undefined,
    },
  };
});
vi.mock('@/features/sales/useCheckoutSettings', async () => {
  const { DEFAULT_SETTINGS: settings } = await vi.importActual<
    typeof import('@/features/sales/checkout')
  >('@/features/sales/checkout');
  return { useCheckoutSettings: () => settings };
});

const JOY = {
  id: 'joy',
  name: 'Ate Joy',
  phone: null,
  address: null,
  creditLimit: 500,
  balance: -150.5,
  active: true,
  aging: { d30: 0, d60: 0, d90: 0, over: 0 },
  pending: false,
  approved: null,
};
let pending: unknown;

beforeEach(() => {
  pending = null;
  db.rpc.mockReset();
  db.rpc.mockImplementation((name: string, params: Record<string, unknown>) => {
    if (name === 'credit_customer') {
      return Promise.resolve({
        data: {
          customer: JOY,
          entries: [
            {
              seq: 2,
              at: '2026-12-18T02:00:00Z',
              type: 'refund',
              amount: 20,
              balanceAfter: -150.5,
              method: 'cash',
              cash: 20,
              by: 'Ritchie',
            },
          ],
          hasMore: false,
          refundPending: pending,
        },
        error: null,
      });
    }
    if (name === 'give_credit_refund') {
      return Promise.resolve({
        data: {
          customer: 'Ate Joy',
          method: params.p_method,
          amount: 150.5,
          cash: params.p_method === 'cash' ? 151 : null,
          reference: params.p_method === 'cash' ? null : 'GC1234',
          before: -150.5,
          after: 0,
          by: 'Test Two',
          at: '2026-12-19T02:00:00Z',
        },
        error: null,
      });
    }
    return Promise.resolve({ data: 'new-id', error: null });
  });
});

const signIn = (role: 'owner' | 'special_sales' | 'sales') =>
  useSession.setState({
    user: { uid: 'u1', role, branchId: 'main', displayName: 'Test Two', userCode: 'TT' },
  } as never);

const page = () =>
  render(
    <BranchContext.Provider
      value={{
        data: [{ id: 'main', features: { credit: true } } as BranchSettings],
        loading: false,
        error: false,
      }}
    >
      <MemoryRouter initialEntries={['/customers/joy']}>
        <Routes>
          <Route path="/customers/:customerId" element={<CustomerPage />} />
        </Routes>
      </MemoryRouter>
    </BranchContext.Provider>,
  );

describe('giving utang money back', () => {
  it('the Admin gives it back in cash, rounded to the peso, and sees the note', async () => {
    signIn('owner');
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Give money back' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('₱151.00')).toBeInTheDocument();
    expect(dialog.getByText('From today’s drawer · ₱150.50 owed')).toBeInTheDocument();
    const give = dialog.getByRole('button', { name: 'Give money back' });
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    expect(cancel.compareDocumentPosition(give) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(give);
    expect(db.rpc).toHaveBeenCalledWith('give_credit_refund', {
      p_id: expect.any(String),
      p_customer_id: 'joy',
      p_method: 'cash',
      p_amount: 150.5,
      p_reference: null,
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByText('Money given back')).toBeInTheDocument();
    expect(screen.getByText('₱151.00')).toBeInTheDocument();
    expect(screen.getByText('The store owes ₱150.50')).toBeInTheDocument();
    expect(screen.getByText('Owes nothing')).toBeInTheDocument();
    expect(screen.getByText('Approved by')).toBeInTheDocument();
  });

  it('GCash or Maya needs the reference of the money sent', async () => {
    signIn('owner');
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Give money back' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('radio', { name: 'GCash' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Give money back' }));
    expect(dialog.getByText(/Enter the reference/)).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('give_credit_refund', expect.anything());
  });

  it('staff ask the Admin, with a reason, and the green line says so', async () => {
    signIn('sales');
    page();
    await userEvent.click(await screen.findByRole('button', { name: 'Give money back' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('radio', { name: 'Maya' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Ask the Admin' }));
    expect(dialog.getByText('Enter the reason.')).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText('Reason'), 'The sale was voided');
    await userEvent.click(dialog.getByRole('button', { name: 'Ask the Admin' }));
    expect(db.rpc).toHaveBeenCalledWith('request_credit_refund', {
      p_customer_id: 'joy',
      p_method: 'maya',
      p_reason: 'The sale was voided',
      p_device_tag: expect.any(String),
    });
    const line = (await screen.findByText(/Request sent\. The Admin will decide/)).closest(
      '[role="status"]',
    );
    expect(line).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what the store owes, not room above the limit', async () => {
    signIn('sales');
    page();
    expect(await screen.findByText('The store owes them')).toBeInTheDocument();
    expect(screen.queryByText(/limit/)).toBeNull();
  });

  it('while a request waits, nobody asks again', async () => {
    pending = { amount: 150.5, method: 'gcash', mine: false };
    signIn('sales');
    page();
    const waiting = (await screen.findByText('Waiting for the Admin')).closest('[role="status"]');
    expect(waiting).toHaveTextContent('₱150.50 back by GCash');
    expect(screen.queryByRole('button', { name: /Give money back/ })).toBeNull();
  });

  it('the ledger says who approved it', async () => {
    signIn('sales');
    page();
    const line = (await screen.findByText('Money back · cash')).closest('li') as HTMLElement;
    expect(line.textContent).toContain('Approved by Ritchie');
    expect(line.textContent).toContain('+₱20.00');
  });
});

describe('the Admin decides, and the audit log says it', () => {
  it('the request shows what is given back and how', () => {
    render(
      <RequestDetails
        request={
          {
            id: 'r1',
            type: 'credit_refund',
            status: 'pending',
            targetId: 'joy',
            before: { balance: -150.5 },
            after: { customer: 'Ate Joy', amount: 150.5, method: 'cash' },
          } as unknown as ApprovalRequest
        }
        context={{} as RequestContext}
        outdated={false}
      />,
    );
    // Cash is given in whole pesos, as the pop-up and the drawer say; what is owed stays in sight.
    expect(screen.getByText('Cash back').closest('li')).toHaveTextContent(
      'to Ate Joy, from today’s drawer₱151.00',
    );
    expect(screen.getByText('₱150.50')).toBeInTheDocument();
  });

  it('describes the money given back', () => {
    const entry = describeAudit(
      {
        action: 'credit.refund',
        before: null,
        after: {
          name: 'Ate Joy',
          method: 'cash',
          amount: 150.5,
          cash: 151,
          balanceBefore: -150.5,
          balanceAfter: 0,
          request: 'r1',
        },
        reason: null,
      } as unknown as AuditRecord,
      'x',
    );
    expect(entry.what).toBe('gave utang money back to Ate Joy');
    expect(entry.change).toBe(
      '₱151.00 cash, out of today’s drawer · the store owed ₱150.50 → ₱0.00 · approved request',
    );
  });
});
