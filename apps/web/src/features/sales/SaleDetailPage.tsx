import { cannotResell, REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Whole } from '@/components/ui/whole';
import { RowArrow } from '@/components/ui/row-arrow';
import { Alert, AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Stepper } from '@/components/ui/stepper';
import { Input } from '@/components/ui/input';
import { CheckboxField } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import {
  Sheet,
  SheetActions,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import { StatusBadge } from '@/components/ui/status-badge';
import { storeOwesAfter, useCustomers } from '@/features/credit/data';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { formatQty, isSoldByMeasure } from '@/lib/quantity';
import { useSession } from '@/stores/session';
import { CORRECTION_BLOCKED } from './correction';
import { fetchSaleDetail, METHOD_LABELS, type PayMethod, type SaleDetail } from './history';
import {
  describeReturnError,
  leftOf,
  handedBack,
  planRefund,
  refundableBy,
  requestSaleReturn,
  returnSale,
  type ReturnCondition,
  type ReturnPick,
} from './returns';
import {
  creditOf,
  describeVoidError,
  requestSaleVoid,
  VOID_BLOCKED,
  voidAmounts,
  voidSale,
} from './void';
import { PageTitle, PageNotice, DoneNotice } from '@/components/page-chrome';
import { InfoList, InfoRow } from '@/components/ui/info-list';

const when = (at: Date) =>
  at.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const signed = (amount: number) => `${amount < 0 ? '−' : '+'}${formatPeso(Math.abs(amount))}`;

/**
 * One sale from the history, as the new look's sale detail board shows it: each line, the
 * total, and how it was paid. Below it, "Something wrong with this sale?" (POS-10): a void
 * while the sale's drawer is still open, and a return of some or all items within the return
 * window, each asked of the Owner with a reason, or done directly by the Owner; a correction
 * (POS-11) with the Owner's Sale corrections switch on.
 */
export function SaleDetailPage() {
  const { saleId = '' } = useParams();
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'error'; notFound: boolean } | { kind: 'ready'; sale: SaleDetail }
  >({ kind: 'loading' });
  const [reloads, setReloads] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // A result brought from another page (Correct this sale), shown once in the green line.
  const location = useLocation();
  const brought = (location.state as { done?: string } | null)?.done ?? null;
  // Back goes to the list as it was left: its day and its salesperson.
  const from = location.state as { listSearch?: string; drawerDay?: string } | null;
  const listSearch = from?.listSearch;
  // Opened from the Owner's Cash drawer: back to that drawer's day.
  const drawerDay = isOwner ? from?.drawerDay : undefined;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (brought && shownFor !== location.key) {
    setShownFor(location.key);
    setNotice(brought);
  }

  useEffect(() => {
    let cancelled = false;
    fetchSaleDetail(saleId).then(
      (sale) => !cancelled && setState({ kind: 'ready', sale }),
      (error: unknown) => {
        if (cancelled) return;
        const { message } = (error ?? {}) as { message?: unknown };
        setState({ kind: 'error', notFound: message === 'not_found' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [saleId, reloads]);

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:pt-[22px]">
      {/* "Sale" with its date and time small beside it, so the date always fits (Dec 6). */}
      <PageTitle
        backTo={
          drawerDay
            ? `/drawer?date=${drawerDay}`
            : `/sales${listSearch?.startsWith('?') ? listSearch : ''}`
        }
        backLabel={
          drawerDay ? 'Back to the drawer' : isOwner ? 'Back to sales history' : 'Back to my sales'
        }
        detail={state.kind === 'ready' ? when(state.sale.madeAt) : undefined}
      >
        Sale
      </PageTitle>

      {state.kind === 'loading' ? (
        <p role="status" className="text-neutral-700">
          Loading…
        </p>
      ) : state.kind === 'error' ? (
        <PageNotice variant="danger">
          {state.notFound ? 'Not in your sales of the last 30 days.' : 'This sale needs internet.'}
        </PageNotice>
      ) : (
        <>
          <Detail sale={state.sale} isOwner={isOwner} />
          {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
          <FixSection
            sale={state.sale}
            isOwner={isOwner}
            onDone={(message) => {
              setNotice(message || null);
              setReloads((n) => n + 1);
            }}
          />
        </>
      )}
    </div>
  );
}

function Detail({ sale, isOwner }: { sale: SaleDetail; isOwner: boolean }) {
  const cash = sale.payments.find((payment) => payment.method === 'cash');
  const creditOn = useFeature('credit');
  return (
    <>
      {/* The sale's details as aligned rows (the owner, Dec 6, 2026). */}
      <InfoList>
        <InfoRow label="Receipt">
          <span className="break-all">{sale.receiptNo}</span>
        </InfoRow>
        {isOwner && <InfoRow label="Sold by">{sale.salesperson}</InfoRow>}
        {sale.customer && (
          <InfoRow label="Customer">
            {creditOn ? (
              <Link to={`/customers/${sale.customer.id}`}>{sale.customer.name}</Link>
            ) : (
              sale.customer.name
            )}
          </InfoRow>
        )}
        {(sale.status === 'voided' ||
          sale.status === 'corrected' ||
          (sale.status === 'completed' && sale.returns.length > 0)) && (
          <InfoRow label="Status">
            {sale.status === 'voided' && <StatusBadge tone="danger">Voided</StatusBadge>}
            {sale.status === 'completed' && sale.returns.length > 0 && (
              <StatusBadge tone="pending">
                {sale.lines.every((line) => line.returnedQty >= line.qty)
                  ? 'Returned'
                  : 'Part returned'}
              </StatusBadge>
            )}
            {sale.status === 'corrected' && <StatusBadge tone="pending">Corrected</StatusBadge>}
          </InfoRow>
        )}
        {sale.madeOffline && (
          <InfoRow label="Offline">Made offline, reached the store {when(sale.syncedAt)}</InfoRow>
        )}
      </InfoList>

      <section
        aria-label="Items"
        className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[14px] shadow-[var(--shadow-md)] [font-variant-numeric:tabular-nums]"
      >
        {/* Round 3, set 6: the total is the big number, then the items. */}
        <div className="flex items-baseline justify-between gap-[12px] border-b border-divider pb-[10px]">
          <span className="text-[14px] text-neutral-700">
            Total ·{' '}
            {sale.payments
              .map((payment) => METHOD_LABELS[payment.method])
              .filter((name, index, all) => all.indexOf(name) === index)
              .join(' + ')}
          </span>
          <span className="font-heading text-[30px] leading-none">{formatPeso(sale.total)}</span>
        </div>
        <div className="h-[6px]" aria-hidden />
        {sale.lines.map((line) => (
          <div key={line.lineNo} className="flex flex-col py-[4px] text-[14px]">
            <div className="flex justify-between gap-[12px]">
              <span>
                <Whole>{line.name}</Whole> × {formatQty(line.qty)}
                {isSoldByMeasure(line.unit) ? ` ${line.unit}` : ''}
              </span>
              <span>{formatPeso(line.lineTotal)}</span>
            </div>
            {line.discount > 0 && (
              <span className="text-[12.5px] text-neutral-700">
                {line.discountName ?? 'Discount'} −{formatPeso(line.discount)}
              </span>
            )}
          </div>
        ))}
        {sale.discountTotal > 0 && (
          <Row label="Subtotal" value={formatPeso(sale.subtotal)} muted top />
        )}
        {sale.discountTotal > 0 && <DiscountRows sale={sale} />}
        {sale.discountTotal > 0 && <Row label="Total" value={formatPeso(sale.total)} strong />}
        {sale.vatRate !== null && sale.vatAmount !== null && (
          <Row label={`VAT ${sale.vatRate}% included`} value={formatPeso(sale.vatAmount)} muted />
        )}
        {sale.payments.map((payment, index) =>
          payment.method === 'cash' ? (
            <Row
              key={index}
              label={`Cash ${formatPeso(payment.amount + sale.change)} · change ${formatPeso(sale.change)}`}
              value={sale.rounding !== 0 ? `rounding ${signed(sale.rounding)}` : ''}
              muted
            />
          ) : (
            <Row
              key={index}
              label={`${METHOD_LABELS[payment.method]}${payment.accountLabel ? ` · ${payment.accountLabel}` : ''}${payment.reference ? ` · Ref ${payment.reference}` : ''}`}
              value={formatPeso(payment.amount)}
              muted
            />
          ),
        )}
        {!cash && sale.rounding !== 0 && (
          <Row label="Rounding" value={signed(sale.rounding)} muted />
        )}
      </section>
    </>
  );
}

/** Deals and preset discounts apart, as on the cart and the slip (POS-03). */
function DiscountRows({ sale }: { sale: SaleDetail }) {
  const off = (deal: boolean) =>
    sale.lines
      .filter((line) => (line.dealId !== null) === deal)
      .reduce((sum, line) => sum + Math.round(line.discount * 100), 0) / 100;
  return (
    <>
      {off(true) > 0 && <Row label="Deals" value={`−${formatPeso(off(true))}`} muted />}
      {off(false) > 0 && <Row label="Discount" value={`−${formatPeso(off(false))}`} muted />}
    </>
  );
}

/** POS-10: voids and returns, as they stand for this sale. */
function FixSection({
  sale,
  isOwner,
  onDone,
}: {
  sale: SaleDetail;
  isOwner: boolean;
  onDone: (message: string) => void;
}) {
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'void' | 'return' | null>(null);

  if (sale.status === 'voided') {
    return sale.void ? (
      <>
        <Alert variant="info">
          Voided {when(sale.void.at)} by {sale.void.by}
        </Alert>
        <p className="m-0 text-[14px] text-neutral-700">
          Reason: {sale.void.reason}
          {sale.void.refundReference && ` · GCash/Maya refund ref ${sale.void.refundReference}`}
        </p>
      </>
    ) : null;
  }
  if (sale.correctedTo) {
    return (
      <>
        <Alert
          variant="info"
          action={
            <AlertAction asChild>
              <Link to={`/sales/${sale.correctedTo.id}`} aria-label="See the corrected sale">
                Open
              </Link>
            </AlertAction>
          }
        >
          Corrected by {sale.correctedTo.by}
        </Alert>
        <p className="m-0 text-[14px] text-neutral-700">
          {when(sale.correctedTo.at)} · Reason: {sale.correctedTo.reason}
        </p>
      </>
    );
  }
  if (sale.status !== 'completed') return null;

  const done = (message: string) => {
    setSheet(null);
    onDone(message);
  };
  const voidBlocked = sale.voidable === 'ok' ? null : VOID_BLOCKED[sale.voidable];
  const anyLeft =
    sale.lines.some((line) => leftOf(line) > 0) &&
    refundableBy(sale).some((method) => method.left > 0);
  // One request at a time: while a void or a return waits for the Owner, neither is offered.
  const waiting =
    sale.pendingVoid !== null || sale.pendingReturn !== null || sale.pendingCorrection !== null;
  const showVoid =
    !waiting && sale.voidable !== 'sale_has_returns' && sale.voidable !== 'sale_is_correction';
  const showReturn = !waiting && anyLeft;
  // POS-11: shown when it can be done, or when staff can do something about why not.
  const correctBlocked = CORRECTION_BLOCKED[sale.correctable] ?? null;
  const showCorrect = !waiting && (sale.correctable === 'ok' || correctBlocked !== null);
  const anyEnabled = (showVoid && voidBlocked === null) || showReturn || sale.correctable === 'ok';
  const { days, late } = sale.returnWindow;

  return (
    <>
      {sale.correctionOf && (
        <>
          <Alert
            variant="info"
            action={
              <AlertAction asChild>
                <Link to={`/sales/${sale.correctionOf.id}`} aria-label="See the original">
                  Original
                </Link>
              </AlertAction>
            }
          >
            This is the corrected sale
          </Alert>
          <p className="m-0 text-[14px] text-neutral-700">Reason: {sale.correctionOf.reason}</p>
        </>
      )}
      <ReturnsMade sale={sale} />
      {/* One short line each, in the notice area at the top; the link is the action (QA row 33). */}
      {sale.pendingCorrection && (
        <PageNotice
          variant="warn"
          action={
            <AlertAction asChild>
              {sale.pendingCorrection.mine ? (
                <Link to="/requests">My requests</Link>
              ) : (
                <Link to="/approvals">Approvals</Link>
              )}
            </AlertAction>
          }
        >
          {sale.pendingCorrection.mine ? (
            <b>Correction asked.</b>
          ) : (
            <b>Correction asked by {sale.salesperson.split(' ')[0]}</b>
          )}
        </PageNotice>
      )}
      {sale.pendingVoid && (
        <PageNotice
          variant="warn"
          action={
            <AlertAction asChild>
              {sale.pendingVoid.mine ? (
                <Link to="/requests">My requests</Link>
              ) : (
                <Link to="/approvals">Approvals</Link>
              )}
            </AlertAction>
          }
        >
          {sale.pendingVoid.mine ? (
            <b>Void asked.</b>
          ) : (
            <b>Void asked by {sale.salesperson.split(' ')[0]}</b>
          )}
        </PageNotice>
      )}
      {sale.pendingReturn && (
        <PageNotice
          variant="warn"
          action={
            <AlertAction asChild>
              {sale.pendingReturn.mine ? (
                <Link to="/requests">My requests</Link>
              ) : (
                <Link to="/approvals">Approvals</Link>
              )}
            </AlertAction>
          }
        >
          {sale.pendingReturn.mine ? (
            <span>
              <b>Return asked:</b>{' '}
              <span className="whitespace-nowrap">
                {formatPeso(handedBack(sale, sale.pendingReturn.refund, sale.pendingReturn.method))}{' '}
                {METHOD_LABELS[sale.pendingReturn.method]}
              </span>
              .
            </span>
          ) : (
            <b>Return asked by {sale.salesperson.split(' ')[0]}</b>
          )}
        </PageNotice>
      )}
      {(showVoid || showReturn || showCorrect) && (
        <section aria-labelledby="sale-wrong" className="flex flex-col">
          <h2
            id="sale-wrong"
            className="flex items-center gap-[6px] font-body text-[15px] font-bold"
          >
            Something wrong with this sale?
            {anyEnabled && (
              <InfoTip label="About voids and returns">
                {isOwner
                  ? 'Done at once, with a reason, and kept in the audit log.'
                  : 'Nothing changes until the Admin approves.'}
              </InfoTip>
            )}
          </h2>
          {showCorrect && (
            <ActionRow
              label="Correct this sale"
              hint={correctBlocked ?? 'Wrong item, quantity, discount or payment'}
              disabled={correctBlocked !== null}
              onClick={() => void navigate(`/sales/${sale.id}/correct`)}
            />
          )}
          {showVoid && (
            <ActionRow
              label="Void the sale"
              hint={voidBlocked ?? 'Its drawer is still open, so it can be voided'}
              disabled={voidBlocked !== null}
              onClick={() => setSheet('void')}
            />
          )}
          {showReturn && (
            <ActionRow
              label="Return items"
              hint={
                late
                  ? `Past the ${days}-day return window: defective items only, with the Admin’s approval`
                  : `Some or all, up to ${days} days after the sale`
              }
              disabled={false}
              onClick={() => setSheet('return')}
            />
          )}
        </section>
      )}
      <VoidSheet
        open={sheet === 'void'}
        onOpenChange={(next) => setSheet(next ? 'void' : null)}
        sale={sale}
        isOwner={isOwner}
        onDone={done}
      />
      {sheet === 'return' && (
        <ReturnSheet
          open
          onOpenChange={(next) => setSheet(next ? 'return' : null)}
          sale={sale}
          isOwner={isOwner}
          onDone={done}
        />
      )}
    </>
  );
}

function ActionRow({
  label,
  hint,
  disabled,
  onClick,
}: {
  label: string;
  hint: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="secondary"
      needsInternet
      disabled={disabled}
      onClick={onClick}
      className="min-h-[64px] w-full justify-start gap-[12px] rounded-none border-0 border-b border-divider bg-transparent px-0 text-left text-[15px] font-bold hover:bg-text/4"
    >
      <span className="flex flex-1 flex-col gap-[2px]">
        <span>{label}</span>
        <span className="text-[12.5px] font-medium whitespace-normal text-neutral-700">{hint}</span>
      </span>
      <RowArrow />
    </Button>
  );
}

/** The returns already made from this sale. */
function ReturnsMade({ sale }: { sale: SaleDetail }) {
  if (sale.returns.length === 0) return null;
  return (
    <section aria-labelledby="sale-returns" className="flex flex-col gap-[8px]">
      <h2 id="sale-returns" className="font-body text-[15px] font-bold">
        Returns
      </h2>
      {sale.returns.map((ret, index) => (
        <div
          key={index}
          className="flex flex-col gap-[4px] rounded-[12px] bg-surface px-[16px] py-[12px] text-[14px] [font-variant-numeric:tabular-nums]"
        >
          <span>
            <b>
              Returned {when(ret.at)} by {ret.by}
            </b>
            {ret.defective && ' · defective'}
          </span>
          {ret.items.map((item, i) => (
            <span key={i} className="text-neutral-700">
              <Whole>{item.name}</Whole> × {formatQty(item.qty)}
              {isSoldByMeasure(item.unit) ? ` ${item.unit}` : ''} ·{' '}
              {item.condition === 'damaged' ? 'damaged' : 'back to stock'} ·{' '}
              {formatPeso(item.refund)}
            </span>
          ))}
          <span>
            {ret.method === 'credit'
              ? `${formatPeso(ret.refund)} off the utang`
              : `Refund ${formatPeso(ret.refund)} ${METHOD_LABELS[ret.method]}`}
            {ret.cashRefund !== null && ret.cashRefund !== ret.refund
              ? ` (${formatPeso(ret.cashRefund)} from the drawer)`
              : ''}
            {ret.refundReference && ` · ref ${ret.refundReference}`}
          </span>
          <span className="text-neutral-700">Reason: {ret.reason}</span>
        </div>
      ))}
    </section>
  );
}

const CONDITIONS = [
  { value: 'stock', label: 'Back to stock' },
  { value: 'damaged', label: 'Damaged' },
] as const;

/** POS-10: pick the items, how many, where they go, and how the money goes back. */
function ReturnSheet({
  open,
  onOpenChange,
  sale,
  isOwner,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: SaleDetail;
  isOwner: boolean;
  onDone: (message: string) => void;
}) {
  const methods = refundableBy(sale).filter((method) => method.left > 0);
  // One whole-unit item starts at 1 on the stepper (the owner, Dec 6, 2026); with several
  // items each starts at 0, so only the ones picked come back.
  const [qty, setQty] = useState<Record<number, string>>(() => {
    const open = sale.lines.filter((line) => leftOf(line) > 0);
    const only = open.length === 1 ? open[0] : undefined;
    return only && !isSoldByMeasure(only.unit) ? { [only.lineNo]: '1' } : {};
  });
  const [condition, setCondition] = useState<Record<number, ReturnCondition>>({});
  const [method, setMethod] = useState<PayMethod>(methods[0]?.method ?? 'cash');
  const [defective, setDefective] = useState(false);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { days, late } = sale.returnWindow;

  const lines = sale.lines.filter((line) => leftOf(line) > 0);
  const picks: ReturnPick[] = lines.flatMap((line) => {
    const value = Number((qty[line.lineNo] ?? '').replace(',', '.'));
    return Number.isFinite(value) && value > 0
      ? [{ lineNo: line.lineNo, qty: value, condition: condition[line.lineNo] ?? 'stock' }]
      : [];
  });
  const plan = planRefund(sale, picks, method);
  const left = methods.find((m) => m.method === method)?.left ?? 0;
  const ewallet = method !== 'cash' && method !== 'credit';
  // Off the utang: if they owe less than the refund now, the store ends up owing them.
  const customer = sale.customer?.name ?? 'the customer';
  const owes = useCustomers(method === 'credit').data.find(
    (each) => each.id === sale.customer?.id,
  )?.balance;
  const storeOwes = owes === undefined ? 0 : storeOwesAfter(owes, plan.refund);

  const submit = async () => {
    setError(null);
    for (const line of lines) {
      const raw = (qty[line.lineNo] ?? '').trim();
      if (raw === '') continue;
      const value = Number(raw.replace(',', '.'));
      const whole = !isSoldByMeasure(line.unit);
      if (
        !Number.isFinite(value) ||
        value < 0 ||
        (whole && !Number.isInteger(value)) ||
        Math.round(value * 1000) !== value * 1000
      ) {
        setError(
          `${line.name}: ${whole ? 'whole units only' : 'up to 3 decimals'}, for example ${whole ? '1' : '0.5'}.`,
        );
        return;
      }
      if (value > leftOf(line)) {
        setError(`${line.name}: only ${formatQty(leftOf(line))} left to return.`);
        return;
      }
    }
    if (picks.length === 0) {
      setError('Pick at least one item to return.');
      return;
    }
    if (plan.refund > left + (method === 'cash' ? 0.5 : 0)) {
      setError(
        `That is more than was paid by ${METHOD_LABELS[method]} (${formatPeso(left)} left). Pick another way the customer paid, or return fewer items.`,
      );
      return;
    }
    if (late && !defective) {
      setError(`This sale is past the ${days}-day window. Only a defective item can be returned.`);
      return;
    }
    if (!reason.trim()) {
      setError('Say why the items are coming back.');
      return;
    }
    // "Defective" with every item back to stock would sell it again. One marked Damaged is
    // enough: a good item may come back with it.
    if (cannotResell(reason) && picks.every((pick) => pick.condition === 'stock')) {
      setError('Mark it Damaged, or change the reason.');
      return;
    }
    if (isOwner && ewallet && !reference.trim()) {
      setError(`Type the reference of the ${METHOD_LABELS[method]} refund you sent.`);
      return;
    }
    setBusy(true);
    try {
      if (isOwner) {
        await returnSale(sale.id, picks, method, reason, defective, ewallet ? reference : null);
        onDone('Return done.');
      } else {
        await requestSaleReturn(sale.id, picks, method, reason, defective);
        // The waiting line under the sale says it, with the amount (the Tester, Nov 29).
        onDone('');
      }
    } catch (caught) {
      setError(describeReturnError(caught));
    } finally {
      setBusy(false);
    }
  };

  const single = lines.length === 1;

  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent>
        {/* One aligned column, the same left edge for everything (the owner, Dec 6, 2026). */}
        <div className="flex items-center gap-[6px]">
          <SheetTitle className="flex-1 text-[19px]">Return items</SheetTitle>
          <InfoTip label="About returns" align="end">
            How many of each come back, and whether they go back to stock or are damaged.
            {isOwner ? '' : ' Nothing changes until the Admin approves.'}
          </InfoTip>
        </div>
        <SheetDescription
          className={isOwner ? 'sr-only' : '-mt-[10px] text-[13.5px] text-neutral-700'}
        >
          {isOwner
            ? 'Done now; the items and the refund are recorded.'
            : 'The Admin approves first.'}
        </SheetDescription>
        <ul aria-label="Items to return" className="m-0 flex list-none flex-col p-0">
          {lines.map((line) => {
            const id = `ret-qty-${line.lineNo}`;
            const picked = picks.some((pick) => pick.lineNo === line.lineNo);
            const measured = isSoldByMeasure(line.unit);
            return (
              <li
                key={line.lineNo}
                className="flex flex-col gap-[10px] border-b border-divider py-[12px] first:pt-[4px]"
              >
                <div className="flex items-center gap-[12px]">
                  <Label htmlFor={id} className="mb-0 flex min-w-0 flex-1 flex-col text-[14.5px]">
                    <span className="font-semibold">
                      <Whole>{line.name}</Whole>
                    </span>
                    <span className="text-[12.5px] font-normal text-neutral-700">
                      {formatQty(leftOf(line))}
                      {measured ? ` ${line.unit}` : ''} left ·{' '}
                      {line.refunded > 0
                        ? `${formatPeso(line.lineTotal - line.refunded)} left to refund of ${formatPeso(line.lineTotal)}`
                        : `${formatPeso(line.lineTotal)} paid`}
                    </span>
                  </Label>
                  {measured ? (
                    // Weighed items keep a box: they come back in decimals.
                    <Input
                      id={id}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      value={qty[line.lineNo] ?? ''}
                      onChange={(event) =>
                        setQty((prev) => ({ ...prev, [line.lineNo]: event.target.value }))
                      }
                      className="w-[96px] flex-none text-right"
                    />
                  ) : (
                    <Stepper
                      label={line.name}
                      value={Number(qty[line.lineNo] ?? 0) || 0}
                      min={single ? 1 : 0}
                      max={leftOf(line)}
                      onChange={(next) =>
                        setQty((prev) => ({ ...prev, [line.lineNo]: String(next) }))
                      }
                      className="w-[120px] flex-none"
                    />
                  )}
                </div>
                {picked && (
                  <Segmented
                    label={`${line.name}: where it goes`}
                    options={CONDITIONS}
                    value={condition[line.lineNo] ?? 'stock'}
                    onChange={(value) =>
                      setCondition((prev) => ({ ...prev, [line.lineNo]: value }))
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
        {methods.length > 1 && (
          <Segmented
            label="Refund by"
            options={methods.map((m) => ({ value: m.method, label: METHOD_LABELS[m.method] }))}
            value={method}
            onChange={setMethod}
          />
        )}
        {/* The big number is the money that goes back: cash rounded to the peso, GCash or
            Maya exact (the owner's check of Nov 29, 2026). */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[12px] border-b border-divider pb-[12px] [font-variant-numeric:tabular-nums]">
          <span className="flex flex-col">
            <span className="text-[14.5px] font-semibold">
              {method === 'cash'
                ? 'Cash back'
                : method === 'credit'
                  ? 'Off the utang'
                  : METHOD_LABELS[method]}
            </span>
            <span className="text-[12.5px] text-neutral-700">
              {method === 'cash'
                ? 'from today’s drawer'
                : method === 'credit'
                  ? storeOwes > 0
                    ? `the store will owe ${customer} ${formatPeso(storeOwes)}`
                    : 'no cash moves'
                  : isOwner
                    ? 'you send it back'
                    : 'the Admin sends it back'}
            </span>
          </span>
          <span className="font-heading text-[28px] leading-none whitespace-nowrap">
            {formatPeso(method === 'cash' ? plan.handed : plan.refund)}
          </span>
          {method === 'cash' && plan.handed !== plan.refund && (
            <span className="col-span-2 pt-[4px] text-right text-[13px] text-neutral-700">
              Refund {formatPeso(plan.refund)}, rounded to the peso
            </span>
          )}
        </div>
        {late && (
          <CheckboxField
            label="The item is defective (past the return window)"
            checked={defective}
            onCheckedChange={(checked) => setDefective(checked === true)}
          />
        )}
        <ReasonField
          id="return-reason"
          options={USUAL.return}
          value={reason}
          onChange={setReason}
        />
        {isOwner && ewallet && (
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="return-reference" className="text-[13px]">
              {METHOD_LABELS[method]} refund reference
            </Label>
            <Input
              id="return-reference"
              value={reference}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-[8px]">
          <SheetClose asChild>
            <Button variant="secondary" size="md" disabled={busy} className="w-full">
              Cancel
            </Button>
          </SheetClose>
          <Button
            needsInternet
            size="md"
            disabled={busy}
            onClick={() => void submit()}
            className="w-full"
          >
            {busy ? 'Sending…' : isOwner ? 'Return items' : 'Send to the Admin'}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function VoidSheet({
  open,
  onOpenChange,
  sale,
  isOwner,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: SaleDetail;
  isOwner: boolean;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cash, ewallet } = voidAmounts(sale);
  const credit = creditOf(sale);
  // The real effect: if they owe less than this now, the store ends up owing them.
  const customer = sale.customer?.name ?? 'the customer';
  const owes = useCustomers(open && credit > 0).data.find(
    (each) => each.id === sale.customer?.id,
  )?.balance;
  const storeOwes = owes === undefined ? 0 : storeOwesAfter(owes, credit);
  const ewalletName = sale.payments
    .filter((payment) => payment.method !== 'cash' && payment.method !== 'credit')
    .map((payment) => METHOD_LABELS[payment.method])
    .filter((name, index, all) => all.indexOf(name) === index)
    .join(' and ');
  const items = sale.lines.reduce(
    (sum, line) => sum + (isSoldByMeasure(line.unit) ? 1 : line.qty),
    0,
  );

  const submit = async () => {
    setError(null);
    if (!reason.trim()) {
      setError('Say why the sale should be voided.');
      return;
    }
    if (isOwner && ewallet > 0 && !reference.trim()) {
      setError(`Type the reference of the ${ewalletName} refund you sent.`);
      return;
    }
    setBusy(true);
    try {
      if (isOwner) {
        await voidSale(sale.id, reason, ewallet > 0 ? reference : null);
        onDone('Sale voided. Items are back in stock.');
      } else {
        await requestSaleVoid(sale.id, reason);
        // The waiting line under the sale says it (one message, the Tester, Nov 29).
        onDone('');
      }
      setReason('');
      setReference('');
    } catch (caught) {
      setError(describeVoidError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent>
        <SheetTitle>{isOwner ? 'Void this sale?' : 'Ask to void this sale?'}</SheetTitle>
        <SheetDescription>
          {isOwner
            ? 'The sale is voided now and its items go back to stock.'
            : 'If the Admin approves, the sale is voided and its items go back to stock.'}
        </SheetDescription>
        <div className="flex flex-col rounded-[14px] bg-neutral-200 px-[16px] py-[12px] [font-variant-numeric:tabular-nums]">
          {cash > 0 && (
            <Row
              label="Cash back to the customer, from today’s drawer"
              value={formatPeso(cash)}
              big
            />
          )}
          {ewallet > 0 && (
            <Row
              label={
                isOwner
                  ? `${ewalletName}: you send it back`
                  : `${ewalletName}: the Admin sends it back`
              }
              value={formatPeso(ewallet)}
              big
            />
          )}
          {credit > 0 && (
            <Row
              label={
                owes === undefined
                  ? 'Off the utang'
                  : storeOwes > 0
                    ? `The store will owe ${customer}`
                    : `Off what ${customer} owes`
              }
              value={formatPeso(storeOwes || credit)}
              big
            />
          )}
          <span className="pt-[2px] text-[13px] text-neutral-700">
            Back to stock: {formatQty(items)} {items === 1 ? 'item' : 'items'}
          </span>
        </div>
        <ReasonField id="void-reason" options={USUAL.void} value={reason} onChange={setReason} />
        {isOwner && ewallet > 0 && (
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="void-reference" className="text-[13px]">
              {ewalletName} refund reference
            </Label>
            <Input
              id="void-reference"
              value={reference}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <SheetActions>
          <SheetClose asChild>
            <Button variant="secondary" size="md" disabled={busy}>
              Cancel
            </Button>
          </SheetClose>
          <Button needsInternet size="md" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Sending…' : isOwner ? 'Void the sale' : 'Send to the Admin'}
          </Button>
        </SheetActions>
      </SheetContent>
    </Sheet>
  );
}

function Row({
  label,
  value,
  strong = false,
  big = false,
  muted = false,
  top = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  /** The money going back, in a void or return sheet: the big number. */
  big?: boolean;
  muted?: boolean;
  top?: boolean;
}) {
  return (
    <div
      className={[
        'flex justify-between gap-[12px] py-[4px] text-[14px]',
        strong ? 'font-extrabold' : '',
        big ? 'items-baseline font-semibold' : '',
        muted ? 'text-neutral-700' : '',
        top ? 'mt-[6px] border-t border-divider pt-[8px]' : '',
      ].join(' ')}
    >
      <span>{label}</span>
      <span
        className={
          big ? 'font-heading text-[24px] leading-none whitespace-nowrap' : 'whitespace-nowrap'
        }
      >
        {value}
      </span>
    </div>
  );
}
