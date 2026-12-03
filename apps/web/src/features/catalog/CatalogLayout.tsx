import { Plus } from 'lucide-react';
import { Link, NavLink, Outlet, useMatch } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn, ICON_STROKE } from '@/lib/utils';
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
  const showTabs = atList || atCategories || atSuppliers;

  const tabs = [
    { to: '/products', label: 'Products', end: true },
    ...(manages
      ? [
          { to: '/products/categories', label: 'Categories', end: false },
          { to: '/products/suppliers', label: 'Suppliers', end: false },
          // INV-02: Stock-in shares the "Products & stock-in" menu item, so it is reached here.
          { to: '/stock-in', label: 'Stock-in', end: false },
        ]
      : []),
  ];

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-[14px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {showTabs && (
        <>
          {/* Round 3: the page's one main action, "+ Add", sits by the title (list only). */}
          <div className="flex items-center gap-[10px]">
            <h1 className="flex-1 text-[28px] md:text-[30px]">Products</h1>
            {atList && manages && (
              <Button needsInternet asChild className="min-h-[44px] px-[16px]">
                <Link to="/products/new" aria-label="Add product">
                  <Plus size={17} strokeWidth={ICON_STROKE} aria-hidden />
                  Add
                </Link>
              </Button>
            )}
          </div>
          {tabs.length > 1 && (
            <nav
              // One row that scrolls, like the Sell chips: "Stock-in" wrapped alone at 360 px.
              aria-label="Products"
              className="-mx-[16px] flex gap-[6px] overflow-x-auto px-[16px] [scrollbar-width:none]"
            >
              {tabs.map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'flex min-h-[40px] flex-none items-center rounded-full px-[16px] text-[14px] whitespace-nowrap text-text no-underline',
                      isActive ? 'bg-accent font-bold text-bg' : 'bg-surface hover:bg-text/7',
                    )
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>
          )}
        </>
      )}
      <Outlet />
    </div>
  );
}
