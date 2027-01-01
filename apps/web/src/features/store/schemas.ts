import { z } from 'zod';
import { parseCoordinates } from './geo';

// The server checks every value again (update_branch_settings and the table's constraints);
// these are for feedback while typing. Every field is text, as the inputs give it.
const optionalText = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`);

export const storeDetailsSchema = z.object({
  name: z.string().trim().min(1, 'Enter the store name.').max(120, 'Use 120 characters or fewer.'),
  address: optionalText(200),
  contact: optionalText(80),
  tin: z
    .string()
    .trim()
    .regex(
      /^$|^[0-9]{3}-?[0-9]{3}-?[0-9]{3}(-?[0-9]{3,5})?$/,
      'Use the TIN format, for example 123-456-789-000.',
    ),
  receiptFooter: optionalText(300),
  idleLockMinutes: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Enter whole minutes.')
    .refine((value) => Number(value) >= 1 && Number(value) <= 240, 'Use 1 to 240 minutes.'),
  // POS-10: how many days after a sale its items may be returned (30 by default).
  returnWindowDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, 'Enter whole days.')
    .refine((value) => Number(value) >= 1 && Number(value) <= 365, 'Use 1 to 365 days.'),
});
export type StoreDetailsValues = z.infer<typeof storeDetailsSchema>;

// POS-04, POS-07: how checkout handles VAT and cash. The rate only matters when VAT is on, but
// is kept either way, so turning VAT back on brings the same rate back.
export const checkoutSchema = z.object({
  vatRegistered: z.boolean(),
  vatRate: z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$/, 'Enter a percent, for example 12 or 12.5.')
    .refine((value) => Number(value) >= 0.01 && Number(value) <= 50, 'Use 0.01% to 50%.'),
  roundCash: z.boolean(),
});
export type CheckoutValues = z.infer<typeof checkoutSchema>;

// POS-04: a GCash or Maya account staff can say was paid. The number is what the customer
// sends to: digits, with spaces, dashes or a leading + as people write phone numbers.
export const paymentAccountSchema = z.object({
  provider: z.enum(['gcash', 'maya']),
  label: z
    .string()
    .trim()
    .min(1, 'Enter a label, for example “Main GCash”.')
    .max(40, 'Use 40 characters or fewer.'),
  number: z
    .string()
    .trim()
    .regex(/^\+?\d[\d -]{3,22}\d$/, 'Enter the number, for example 0917 123 4567.'),
});
export type PaymentAccountValues = z.infer<typeof paymentAccountSchema>;

export const storeLocationSchema = z.object({
  coordinates: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || parseCoordinates(value) !== null,
      'Enter latitude and longitude, for example 14.599512, 120.984219.',
    ),
  radius: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, 'Enter whole metres.')
    .refine((value) => Number(value) >= 10 && Number(value) <= 2000, 'Use 10 to 2000 metres.'),
});
export type StoreLocationValues = z.infer<typeof storeLocationSchema>;

/** ATT-17: the second store's name and location. */
export const secondStoreSchema = storeLocationSchema.extend({
  name: z.string().trim().min(1, 'Enter the store name.').max(60, 'Use 60 characters or fewer.'),
});
export type SecondStoreValues = z.infer<typeof secondStoreSchema>;

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time, for example 06:00.');

export const LATE_DEDUCTION_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'minutes', label: 'Minutes late' },
  { value: 'flat', label: 'Flat amount' },
] as const;

export const attendanceSchema = z
  .object({
    morningClockIn: clockTime,
    afternoonClockIn: clockTime,
    afternoonLine: clockTime,
    morningOutLine: clockTime,
    earliestOut: clockTime,
    graceMinutes: z
      .string()
      .trim()
      .regex(/^\d{1,3}$/, 'Enter whole minutes.')
      .refine((value) => Number(value) <= 120, 'Use 0 to 120 minutes.'),
    lateDeduction: z.enum(['none', 'minutes', 'flat']),
    latePenalty: z
      .string()
      .trim()
      .regex(/^\d{1,5}(\.\d{1,2})?$/, 'Enter an amount in pesos, for example 50 or 50.00.')
      .refine((value) => Number(value) <= 10000, 'Use at most ₱10,000.'),
    paidHours: z
      .string()
      .trim()
      .regex(/^\d{1,2}(\.\d{1,2})?$/, 'Enter hours, for example 8 or 8.5.')
      .refine((value) => Number(value) >= 1 && Number(value) <= 24, 'Use 1 to 24 hours.'),
    afternoonDayCredit: z.enum(['0.5', '1']),
    ownerClocksIn: z.enum(['no', 'yes']),
  })
  .refine((values) => values.afternoonClockIn > values.morningClockIn, {
    path: ['afternoonClockIn'],
    message: 'The afternoon shift must start after the morning shift.',
  })
  // The day's times go in order: 8:00 AM < 12:00 noon <= 1:00 PM < 3:00 PM <= 6:00 PM.
  .refine(
    (values) =>
      values.afternoonLine > values.morningClockIn &&
      values.afternoonLine <= values.afternoonClockIn,
    {
      path: ['afternoonLine'],
      message: 'Use a time after the latest time in and no later than the afternoon start.',
    },
  )
  .refine((values) => values.morningOutLine > values.afternoonClockIn, {
    path: ['morningOutLine'],
    message: 'Use a time after the afternoon start.',
  })
  .refine((values) => values.earliestOut >= values.morningOutLine, {
    path: ['earliestOut'],
    message: 'Use a time no earlier than the morning half day line.',
  });
export type AttendanceValues = z.infer<typeof attendanceSchema>;
