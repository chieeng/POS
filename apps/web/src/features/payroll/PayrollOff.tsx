import { Link } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { AlertAction } from '@/components/ui/alert';
import { page } from './look';

/** The Admin's payroll pages while the switch is off, with the way to turn it on. */
export function PayrollOff({ title, backTo }: { title: string; backTo?: string }) {
  return (
    <div className={page}>
      <PageTitle backTo={backTo} backLabel="Back to Payroll">
        {title}
      </PageTitle>
      <PageNotice
        variant="info"
        action={
          <AlertAction asChild>
            <Link to="/settings/features">Turn on</Link>
          </AlertAction>
        }
      >
        Payroll is off
      </PageNotice>
    </div>
  );
}
