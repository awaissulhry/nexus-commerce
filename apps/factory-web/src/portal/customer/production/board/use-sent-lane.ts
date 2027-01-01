'use client'

import { useEffect, useState } from 'react'

/** Where this browser keeps whether the last board had a lane of the orders sent and not confirmed yet. */
export const SENT_KEY = 'fw.portal-orders.sent'

/**
 * The factory's answer has the board before the page has read its orders, and only these say what was sent. The lane of them is the first: one that came
 * later moved every other lane and made it narrower. So its place is kept while the orders are read, for a person whose last board had it.
 */
export function useSentLane(reading: boolean, sent: ReadonlySet<string> | undefined): boolean {
  const [had, setHad] = useState(false)
  useEffect(() => {
    try {
      setHad(window.localStorage.getItem(SENT_KEY) === '1')
    } catch {
      // no storage here (a private window): no place is kept
    }
  }, [])
  const has = reading || !sent ? null : sent.size > 0
  useEffect(() => {
    if (has === null) return
    try {
      window.localStorage.setItem(SENT_KEY, has ? '1' : '0')
    } catch {
      // as above
    }
  }, [has])
  return reading && had
}
