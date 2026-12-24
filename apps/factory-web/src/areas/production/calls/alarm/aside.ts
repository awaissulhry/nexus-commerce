'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

/**
 * The calls for a person hurt that this person put aside (Escape, "Close here", "Open the call"), as the keys of ./model.ts: kept in this browser, so a call does
 * not cover the next page they open again. By person: on a shared computer the next one sees it whole. No name and no place is kept.
 */
const NAME = 'factory.hurt.aside'
/** No call for a person hurt is open for so long; and never more than so many. */
const KEEP_MS = 7 * 24 * 60 * 60_000
const MOST = 100

type Kept = Pick<Storage, 'getItem' | 'setItem'> | null
type Aside = Readonly<Record<string, number>>
const placeOfPerson = (person: string): string => `${NAME}.${person}`

export function readAside(storage: Kept, person: string, now: number): Aside {
  try {
    const value = JSON.parse(storage?.getItem(placeOfPerson(person)) ?? '{}') as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && now - entry[1] < KEEP_MS))
  } catch {
    return {}
  }
}

/** One more is put aside, beside what another tab wrote since. */
export function putAside(storage: Kept, person: string, before: Aside, key: string, now: number): Aside {
  const all = { ...before, ...readAside(storage, person, now), [key]: now }
  const kept = Object.fromEntries(Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, MOST))
  try {
    storage?.setItem(placeOfPerson(person), JSON.stringify(kept))
  } catch {
    // A closed storage: put aside until this page is left.
  }
  return kept
}

const browser = (): Kept => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The keys put aside by this person, in every tab of this browser. */
export function useAside(person: string): { readonly keys: ReadonlySet<string>; readonly put: (key: string) => void } {
  const [aside, setAside] = useState<Aside>(() => readAside(browser(), person, Date.now()))
  useEffect(() => {
    const other = (event: StorageEvent) => (event.key === placeOfPerson(person) ? setAside((before) => ({ ...before, ...readAside(browser(), person, Date.now()) })) : undefined)
    window.addEventListener('storage', other)
    return () => window.removeEventListener('storage', other)
  }, [person])
  const put = useCallback((key: string) => setAside((before) => putAside(browser(), person, before, key, Date.now())), [person])
  return { keys: useMemo(() => new Set(Object.keys(aside)), [aside]), put }
}
