'use client'

import { useEffect, useState } from 'react'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'
import { nobodyCameFrom } from '@nexus/factory-domain/production/calls/ring'
import { nobodyComes } from '@nexus/factory-domain/production/calls/rules'

/** Is it `from` or later? Null: never. It turns true by itself, with or without a network. */
function useIsOver(from: number | null): boolean {
  const left = () => (from === null ? Infinity : from - Date.now())
  // Also in the first picture of a page that is opened later.
  const [over, setOver] = useState(() => left() <= 0)
  useEffect(() => {
    if (from === null) return setOver(false)
    if (left() <= 0) return setOver(true)
    setOver(false)
    const timer = window.setTimeout(() => setOver(true), left())
    return () => window.clearTimeout(timer)
  }, [from])
  return from !== null && over
}

/** A person is hurt, they called at `since`, and nobody said "I am coming" for half a minute (who only marked it seen did not). */
export const useUnanswered = (since: string | null, status: string): boolean => useIsOver(since !== null && nobodyComes({ status }) ? Date.parse(since) + RING.unansweredMs : null)

/** Somebody said that they come, and two minutes later nobody is there: whoever waits beside the person must not go on waiting. */
export const useNobodyCame = (comers: readonly { readonly at: string; readonly here: string | null }[]): boolean => useIsOver(nobodyCameFrom(comers.map((comer) => ({ at: Date.parse(comer.at), here: comer.here !== null }))))
