import { Link } from 'react-router-dom';
import { PageTitle } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { page } from './look';

/** The Admin's payroll pages while the switch is off, with the way to turn it on. */
export function PayrollOff({ title, backTo }: { title: string; backTo?: string }) {
  return (
    <div className={page}>
      <PageTitle backTo={backTo} backLabel="Back to Payroll">
        {title}
      </PageTitle>
      <p className="text-neutral-700">Payroll is off.</p>
      <Button asChild variant="secondary" size="md" className="self-start">
        <Link to="/settings/features">Turn it on</Link>
      </Button>
    </div>
  );
}
