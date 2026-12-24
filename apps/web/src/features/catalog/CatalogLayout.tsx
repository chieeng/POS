import { Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch } from 'react-router-dom';
import { PageTitle } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useFeature } from '@/features/switches/data';
import { useSession } from '@/stores/session';

/**
 * Products area (SRS 3.2). Everyone sees the product list; the Owner and Special Sales also
 * manage categories and suppliers. A product's page and Add product have their own header.
 */
export function CatalogLayout() {
  const role = useSession((s) => s.user?.role);
  const manages = role === 'owner' || role === 'special_sales';
  const atList = useMatch('/products') !== null;
  const atCategories = useMatch('/products/categories') !== null;
  const atSuppliers = useMatch('/products/suppliers') !== null;
  const atCount = useMatch('/products/count') !== null;
  const counts = useFeature('physicalCount');
  const showTabs = atList || atCategories || atSuppliers || atCount;

  // The last tabs start outside the screen on a phone: the open one is brought into view.
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    nav.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [pathname, counts]);

  // The everyday tabs first: on a phone the last ones start outside the screen, and Stock-in
  // was one of them. The next tab shows a little at the edge, so the row is seen to slide.
  const tabs = [
    { to: '/products', label: 'Products', end: true },
    ...(manages
      ? [
          // INV-02: Stock-in shares the "Products & stock-in" menu item, so it is reached here.
          { to: '/stock-in', label: 'Stock-in', end: false },
          // INV-07: only with the Owner's Physical count switch on.
          ...(counts ? [{ to: '/products/count', label: 'Count', end: false }] : []),
          { to: '/products/categories', label: 'Categories', end: false },
          { to: '/products/suppliers', label: 'Suppliers', end: false },
        ]
      : []),
  ];

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {showTabs && (
        <>
          <PageTitle>Products</PageTitle>
          {/* The tabs scroll in one row; the page's Add is a "+" pinned at its right end
              (the owner, Dec 6, 2026). */}
          <div className="flex items-center gap-[8px]">
            {tabs.length > 1 && (
              <nav
                ref={nav}
                // One row that scrolls, like the Sell chips: "Stock-in" wrapped alone at 360 px.
                aria-label="Products"
                className="-ml-[16px] flex min-w-0 flex-1 gap-[6px] overflow-x-auto pl-[16px] [scrollbar-width:none]"
              >
                {tabs.map(({ to, label, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) =>
                      cn(
                        'flex min-h-[40px] flex-none items-center rounded-full px-[12px] text-[14px] whitespace-nowrap text-text no-underline',
                        isActive ? 'bg-accent font-bold text-bg' : 'bg-surface hover:bg-text/7',
                      )
                    }
                  >
                    {label}
                  </NavLink>
                ))}
              </nav>
            )}
            {atList && manages && (
              <Button
                needsInternet
                asChild
                size="icon"
                className="ml-auto size-[44px] flex-none rounded-full"
              >
                <Link to="/products/new" aria-label="Add product">
                  <Plus size={20} strokeWidth={ICON_STROKE} aria-hidden />
                </Link>
              </Button>
            )}
          </div>
        </>
      )}
      <Outlet />
    </div>
  );
}
