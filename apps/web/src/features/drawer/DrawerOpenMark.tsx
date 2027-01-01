/** The drawer's status: a green dot and words, never a button (the owner, Dec 30, 2026). */
export function DrawerOpenMark() {
  return (
    <span className="inline-flex flex-none items-center gap-[6px] text-[13px] font-semibold text-accent-2-800">
      <span aria-hidden className="size-[8px] rounded-full bg-accent-2-700" />
      Drawer open
    </span>
  );
}
