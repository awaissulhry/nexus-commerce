'use client'

/**
 * What stands under the band of Listings: the products and the problems (`_readiness`), or "Not listed yet" (`?view=missing`).
 * `?product=<id>` opens "one product in all markets" over any of them: the address people keep, and the old datasheet leads to it.
 */
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { WithToasts } from '../../products/_tabs/TabsPage'
import { ListingReadinessClient } from '../_readiness/ListingReadinessClient'
import type { ReadinessLock } from '../_readiness/readinessScope'
import { MissingClient } from './MissingClient'
import { ProductMarkets } from './ProductMarkets'

export function ListingsSwitch({ lock }: { lock: ReadinessLock | null }) {
  const params = useSearchParams(), asked = params?.get('product') ?? null, tab = params?.get('tab') === 'papers' ? 'papers' as const : 'markets' as const
  // The products page writes its own address and drops what it does not know: the window keeps its product itself.
  const [open, setOpen] = useState<string | null>(asked)
  useEffect(() => { if (asked) setOpen(asked) }, [asked])
  const close = useCallback(() => {
    setOpen(null)
    const url = new URL(window.location.href)
    if (!url.searchParams.has('product')) return
    url.searchParams.delete('product'); url.searchParams.delete('tab')
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [])
  return (
    <>
      {params?.get('view') === 'missing' ? <MissingClient lock={lock} /> : <ListingReadinessClient lock={lock} />}
      {open && <WithToasts><ProductMarkets key={open} id={open} ids={[open]} startTab={tab} from="Listings" onGo={setOpen} onClose={close} /></WithToasts>}
    </>
  )
}
