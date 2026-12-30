import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ROLE_HOME, type Role } from '@/features/auth/roles';
import { SignInPage } from '@/features/auth/SignInPage';
import { WIDE_QUERY } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSession } from '@/stores/session';
import { SplashScreen } from './ProtectedLayout';

/** Sends a signed-in user to the home for their role. */
export function RoleRedirect() {
  const user = useSession((s) => s.user);
  if (!user) return <Navigate to="/sign-in" replace />;
  return <Navigate to={ROLE_HOME[user.role]} replace />;
}

/** Keeps a user out of another role's screens. UX only; see ProtectedLayout. */
export function RequireRole({ role }: { role: Role | Role[] }) {
  const user = useSession((s) => s.user);
  if (!user) return <Navigate to="/sign-in" replace />;
  const allowed = Array.isArray(role) ? role : [role];
  if (!allowed.includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />;
  return <Outlet />;
}

export function SignInRoute() {
  const status = useSession((s) => s.status);
  return status === 'loading' ? <SplashScreen /> : <SignInPage />;
}

/** /settings itself: phones show the section list; wider screens open the first section. */
export function SettingsIndex() {
  const wide = useMediaQuery(WIDE_QUERY);
  return wide ? <Navigate to="store" replace /> : null;
}

/** The old address of the Owner's drawer report, with its day (?date=) kept. */
export function DrawerReportRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/drawer', search }} replace />;
}
