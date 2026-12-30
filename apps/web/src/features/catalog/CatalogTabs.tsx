import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useFeature } from '@/features/switches/data';
import { useSession } from '@/stores/session';

/** The Products area's tabs: words with a line under the open one, so all five fit a phone. */
export function CatalogTabs() {
  const role = useSession((s) => s.user?.role);
  const counts = useFeature('physicalCount');
  if (role !== 'owner' && role !== 'special_sales') return null;
  const tabs = [
    { to: '/products', label: 'Products', end: true },
    { to: '/stock-in', label: 'Stock-in', end: false },
    ...(counts ? [{ to: '/products/count', label: 'Count', end: false }] : []),
    { to: '/products/categories', label: 'Categories', end: false },
    { to: '/products/suppliers', label: 'Suppliers', end: false },
  ];
  return (
    <nav aria-label="Products" className="flex justify-between border-b border-divider">
      {tabs.map(({ to, label, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cn(
              '-mb-px flex min-h-[44px] flex-none items-center border-b-2 text-[13.5px] whitespace-nowrap no-underline',
              isActive
                ? 'border-text font-bold text-text'
                : 'border-transparent text-neutral-700 hover:text-text',
            )
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
