import {
  ArrowLeft,
  Banknote,
  CircleCheck,
  HandCoins,
  NotebookPen,
  Plus,
  Smartphone,
  Split,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useCustomers, utangAllowed } from '@/features/credit/data';
import { UtangPart } from '@/features/credit/UtangPart';
import { PROVIDER_LABELS, type PaymentProvider } from '@/features/store/data';
import { useFeature } from '@/features/switches/data';
import { useOnline } from '@/hooks/useOnline';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import {
  checkout,
  CheckoutError,
  normalizeReference,
  REFERENCE,
  referenceUsedOnDevice,
  type CheckoutSettings,
  type PaymentEntry,
  totalsLines,
  type Slip,
  type SoldLine,
} from './checkout';
import { describeSaleError } from './data';
import { quickCash, saleTotals, type SalePaymentInput } from './totals';

type Method = 'cash' | PaymentProvider | 'credit' | 'split';

const METHODS: { value: Method; label: string; icon: LucideIcon }[] = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'gcash', label: 'GCash', icon: Smartphone },
  { value: 'maya', label: 'Maya', icon: Smartphone },
  { value: 'credit', label: 'Utang', icon: NotebookPen },
  { value: 'split', label: 'Split', icon: Split },
];

const PESO = /^\d{1,7}(\.\d{1,2})?$/;
const pesoValue = (text: string) => (PESO.test(text.trim()) ? Number(text.trim()) : null);

interface Row {
  key: number;
  method: 'cash' | 'credit' | PaymentProvider;
  amount: string;
  reference: string;
  accountId: string | null;
}

/**
 * Payment (POS-04): Cash with change, GCash or Maya with a reference, utang on a customer's
 * account (behind the "Utang" switch), or a split of these. Staff never type a discount
 * (POS-03). A bottom sheet on phones and a dialog from tablet width up, as the POS Payment
 * design shows.
 */
