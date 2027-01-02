/**
 * As stored. People see `owner` as "Admin" and `viewer`, who only looks, as "Owner" (AUTH-06).
 * `attendance` only clocks in and out and sees its own vale (AUTH-07).
 */
export const ROLES = ['owner', 'special_sales', 'sales', 'viewer', 'attendance'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Admin',
  special_sales: 'Special Sales',
  sales: 'Sales',
  viewer: 'Owner',
  attendance: 'Attendance',
};

/** Everyone who sells: not the view-only Owner, and not Attendance. */
export const WORKING_ROLES: Role[] = ['owner', 'special_sales', 'sales'];

export const ROLE_HOME: Record<Role, string> = {
  owner: '/owner',
  // Staff start on Sell (build step 9); the Owner on the dashboard.
  special_sales: '/sell',
  sales: '/sell',
  viewer: '/store',
  attendance: '/attendance',
};

export interface Access {
  role: Role;
  branchId: string;
}

function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/**
 * Reads the access a `profiles` row gives (AUTH-03, SEC-02). Returns null unless the row
 * has a valid role, a branch and active === true. This only decides what the UI shows:
 * Row Level Security and the server functions make the same checks on the server.
 */
export function parseProfileAccess(
  profile: Record<string, unknown> | null | undefined,
): Access | null {
  if (!profile) return null;
  if (!isRole(profile.role)) return null;
  if (profile.active !== true) return null;
  if (typeof profile.branch_id !== 'string' || profile.branch_id === '') return null;
  return { role: profile.role, branchId: profile.branch_id };
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase())
    .slice(0, 2)
    .join('');
}
