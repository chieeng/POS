import { createContext } from 'react';

/**
 * Where the app shell shows a page's name (the top bar) and its notices (one area right under
 * the top bar). Outside the shell, in tests and on the sign-in pages, both render in place.
 */
export interface PageChromeSlots {
  title: HTMLElement | null;
  notices: HTMLElement | null;
}

export const PageChromeContext = createContext<PageChromeSlots>({ title: null, notices: null });
