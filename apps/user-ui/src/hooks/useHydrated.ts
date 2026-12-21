import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False during server rendering and hydration, true afterwards. Lets a
 * component render exactly what the server rendered while hydrating, then
 * use client-only data (e.g. queries another component already cached).
 */
const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

export default useHydrated;
