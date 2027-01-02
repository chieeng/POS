import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import type { AuditRecord } from '@/features/users/data';
import { AttendanceSettingsPage } from './AttendanceSettingsPage';
import { BranchContext, toBranch, updateBranchSettings, type BranchSettings } from './data';

vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
// One store only: the second one has its own tests (store/places.test.tsx).
vi.mock('@/features/store/places', async (importOriginal) => {
  const places = { data: [], loading: false, error: false };
  return {
    ...(await importOriginal<typeof import('@/features/store/places')>()),
    useWorkPlaces: () => places,
    usePickedPlace: () => ({ places, place: null, choose: () => undefined }),
  };
});
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  updateBranchSettings: vi.fn(),
}));

// The defaults decided for the SRS on 18 Oct 2026.
const BRANCH: BranchSettings = {
  ...toBranch({ id: 'main', name: 'Eragon Store' }),
  morningClockIn: '06:00',
  afternoonClockIn: '13:00',
  afternoonLine: '12:00',
  morningOutLine: '15:00',
  earliestOut: '18:00',
  graceMinutes: 15,
  lateDeduction: 'none',
  latePenalty: 0,
  paidMinutesPerDay: 480,
  afternoonDayCredit: 0.5,
  ownerClocksIn: false,
  features: {},
};

const save = vi.mocked(updateBranchSettings);

