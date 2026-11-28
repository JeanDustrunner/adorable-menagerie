import { useSyncExternalStore } from 'react';

const subscribeNever = () => () => undefined;

/**
 * False while rendering on the server and during hydration, true afterwards.
 * Components use it to render a no-JavaScript version first and enhance it once
 * the page is interactive.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}
