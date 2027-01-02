import { z } from 'zod';

// Mirrors supabase/functions/admin-users/schemas.ts. The server validates again; this is for feedback.
const displayName = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(80, 'Use 80 characters or fewer.');
const userCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,6}$/, 'Use 2 to 6 letters or digits.');

const email = z.string().trim().min(1, 'Enter an email.').pipe(z.email('Enter a valid email.'));
/** The store picked for Attendance: '' not picked yet, 'main', or the second store's id. */
const store = z.string();

// AUTH-07: Attendance makes no receipts, so it has no code; only it may work in the second store.
export const addUserSchema = z.discriminatedUnion('role', [
  z.object({
    displayName,
    email,
    role: z.enum(['sales', 'special_sales', 'viewer', 'owner']),
    userCode,
    store,
  }),
  z.object({ displayName, email, role: z.literal('attendance'), userCode: z.string(), store }),
]);
export type AddUserValues = z.infer<typeof addUserSchema>;

export const editUserSchema = z.object({ displayName, userCode });
/** Attendance has no code to edit. */
export const editAttendanceSchema = z.object({ displayName, userCode: z.string() });
export type EditUserValues = z.infer<typeof editUserSchema>;

export const STAFF_ROLE_OPTIONS = [
  { value: 'sales', label: 'Sales' },
  { value: 'special_sales', label: 'Special Sales' },
] as const;

/** AUTH-06, AUTH-07: also the view-only Owner, another Admin or Attendance; never changed later. */
export const NEW_ROLE_OPTIONS = [
  ...STAFF_ROLE_OPTIONS,
  { value: 'viewer', label: 'Owner' },
  { value: 'owner', label: 'Admin' },
  { value: 'attendance', label: 'Attendance' },
] as const;
