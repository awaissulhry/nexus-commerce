'use client'

/** The markets of eBay that their month limit holds, on a page that is about more than eBay's rules: which, what goes on, and the way to raise it. */
import { adsMarketName } from '@nexus/shared/ads-places'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { heldSays, heldTitle } from '../_shared/ebayMonth'
import { listWords } from '../_where/whereModel'

/** `markets`: their codes (IT), as the Control room and the top bar name them. `allStopped`: a person has stopped all of eBay too. */
export function HeldByLimit({ markets, allStopped = false }: { markets: ReadonlyArray<string | { market: string }> | undefined; allStopped?: boolean }) {
  const names = (markets ?? []).map((m) => adsMarketName(typeof m === 'string' ? m : m.market))
  if (!names.length) return null
  return <Banner tone="warning" title={heldTitle(listWords(names), names.length)} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/ebay/automation">Raise the limit…</AdsLink></Button>}>{heldSays(names.length, allStopped)}</Banner>
}
