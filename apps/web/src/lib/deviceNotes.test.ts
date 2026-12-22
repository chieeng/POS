import { beforeEach, describe, expect, it } from 'vitest';
import { CHECKOUT_SETTINGS_KEY, CLOCK_KEY_PREFIX, forgetDeviceNotes } from './deviceNotes';

beforeEach(() => localStorage.clear());

describe('what sign-out forgets on the device (L3, the owner, Dec 3, 2026)', () => {
  it("forgets the store's checkout notes and every person's last attendance day", () => {
    localStorage.setItem(CHECKOUT_SETTINGS_KEY, '{"name":"Store","accounts":[{"number":"0917"}]}');
    localStorage.setItem(`${CLOCK_KEY_PREFIX}u1`, '{"day":"2026-12-03"}');
    localStorage.setItem(`${CLOCK_KEY_PREFIX}u2`, '{"day":"2026-12-03"}');
    forgetDeviceNotes();
    expect(localStorage.getItem(CHECKOUT_SETTINGS_KEY)).toBeNull();
    expect(localStorage.getItem(`${CLOCK_KEY_PREFIX}u1`)).toBeNull();
    expect(localStorage.getItem(`${CLOCK_KEY_PREFIX}u2`)).toBeNull();
  });

  it('keeps the receipt counter, the device tag and the used references', () => {
    const kept = {
      'pos.receiptSequence': '{"day":"2026-12-03","last":4}',
      'pos.deviceTag': 'A1B2',
      'pos.usedReferences': '[{"method":"gcash","reference":"1012345678"}]',
    };
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
    forgetDeviceNotes();
    for (const [key, value] of Object.entries(kept)) expect(localStorage.getItem(key)).toBe(value);
  });
});
