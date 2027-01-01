import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import type { Category, Product } from '@/features/catalog/data';
import type { StockReceipt } from '@/features/stock/data';
import type { AuditRecord, UserRecord } from '@/features/users/data';
import { useSession, type SessionUser } from '@/stores/session';
import { ApprovalsPage } from './ApprovalsPage';
import {
  decideApproval,
  describeApprovalError,
  isOutdated,
  requestProductChange,
  withdrawRequest,
  type ApprovalRequest,
} from './data';
import { MyRequestsPage } from './MyRequestsPage';
import { RequestChangePanel } from './RequestChangePanel';

const state = vi.hoisted(() => ({
  loading: false,
  online: true,
  requests: [] as ApprovalRequest[],
  products: [] as Product[],
  categories: [] as Category[],
  users: [] as UserRecord[],
  receipts: [] as StockReceipt[],
}));

vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
vi.mock('@/hooks/useOnline', () => ({ useOnline: () => state.online }));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  useApprovalRequests: () => ({ data: state.requests, loading: state.loading, error: false }),
  requestProductChange: vi.fn(),
  withdrawRequest: vi.fn(),
  decideApproval: vi.fn(),
}));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({ data: state.products, loading: false, error: false }),
  useCategories: () => ({ data: state.categories, loading: false, error: false }),
  useSuppliers: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/stock/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/stock/data')>()),
  useStockReceipts: () => ({ data: state.receipts, loading: false, error: false }),
}));
vi.mock('@/features/users/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/users/data')>()),
  useUsers: () => ({ data: state.users, loading: false, error: false }),
}));

const CHIPS: Product = {
  id: 'p1',
  sku: 'CK-12',
  name: 'Chips Classic',
  categoryId: 'c1',
  unit: 'pack',
  sellPrice: 45,
  stockQty: 0,
  reorderLevel: 10,
  active: true,
  photoKey: null,
};

const request = (overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: 'r1',
  type: 'product_edit',
  targetId: 'p1',
  productId: 'p1',
  before: { sell_price: 45 },
  after: { sell_price: 48.5 },
  reason: 'Supplier raised the price',
  requestedBy: 's1',
  status: 'pending',
  decidedBy: null,
  decidedAt: null,
  ownerNote: null,
  createdAt: new Date('2026-10-22T09:00:00+08:00'),
  ...overrides,
});

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: role === 'owner' ? 'o1' : 's1',
      email: 'u@x.co',
      displayName: 'User',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

function renderPage(page: React.ReactNode) {
  render(<MemoryRouter>{page}</MemoryRouter>);
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requestProductChange).mockResolvedValue('r9');
  vi.mocked(withdrawRequest).mockResolvedValue(undefined);
  vi.mocked(decideApproval).mockResolvedValue(undefined);
  state.products = [CHIPS];
  state.categories = [
    { id: 'c1', name: 'Snacks', active: true },
    { id: 'c2', name: 'Drinks', active: true },
  ];
  state.users = [
    {
      uid: 's1',
      displayName: 'Maria Cruz',
      email: 'm@x.co',
      role: 'special_sales',
      userCode: 'MC',
      active: true,
    },
  ];
  state.requests = [request()];
  state.receipts = [];
  signInAs('owner');
});

describe('outdated (decision 3)', () => {
  test('a request is outdated once a requested field changed since', () => {
    expect(isOutdated(request(), CHIPS)).toBe(false);
    expect(isOutdated(request(), { ...CHIPS, sellPrice: 49 })).toBe(true);
    expect(isOutdated(request(), { ...CHIPS, name: 'Other name' })).toBe(false);
    expect(
      isOutdated(request({ before: { active: true }, after: { active: false } }), {
        ...CHIPS,
        active: false,
      }),
    ).toBe(true);
  });

  test('errors read as sentences', () => {
    expect(describeApprovalError({ message: 'request_outdated' })).toBe(
      'It changed since. You can only reject it.',
    );
    expect(describeApprovalError({ message: 'request_pending' })).toMatch(
      /Withdraw your waiting request/,
    );
  });
});

