import { enterNext } from '@/lib/enterNext';
import { Whole } from '@/components/ui/whole';
import { SheetActions } from '@/components/ui/sheet';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';
import { Alert, AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadMore } from '@/components/ui/load-more';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useCategories, useProducts } from '@/features/catalog/data';
import { matchesSearch, selectClass } from '@/features/catalog/helpers';
import { useFeature } from '@/features/switches/data';
import { isSoldByMeasure } from '@/lib/quantity';
import { useSession } from '@/stores/session';
import {
  countFor,
  describeCountError,
  MAX_COUNTED,
  submitStockCount,
  useStockCount,
} from './count';

const PAGE = 60;

/**
 * INV-07: a physical count, by the Owner or Special Sales. Blind: no stock is shown here, and
 * after sending only the Owner sees what differed. Nothing changes until the Owner approves.
 */
export function CountPage() {
  const on = useFeature('physicalCount');
  const isOwner = useSession((s) => s.user?.role === 'owner');
  if (!on) {
    return (
      <PageNotice
        variant="info"
        action={
          isOwner && (
            <AlertAction asChild>
              <Link to="/settings/features">Turn on</Link>
            </AlertAction>
          )
        }
      >
        Physical count is off
      </PageNotice>
    );
  }
  return <Counting />;
}

function Counting() {
  const user = useSession((s) => s.user);
  const products = useProducts();
  const categories = useCategories();
  const count = useStockCount();
  const lines = countFor(count, user?.uid);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [size, setSize] = useState(PAGE);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  const countable = products.data.filter((p) => p.active && !isSoldByMeasure(p.unit));
  const byId = new Map(countable.map((product) => [product.id, product]));
  // A product turned off since it was typed leaves the count.
  const typed = Object.fromEntries(Object.entries(lines).filter(([id]) => byId.has(id)));
  const total = Object.keys(typed).length;
  const matching = countable.filter(
    (product) =>
      (!categoryId || product.categoryId === categoryId) && matchesSearch(product, search),
  );
  const shown = matching.slice(0, size);
  const full = total >= MAX_COUNTED;
  const isOwner = user?.role === 'owner';
  // Kept the same between renders, so the green line keeps its time.
  const doneLine = useMemo(
    () =>
      done === null ? null : (
        <>
          {done === 1 ? '1 product' : `${done} products`} sent.{' '}
          {isOwner ? (
            <Link to="/approvals" className="font-bold text-current underline">
              See Approvals
            </Link>
          ) : (
            'The Admin decides.'
          )}
        </>
      ),
    [done, isOwner],
  );

  if (products.loading) return <p className="text-neutral-700">Loading…</p>;
  if (products.error) {
    return <ReloadNotice>Couldn&apos;t load the products</ReloadNotice>;
  }
  return (
    <div className="flex flex-col gap-[12px] pb-[84px]">
      {doneLine && <DoneNotice onGone={() => setDone(null)}>{doneLine}</DoneNotice>}
      <Input
        type="search"
        aria-label="Search by name or SKU"
        placeholder="Name or SKU"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setSize(PAGE);
        }}
        className="bg-surface"
      />
      <select
        aria-label="Category"
        className={`${selectClass} min-h-[48px] w-full bg-surface text-[15px]`}
        value={categoryId}
        onChange={(event) => {
          setCategoryId(event.target.value);
          setSize(PAGE);
        }}
      >
        <option value="">All categories</option>
        {[...categories.data]
          .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
          .map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
      </select>
      {matching.length === 0 ? (
        <p className="text-neutral-700">No products match.</p>
      ) : (
        <div>
          <p className="m-0 flex items-center justify-between gap-[12px] border-b border-divider pb-[8px] text-[14px] font-semibold">
            <span className="flex items-center gap-[6px]">
              Type what is on the shelf
              <InfoTip label="About the count">
                Leave out what you didn’t count. The Admin sees what is different and decides. Sold
                by kg or L? Use Adjust stock on the product.
              </InfoTip>
            </span>
            <span aria-hidden className="w-[96px] flex-none text-center">
              Counted
            </span>
          </p>
          <ul
            aria-label="Products to count"
            onKeyDown={enterNext}
            className="m-0 flex list-none flex-col p-0"
          >
            {shown.map((product) => (
              <li
                key={product.id}
                className="flex min-h-[64px] items-center gap-[12px] border-b border-divider py-[8px] last:border-b-0"
              >
                <Label
                  htmlFor={`count-${product.id}`}
                  className="mb-0 min-w-0 flex-1 leading-[1.3]"
                >
                  <span className="block text-[15px] font-semibold text-text [overflow-wrap:anywhere]">
                    <Whole>{product.name}</Whole>
                  </span>
                  <span className="block text-[13px] font-normal text-neutral-700">
                    {product.sku} · {product.unit}
                  </span>
                </Label>
                <Input
                  id={`count-${product.id}`}
                  inputMode="numeric"
                  enterKeyHint="next"
                  autoComplete="off"
                  aria-label={`Counted ${product.name}`}
                  className="w-[96px] flex-none text-center font-heading text-[18px]"
                  value={typed[product.id]?.counted ?? ''}
                  disabled={full && !typed[product.id]}
                  onChange={(event) => {
                    if (!user) return;
                    setDone(null);
                    const digits = event.target.value.replace(/\D/g, '').slice(0, 5);
                    count.set(user.uid, product.id, digits === '' ? null : Number(digits));
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <LoadMore
        shown={shown.length}
        total={matching.length}
        onLoadMore={() => setSize((s) => s + PAGE)}
      />
      {total > 0 && (
        <div className="sticky bottom-[76px] z-10 flex flex-col gap-[6px] rounded-[16px] bg-surface p-[12px] shadow-[var(--shadow-md)]">
          {full && (
            <p className="m-0 text-[13px] text-neutral-700">
              {MAX_COUNTED} is the most in one count.
            </p>
          )}
          <Button size="lg" needsInternet onClick={() => setSending(true)}>
            Send count · {total === 1 ? '1 product' : `${total} products`}
          </Button>
        </div>
      )}
      <Sheet open={sending} onOpenChange={(next) => !busy && setSending(next)}>
        <SheetContent aria-describedby={undefined}>
          {sending && (
            <SendForm
              total={total}
              onBusy={setBusy}
              onCancel={() => setSending(false)}
              onSend={async (note) => {
                await submitStockCount(typed, note);
                count.clear();
                setDone(total);
                setBusy(false);
                setSending(false);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SendForm({
  total,
  onSend,
  onBusy,
  onCancel,
}: {
  total: number;
  onSend: (note: string) => Promise<void>;
  /** The sheet can't be closed while sending. */
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState('');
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
        setError(null);
        setBusy(true);
        onSend(note).catch((caught: unknown) => {
          setError(describeCountError(caught));
          setBusy(false);
        });
      }}
    >
      <SheetTitle>Send this count?</SheetTitle>
      <p className="m-0 text-[13.5px] text-neutral-700">
        {total === 1 ? '1 product' : `${total} products`}. Stock changes after approval.
      </p>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="count-note" className="text-[13px]">
          Note (optional)
        </Label>
        <Input
          id="count-note"
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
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
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Sending…' : 'Send count'}
        </Button>
      </SheetActions>
    </form>
  );
}
