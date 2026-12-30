import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Round 3 (SRS 7.2): help, rules and explanations sit behind a small (i). Tap to open, tap
 * again, outside or Escape to close. Never for amounts, red warnings, unsent sales or Fix
 * buttons: those stay on screen.
 */
export function InfoTip({
  label,
  children,
  align = 'start',
  side = 'bottom',
  className,
}: {
  /** What the help is about, read out with the button ("About deals"). */
  label: string;
  children: ReactNode;
  align?: 'start' | 'end';
  /** "top" opens the bubble above the (i), when what is under it must stay seen. */
  side?: 'bottom' | 'top';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const id = useId();

  // Keep the bubble on screen: an (i) near the right edge pushes it left (the #145 test, Nov 29).
  useLayoutEffect(() => {
    if (!open || !bubble.current || !ref.current) {
      setPlace(null);
      return;
    }
    // Fixed, so a scrolling cart never cuts it; measured from where it lands, because inside a
    // centred pop-up "fixed" starts at the pop-up's own corner.
    const EDGE = 12;
    const GAP = 14;
    const box = bubble.current.getBoundingClientRect();
    const at = ref.current.getBoundingClientRect();
    const width = document.documentElement.clientWidth || window.innerWidth;
    const wanted = align === 'end' ? at.right + 10 - box.width : at.left - 10;
    const left = Math.max(EDGE, Math.min(wanted, width - EDGE - box.width));
    const below = at.bottom + GAP;
    const above = at.top - GAP - box.height;
    const up = above >= EDGE && (side === 'top' || below + box.height > window.innerHeight - EDGE);
    setPlace({ left: left - box.left, top: (up ? above : below) - box.top });
  }, [open, align, side]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span ref={ref} className={cn('relative inline-flex align-middle', className)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        className="-m-[14px] grid size-[44px] place-items-center rounded-full font-body text-neutral-700 hover:text-text"
      >
        <span
          aria-hidden
          className="grid size-[14px] place-items-center rounded-full border-[1.25px] border-current text-[9.5px] leading-none font-bold"
        >
          i
        </span>
      </button>
      {open && (
        <span
          ref={bubble}
          id={id}
          role="note"
          style={place ?? { left: 0, top: 0 }}
          className="fixed z-[70] w-[min(270px,calc(100vw-40px))] rounded-[12px] bg-text px-[14px] py-[12px] text-left font-body text-[13.5px] leading-[1.45] font-normal tracking-normal whitespace-normal text-bg normal-case shadow-[var(--shadow-lg)] [font-variation-settings:normal]"
        >
          {children}
        </span>
      )}
    </span>
  );
}