describe('Approvals (Admin)', () => {
  test('offline with nothing loaded yet says it needs the internet, not "Loading…"', () => {
    state.loading = true;
    state.online = false;
    try {
      renderPage(<ApprovalsPage />);
      expect(screen.getByText(/Approvals need the internet/)).toBeInTheDocument();
      expect(screen.queryByText('Loading…')).toBeNull();
    } finally {
      state.loading = false;
      state.online = true;
    }
  });

  test('shows a pending request: who, what changes, the reason', () => {
    renderPage(<ApprovalsPage />);
    expect(screen.getByText('Waiting for you · 1')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Product change · Chips Classic' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Maria Cruz/)).toBeInTheDocument();
    const row = screen.getByText('Price', { selector: 'dt' }).nextElementSibling as HTMLElement;
    expect(within(row).getByText('₱45.00')).toBeInTheDocument();
    expect(within(row).getByText('₱48.50')).toBeInTheDocument();
    expect(screen.getByText('Supplier raised the price')).toBeInTheDocument();
  });

  test('approves with a note', async () => {
    const user = renderPage(<ApprovalsPage />);
    await user.click(screen.getByRole('button', { name: /^Approve: / }));
    // The note is asked for only when it is wanted.
    expect(screen.queryByLabelText(/^Note to/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add a note' }));
    await user.type(screen.getByLabelText(/^Note to .* \(optional\)$/), 'OK');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(decideApproval).toHaveBeenCalledWith('r1', true, 'OK', null);
    expect(await screen.findByText('Approved: Product change.')).toBeInTheDocument();
  });

  test('rejects', async () => {
    const user = renderPage(<ApprovalsPage />);
    await user.click(screen.getByRole('button', { name: /^Reject: / }));
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(decideApproval).toHaveBeenCalledWith('r1', false, '', null);
  });

  test('a usual reason for a rejection is one tap', async () => {
    const user = renderPage(<ApprovalsPage />);
    await user.click(screen.getByRole('button', { name: /^Reject: / }));
    await user.click(screen.getByRole('button', { name: 'See me first' }));
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(decideApproval).toHaveBeenCalledWith('r1', false, 'See me first', null);
  });

  test('an outdated request shows now and then, and can only be rejected', () => {
    state.products = [{ ...CHIPS, sellPrice: 49 }];
    renderPage(<ApprovalsPage />);
    expect(screen.getByText(/The product changed since\. Reject it/)).toBeInTheDocument();
    const row = screen.getByText('Price', { selector: 'dt' }).nextElementSibling as HTMLElement;
    expect(within(row).getByText('₱45.00')).toBeInTheDocument();
    expect(within(row).getByText('₱49.00')).toBeInTheDocument();
    expect(within(row).getByText('₱48.50')).toBeInTheDocument();
    expect(screen.getByText('Outdated')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve: / })).toBeNull();
    expect(screen.getByRole('button', { name: /^Reject: / })).toBeEnabled();
  });

  test('decided requests are listed with their status and note', async () => {
    state.requests = [
      request({
        id: 'r2',
        status: 'rejected',
        decidedBy: 'o1',
        decidedAt: new Date(),
        ownerNote: 'Still selling',
      }),
    ];
    const user = renderPage(<ApprovalsPage />);
    expect(screen.getByText('Nothing to approve')).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    // The answer and the note show; the rest opens with one tap.
    expect(screen.getByText('Admin: Still selling')).toBeInTheDocument();
    expect(screen.queryByText('Reason', { selector: 'dt' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Rejected/, expanded: false }));
    expect(screen.getByText('Reason', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByText('Answered', { selector: 'dt' })).toBeInTheDocument();
  });
});

describe('My requests (APPR-05)', () => {
  beforeEach(() => signInAs('special_sales'));

  test('shows the status and the Admin’s note', () => {
    state.requests = [
      request({ status: 'approved', decidedBy: 'o1', decidedAt: new Date(), ownerNote: 'OK' }),
    ];
    renderPage(<MyRequestsPage />);
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByText('Admin: OK')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Withdraw/ })).toBeNull();
  });

  test('a pending request can be withdrawn (decision 2)', async () => {
    const user = renderPage(<MyRequestsPage />);
    expect(screen.getByText('Waiting for the Admin · 1')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Withdraw: Product change · Chips Classic' }),
    );
    expect(withdrawRequest).toHaveBeenCalledWith('r1');
    expect(await screen.findByText('Request withdrawn.')).toBeInTheDocument();
  });

  test('an outdated request says to make a new one', () => {
    state.products = [{ ...CHIPS, sellPrice: 49 }];
    renderPage(<MyRequestsPage />);
    expect(screen.getByText('Outdated')).toBeInTheDocument();
    expect(screen.getByText(/changed since\. Withdraw it/)).toBeInTheDocument();
  });
});

