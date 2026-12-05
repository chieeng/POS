import { Link } from 'react-router-dom';
import { needsALookText, useNeedsALook, whenText } from './data';

/**
 * SEC-14 (the owner's decision of Nov 29, 2026): on the Owner's home, what needs a look from
 * the last 7 days: a role change, an Owner's new device, or 3 or more void or return requests
 * by one person in a day. Shows nothing when there is nothing, while loading, or offline.
 */
export function NeedsALookCard() {
  const items = useNeedsALook();
  if (items.loading || items.error || items.data.length === 0) return null;
  const requests = items.data.some((item) => item.kind === 'manyRequests');

  return (
    <section
      aria-labelledby="needs-a-look"
      className="flex flex-col gap-[4px] border-b border-divider py-[10px] last:border-b-0"
    >
      <h2 id="needs-a-look" className="font-body text-[14px] font-bold">
        Needs a look · {items.data.length}
      </h2>
      <ul className="flex flex-col">
        {items.data.map((item, index) => (
          <li
            key={`${item.kind}-${item.at}-${index}`}
            className="flex flex-col gap-[2px] py-[5px] text-[14px]"
          >
            <span>{needsALookText(item)}</span>
            <span className="text-[12.5px] text-neutral-700">{whenText(item.at)}</span>
          </li>
        ))}
      </ul>
      <p className="m-0 flex flex-wrap gap-x-[16px] text-[14px]">
        <Link to="/settings/audit-log">Open the audit log</Link>
        {requests && <Link to="/approvals">Open Approvals</Link>}
      </p>
    </section>
  );
}
