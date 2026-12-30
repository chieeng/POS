import { useState, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { OpenMore } from '@/components/ui/open-more';
import { ReasonField } from '@/components/ui/reason-field';
import { formatPeso } from '@/lib/money';
import { REASONS as USUAL } from '@/lib/reasons';
import { cn } from '@/lib/utils';
import { describeDrawerError } from './data';
import { METHOD_LABELS, momentLabel, shortDay, timeLabel } from './format';
import {
  correctionWords,
  damagedItems,
  movementDay,
  refundWords,
  reopenDrawer,
  returnItemsText,
  type DrawerSales,
  type Movement,
} from './report';

const sum = (rows: { amount: number }[]) =>
  Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100;

/** One thing that happened to the drawer: what and how much, then when, who and why under it. */
export function MovementRow({ move, businessDate }: { move: Movement; businessDate: string }) {
  const day = movementDay(move.at, businessDate);
  const when = move.at
    ? day === businessDate
      ? timeLabel(move.at)
      : `${shortDay(day)}, ${timeLabel(move.at)}`
    : '';
  return (
    <li className="flex items-start gap-[10px] py-[10px]">
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] font-semibold">{move.type}</p>
        <p className="text-[12.5px] text-neutral-700">
          {[when, move.by].filter(Boolean).join(' · ')}
        </p>
        {move.note && (
          <p className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">{move.note}</p>
        )}
      </div>
      {move.amount !== null && (
        <span className="flex-none text-[14.5px] font-semibold tabular-nums">
          {formatPeso(move.amount)}
        </span>
      )}
    </li>
  );
}

/**
 * One tap away: the drawer's voids, returns and damaged items (POS-10), each with
 * who, why and what went back. A row shows only when there is something in it.
 */
