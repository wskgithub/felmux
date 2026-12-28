import { useCallback, useRef } from 'react'
// Memoized layouts must still use the latest broadcast, paste and permission state.
export function usePaneEvent<A extends unknown[]>(fn: (...args: A) => void) {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: A) => latest.current(...args), [])
}
