import { useEffect, useState } from 'react'

/** The whole seconds until a moment, counted down; 0 when it is there. Null = no moment. */
export function useSecondsUntil(at: number | null): number | null {
  const left = () => (at === null ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000)))
  const [, tick] = useState(0)
  useEffect(() => {
    if (at === null) return
    const id = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(id)
  }, [at])
  return left()
}
