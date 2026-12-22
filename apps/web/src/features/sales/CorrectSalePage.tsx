import { Trash2 } from 'lucide-react';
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
    <div className="flex w-full max-w-[640px] flex-col gap-[14px] px-[16px] pt-[14px] pb-[24px] md:px-[26px] md:pt-[22px]">
      <PageTitle backTo={`/sales/${saleId}`} backLabel="Back to the sale">
        Correct sale
      </PageTitle>
      {sale === 'loading' ? (
        <p role="status" className="text-neutral-700">
          Loading…
        </p>
      ) : sale === 'failed' ? (
        <PageNotice variant="danger">This sale needs internet. Connect and try again.</PageNotice>
      ) : sale.correctable !== 'ok' || sale.pendingCorrection ? (
        <PageNotice variant="warn">
          {sale.pendingCorrection
            ? 'A correction of this sale is already waiting for the Owner.'
            : describeCorrectionError({ message: sale.correctable })}
        </PageNotice>
      ) : (
        <Editor sale={sale} />
      )}
    </div>
  );
}

function Editor({ sale }: { sale: SaleDetail }) {
  const navigate = useNavigate();
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const products = useProducts();
  const settings = useCheckoutSettings({ live: false });
  const [lines, setLines] = useState<EditLine[]>(() => editLines(sale));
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

  return (
    <>
      <p className="m-0 flex items-center gap-[6px] text-[14px] text-neutral-700">
        Make it what was really sold.
        <InfoTip label="About corrections">
          The items already on the sale keep the price they were sold at. An item you add takes
          today’s price. The original sale is kept.
          {isOwner ? '' : ' Nothing changes until the Owner approves.'}
        </InfoTip>
      </p>

      <section
        aria-label="Items"
        className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[6px] shadow-[var(--shadow-md)]"
      >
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
            return (
              <li
                key={line.productId}
                className="flex flex-col gap-[8px] border-b border-divider py-[12px] last:border-b-0"
              >
                <div className="flex items-start justify-between gap-[12px]">
                  <span className="min-w-0 text-[14.5px] font-semibold break-words">
                    <Whole>{line.name}</Whole>
                    <span className="block text-[12.5px] font-normal text-neutral-700">
                      {formatPeso(line.price)} {measured ? `per ${line.unit}` : 'each'}
                      {line.lineNo === undefined && ' · today’s price'}
                    </span>
                  </span>
                  <span className="flex-none font-heading text-[16px] tabular-nums">
                    {formatPeso(net)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-[8px]">
                  {measured ? (
                    <Input
                      aria-label={`${line.name}: ${line.unit}`}
                      inputMode="decimal"
                      autoComplete="off"
                      className="w-[110px] text-center"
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
                      on="card"
                      onChange={(qty) => change(line.productId, { qty })}
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Take off ${line.name}`}
                    onClick={() => takeOff(line.productId)}
                  >
                    <Trash2 size={18} strokeWidth={ICON_STROKE} aria-hidden />
                  </Button>
                </div>
                {off?.kind === 'deal' ? (
                  <div className="flex items-center justify-between gap-[8px] text-[13px]">
                    <span>
                      {off.name}
                      {off.amount > 0 && ` −${formatPeso(off.amount)}`}
                    </span>
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() =>
                        setLines((all) =>
                          all.map((each) =>
                            each.dealId === off.id ? { ...each, dealId: undefined } : each,
                          ),
                        )
                      }
                    >
                      Take off the deal
                    </Button>
                  </div>
                ) : (
                  (rules.length > 0 || off) && (
                    <select
                      aria-label={`Discount on ${line.name}`}
                      className={`${selectClass} min-h-[48px] w-full bg-bg text-[15px]`}
                      value={off?.id ?? ''}
                      onChange={(event) =>
                        change(line.productId, {
                          discountId: event.target.value || undefined,
                          dealId: undefined,
                        })
                      }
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
                  )
                )}
              </li>
            );
          })}
        </ul>
        {lines.length === 0 && (
          <p className="my-[10px] text-[14px] text-neutral-700">
            No items left. To cancel the whole sale, void it or return it instead.
          </p>
        )}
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

      <div className="flex flex-col gap-[6px]">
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
          <p className="m-0 text-[13px] text-neutral-700">
            {alreadyOn
              ? `${alreadyOn.name} is already on the sale. Change its quantity above.`
              : 'No products match.'}
          </p>
        )}
        {found.length > 0 && (
          <ul aria-label="Found" className="m-0 flex list-none flex-col p-0">
            {found.map((product) => (
              <li key={product.id}>
                <button
                  type="button"
                  onClick={() => add(product)}
                  className="flex min-h-[48px] w-full items-center justify-between gap-[12px] border-b border-divider px-[4px] text-left text-[14.5px] hover:bg-text/4"
                >
                  {/* The whole name, wrapping between words; "155 g" stays together. */}
                  <span className="min-w-0 py-[8px] font-semibold break-words">
                    <Whole>{product.name}</Whole>
                  </span>
                  <span className="flex-none tabular-nums">{formatPeso(product.sellPrice)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="correct-paid" className="text-[13px]">
          How it was paid
        </Label>
        <select
          id="correct-paid"
          className={`${selectClass} min-h-[48px] w-full bg-surface text-[15px]`}
          value={paidBy}
          onChange={(event) => {
            setPaidBy(event.target.value as typeof paidBy);
            setAccountId(null);
          }}
        >
          <option value="same">
            As recorded: {paidWith.map((method) => METHOD_LABELS[method]).join(' + ') || 'nothing'}
          </option>
          {(['cash', 'gcash', 'maya', ...(creditOn ? (['credit'] as const) : [])] as const)
            .filter(
              (method) => (method !== 'cash' && method !== 'credit') || paidWith.join() !== method,
            )
            .map((method) => (
              <option key={method} value={method}>
                {paidWith.join() === method
                  ? `${METHOD_LABELS[method]}, with another reference`
                  : `It was really ${METHOD_LABELS[method]}`}
              </option>
            ))}
        </select>
      </div>

      {paidBy === 'same' && difference !== 0 && methods.length > 0 && (
        <div className="flex flex-col gap-[6px]">
          <span className="text-[13px] font-semibold">
            {difference > 0 ? 'Collect the difference by' : 'Give the difference back by'}
          </span>
          <Segmented
            label={difference > 0 ? 'Collect the difference by' : 'Give the difference back by'}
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
            <p className="m-0 text-[13px] text-danger-fg">
              The customers could not be loaded. Connect and open this page again.
            </p>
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

      <div className="flex items-baseline justify-between gap-[12px] text-[14.5px] tabular-nums">
        <span>
          {formatPeso(sale.subtotal - sale.discountTotal)} →{' '}
          <b>{formatPeso(Math.max(0, goods) / 100)}</b>
        </span>
        <span className="text-[12.5px] text-neutral-700">before cash rounding</span>
      </div>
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
                    state: { done: 'Sale corrected. This is the corrected sale.' },
                  });
                } else {
                  await requestCorrection(sale.id, checked.change, reason);
                  void navigate(`/sales/${sale.id}`, {
                    replace: true,
                    state: {
                      done: 'Request sent. The Owner will decide; you can follow it in My requests.',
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
      <CorrectionCompare before={{ ...sale, customer: sale.customer?.name ?? null }} after={plan} />
      <CorrectionMoney moves={moneyMoves(plan, methodFixed)} />
      {!isOwner && plan.cashChange !== 0 && !methodFixed && (
        <p className="m-0 text-[13px] text-neutral-700">
          Wait for the Owner’s answer before you {plan.cashChange > 0 ? 'take' : 'give back'} the
          cash.
        </p>
      )}
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="correct-reason" className="text-[13px]">
          What was wrong
        </Label>
        <Input
          id="correct-reason"
          value={reason}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {isOwner && plan.ewalletBack > 0 && (
        <div className="flex flex-col gap-[6px]">
          <Label htmlFor="correct-refund" className="text-[13px]">
            Reference of the {formatPeso(plan.ewalletBack)} GCash/Maya refund you sent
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
      <Button type="submit" size="lg" className="w-full" needsInternet disabled={busy}>
        {busy ? 'Sending…' : isOwner ? 'Correct the sale' : 'Send to the Owner'}
      </Button>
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
    </form>
  );
}
