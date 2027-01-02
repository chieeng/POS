import { Link } from 'react-router-dom';
import { PageNotice } from '@/components/page-chrome';
import { AlertAction } from '@/components/ui/alert';
import { useSession } from '@/stores/session';

/** The Customers pages while the Utang switch is off: one line, and the way to turn it on. */
export function UtangOff() {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  return isOwner ? (
    <PageNotice
      variant="info"
      action={
        <AlertAction asChild>
          <Link to="/settings/features">Turn it on</Link>
        </AlertAction>
      }
    >
      Utang is off
    </PageNotice>
  ) : (
    <PageNotice variant="info">Utang is off. Ask the Admin.</PageNotice>
  );
}