describe('Request a change (PROD-04)', () => {
  beforeEach(() => {
    signInAs('special_sales');
    state.requests = [];
  });

  const panel = () =>
    renderPage(<RequestChangePanel product={CHIPS} categories={state.categories} />);

  test('sends only what changed, with the reason', async () => {
    const user = panel();
    await user.click(screen.getByRole('button', { name: 'Ask to change' }));
    const price = screen.getByLabelText('Price (₱)');
    await user.clear(price);
    await user.type(price, '48.50');
    await user.type(screen.getByLabelText('Reason'), 'Supplier raised the price');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(requestProductChange).toHaveBeenCalledWith(
      'p1',
      { sell_price: 48.5 },
      'Supplier raised the price',
    );
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
  });

  test('“Request sent” goes away once the request shows up (and so after it is decided)', async () => {
    vi.mocked(requestProductChange).mockResolvedValue('r9');
    const user = userEvent.setup();
    const { rerender } = render(
      <MemoryRouter>
        <RequestChangePanel product={CHIPS} categories={state.categories} />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Ask to change' }));
    await user.click(screen.getByLabelText('Deactivate product'));
    await user.type(screen.getByLabelText('Reason'), 'Discontinued');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();

    state.requests = [
      request({ id: 'r9', status: 'rejected', decidedBy: 'o1', decidedAt: new Date() }),
    ];
    rerender(
      <MemoryRouter>
        <RequestChangePanel product={CHIPS} categories={state.categories} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Request sent/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask to change' })).toBeInTheDocument();
  });

  test('asks to deactivate', async () => {
    const user = panel();
    await user.click(screen.getByRole('button', { name: 'Ask to change' }));
    await user.click(screen.getByLabelText('Deactivate product'));
    await user.type(screen.getByLabelText('Reason'), 'Discontinued');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(requestProductChange).toHaveBeenCalledWith('p1', { active: false }, 'Discontinued');
  });

  test('needs a change and a reason', async () => {
    const user = panel();
    await user.click(screen.getByRole('button', { name: 'Ask to change' }));
    await user.type(screen.getByLabelText('Reason'), 'x');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Change at least one thing first.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Reason'));
    await user.click(screen.getByLabelText('Deactivate product'));
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Give a reason for the Admin.')).toBeInTheDocument();
    expect(requestProductChange).not.toHaveBeenCalled();
  });

  test('with a pending request, shows it with Withdraw instead (decision 5)', async () => {
    state.requests = [request()];
    const user = panel();
    expect(screen.getByText('Waiting for the Admin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask to change' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(withdrawRequest).toHaveBeenCalledWith('r1');
  });
});

describe('audit log', () => {
  test('request events read as sentences', () => {
    const entry: AuditRecord = {
      id: '1',
      action: 'approval.request',
      actorId: 's1',
      targetId: 'r1',
      deviceTag: null,
      before: null,
      after: { label: 'Chips Classic', changes: { sell_price: 48.5, active: false } },
      reason: 'Supplier raised the price',
      createdAt: null,
    };
    expect(describeAudit(entry, 'x')).toMatchObject({
      what: 'requested a change to “Chips Classic”',
      change: 'Price: ₱48.50 · Deactivate · Supplier raised the price',
    });
    expect(
      describeAudit(
        {
          ...entry,
          after: {
            ...entry.after,
            before: { sell_price: 45, category_id: 'c1' },
            changes: { sell_price: 48.5, category_id: 'c2' },
            names: { c1: 'Snacks', c2: 'Drinks' },
          },
        },
        'x',
      ).change,
    ).toBe('Price: ₱45.00 → ₱48.50 · Category: Snacks → Drinks · Supplier raised the price');
    expect(describeAudit({ ...entry, action: 'approval.approve', reason: 'OK' }, 'x').what).toBe(
      'approved a request for “Chips Classic”',
    );
  });

  test('stock requests read in plain words, not field names', () => {
    const entry: AuditRecord = {
      id: '2',
      action: 'approval.request',
      actorId: 's1',
      targetId: 'r2',
      deviceTag: null,
      before: null,
      after: {
        type: 'stock_adjustment',
        label: 'Chips Classic',
        unit: 'pack',
        changes: { type: 'expiry', qty: -2 },
      },
      reason: 'Expired',
      createdAt: null,
    };
    expect(describeAudit(entry, 'x').change).toBe('Expiry −2 pack · Expired');
    expect(
      describeAudit(
        {
          ...entry,
          after: {
            type: 'stock_in_correction',
            label: 'stock-in 1237',
            before: {
              supplier_id: 's1',
              reference: '1237',
              lines: [
                { product_id: 'p1', qty: 5, unit_cost: 9 },
                { product_id: 'p2', qty: 12, unit_cost: 34 },
                { product_id: 'p3', qty: 3, unit_cost: 20 },
              ],
            },
            changes: {
              supplier_id: 's2',
              reference: '1237',
              delete: false,
              lines: [
                { product_id: 'p1', qty: 6, unit_cost: 9 },
                { product_id: 'p2', qty: 12, unit_cost: 32 },
                { product_id: 'p3', qty: 3, unit_cost: 20 },
              ],
            },
            names: { s1: 'ABC Trading', s2: 'XYZ Foods' },
            products: {
              p1: { name: 'Water 500 ml', unit: 'pc' },
              p2: { name: 'Chips Classic', unit: 'pack' },
            },
          },
          reason: 'Typo',
        },
        'x',
      ).change,
    ).toBe(
      'Supplier: ABC Trading → XYZ Foods · Water 500 ml: 5 → 6 · Chips Classic: ₱34.00 → ₱32.00 · Typo',
    );
  });
});

describe('void requests (POS-10)', () => {
  const VOID = request({
    id: 'v1',
    type: 'sale_void',
    targetId: 'sale1',
    productId: '',
    before: { status: 'completed' },
    after: {
      status: 'voided',
      receiptNo: 'TT-20261119-K97Z-3',
      total: 145,
      cash: 45,
      ewallet: 100,
    },
    reason: 'Wrong item',
    requestedBy: 's1',
  });

  test('the Admin sees what comes back, and types the GCash refund reference to approve', async () => {
    signInAs('owner');
    state.requests = [VOID];
    const user = renderPage(<ApprovalsPage />);
    expect(screen.getByRole('link', { name: 'Void sale · TT-20261119-K97Z-3' })).toHaveAttribute(
      'href',
      '/sales/sale1',
    );
    const money = within(screen.getByRole('list', { name: 'Money' })).getAllByRole('listitem');
    expect(money.map((line) => line.textContent)).toEqual([
      'Cash backfrom today’s drawer₱45.00',
      'Send backby GCash/Maya, by the Admin₱100.00',
    ]);
    await user.click(
      screen.getByRole('button', { name: 'Approve: Void sale · TT-20261119-K97Z-3' }),
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Approve this void?')).toBeInTheDocument();
    expect(dialog.getByText('Cash back').closest('li')).toHaveTextContent(
      'from today’s drawer₱45.00',
    );
    expect(dialog.getByText('Its items go back to stock.')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('GCash/Maya reference of the ₱100.00'), 'GC777');
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(decideApproval).toHaveBeenCalledWith('v1', true, '', 'GC777');
  });

  test('Sales follows the request in My requests', async () => {
    signInAs('sales');
    state.requests = [VOID];
    renderPage(<MyRequestsPage />);
    // Round 3: how to ask sits behind the (i) next to the title.
    expect(screen.queryByText(/Ask from your sale/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'How to ask' }));
    expect(
      screen.getByText(/Ask from your sale or My attendance\. The Admin’s answer shows here/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Void sale · TT-20261119-K97Z-3' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Withdraw: Void sale · TT-20261119-K97Z-3' }),
    ).toBeInTheDocument();
  });

  test('the audit log names the sale and what came back', () => {
    const entry = describeAudit(
      {
        id: 'a1',
        action: 'sale.void',
        actorId: 'o1',
        actorName: 'Admin',
        deviceTag: 'OWN1',
        targetType: 'sale',
        targetId: 'sale1',
        before: null,
        after: {
          receiptNo: 'TT-20261119-K97Z-3',
          salesperson: 'Test Two',
          total: 145,
          cash: 45,
          ewallet: 100,
          refundReference: 'GC777',
          requestId: 'v1',
        },
        reason: 'Wrong item',
        createdAt: new Date(),
      } as unknown as AuditRecord,
      'x',
    );
    expect(entry.what).toBe('voided sale TT-20261119-K97Z-3 by Test Two');
    expect(entry.change).toBe(
      'Total ₱145.00 · ₱45.00 cash out of the drawer · ₱100.00 GCash/Maya sent back, ref GC777 · approved request · Reason: Wrong item',
    );
  });
});

describe('return requests (POS-10)', () => {
  const RETURN = request({
    id: 'ret1',
    type: 'sale_return',
    targetId: 'sale2',
    productId: '',
    before: { returned: {} },
    after: {
      receiptNo: 'TT-20261120-K97Z-4',
      items: [{ name: 'Test Chips', unit: 'pack', qty: 1, refund: 45, condition: 'damaged' }],
      refund: 45,
      cashRefund: null,
      method: 'gcash',
      defective: true,
      late: true,
    },
    reason: 'Seal broken',
    requestedBy: 's1',
  });

  test('the Admin sees the items, the refund, and types the GCash reference to approve', async () => {
    signInAs('owner');
    state.requests = [RETURN];
    const user = renderPage(<ApprovalsPage />);
    expect(screen.getByRole('link', { name: 'Return · TT-20261120-K97Z-4' })).toHaveAttribute(
      'href',
      '/sales/sale2',
    );
    expect(screen.getByText('Past the return window · defective')).toBeInTheDocument();
    expect(screen.getByText('Stock', { selector: 'dt' }).nextElementSibling).toHaveTextContent(
      'Damaged',
    );
    await user.click(screen.getByRole('button', { name: 'Approve: Return · TT-20261120-K97Z-4' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Approve this return?')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('GCash reference of the ₱45.00'), 'GC999');
    await user.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(decideApproval).toHaveBeenCalledWith('ret1', true, '', 'GC999');
  });

  test('a cash return asks for no reference and says what leaves the drawer', async () => {
    signInAs('owner');
    state.requests = [
      {
        ...RETURN,
        after: { ...RETURN.after, method: 'cash', cashRefund: 45, defective: false, late: false },
      },
    ];
    const user = renderPage(<ApprovalsPage />);
    await user.click(screen.getByRole('button', { name: 'Approve: Return · TT-20261120-K97Z-4' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Cash back').closest('li')).toHaveTextContent(
      'from today’s drawer₱45.00',
    );
    expect(dialog.queryByLabelText(/reference/)).toBeNull();
  });

  test('the audit log names the sale for void and return requests (review of Nov 19)', () => {
    const base = {
      id: 'a1',
      actorId: 's1',
      actorName: 'Test Two',
      deviceTag: 'A1B2',
      targetType: 'approval',
      targetId: 'r1',
      before: null,
      reason: 'Wrong item',
      createdAt: new Date(),
    };
    const line = (type: string, action: string, changes: Record<string, unknown>) =>
      describeAudit(
        {
          ...base,
          action,
          after: { type, label: 'sale TT-20261120-K97Z-4', changes },
        } as unknown as AuditRecord,
        'x',
      );
    expect(line('sale_void', 'approval.request', { total: 45 }).what).toBe(
      'asked to void sale TT-20261120-K97Z-4',
    );
    expect(line('sale_return', 'approval.request', RETURN.after).what).toBe(
      'asked for a return on sale TT-20261120-K97Z-4',
    );
    expect(line('sale_return', 'approval.approve', RETURN.after).what).toBe(
      'approved the return on sale TT-20261120-K97Z-4',
    );
    expect(line('sale_return', 'approval.request', RETURN.after).change).toBe(
      'Test Chips × 1 damaged · Refund ₱45.00 GCash · Wrong item',
    );
  });
});

describe('attendance fix requests (ATT-11)', () => {
  test('the Admin sees the recorded and asked times', () => {
    signInAs('owner');
    state.requests = [
      request({
        id: 'af1',
        type: 'attendance_fix',
        targetId: 'k1',
        productId: '',
        before: { day: { kind: 'worked', in: '2026-11-21T07:50:00+08:00', out: null } },
        after: { workDate: '2026-11-21', in: null, out: '18:05', label: 'Maria Cruz, Nov 21' },
        reason: 'Forgot to clock out',
        requestedBy: 's1',
      }),
    ];
    renderPage(<ApprovalsPage />);
    expect(
      screen.getByRole('link', { name: 'Attendance fix · Maria Cruz, Nov 21' }),
    ).toHaveAttribute('href', '/attendance');
    expect(screen.getByText('none', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('6:05 PM')).toBeInTheDocument();
    expect(screen.queryByText(/Time in:/)).toBeNull();
    // The asker is said once, on the line under the title, with the day.
    expect(screen.getByText(/^Maria Cruz · /)).toBeInTheDocument();
    expect(screen.getByText('Nov 21')).toBeInTheDocument();
    expect(screen.queryByText('Maria Cruz, Nov 21')).toBeNull();
  });

  test('the approve dialog names the day, not a product (POLISH, Nov 23)', async () => {
    signInAs('owner');
    state.requests = [
      request({
        id: 'af1',
        type: 'attendance_fix',
        targetId: 'k1',
        productId: '',
        before: { day: { kind: 'worked', in: '2026-11-21T07:50:00+08:00', out: null } },
        after: { workDate: '2026-11-21', in: null, out: '18:05', label: 'Test Two, Nov 21' },
        reason: 'Forgot to clock out',
        requestedBy: 's1',
      }),
    ];
    const user = renderPage(<ApprovalsPage />);
    await user.click(screen.getByRole('button', { name: /^Approve: / }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/The day’s times change/)).toBeVisible();
    expect(within(dialog).queryByText(/product/i)).toBeNull();
  });
});
