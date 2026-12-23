'use client'

import { useEffect, useState } from 'react'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'

/** A person is hurt, they called at `since`, and nobody said "I am coming" for half a minute. It turns true by itself, with or without a network. */
export function useUnanswered(since: string | null, status: string): boolean {
  const waits = since !== null && (status === 'SENT' || status === 'SEEN')
  const left = () => (since === null ? 0 : Date.parse(since) + RING.unansweredMs - Date.now())
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!waits) return setOver(false)
    if (left() <= 0) return setOver(true)
    setOver(false)
    const timer = window.setTimeout(() => setOver(true), left())
    return () => window.clearTimeout(timer)
  }, [waits, since])
  return waits && over
}
