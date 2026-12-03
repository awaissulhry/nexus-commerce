'use client'

import { useEffect, useState } from 'react'
import { backPlaceOf, type BackInput, type BackPlace } from './back'
import { placeNameOf } from './place-names'

/** The browser's Navigation API, read where the browser has it (a browser without it: no history is read, the band keeps its list). */
interface HistoryEntries {
  readonly currentEntry?: { readonly index: number } | null
  entries?: () => readonly { readonly url: string | null }[]
}

/** The addresses before this one in this tab's history, newest first (none where the browser does not say). */
export function previousAddresses(nav: HistoryEntries | null | undefined): string[] {
  const index = nav?.currentEntry?.index ?? -1
  const list = nav?.entries
  if (!nav || index <= 0 || typeof list !== 'function') return []
  const entries = list.call(nav)
  const out: string[] = []
  for (let at = Math.min(index, entries.length) - 1; at >= 0 && out.length < 10; at -= 1) {
    const url = entries[at]?.url
    if (url) out.push(url)
  }
  return out
}

/**
 * owb-of5 step 1 — where the band's Back goes (back.ts): read once when the page opens, from the tab's own history. Null before the
 * read and when nothing before is this office's (the band keeps its list).
 */
export function useBackPlace(input: BackInput): BackPlace | null {
  const customerId = input.customer?.id ?? null
  const customerName = input.customer?.name ?? null
  // owr-b-57: the read belongs to the address it was made for — a shell that stays (the portal's) never shows the page before's
  // Back for a moment after a move: until the new read, null (the page's own Back).
  const key = `${input.prefix}|${input.here}|${customerId ?? ''}|${customerName ?? ''}`
  const [read, setRead] = useState<{ readonly key: string; readonly place: BackPlace | null } | null>(null)
  useEffect(() => {
    const nav = (window as unknown as { navigation?: HistoryEntries }).navigation
    const place = backPlaceOf(previousAddresses(nav), { prefix: input.prefix, here: input.here, customer: customerId && customerName ? { id: customerId, name: customerName } : null })
    // owr-b-59 (row 2): the name the place gave itself when it was open (an order's number, a customer's name, a menu label)
    const named = place && !place.name ? placeNameOf(place.href) : null
    setRead({ key, place: place && named ? { ...place, name: named } : place })
  }, [key, input.prefix, input.here, customerId, customerName])
  return read !== null && read.key === key ? read.place : null
}