export function PaymentSheet({
  open,
  onOpenChange,
  lines,
  settings,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lines: SoldLine[];
  settings: CheckoutSettings;
  onDone: (slip: Slip) => void;
}) {
  const user = useSession((s) => s.user);
  const online = useOnline();
  const [method, setMethod] = useState<Method>('cash');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [referenceProblem, setReferenceProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creditOn = useFeature('credit');
  const shownMethods = METHODS.filter(({ value }) => value !== 'credit' || creditOn);
  const usesCredit =
    method === 'credit' || (method === 'split' && rows.some((row) => row.method === 'credit'));
  const customers = useCustomers(open && creditOn && usesCredit);
  const [customerId, setCustomerId] = useState('');
  const customer = customers.data.find((each) => each.id === customerId);

  const accountsFor = (provider: PaymentProvider) =>
    settings.accounts.filter((account) => account.provider === provider);
  // POS-04: one account is picked automatically; with several, staff choose.
  const defaultAccount = (provider: PaymentProvider) => {
    const list = accountsFor(provider);
    return list.length === 1 ? list[0]!.id : null;
  };

  // What GCash or Maya must send: after discounts and deals, to the centavo.
  const exact = saleTotals(totalsLines(lines), [], false).total;

  const payments: PaymentEntry[] =
    method === 'cash'
      ? [{ method: 'cash', amount: pesoValue(tendered) ?? 0 }]
      : method === 'split'
        ? rows.map((row) =>
            row.method === 'cash' || row.method === 'credit'
              ? { method: row.method, amount: pesoValue(row.amount) ?? 0 }
              : {
                  method: row.method,
                  amount: pesoValue(row.amount) ?? 0,
                  reference: row.reference,
                  accountId: row.accountId,
                },
          )
        : method === 'credit'
          ? [{ method: 'credit', amount: exact }]
          : [{ method, amount: exact, reference, accountId }];
  const creditAmount = payments.find((payment) => payment.method === 'credit')?.amount ?? 0;

  const totals = saleTotals(
    totalsLines(lines),
    payments.filter((payment) => payment.amount > 0) as SalePaymentInput[],
    settings.roundCash,
  );
  // What staff ask for: in cash, the rounded amount; by GCash or Maya, the exact one.
  const toPay = method === 'cash' ? totals.cashDue : totals.total;

  const choose = (next: Method) => {
    setMethod(next);
    setProblem(null);
    setReferenceProblem(null);
    if (next === 'gcash' || next === 'maya') setAccountId(defaultAccount(next));
    if (next === 'split' && rows.length === 0) {
      setRows([
        { key: 1, method: 'cash', amount: '', reference: '', accountId: null },
        { key: 2, method: 'gcash', amount: '', reference: '', accountId: defaultAccount('gcash') },
      ]);
    }
  };

  const checkReference = (provider: PaymentProvider, text: string, account: string | null) => {
    const ref = normalizeReference(text);
    if (!REFERENCE.test(ref)) {
      return `Enter the ${PROVIDER_LABELS[provider]} reference number from the customer's screen.`;
    }
    const usedOn = referenceUsedOnDevice(provider, ref);
    if (usedOn) {
      return `This reference was already used on receipt ${usedOn}. Check the customer's ${PROVIDER_LABELS[provider]} screen and type it again.`;
    }
    if (accountsFor(provider).length > 1 && !account) {
      return `Choose which ${PROVIDER_LABELS[provider]} account the customer paid.`;
    }
    return null;
  };

  const complete = async () => {
    if (!user) return;
    setProblem(null);
    setReferenceProblem(null);
    if (usesCredit) {
      if (!customer) {
        setProblem('Choose whose utang this is.');
        return;
      }
      if (!utangAllowed(customer, creditAmount, user.role === 'owner')) {
        setProblem('This goes over the limit. Ask the Owner to allow it first.');
        return;
      }
    }
    if (method === 'cash') {
      const amount = pesoValue(tendered);
      if (amount === null || amount < totals.cashDue) {
        setProblem(`Enter the cash received: at least ${formatPeso(totals.cashDue)}.`);
        return;
      }
    } else if (method === 'split') {
      for (const row of rows) {
        if (pesoValue(row.amount) === null || Number(row.amount) <= 0) {
          setProblem('Enter an amount on every line, or remove the line.');
          return;
        }
        if (row.method !== 'cash' && row.method !== 'credit') {
          const message = checkReference(row.method, row.reference, row.accountId);
          if (message) {
            setProblem(message);
            return;
          }
        }
      }
      if (rows.filter((row) => row.method === 'cash').length > 1) {
        setProblem('Put all the cash on one line.');
        return;
      }
      if (rows.filter((row) => row.method === 'credit').length > 1) {
        setProblem('Put all the utang on one line.');
        return;
      }
      if (totals.problem === 'more_than_total') {
        setProblem(
          usesCredit
            ? 'The lines add up to more than the total.'
            : 'GCash and Maya add up to more than the total.',
        );
        return;
      }
      if (totals.problem === 'cash_needed' || totals.problem === 'cash_short') {
        setProblem(`${formatPeso(totals.cashDue)} is still to be paid.`);
        return;
      }
      if (totals.problem === 'cash_not_needed') {
        setProblem(
          usesCredit
            ? 'The other lines already cover the total: remove the cash line.'
            : 'GCash and Maya already cover the total: remove the cash line.',
        );
        return;
      }
    } else if (method !== 'credit') {
      const message = checkReference(method, reference, accountId);
      if (message) {
        setReferenceProblem(message);
        return;
      }
    }

    setBusy(true);
    try {
      const slip = await checkout({
        uid: user.uid,
        branchId: user.branchId,
        userCode: user.userCode,
        salesperson: user.displayName,
        settings,
        lines,
        payments: payments.filter((payment) => payment.amount > 0),
        ...(usesCredit && customer ? { customer: { id: customer.id, name: customer.name } } : {}),
        online,
      });
      onDone(slip);
    } catch (error) {
      if (error instanceof CheckoutError && error.reason === 'no_user_code') {
        setProblem(
          'Connect to the internet once so this device can number receipts, then try again.',
        );
      } else if (error instanceof CheckoutError && error.reason === 'storage') {
        setProblem(
          "This device couldn't keep the sale. Connect to the internet and try again, or record it on paper.",
        );
      } else if (error instanceof CheckoutError && error.reason === 'unanswered') {
        setProblem(
          `The first try (receipt ${String(error.detail)}) has no answer yet, so it may be saved already. Connect to the internet, then press Complete sale again.`,
        );
      } else if (error instanceof CheckoutError && error.reason === 'first_saved') {
        setProblem(
          `The first try was saved after all: receipt ${String(error.detail)}. Look at it in Sales first; nothing new is recorded yet.`,
        );
      } else if (error instanceof CheckoutError && error.reason === 'connection') {
        setProblem(
          'The connection dropped, so this utang sale may not be recorded yet. Change nothing and press Complete sale again: it is recorded only once.',
        );
      } else {
        if (usesCredit) void customers.reload();
        const cause = error instanceof CheckoutError ? error.detail : error;
        const { message } = (cause ?? {}) as { message?: unknown };
        const text = describeSaleError(cause);
        if (message === 'duplicate_reference' && method !== 'split') setReferenceProblem(text);
        else setProblem(text);
      }
    } finally {
      setBusy(false);
    }
  };

  const rowsCovered = method === 'split' && totals.problem === null && rows.length > 0;

  return (
    // While it is being saved, neither Back nor a tap outside closes it: the answer may be a
    // reused reference, which is corrected here (the review of Dec 19, 2026, A5).
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent
        aria-describedby={undefined}
        className="gap-[16px] md:w-[min(560px,calc(100vw-32px))]"
      >
        <div className="flex items-center gap-[8px]">
          <Button
            variant="secondary"
            size="icon"
            aria-label="Back to the cart"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            <ArrowLeft size={18} strokeWidth={ICON_STROKE} aria-hidden />
          </Button>
          {/* One line at 375 px (the owner, Nov 29, 2026): the words never wrap. */}
          <SheetTitle className="min-w-0 flex-1 font-body text-[15px] whitespace-nowrap text-neutral-700">
            Total to pay
          </SheetTitle>
          <span
            className="font-heading text-[28px] leading-none whitespace-nowrap"
            aria-label={`Total to pay ${formatPeso(toPay)}`}
          >
            {formatPeso(toPay)}
          </span>
        </div>
        {method === 'cash' && totals.rounding !== 0 && (
          <p className="-mt-[10px] text-right text-[13px] text-neutral-700">
            {formatPeso(totals.cashPart)} rounded to the peso for cash
          </p>
        )}

        <div
          role="radiogroup"
          aria-label="Payment method"
          className={cn(
            'grid gap-[2px] rounded-[12px] bg-neutral-200 p-[3px]',
            creditOn ? 'grid-cols-5' : 'grid-cols-4',
          )}
        >
          {shownMethods.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={method === value}
              onClick={() => choose(value)}
              className={cn(
                'flex h-[46px] items-center justify-center gap-[6px] rounded-[9px] text-[14.5px]',
                method === value
                  ? 'bg-surface font-semibold text-text shadow-[var(--shadow-sm)]'
                  : 'text-neutral-700 hover:text-text',
              )}
            >
              {/* Five words fit a phone only without their icons. */}
              <Icon
                size={17}
                strokeWidth={ICON_STROKE}
                className={creditOn ? 'hidden md:block' : undefined}
                aria-hidden
              />
              {label}
            </button>
          ))}
        </div>

        {method === 'cash' && (
          <>
            <div>
              <Label htmlFor="pay-cash" className="text-[13px]">
                Amount received
              </Label>
              {/* QA rows 7 and 40 (Dec 21): the box looks empty until cash is typed (a plain
                  grey hint, not an amount), and a typed amount has its peso sign. */}
              <div className="relative">
                {tendered !== '' && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute top-1/2 left-[18px] -translate-y-1/2 font-heading text-[30px]"
                  >
                    ₱
                  </span>
                )}
                <Input
                  id="pay-cash"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="Type the cash, or tap below"
                  value={tendered}
                  onChange={(event) => {
                    setTendered(event.target.value);
                    setProblem(null);
                  }}
                  className={cn(
                    'min-h-[64px] rounded-[12px] border-transparent bg-neutral-200 px-[18px] font-heading text-[30px]',
                    'placeholder:font-body placeholder:text-[15px] placeholder:font-normal placeholder:text-neutral-700 placeholder:[font-variation-settings:normal]',
                    tendered !== '' && 'pl-[44px]',
                  )}
                />
              </div>
            </div>
            {/* One row of quick amounts, ₱1,000 included (QA row 40). */}
            <div className="flex gap-[6px]">
              {quickCash(totals.cashDue).map((amount, index) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => {
                    setTendered(amount.toFixed(2));
                    setProblem(null);
                  }}
                  className="flex h-[44px] min-w-0 flex-1 basis-0 items-center justify-center rounded-[10px] bg-neutral-200 px-[4px] text-[14px] font-semibold whitespace-nowrap hover:bg-neutral-300"
                >
                  {index === 0 ? 'Exact' : formatPeso(amount).replace('.00', '')}
                </button>
              ))}
            </div>
            <div className="flex min-h-[68px] items-center justify-between rounded-[16px] bg-accent-2-100 px-[20px] py-[16px] text-accent-2-800">
              <span className="flex items-center gap-[8px] text-[15px] font-bold">
                <HandCoins size={20} strokeWidth={ICON_STROKE} aria-hidden />
                Change
              </span>
              {/* Nothing until an amount is typed: no "₱0.00" before the cash (QA row 40). */}
              <span className="font-heading text-[36px] leading-none" aria-label="Change">
                {tendered === '' ? '' : formatPeso(totals.problem === null ? totals.change : 0)}
              </span>
            </div>
          </>
        )}

        {(method === 'gcash' || method === 'maya') && (
          <>
            <div className="flex justify-between rounded-[12px] bg-neutral-200 px-[18px] py-[14px] text-[15px]">
              <span>{PROVIDER_LABELS[method]} amount</span>
              <b>{formatPeso(exact)}</b>
            </div>
            <AccountPicker
              provider={method}
              accounts={accountsFor(method)}
              value={accountId}
              onChange={setAccountId}
            />
            <ReferenceField
              id="pay-reference"
              provider={method}
              value={reference}
              problem={referenceProblem}
              onChange={(value) => {
                setReference(value);
                setReferenceProblem(null);
              }}
            />
          </>
        )}

        {method === 'credit' && (
          <div className="flex justify-between rounded-[12px] bg-neutral-200 px-[18px] py-[14px] text-[15px]">
            <span>On utang</span>
            <b>{formatPeso(exact)}</b>
          </div>
        )}

        {method === 'split' && (
          <div className="flex flex-col gap-[10px]">
            {rows.map((row, index) => (
              <div
                key={row.key}
                className="flex flex-col gap-[10px] rounded-[16px] bg-surface px-[14px] py-[12px] shadow-[var(--shadow-sm)]"
              >
                <div className="flex items-center gap-[10px]">
                  <select
                    aria-label={`Method, line ${index + 1}`}
                    value={row.method}
                    onChange={(event) => {
                      const next = event.target.value as Row['method'];
                      setRows((current) =>
                        current.map((r) =>
                          r.key === row.key
                            ? {
                                ...r,
                                method: next,
                                accountId:
                                  next === 'cash' || next === 'credit'
                                    ? null
                                    : defaultAccount(next),
                              }
                            : r,
                        ),
                      );
                      setProblem(null);
                    }}
                    className="min-h-[48px] w-[110px] rounded-[12px] border border-divider bg-bg px-[12px] text-[15px] font-bold"
                  >
                    <option value="cash">Cash</option>
                    <option value="gcash">GCash</option>
                    <option value="maya">Maya</option>
                    {creditOn && <option value="credit">Utang</option>}
                  </select>
                  <Input
                    aria-label={`Amount, line ${index + 1}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="₱0.00"
                    value={row.amount}
                    onChange={(event) => {
                      setRows((current) =>
                        current.map((r) =>
                          r.key === row.key ? { ...r, amount: event.target.value } : r,
                        ),
                      );
                      setProblem(null);
                    }}
                    className="min-h-[48px] flex-1 bg-bg text-[17px] font-semibold"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove line ${index + 1}`}
                    disabled={rows.length <= 1}
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  >
                    <X size={17} strokeWidth={ICON_STROKE} aria-hidden />
                  </Button>
                </div>
                {row.method !== 'cash' && row.method !== 'credit' && (
                  <>
                    <AccountPicker
                      provider={row.method}
                      accounts={accountsFor(row.method)}
                      value={row.accountId}
                      onChange={(value) =>
                        setRows((current) =>
                          current.map((r) => (r.key === row.key ? { ...r, accountId: value } : r)),
                        )
                      }
                    />
                    <ReferenceField
                      id={`pay-reference-${row.key}`}
                      provider={row.method}
                      value={row.reference}
                      problem={null}
                      onChange={(value) => {
                        setRows((current) =>
                          current.map((r) => (r.key === row.key ? { ...r, reference: value } : r)),
                        );
                        setProblem(null);
                      }}
                    />
                  </>
                )}
              </div>
            ))}
            {rows.length < 4 && (
              <Button
                variant="ghost"
                className="min-h-[44px] self-start text-accent-700"
                onClick={() =>
                  setRows((current) => [
                    ...current,
                    {
                      key: Math.max(0, ...current.map((r) => r.key)) + 1,
                      method: current.some((r) => r.method === 'cash') ? 'maya' : 'cash',
                      amount: '',
                      reference: '',
                      accountId: current.some((r) => r.method === 'cash')
                        ? defaultAccount('maya')
                        : null,
                    },
                  ])
                }
              >
                <Plus size={16} strokeWidth={ICON_STROKE} aria-hidden />
                Add another method
              </Button>
            )}
            <div
              role="status"
              className={cn(
                'flex items-center justify-between rounded-[16px] px-[18px] py-[14px] font-bold',
                rowsCovered ? 'bg-accent-2-100 text-accent-2-800' : 'bg-neutral-200 text-text',
              )}
            >
              {rowsCovered ? (
                <>
                  <span className="flex items-center gap-[8px]">
                    <CircleCheck size={18} strokeWidth={ICON_STROKE} aria-hidden />
                    Fully covered
                  </span>
                  <span>
                    {totals.change > 0 ? `Change ${formatPeso(totals.change)}` : 'Remaining ₱0.00'}
                  </span>
                </>
              ) : (
                <>
                  <span>Remaining</span>
                  <span>
                    {formatPeso(
                      Math.max(
                        totals.cashDue -
                          (pesoValue(rows.find((r) => r.method === 'cash')?.amount ?? '') ?? 0),
                        0,
                      ),
                    )}
                  </span>
                </>
              )}
            </div>
            {totals.rounding !== 0 && (
              <p className="text-[13px] text-neutral-700">
                The cash part is rounded to the peso: rounding {totals.rounding > 0 ? '+' : '−'}
                {formatPeso(Math.abs(totals.rounding))}.
              </p>
            )}
          </div>
        )}

        {usesCredit && online && (
          <UtangPart
            customers={customers.data}
            loading={customers.loading}
            failed={customers.error}
            customerId={customerId}
            onCustomer={(id) => {
              setCustomerId(id);
              setProblem(null);
            }}
            amount={creditAmount}
            total={totals.total}
            reload={customers.reload}
          />
        )}
        {problem && <Alert variant="danger">{problem}</Alert>}
        {!online && (
          <Alert variant="offline">
            {usesCredit
              ? 'Utang needs the internet, because the limit is checked first. Choose another way to pay, or connect.'
              : 'Offline: the sale is kept on this phone and sent when the connection is back.'}
          </Alert>
        )}
        <Button
          variant="money"
          className="min-h-[58px] w-full text-[20px]"
          disabled={busy || lines.length === 0 || (usesCredit && !online)}
          onClick={() => void complete()}
        >
          {busy ? 'Saving…' : 'Complete sale'}
        </Button>
      </SheetContent>
    </Sheet>
  );
}

