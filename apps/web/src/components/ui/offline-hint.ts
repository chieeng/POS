import { createContext } from 'react';

/**
 * Whether a needs-internet button says "Needs internet" beside itself when offline. A page that
 * shows one offline banner instead turns it off for everything inside (the owner's look of
 * Dec 3, 2026: the product page had the note under several buttons).
 */
export const OfflineHintContext = createContext(true);
