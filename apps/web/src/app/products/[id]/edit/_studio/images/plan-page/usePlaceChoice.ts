'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import { MASTER_SCOPE } from '../../types'
import { useStudioScope } from '../../contracts'
import { scopeDestinationKey, type MediaRead } from './model'
import { SHARED_PLACE, samePlace, type PlaceLine, type PlaceRef } from './places'

/**
 * Which place the page shows (2026-12-24). The list on the left and the studio's "Editing" bar say the same place: a press in the
 * list changes the board at once and moves the bar behind it; a choice in the bar moves the list. Amazon's "All markets" and one
 * market alone share an address in the bar, so the page itself remembers which of the two it is.
 */
export function usePlaceChoice(read: MediaRead) {
  const studio = useStudioScope()
  const { scope, market, accountId, listingId, destination, setPlace } = studio
  // The bar's place: a key, null = no listing of this product there, undefined = still being found.
  const bar = useMemo((): string | null | undefined => {
    if (scope === MASTER_SCOPE) return 'shared'
    const alias = !listingId ? '' : read.destinations.some(d => d.alias?.id === listingId) ? listingId : destination.status === 'ready' ? destination.data.aliasKey ?? '' : undefined
    const account = accountId ?? (destination.status === 'ready' ? destination.data.accountId : undefined)
    if (alias === undefined || !account || !market) return destination.status === 'loading' ? undefined : null
    const key = scopeDestinationKey({ channel: scope, marketplace: market, accountId: account, aliasKey: alias })
    return read.destinations.some(d => d.key === key) ? key : destination.status === 'loading' ? undefined : null
  }, [scope, market, accountId, listingId, destination, read.destinations])

  /** One Amazon market alone, chosen here or in the bar. */
  const [only, setOnly] = useState<PlaceRef | null>(null)
  /** Pressed in the list; the bar has not followed yet. */
  const [pressed, setPressed] = useState<PlaceRef | null>(null)
  const said: PlaceRef | null | undefined = bar === 'shared' ? SHARED_PLACE : typeof bar === 'string' ? only && only.key === bar && only.market === market ? only : { key: bar, market: null } : bar
  const last = useRef<PlaceRef>(said ?? SHARED_PLACE)

  // Another market chosen in the bar while Amazon is open: the person wants that market.
  const before = useRef({ scope, market }), wanted = useRef<string | null>(null)
  useEffect(() => {
    const was = before.current
    before.current = { scope, market }
    if (wanted.current === `${scope}|${market}`) { wanted.current = null; return }
    if (scope === 'AMAZON' && was.scope === 'AMAZON' && was.market !== market && market && typeof bar === 'string') setOnly(read.destinations.find(d => d.key === bar)?.markets.includes(market) ? { key: bar, market } : null)
  }, [scope, market, bar, read.destinations])
  // The bar has another address: it followed the press, or the person used the bar. From here on it speaks.
  useEffect(() => { setPressed(null) }, [scope, market, accountId, listingId])

  const here = pressed ?? said ?? (said === undefined ? last.current : SHARED_PLACE)
  if (pressed || said) last.current = here
  return {
    here,
    /** The bar names a place where this product is not listed. */
    missing: !pressed && said === null,
    pick(line: PlaceLine) {
      if (samePlace(line.at, here) && !(!pressed && said === null)) return
      const d = line.d
      setPressed(line.at); setOnly(line.at.market ? line.at : null)
      if (!d) { setPlace?.({ scope: MASTER_SCOPE }); return }
      const next = d.marketplace === 'GLOBAL' ? line.at.market ?? (market && d.markets.includes(market) ? market : d.markets[0]) : d.marketplace
      wanted.current = scope === 'AMAZON' && d.channel === 'AMAZON' ? `AMAZON|${next}` : null
      setPlace?.({ scope: d.channel, market: next, account: d.accountId, listing: d.alias?.id })
    },
  }
}