export function AccountPicker({
  provider,
  accounts,
  value,
  onChange,
}: {
  provider: PaymentProvider;
  accounts: { id: string; label: string; number: string }[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  if (accounts.length === 0) return null;
  if (accounts.length === 1) {
    return (
      <p className="px-[6px] text-[13.5px] text-neutral-700">
        To {accounts[0]!.label} · {accounts[0]!.number}
      </p>
    );
  }
  return (
    <div
      role="radiogroup"
      aria-label={`${PROVIDER_LABELS[provider]} account`}
      className="flex flex-wrap gap-[8px]"
    >
      {accounts.map((account) => (
        <button
          key={account.id}
          type="button"
          role="radio"
          aria-checked={value === account.id}
          onClick={() => onChange(account.id)}
          className={cn(
            'flex min-h-[44px] flex-col items-start justify-center rounded-[18px] px-[14px] py-[6px] text-left text-[13.5px]',
            value === account.id ? 'bg-text text-bg' : 'border border-divider hover:bg-text/7',
          )}
        >
          <b>{account.label}</b>
          <span className={value === account.id ? undefined : 'text-neutral-700'}>
            {account.number}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ReferenceField({
  id,
  provider,
  value,
  problem,
  onChange,
}: {
  id: string;
  provider: PaymentProvider;
  value: string;
  problem: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <Label htmlFor={id} className="text-[13px]">
        {PROVIDER_LABELS[provider]} reference no. <span className="text-danger-fg">· required</span>
      </Label>
      <Input
        id={id}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        inputMode="text"
        maxLength={48}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={!!problem || undefined}
        aria-describedby={problem ? `${id}-error` : undefined}
        className={cn(
          'min-h-[56px] rounded-[12px] border-transparent bg-neutral-200 px-[18px] text-[19px] font-semibold tracking-[0.04em]',
          problem && 'border-2 border-danger',
        )}
      />
      {problem && (
        <p id={`${id}-error`} className="mt-[8px] px-[6px] text-[14px] text-danger-fg">
          {problem}
        </p>
      )}
    </div>
  );
}
