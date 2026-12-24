'use client'

import { useEffect, useState } from 'react'

/** The time, read again every `every` ms: a page's clocks run by themselves. Rests while the tab is hidden. */
export function useNow(every: number): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    setNow(new Date())
    const read = () => { if (!document.hidden) setNow(new Date()) }
    const timer = window.setInterval(read, every)
    document.addEventListener('visibilitychange', read)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', read) }
  }, [every])
  return now
}