export function MoreSection({ sales }: { sales: DrawerSales }) {
  const damaged = damagedItems(sales);
  const fixes = sales.voids.length > 0 || sales.returns.length > 0;
  if (
    !fixes &&
    sales.corrections.length === 0 &&
    sales.utangPayments.length === 0 &&
    sales.utangBack.length === 0
  )
    return null;
  return (
    <>
      {sales.utangPayments.length > 0 && (
        <section aria-label="Utang paid">
          <OpenMore
            title={`Utang paid · ${sales.utangPayments.length}`}
            value={formatPeso(sum(sales.utangPayments))}
          >
            <ul className="flex flex-col divide-y divide-divider">
              {sales.utangPayments.map((payment) => (
                <SaleRow
                  key={payment.id}
                  receiptNo={payment.customer}
                  amount={formatPeso(payment.amount)}
                  who={`${METHOD_LABELS[payment.method]}${payment.reference ? `, ref ${payment.reference}` : ', in the drawer'} · ${momentLabel(payment.at)} · ${payment.by}`}
                />
              ))}
            </ul>
          </OpenMore>
        </section>
      )}
      {sales.utangBack.length > 0 && (
        <section aria-label="Utang money given back">
          <OpenMore
            title={`Utang money given back · ${sales.utangBack.length}`}
            value={`−${formatPeso(sum(sales.utangBack))}`}
          >
            <ul className="flex flex-col divide-y divide-divider">
              {sales.utangBack.map((back) => (
                <SaleRow
                  key={back.id}
                  receiptNo={back.customer}
                  amount={`−${formatPeso(back.amount)}`}
                  negative
                  who={`${METHOD_LABELS[back.method]}${back.reference ? `, ref ${back.reference}` : ', out of the drawer'} · ${momentLabel(back.at)} · approved by ${back.by}`}
                />
              ))}
            </ul>
          </OpenMore>
        </section>
      )}
      {fixes && (
        <section aria-label="Voids and returns">
          {sales.voids.length > 0 && (
            <OpenMore title={`Voids · ${sales.voids.length}`}>
              <p className="text-[12.5px] text-neutral-700">Already left out of the sales.</p>
              <ul className="flex flex-col divide-y divide-divider">
                {sales.voids.map((sale) => (
                  <SaleRow
                    key={sale.id}
                    receiptNo={sale.receiptNo}
                    amount={`−${formatPeso(sale.total)}`}
                    negative
                    who={`${sale.salesperson} · voided ${momentLabel(sale.at)} by ${sale.by}`}
                  >
                    <p className="text-[13px]">
                      {[
                        sale.cash > 0 ? `${formatPeso(sale.cash)} cash back` : null,
                        sale.ewallet > 0
                          ? `${formatPeso(sale.ewallet)} GCash/Maya sent back${sale.refundReference ? `, ref ${sale.refundReference}` : ''}`
                          : null,
                        sale.credit > 0
                          ? `${formatPeso(sale.credit)} off what ${sale.customer ?? 'the customer'} owes`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="text-[13px] text-neutral-700">Reason: {sale.reason}</p>
                  </SaleRow>
                ))}
              </ul>
            </OpenMore>
          )}
          {sales.returns.length > 0 && (
            <OpenMore title={`Returns · ${sales.returns.length}`}>
              <ul className="flex flex-col divide-y divide-divider">
                {sales.returns.map((ret) => (
                  <SaleRow
                    key={ret.id}
                    receiptNo={ret.receiptNo}
                    amount={`−${formatPeso(ret.refund)}`}
                    negative
                    who={`${ret.salesperson} · returned ${momentLabel(ret.at)} by ${ret.by}${ret.defective ? ' · defective' : ''}`}
                  >
                    <p className="text-[13px]">{returnItemsText(ret.items)}</p>
                    <p className="text-[13px]">{refundWords(ret)}</p>
                    <p className="text-[13px] text-neutral-700">Reason: {ret.reason}</p>
                  </SaleRow>
                ))}
              </ul>
            </OpenMore>
          )}
          {damaged.length > 0 && (
            <OpenMore title={`Damaged, at cost · ${damaged.length}`}>
              <dl className="m-0 flex flex-col divide-y divide-divider">
                {damaged.map((item, index) => (
                  <Line
                    key={index}
                    label={`${item.name} × ${item.qty}${item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : ''}`}
                    value={formatPeso(item.cost)}
                  />
                ))}
                {damaged.length > 1 && (
                  <Line
                    label="Written off at cost"
                    value={formatPeso(damaged.reduce((sum, item) => sum + item.cost, 0))}
                    strong
                  />
                )}
              </dl>
            </OpenMore>
          )}
        </section>
      )}
      {sales.corrections.length > 0 && (
        <section aria-label="Corrections">
          <OpenMore title={`Corrections · ${sales.corrections.length}`}>
            <p className="text-[12.5px] text-neutral-700">The sales above are as first entered.</p>
            <ul className="flex flex-col divide-y divide-divider">
              {sales.corrections.map((fix) => {
                const words = correctionWords(fix);
                return (
                  <SaleRow
                    key={fix.id}
                    receiptNo={fix.receiptNo}
                    amount={`${formatPeso(fix.totalBefore)} → ${formatPeso(fix.totalAfter)}`}
                    who={`${fix.salesperson} · corrected ${momentLabel(fix.at)} by ${fix.by}`}
                  >
                    {words.items && <p className="text-[13px]">{words.items}</p>}
                    <p className="text-[13px]">{words.money}</p>
                    <p className="text-[13px] text-neutral-700">Reason: {fix.reason}</p>
                  </SaleRow>
                );
              })}
            </ul>
          </OpenMore>
        </section>
      )}
    </>
  );
}

/** A sale in a list: its receipt and amount, who and when, then what is special about it. */
function SaleRow({
  receiptNo,
  amount,
  who,
  negative,
  children,
}: {
  receiptNo: string;
  amount: string;
  who: string;
  negative?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-[2px] py-[10px]">
      <div className="flex items-baseline justify-between gap-[10px] text-[14.5px] font-semibold">
        <span className="min-w-0 [overflow-wrap:anywhere]">{receiptNo}</span>
        <span className={cn('flex-none tabular-nums', negative && 'text-danger-fg')}>{amount}</span>
      </div>
      <p className="text-[12.5px] text-neutral-700">{who}</p>
      {children}
    </li>
  );
}

function Line({
  label,
  value,
  note,
  negative,
  strong,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  negative?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] py-[10px] text-[14.5px]',
        negative && 'text-danger-fg',
        strong && 'font-bold',
      )}
    >
      <dt>{label}</dt>
      <dd className="m-0 tabular-nums">{value}</dd>
      {note && <dd className="col-span-2 m-0 text-[12.5px]">{note}</dd>}
    </div>
  );
}

/** SHIFT-01: the Owner reopens the latest drawer, with a reason. */
export function ReopenDialog({
  open,
  sessionId,
  day,
  onOpenChange,
}: {
  open: boolean;
  sessionId: string;
  day: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reopenDrawer(sessionId, reason.trim());
      setReason('');
      onOpenChange(false);
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message === 'not_found'
          ? 'Only the latest drawer can be reopened.'
          : describeDrawerError(caught),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogTitle>Reopen the drawer for {shortDay(day)}?</DialogTitle>
        <DialogDescription>
          You will count and close it again. The old count stays in the audit log.
        </DialogDescription>
        <ReasonField
          id="reopen-reason"
          options={USUAL.reopenDrawer}
          value={reason}
          onChange={setReason}
        />
        {error && <Alert variant="danger">{error}</Alert>}
        <DialogActions>
          <DialogClose asChild>
            <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            needsInternet
            className="min-h-[46px] px-[22px]"
            // Grey until a reason is typed (the Tester, Nov 29, 2026).
            disabled={busy || !reason.trim()}
            onClick={() => void confirm()}
          >
            {busy ? 'Reopening…' : 'Reopen drawer'}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
