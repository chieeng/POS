import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { SheetActions } from '@/components/ui/sheet';
import { Plus, Trash2 } from 'lucide-react';
import { Whole } from '@/components/ui/whole';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Stepper } from '@/components/ui/stepper';
import { useProducts, type Product } from '@/features/catalog/data';
import { matchesSearch, selectClass } from '@/features/catalog/helpers';
import { useCustomers } from '@/features/credit/data';
import { CustomerSelect } from '@/features/credit/UtangPart';
import { rulesFor } from '@/features/discounts/rules';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { formatQty, isSoldByMeasure, MAX_QTY, parseQty, qtyRule } from '@/lib/quantity';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import {
  correctSale,
  describeCorrectionError,
  editLines,
  moneyMoves,
  previewCorrection,
  priceEdit,
  requestCorrection,
  toChange,
  type Change,
  type CorrectionPlan,
  type EditLine,
  type PayChoice,
} from './correction';
import { CorrectionCompare, CorrectionMoney } from './CorrectionCompare';
import { fetchSaleDetail, METHOD_LABELS, type PayMethod, type SaleDetail } from './history';
import { MONEY_CARD } from './MoneyLine';
import { AccountPicker, ReferenceField } from './PaymentSheet';
import { lineTotalCents } from './totals';
import { useCheckoutSettings } from './useCheckoutSettings';

/**
 * POS-11: "Correct this sale". Staff fix the items, the discounts or the way it was paid, see
 * the original and the corrected sale side by side with the money to collect or give back, and
 * send it to the Owner with a reason. The Owner does the same directly.
 */
export function CorrectSalePage() {
  const { saleId = '' } = useParams();
  const [sale, setSale] = useState<SaleDetail | 'loading' | 'failed'>('loading');
  useEffect(() => {
    let cancelled = false;
    fetchSaleDetail(saleId).then(
      (found) => !cancelled && setSale(found),
      () => !cancelled && setSale('failed'),
    );
    return () => {
      cancelled = true;
    };
  }, [saleId]);

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:pt-[22px]">
      <PageTitle backTo={`/sales/${saleId}`} backLabel="Back to the sale">
        Correct sale
      </PageTitle>
      {sale === 'loading' ? (
        <p role="status" className="text-neutral-700">
          Loading…
        </p>
      ) : sale === 'failed' ? (
        <PageNotice variant="danger">This sale needs internet.</PageNotice>
      ) : sale.correctable !== 'ok' || sale.pendingCorrection ? (
        <PageNotice variant="warn">
          {sale.pendingCorrection
            ? 'A correction already waits for the Admin.'
            : describeCorrectionError({ message: sale.correctable })}
        </PageNotice>
      ) : (
        <Editor sale={sale} />
      )}
    </div>
  );
}

/** A small extra action inside a row: underlined, so it reads as tappable. */
const SMALL_LINK =
  'inline-flex min-h-[44px] items-center text-[14px] font-semibold underline underline-offset-[3px]';

