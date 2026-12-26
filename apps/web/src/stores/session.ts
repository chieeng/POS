import { create } from 'zustand';
import type { Role } from '@/features/auth/roles';

export interface SessionUser {
  uid: string;
  email: string;
  displayName: string;
  role: Role;
  branchId: string;
  secondFactor: boolean;
  /**
   * The user's code (AUTH-02), first in every receipt number (POS-08). Optional only because a
   * session saved on the device before build step 9 lacks it; the next online load fills it.
   */
  userCode?: string;
}

/** Why the last session ended, shown once on the sign-in screen. */
export type SignInNotice = 'no-access' | 'unused' | 'two-step-ready' | null;

interface SessionState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: SessionUser | null;
  notice: SignInNotice;
  locked: boolean;
  /** This page was opened from a one-time password link; the user must choose a password. */
  passwordSetup: boolean;
  setSignedIn: (user: SessionUser) => void;
  setSignedOut: () => void;
  setNotice: (notice: SignInNotice) => void;
  setLocked: (locked: boolean) => void;
  setPasswordSetup: (passwordSetup: boolean) => void;
}

export const useSession = create<SessionState>((set) => ({
  status: 'loading',
  user: null,
  notice: null,
  locked: false,
  passwordSetup: false,
  setSignedIn: (user) => set({ status: 'signedIn', user }),
  setSignedOut: () => set({ status: 'signedOut', user: null, locked: false, passwordSetup: false }),
  setNotice: (notice) => set({ notice }),
  setLocked: (locked) => set({ locked }),
  setPasswordSetup: (passwordSetup) => set({ passwordSetup }),
}));