function renderPage(branch: BranchSettings = BRANCH) {
  render(
    <MemoryRouter>
      <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
        <AttendanceSettingsPage />
      </BranchContext.Provider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const saveButton = () => screen.getByRole('button', { name: 'Save attendance rules' });

beforeEach(() => {
  vi.clearAllMocks();
  save.mockResolvedValue();
});

describe('Settings > Attendance (ATT-07)', () => {
  test('shows the defaults: 6:00, 13:00, 15 min, no deduction, half day, staff only', () => {
    renderPage();
    expect(screen.getByLabelText('Morning start')).toHaveValue('06:00');
    expect(screen.getByLabelText('Afternoon start')).toHaveValue('13:00');
    expect(screen.getByLabelText('Half day: in from')).toHaveValue('12:00');
    expect(screen.getByLabelText('Half day: out before')).toHaveValue('15:00');
    expect(screen.getByLabelText('Earliest time out')).toHaveValue('18:00');
    expect(screen.getByLabelText('Grace (minutes)')).toHaveValue('15');
    expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Half day' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'No' })).toBeChecked();
    expect(screen.queryByText(/Example:/)).toBeNull();
    expect(saveButton()).toBeDisabled();
  });

  test('saves every rule, in the database units', async () => {
    const user = renderPage();
    await user.clear(screen.getByLabelText('Morning start'));
    await user.type(screen.getByLabelText('Morning start'), '07:30');
    await user.clear(screen.getByLabelText('Grace (minutes)'));
    await user.type(screen.getByLabelText('Grace (minutes)'), '10');
    await user.click(screen.getByRole('radio', { name: 'Minutes late' }));
    await user.clear(screen.getByLabelText('Paid hours per day'));
    await user.type(screen.getByLabelText('Paid hours per day'), '9');
    await user.click(screen.getByRole('radio', { name: 'Full day' }));
    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      morning_clock_in: '07:30',
      afternoon_clock_in: '13:00',
      afternoon_line: '12:00',
      morning_out_line: '15:00',
      earliest_out: '18:00',
      grace_minutes: 10,
      late_deduction: 'minutes',
      late_penalty: 0,
      paid_minutes_per_day: 540,
      afternoon_day_credit: 1,
      owner_clocks_in: true,
    });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  test('"Minutes late" shows a worked example', async () => {
    const user = renderPage();
    await user.click(screen.getByRole('radio', { name: 'Minutes late' }));
    // 600 / (8 x 60) x 10 = 12.50
    expect(
      screen.getByText('Example: 10 minutes late, ₱600.00 a day: −₱12.50'),
    ).toBeInTheDocument();
  });

  test('"Flat amount" asks for the amount and shows the labor-rules warning', async () => {
    const user = renderPage();
    expect(screen.queryByText('A flat amount may not be allowed')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Flat amount' }));
    expect(screen.getByText('A flat amount may not be allowed')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Each late day (₱)'));
    await user.type(screen.getByLabelText('Each late day (₱)'), '25.50');
    expect(
      screen.getByText('Deducted once for each late day, however few minutes late.'),
    ).toBeInTheDocument();
    await user.click(saveButton());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ late_deduction: 'flat', late_penalty: 25.5 }),
    );
  });

  test('refuses an afternoon shift that starts before the morning one', async () => {
    const user = renderPage();
    await user.clear(screen.getByLabelText('Afternoon start'));
    await user.type(screen.getByLabelText('Afternoon start'), '05:00');
    await user.click(saveButton());
    expect(
      await screen.findByText('The afternoon shift must start after the morning shift.'),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  test('keeps the day’s times in order (step 11)', async () => {
    const user = renderPage();
    await user.clear(screen.getByLabelText('Half day: out before'));
    await user.type(screen.getByLabelText('Half day: out before'), '12:30');
    await user.clear(screen.getByLabelText('Earliest time out'));
    await user.type(screen.getByLabelText('Earliest time out'), '11:00');
    await user.click(saveButton());
    expect(await screen.findByText('Use a time after the afternoon start.')).toBeInTheDocument();
    expect(
      screen.getByText('Use a time no earlier than the morning half day line.'),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  test('refuses a grace period over 120 minutes and too few paid hours', async () => {
    const user = renderPage();
    await user.clear(screen.getByLabelText('Grace (minutes)'));
    await user.type(screen.getByLabelText('Grace (minutes)'), '200');
    await user.click(screen.getByRole('radio', { name: 'Minutes late' }));
    await user.clear(screen.getByLabelText('Paid hours per day'));
    await user.type(screen.getByLabelText('Paid hours per day'), '0.5');
    await user.click(saveButton());
    expect(await screen.findByText('Use 0 to 120 minutes.')).toBeInTheDocument();
    expect(screen.getByText('Use 1 to 24 hours.')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  test('loads saved rules', () => {
    renderPage({
      ...BRANCH,
      lateDeduction: 'flat',
      latePenalty: 30,
      paidMinutesPerDay: 450,
      afternoonDayCredit: 1,
      ownerClocksIn: true,
    });
    expect(screen.getByRole('radio', { name: 'Flat amount' })).toBeChecked();
    expect(screen.getByLabelText('Each late day (₱)')).toHaveValue('30');
    expect(screen.getByRole('radio', { name: 'Full day' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeChecked();
  });
});

describe('branch row and audit log', () => {
  test('toBranch reads the attendance columns', () => {
    expect(
      toBranch({
        morning_clock_in: '07:30:00',
        afternoon_clock_in: '14:00:00',
        grace_minutes: 10,
        late_deduction: 'minutes',
        late_penalty: '0.00',
        paid_minutes_per_day: 540,
        afternoon_day_credit: '1.0',
        owner_clocks_in: true,
      }),
    ).toMatchObject({
      morningClockIn: '07:30',
      afternoonClockIn: '14:00',
      lateDeduction: 'minutes',
      paidMinutesPerDay: 540,
      afternoonDayCredit: 1,
      ownerClocksIn: true,
    });
  });

  test('an attendance rule change reads the way the Admin would say it', () => {
    const entry: AuditRecord = {
      id: '1',
      action: 'branch.update',
      actorId: 'o1',
      targetId: 'main',
      deviceTag: null,
      before: {
        morning_clock_in: '06:00:00',
        late_deduction: 'none',
        afternoon_day_credit: 0.5,
        owner_clocks_in: false,
      },
      after: {
        morning_clock_in: '13:30:00',
        late_deduction: 'minutes',
        afternoon_day_credit: 1.0,
        owner_clocks_in: true,
      },
      reason: null,
      createdAt: null,
    };
    expect(describeAudit(entry, 'x').change).toBe(
      'Morning clock-in: 6:00 AM → 1:30 PM · Late deduction: None → Minutes late · ' +
        'Afternoon-start day: Half day → Full day · Admin clocks in: No → Yes',
    );
  });

  test('money reads as pesos', () => {
    const entry: AuditRecord = {
      id: '2',
      action: 'branch.update',
      actorId: 'o1',
      targetId: 'main',
      deviceTag: null,
      before: { late_penalty: 0, sales_discount_limit: null },
      after: { late_penalty: 25.5, sales_discount_limit: 1500 },
      reason: null,
      createdAt: null,
    };
    expect(describeAudit(entry, 'x').change).toBe(
      'Flat amount: ₱0.00 → ₱25.50 · Discount limit: — → ₱1,500.00',
    );
  });
});
