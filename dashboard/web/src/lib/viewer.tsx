import { createContext, useContext } from 'react';

/**
 * Who is reading: Mark, or a guest signed in with a one-time guest pass. A
 * guest sees Topics and the Timeline read-only; the server enforces that, and
 * the website leaves out the controls a guest could not use.
 */
export type GuestInfo = { label: string; until: string | null; asks_left: number };
export type Viewer = { role: 'owner' | 'guest'; guest: GuestInfo | null };

const ViewerContext = createContext<Viewer>({ role: 'owner', guest: null });

export const ViewerProvider = ViewerContext.Provider;
export const useViewer = () => useContext(ViewerContext);
export const useIsGuest = () => useContext(ViewerContext).role === 'guest';
