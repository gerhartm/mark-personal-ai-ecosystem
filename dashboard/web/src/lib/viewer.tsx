import { createContext, useContext } from 'react';

/**
 * Who is reading: Mark, or a guest who came in from the entry page. A guest
 * reads Topics and the Timeline; the server enforces that, and the website
 * leaves out the controls a guest could not use.
 */
export type Role = 'owner' | 'guest';

const ViewerContext = createContext<Role>('owner');

export const ViewerProvider = ViewerContext.Provider;
export const useIsGuest = () => useContext(ViewerContext) === 'guest';
/** Guests' pages refresh rarely: the research changes a few times a day, and many people may be reading. */
export const GUEST_REFRESH_MS = 10 * 60_000;
