import { Button } from '@/components/ui/button';

/**
 * A page that could not open: its part of the app did not download (no internet, or a new
 * version replaced it). Reloading gets the current version; unsent sales stay on the phone.
 */
export function PageProblem({ inShell = false }: { inShell?: boolean }) {
  // Inside the shell the menu stays, so the other pages are one tap away.
  const Box = inShell ? 'div' : 'main';
  return (
    <Box className="flex flex-col gap-[14px] px-[16px] py-[24px]">
      <p role="alert" className="m-0 text-[16px] font-semibold">
        Couldn’t open this page
      </p>
      <Button size="lg" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </Box>
  );
}

export function PageLoading() {
  return (
    <p role="status" className="px-[16px] py-[24px] text-neutral-700">
      Loading…
    </p>
  );
}
