import * as React from "react";

/**
 * Closing or refreshing the tab asks first, but only while `dirty`. Returns
 * `unguard`, which lets a save take the listener off before it navigates,
 * rather than waiting for the next render to do it. In-app navigation is not
 * intercepted.
 */
export function useDirtyGuard(dirty: boolean): () => void {
  const off = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    const remove = () => window.removeEventListener("beforeunload", warn);
    off.current = remove;
    return remove;
  }, [dirty]);
  return React.useCallback(() => off.current?.(), []);
}
