'use client'

import { useCallback, useEffect, useState } from 'react'

/**
 * "Put away": a card that says what was not sent, read and done with. Kept on this device: such a card stands a day at most, and it is the designer's own
 * (nobody else reads it, so nobody else can put it away). What is older than two days is forgotten here too.
 */
const KEY = 'factory.designer.put-away'
const KEEP_MS = 2 * 24 * 60 * 60_000

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
type PutAway = Readonly<Record<string, number>>

export function readPutAway(storage: Kept, now: number): PutAway {
  try {
    const value = JSON.parse(storage?.getItem(KEY) ?? '{}') as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && now - entry[1] < KEEP_MS))
  } catch {
    return {}
  }
}

export function writePutAway(storage: Kept, away: PutAway): void {
  try {
    if (Object.keys(away).length === 0) storage?.removeItem(KEY)
    else storage?.setItem(KEY, JSON.stringify(away))
  } catch {
    // A closed storage: put away until this page is left.
  }
}

const device = (): Kept => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export interface PutAwayCards {
  readonly away: ReadonlySet<string>
  readonly putAway: (id: string) => void
  readonly bringBack: (id: string) => void
}

export function usePutAway(): PutAwayCards {
  const [away, setAway] = useState<PutAway>({})
  useEffect(() => setAway(readPutAway(device(), Date.now())), [])
  const change = useCallback((next: (now: PutAway) => PutAway) => {
    setAway((now) => {
      const after = next({ ...readPutAway(device(), Date.now()), ...now })
      writePutAway(device(), after)
      return after
    })
  }, [])
  const putAway = useCallback((id: string) => change((now) => ({ ...now, [id]: Date.now() })), [change])
  const bringBack = useCallback((id: string) => change((now) => Object.fromEntries(Object.entries(now).filter(([one]) => one !== id))), [change])
  return { away: new Set(Object.keys(away)), putAway, bringBack }
}