function Editor({ sale }: { sale: SaleDetail }) {
  const navigate = useNavigate();
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const products = useProducts();
  const settings = useCheckoutSettings({ live: false });
  const [lines, setLines] = useState<EditLine[]>(() => editLines(sale));
  // The one item whose discount list is open.
  const [discounting, setDiscounting] = useState<string | null>(null);
  // What is typed for weighed items, kept apart so "1." can be typed.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [paidBy, setPaidBy] = useState<'same' | PayMethod>('same');
  const [differenceBy, setDifferenceBy] = useState<PayMethod>(sale.payments[0]?.method ?? 'cash');
  const [reference, setReference] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [checked, setChecked] = useState<{ plan: CorrectionPlan; change: Change } | null>(null);

  const byId = useMemo(() => new Map(products.data.map((p) => [p.id, p])), [products.data]);
  const pricing = priceEdit(sale, lines, byId, settings.discounts, settings.deals);
  const goods = pricing.subtotalCents - pricing.discountCents;
  const difference = goods - Math.round((sale.subtotal - sale.discountTotal) * 100);
  const paidWith = [...new Set(sale.payments.map((payment) => payment.method))];
  const creditOn = useFeature('credit');
  const methods: PayMethod[] =
    difference > 0
      ? ['cash', 'gcash', 'maya', ...(creditOn ? (['credit'] as const) : [])]
      : paidWith;
  const how = methods.includes(differenceBy) ? differenceBy : (methods[0] ?? 'cash');
  const by: PayMethod = paidBy === 'same' ? how : paidBy;
  const ewallet = by === 'gcash' || by === 'maya' ? by : null;
  const asksReference = ewallet !== null && (paidBy !== 'same' || difference > 0);
  const accounts = settings.accounts.filter((a) => a.provider === ewallet);
  // C5: a utang part needs its customer, who can be corrected too.
  const asksCustomer =
    creditOn &&
    (by === 'credit'
      ? paidBy !== 'same' || difference > 0 || paidWith.includes('credit')
      : paidBy === 'same' && paidWith.includes('credit'));
  const customers = useCustomers(asksCustomer);
  const [customerId, setCustomerId] = useState(sale.customer?.id ?? '');

  const found = search.trim()
    ? products.data
        .filter(
          (p) =>
            p.active && matchesSearch(p, search) && !lines.some((line) => line.productId === p.id),
        )
        .slice(0, 6)
    : [];
  const alreadyOn = search.trim()
    ? lines.find((line) => {
        const product = byId.get(line.productId);
        return product !== undefined && matchesSearch(product, search);
      })
    : undefined;

  const change = (productId: string, next: Partial<EditLine>) =>
    setLines((all) =>
      all.map((line) => (line.productId === productId ? { ...line, ...next } : line)),
    );
  const takeOff = (productId: string) => {
    setLines((all) => all.filter((line) => line.productId !== productId));
    setTyped((all) => {
      const rest = { ...all };
      delete rest[productId];
      return rest;
    });
  };
  const add = (product: Product) => {
    // Taken off by mistake: it comes back as it was sold.
    const was = editLines(sale).find((line) => line.productId === product.id);
    setLines((all) => [
      ...all,
      was ?? {
        productId: product.id,
        name: product.name,
        unit: product.unit,
        price: product.sellPrice,
        qty: 1,
      },
    ]);
    setSearch('');
  };

  const check = async () => {
    setProblem(null);
    const bad = lines.find((line) => {
      const text = typed[line.productId];
      const value = text === undefined ? line.qty : parseQty(text, line.unit);
      return value === null || value <= 0 || value > MAX_QTY;
    });
    if (bad) {
      setProblem(`${bad.name}: ${qtyRule(bad.unit)}`);
      return;
    }
    if (asksReference && accounts.length > 1 && !accountId) {
      setProblem(`Pick which ${METHOD_LABELS[by]} account was paid.`);
      return;
    }
    if (asksCustomer && !customerId) {
      setProblem('Choose whose utang this is.');
      return;
    }
    const whose = asksCustomer ? customerId : undefined;
    const choice: PayChoice = {
      method: by,
      ...(asksReference ? { reference, accountId: accountId ?? accounts[0]?.id ?? null } : {}),
    };
    const asked = paidBy === 'same' ? { difference: choice } : { paid: choice };
    setBusy(true);
    try {
      const plan = await previewCorrection(
        sale.id,
        toChange(lines, pricing, asked, undefined, whose),
      );
      // Sent with the total seen here: a price that changes in between is refused, not applied.
      setChecked({ plan, change: toChange(lines, pricing, asked, plan.total, whose) });
    } catch (error) {
      setProblem(describeCorrectionError(error));
    } finally {
      setBusy(false);
    }
  };

  const wasTotal = sale.subtotal - sale.discountTotal;
  const nowTotal = Math.max(0, goods) / 100;
  // The server rounds the cash; the exact amount is on the next step.
  const unrounded = sale.roundCash && (goods % 100 !== 0 || Math.round(wasTotal * 100) % 100 !== 0);
  const differenceLabel = `${
    difference > 0
      ? how === 'credit'
        ? 'Add to the utang'
        : 'Collect'
      : how === 'credit'
        ? 'Off the utang'
        : 'Give back'
  }${how === 'credit' ? '' : how === 'cash' ? ' cash' : ` by ${METHOD_LABELS[how]}`}`;

  return (
    <>
      {/* First: what the sale comes to now, and the money that makes. */}
      <section
        aria-label="New total"
        className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)] tabular-nums"
      >
        <div className="flex items-center justify-between gap-[12px]">
          <span className="flex min-w-0 flex-col">
            <span className="text-[15px] font-semibold">
              {difference === 0 ? 'Total' : 'New total'}
            </span>
            {difference !== 0 && (
              <span className="text-[13px] text-neutral-700">was {formatPeso(wasTotal)}</span>
            )}
          </span>
          <span className="flex-none font-heading text-[30px] leading-none">
            {formatPeso(nowTotal)}
          </span>
        </div>
        {paidBy === 'same' && difference !== 0 && methods.length > 0 && (
          <div className="flex justify-between gap-[12px] border-t border-divider pt-[10px] text-[15px] font-semibold">
            <span>{differenceLabel}</span>
            <span>{formatPeso(Math.abs(difference) / 100)}</span>
          </div>
        )}
        {unrounded && (
          <span className="text-[13px] text-neutral-700">Before rounding to the peso</span>
        )}
      </section>

      <section
        aria-label="Items"
        className="flex flex-col rounded-[16px] bg-surface px-[16px] pt-[14px] pb-[16px]"
      >
        <h2 className="m-0 flex items-center gap-[6px] font-body text-[15px] font-bold">
          Items sold
          <InfoTip label="About corrections">
            Items keep the price they were sold at. An item you add takes today’s price. The
            original sale is kept.
          </InfoTip>
        </h2>
        <ul className="m-0 flex list-none flex-col p-0">
          {lines.map((line) => {
            const off = pricing.perLine.get(line.productId);
            const rules = rulesFor(settings.discounts, {
              id: line.productId,
              sellPrice: line.price,
              categoryId: byId.get(line.productId)?.categoryId ?? null,
            });
            const measured = isSoldByMeasure(line.unit);
            const net = lineTotalCents(line.qty, line.price) / 100 - (off?.amount ?? 0);
            const isNew = line.lineNo === undefined;
            const canDiscount = off?.kind !== 'deal' && (rules.length > 0 || off !== undefined);
            const choosing = canDiscount && discounting === line.productId;
            return (
              <li
                key={line.productId}
                className="flex flex-col gap-[4px] border-b border-divider py-[10px]"
              >
                <div className="flex items-start justify-between gap-[12px]">
                  <span className="flex min-w-0 flex-col text-[15px] font-semibold break-words">
                    <span>
                      <Whole>{line.name}</Whole>
                    </span>
                    {/* The price of one only when it says something the amount doesn't. */}
                    {(measured || line.qty !== 1 || isNew) && (
                      <span className="text-[13px] font-normal text-neutral-700">
                        {formatPeso(line.price)} {measured ? `per ${line.unit}` : 'each'}
                        {isNew && ' · today’s price'}
                      </span>
                    )}
                    {off && (
                      <span className="text-[13px] font-normal text-neutral-700">
                        {off.name}
                        {off.amount > 0 && ` −${formatPeso(off.amount)}`}
                      </span>
                    )}
                  </span>
                  <span className="flex-none text-[15px] font-semibold tabular-nums">
                    {formatPeso(net)}
                  </span>
                </div>
                <div className="flex items-center gap-[4px]">
                  {off?.kind === 'deal' ? (
                    <button
                      type="button"
                      className={SMALL_LINK}
                      onClick={() =>
                        setLines((all) =>
                          all.map((each) =>
                            each.dealId === off.id ? { ...each, dealId: undefined } : each,
                          ),
                        )
                      }
                    >
                      Remove deal
                    </button>
                  ) : (
                    canDiscount && (
                      <button
                        type="button"
                        className={SMALL_LINK}
                        aria-expanded={choosing}
                        aria-label={`${off ? 'Change' : 'Add'} discount, ${line.name}`}
                        onClick={() => setDiscounting(choosing ? null : line.productId)}
                      >
                        {off ? 'Change discount' : 'Add discount'}
                      </button>
                    )
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto text-neutral-700"
                    aria-label={`Take off ${line.name}`}
                    onClick={() => takeOff(line.productId)}
                  >
                    <Trash2 size={18} strokeWidth={ICON_STROKE} aria-hidden />
                  </Button>
                  {measured ? (
                    <Input
                      aria-label={`${line.name}: ${line.unit}`}
                      inputMode="decimal"
                      autoComplete="off"
                      className="w-[120px] flex-none text-center"
                      value={typed[line.productId] ?? formatQty(line.qty)}
                      onChange={(event) => {
                        const text = event.target.value;
                        setTyped((all) => ({ ...all, [line.productId]: text }));
                        const qty = parseQty(text, line.unit);
                        if (qty !== null && qty > 0) change(line.productId, { qty });
                      }}
                    />
                  ) : (
                    <Stepper
                      label={line.name}
                      value={line.qty}
                      min={1}
                      max={MAX_QTY}
                      editable
                      className="w-[120px] flex-none border-neutral-400"
                      onChange={(qty) => change(line.productId, { qty })}
                    />
                  )}
                </div>
                {choosing && (
                  <select
                    aria-label={`Discount on ${line.name}`}
                    className={`${selectClass} mt-[4px]`}
                    value={off?.id ?? ''}
                    onChange={(event) => {
                      change(line.productId, {
                        discountId: event.target.value || undefined,
                        dealId: undefined,
                      });
                      setDiscounting(null);
                    }}
                  >
                    <option value="">No discount</option>
                    {off && !rules.some((rule) => rule.id === off.id) && (
                      <option value={off.id}>{off.name} (as it was)</option>
                    )}
                    {rules.map((rule) => (
                      <option key={rule.id} value={rule.id}>
                        {rule.name}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            );
          })}
        </ul>
        {lines.length === 0 && (
          <p className="my-[10px] text-[14px] text-neutral-700">
            No items left. Void or return the sale instead.
          </p>
        )}
        <div className="flex flex-col pt-[14px]">
          <Label htmlFor="correct-add" className="text-[13px]">
            Add an item
          </Label>
          <Input
            id="correct-add"
            type="search"
            autoComplete="off"
            placeholder="Name or SKU"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search.trim() !== '' && found.length === 0 && (
            <p className="m-0 pt-[8px] text-[13px] text-neutral-700">
              {alreadyOn ? `${alreadyOn.name} is already on the sale.` : 'No products match.'}
            </p>
          )}
          {found.length > 0 && (
            <ul aria-label="Found" className="m-0 flex list-none flex-col p-0">
              {found.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => add(product)}
                    className="flex min-h-[48px] w-full items-center gap-[12px] border-b border-divider text-left text-[15px] hover:bg-text/4"
                  >
                    {/* The whole name, wrapping between words; "155 g" stays together. */}
                    <span className="min-w-0 flex-1 py-[8px] font-semibold break-words">
                      <Whole>{product.name}</Whole>
                    </span>
                    <span className="flex-none tabular-nums">{formatPeso(product.sellPrice)}</span>
                    <Plus size={18} strokeWidth={ICON_STROKE} className="flex-none" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {pricing.offers.map(({ rule, saving }) => (
        <Button
          key={rule.id}
          variant="secondary"
          onClick={() =>
            setLines((all) =>
              all.map((line) =>
                rule.productIds.includes(line.productId)
                  ? { ...line, dealId: rule.id, discountId: undefined }
                  : line,
              ),
            )
          }
        >
          Use {rule.name} · −{formatPeso(saving)}
        </Button>
      ))}

      <section
        aria-label="Payment"
        className="flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px]"
      >
        <div className="flex flex-col">
          <Label htmlFor="correct-paid" className="text-[13px]">
            How it was paid
          </Label>
          <select
            id="correct-paid"
            className={selectClass}
            value={paidBy}
            onChange={(event) => {
              setPaidBy(event.target.value as typeof paidBy);
              setAccountId(null);
            }}
          >
            <option value="same">
              {paidWith.map((method) => METHOD_LABELS[method]).join(' + ') || 'Nothing'}, as
              recorded
            </option>
            {(['cash', 'gcash', 'maya', ...(creditOn ? (['credit'] as const) : [])] as const)
              .filter(
                (method) =>
                  (method !== 'cash' && method !== 'credit') || paidWith.join() !== method,
              )
              .map((method) => (
                <option key={method} value={method}>
                  {paidWith.join() === method
                    ? `${METHOD_LABELS[method]}, new reference`
                    : `Change to ${METHOD_LABELS[method]}`}
                </option>
              ))}
          </select>
        </div>

        {/* One way only is no choice: the total card already says it. */}
        {paidBy === 'same' && difference !== 0 && methods.length > 1 && (
          <div className="flex flex-col gap-[6px]">
            <span aria-hidden className="text-[13px]">
              {difference > 0 ? 'Collect by' : 'Give back by'}
            </span>
            <Segmented
              label={difference > 0 ? 'Collect by' : 'Give back by'}
              options={methods.map((method) => ({ value: method, label: METHOD_LABELS[method] }))}
              value={how}
              onChange={(method) => {
                setDifferenceBy(method);
                setAccountId(null);
              }}
            />
          </div>
        )}
        {asksCustomer && (
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="correct-customer" className="text-[13px]">
              Whose utang
            </Label>
            <CustomerSelect
              id="correct-customer"
              customers={customers.data}
              value={customerId}
              onChange={setCustomerId}
            />
            {customers.error && (
              <p className="m-0 text-[13px] text-danger-fg">Customers need the internet.</p>
            )}
          </div>
        )}
        {asksReference && ewallet && (
          <>
            <AccountPicker
              provider={ewallet}
              accounts={accounts}
              value={accountId}
              onChange={setAccountId}
            />
            <ReferenceField
              id="correct-reference"
              provider={ewallet}
              value={reference}
              problem={null}
              onChange={setReference}
            />
          </>
        )}
      </section>

      {problem && <Alert variant="danger">{problem}</Alert>}
      <Button
        size="lg"
        needsInternet
        disabled={busy || lines.length === 0}
        onClick={() => void check()}
      >
        {busy ? 'Checking…' : 'Check it'}
      </Button>

      <Sheet open={checked !== null} onOpenChange={(open) => !open && !sending && setChecked(null)}>
        <SheetContent aria-describedby={undefined}>
          {checked && (
            <SendForm
              sale={sale}
              plan={checked.plan}
              methodFixed={'paid' in checked.change}
              isOwner={isOwner}
              onBusy={setSending}
              onCancel={() => setChecked(null)}
              onSend={async (reason, refundReference) => {
                if (isOwner) {
                  const id = await correctSale(sale.id, checked.change, reason, refundReference);
                  void navigate(`/sales/${id}`, {
                    replace: true,
                    state: { done: 'Sale corrected.' },
                  });
                } else {
                  await requestCorrection(sale.id, checked.change, reason);
                  void navigate(`/sales/${sale.id}`, {
                    replace: true,
                    state: {
                      done: 'Request sent. The Admin will decide.',
                    },
                  });
                }
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function SendForm({
  sale,
  plan,
  methodFixed,
  isOwner,
  onSend,
  onBusy,
  onCancel,
}: {
  sale: SaleDetail;
  plan: CorrectionPlan;
  methodFixed: boolean;
  isOwner: boolean;
  onSend: (reason: string, refundReference: string) => Promise<void>;
  /** The sheet can't be closed while sending. */
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setOwnBusy] = useState(false);
  const refundBy = [
    ...new Set(plan.ewallet.filter((e) => e.amount < 0).map((e) => METHOD_LABELS[e.method])),
  ].join(' and ');
  const setBusy = (next: boolean) => {
    setOwnBusy(next);
    onBusy(next);
  };
  return (
    <form
      className="flex flex-col gap-[14px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason.trim()) {
          setError('Say what was wrong.');
          return;
        }
        setError(null);
        setBusy(true);
        onSend(reason, reference).catch((caught: unknown) => {
          setError(describeCorrectionError(caught));
          setBusy(false);
        });
      }}
    >
      <SheetTitle>{isOwner ? 'Correct this sale?' : 'Ask to correct this sale?'}</SheetTitle>
      <div className={MONEY_CARD}>
        <CorrectionMoney moves={moneyMoves(plan, methodFixed)} />
        {!isOwner && plan.cashChange !== 0 && !methodFixed && (
          <p className="m-0 text-[13px]">
            Wait for the Admin before you {plan.cashChange > 0 ? 'take' : 'give back'} the cash.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px]">
        <CorrectionCompare
          before={{ ...sale, customer: sale.customer?.name ?? null }}
          after={plan}
        />
      </div>
      <ReasonField
        id="correct-reason"
        label="What was wrong"
        options={USUAL.correction}
        value={reason}
        onChange={setReason}
      />
      {isOwner && plan.ewalletBack > 0 && (
        <div className="flex flex-col">
          <Label htmlFor="correct-refund" className="text-[13px]">
            {refundBy} refund reference
          </Label>
          <Input
            id="correct-refund"
            value={reference}
            maxLength={60}
            autoComplete="off"
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <SheetActions>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" size="lg" className="w-full" needsInternet disabled={busy}>
          {busy ? 'Sending…' : isOwner ? 'Correct the sale' : 'Send to the Admin'}
        </Button>
      </SheetActions>
    </form>
  );
}
