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
  const [shift, setShift] = useState(0);
  const id = useId();

  // Keep the bubble on screen: an (i) near the right edge pushes it left (the #145 test, Nov 29).
  useLayoutEffect(() => {
    if (!open || !bubble.current) {
      setShift(0);
      return;
    }
    const EDGE = 12;
    const box = bubble.current.getBoundingClientRect();
    const room = document.documentElement.clientWidth || window.innerWidth;
    if (box.right > room - EDGE) setShift(room - EDGE - box.right);
    else if (box.left < EDGE) setShift(EDGE - box.left);
  }, [open]);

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
          className="grid size-[16px] place-items-center rounded-full border-[1.25px] border-current text-[10.5px] leading-none font-bold"
        >
          i
        </span>
      </button>
      {open && (
        <span
          ref={bubble}
          id={id}
          role="note"
          style={shift ? { transform: `translateX(${shift}px)` } : undefined}
          className={cn(
            'absolute z-40 whitespace-normal w-[min(270px,calc(100vw-40px))] rounded-[12px] bg-text px-[14px] py-[12px] text-left font-body text-[13.5px] leading-[1.45] font-normal tracking-normal text-bg normal-case shadow-[var(--shadow-lg)]',
            align === 'end' ? 'right-[-10px]' : 'left-[-10px]',
            side === 'top' ? 'bottom-full mb-[8px]' : 'top-full mt-[8px]',
          )}
        >
          {children}
        </span>
      )}
    </span>
  );
}
