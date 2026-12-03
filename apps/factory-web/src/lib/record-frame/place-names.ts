import { useEffect } from 'react'

/**
 * owr-b-59 (FINISH row 2; P ui.js:306-311 `backWord`: "the words on the Back button: the page it goes to") — the names pages give
 * themselves as they open, so Back can say where it goes: an order its number, a customer its name, a menu page its menu label
 * ("‹ Teams", "‹ Our warehouses"). Kept per TAB (sessionStorage), as Back reads this tab's own history; the newest 100; by address
 * without its query (another tab or filter is the same place). No storage (the server, a window that refuses it): nothing is kept
 * and Back keeps its words.
 */
const KEY = 'fw.place-names'
const KEEP = 100

const pathOf = (href: string): string => new URL(href, 'http://place.invalid').pathname.replace(/\/+$/, '') || '/'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function rowsOf(store: Storage): [string, string][] {
  try {
    const value: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((row): row is [string, string] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string') : []
  } catch {
    return []
  }
}

/**
 * The page at `href` is called `name` (the newest name of an address is kept). `weak`: only when the address has no name yet — the
 * shell's list label for a record under a menu page ("Materials", P `listPageOf`) never covers the record's own name (an order's
 * number), which the page writes first (a page's effects run before its shell's).
 */
export function rememberPlaceName(href: string, name: string, weak = false): void {
  const store = storage()
  const clean = name.trim()
  if (!store || clean === '') return
  const path = pathOf(href)
  const all = rowsOf(store)
  if (weak && all.some(([at]) => at === path)) return
  const rows = all.filter(([at]) => at !== path)
  rows.push([path, clean])
  try {
    store.setItem(KEY, JSON.stringify(rows.slice(-KEEP)))
  } catch {
    // the storage is full or refused: Back keeps its words
  }
}

/** The name the page at `href` gave itself in this tab; null: none. */
export function placeNameOf(href: string): string | null {
  const store = storage()
  if (!store) return null
  const path = pathOf(href)
  return rowsOf(store).find(([at]) => at === path)?.[1] ?? null
}

/** A page names itself while it is open (null: nothing to name yet; `weak`: see rememberPlaceName). */
export function useRememberPlace(href: string | null, name: string | null | undefined, weak = false): void {
  useEffect(() => {
    if (href && name) rememberPlaceName(href, name, weak)
  }, [href, name, weak])
}
