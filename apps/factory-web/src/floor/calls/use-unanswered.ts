'use client'

import { useEffect, useState } from 'react'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'
import { nobodyComes } from '@nexus/factory-domain/production/calls/rules'

/** A person is hurt, they called at `since`, and nobody said "I am coming" for half a minute (who only marked it seen did not). It turns true by itself, with or without a network. */
export function useUnanswered(since: string | null, status: string): boolean {
  const waits = since !== null && nobodyComes({ status })
  const left = () => (since === null ? 0 : Date.parse(since) + RING.unansweredMs - Date.now())
  // Also in the first picture of a page that is opened later.
  const [over, setOver] = useState(() => waits && left() <= 0)
  useEffect(() => {
    if (!waits) return setOver(false)
    if (left() <= 0) return setOver(true)
    setOver(false)
    const timer = window.setTimeout(() => setOver(true), left())
    return () => window.clearTimeout(timer)
  }, [waits, since])
  return waits && over
}
