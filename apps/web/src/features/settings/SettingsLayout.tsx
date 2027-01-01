import {
  Clock,
  DatabaseBackup,
  ExternalLink,
  ScrollText,
  Sheet,
  ToggleRight,
  Store,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Fragment } from 'react';
import { NavLink, Outlet, useMatch } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { lastUpdated, useSheetStatus, type SheetStatus } from '@/features/sheet/data';
import { cn, ICON_STROKE } from '@/lib/utils';

interface Section {
  to: string;
  label: string;
  sub: string;
  icon: LucideIcon;
}

// More sections join this list as their build steps add them.
const SECTIONS: Section[] = [
  { to: 'store', label: 'Store', sub: 'GCash, discounts, location', icon: Store },
  { to: 'attendance', label: 'Attendance', sub: 'Shifts and late rules', icon: Clock },
  { to: 'users', label: 'Users', sub: 'Accounts and roles', icon: Users },
  { to: 'audit-log', label: 'Audit log', sub: 'Who changed what', icon: ScrollText },
  { to: 'backups', label: 'Backups', sub: 'Last backup', icon: DatabaseBackup },
  // The parts built early, each off until the Owner turns it on (Nov 29, 2026).
  {
    to: 'features',
    label: 'Features',
    sub: 'Turn parts on or off',
    icon: ToggleRight,
  },
];

const ROW =
  'flex min-h-[60px] items-center gap-[12px] border-b border-divider text-text no-underline last:border-b-0';

function RowText({ icon: Icon, label, sub }: { icon: LucideIcon; label: string; sub: string }) {
  return (
    <>
      <Icon size={18} strokeWidth={ICON_STROKE} className="text-accent-700" aria-hidden />
      <div className="flex-1 leading-[1.3]">
        <div className="text-[15px] font-semibold">{label}</div>
        <div className="text-[12.5px] text-neutral-700">{sub}</div>
      </div>
    </>
  );
}

/** The Google Sheet copy (SYS-05) has no page of its own: the row opens its folder at Google. */
function SheetRow({ sheet }: { sheet: SheetStatus }) {
  const text = <RowText icon={Sheet} label="Google Sheet" sub={lastUpdated(sheet.goodAt)} />;
  if (!sheet.folderUrl) return <div className={ROW}>{text}</div>;
  return (
    <a href={sheet.folderUrl} target="_blank" rel="noreferrer" className={ROW}>
      {text}
      <ExternalLink
        size={17}
        strokeWidth={ICON_STROKE}
        className="-mr-[1.4px] flex-none text-neutral-700"
        aria-hidden
      />
    </a>
  );
}

/**
 * Owner settings (design 15). Phones get a list of sections that opens each page; tablets
 * and laptops keep the section list beside the page.
 */
export function SettingsLayout() {
  const atIndex = useMatch('/settings') !== null;
  const sheet = useSheetStatus(atIndex);

  return (
    <div className="flex min-w-0 flex-1 flex-col md:flex-row">
      <aside
        className={cn(
          'flex-none flex-col gap-[2px] pt-[4px] md:flex md:w-[220px] md:pt-[18px] md:pr-[8px] md:pl-[14px] xl:w-[230px] xl:pt-[28px] xl:pl-[18px]',
          atIndex ? 'flex' : 'hidden',
        )}
      >
        {atIndex && <PageTitle>Settings</PageTitle>}
        {atIndex && sheet && (sheet.stopped || sheet.missing !== null) && (
          <PageNotice variant="warn">
            {sheet.stopped
              ? 'Google Sheet stopped updating'
              : `Google Sheet needs its ${sheet.missing} files`}
          </PageNotice>
        )}

        {/* Phone: grouped rows */}
        <div className="flex flex-col gap-[12px] px-[16px] md:hidden">
          <div className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[2px] shadow-[var(--shadow-md)]">
            {SECTIONS.map(({ to, label, sub, icon }) => (
              <Fragment key={to}>
                <NavLink to={to} className={ROW}>
                  <RowText icon={icon} label={label} sub={sub} />
                  <RowArrow className="text-neutral-700" />
                </NavLink>
                {to === 'backups' && sheet && <SheetRow sheet={sheet} />}
              </Fragment>
            ))}
          </div>
        </div>

        {/* Tablet and laptop: pill tabs */}
        <nav aria-label="Settings" className="hidden flex-col gap-[2px] md:flex">
          {SECTIONS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex min-h-[42px] items-center gap-[8px] rounded-full px-[12px] text-[14px] text-text no-underline',
                  isActive ? 'bg-accent font-bold text-bg' : 'hover:bg-text/7',
                )
              }
            >
              <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className={cn('min-w-0 flex-1 flex-col', atIndex ? 'hidden md:flex' : 'flex')}>
        <Outlet />
      </div>
    </div>
  );
}
