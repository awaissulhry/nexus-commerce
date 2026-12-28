'use client'

/**
 * What buyers typed at eBay, on the pages Keyword harvest (the ones that sold) and Negative targeting (the ones that only cost).
 * It is the list of searches of the Ad Manager, with its windows: a search becomes a keyword, or is blocked, by a person's own
 * press. No rule of Nexus does either of them on eBay yet, and the page says so.
 */
import { useCallback, useMemo, useState } from 'react'
import { Info } from 'lucide-react'
import { isAdsTestMode } from '@nexus/shared/ads-places'
import { Banner, EmptyState } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import { Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, useWhere } from '../../_frame'
import { hrefWithWhere } from '../../_where/whereModel'
import { useLevelList } from '../../campaigns/_manager/LevelList'
import { useSteadyQuery } from '../../campaigns/_manager/read'
import { Stamps } from '../../campaigns/_manager/stamps'
import { nextView, viewFromAddress, withView, type ManagerView } from '../../campaigns/_manager/view'
import { searchView, SEARCHES, type SearchJob } from './searchesOfEbay'
import '../../campaigns/_manager/manager.css'

export function EbaySearches({ job }: { job: SearchJob }) {
  const router = useRouter(), where = useWhere(), phone = useCardList(), query = useSteadyQuery(where), words = SEARCHES[job]
  const [view, setView] = useState<ManagerView>(() => searchView(job)), set = useCallback((change: Partial<ManagerView>) => setView((v) => nextView(v, change)), [])
  // A saved view may be one of campaigns or products: that is a page of its own.
  const replace = useCallback((q: string) => { const next = viewFromAddress(new URLSearchParams(q)); if (next.level === 'searches') setView(next); else router.push(hrefWithWhere(`/marketing/ads/campaigns?${withView('', next)}`, where.choice)) }, [router, where.choice])
  const testMode = where.places.some((p) => p.channel === 'EBAY' && isAdsTestMode(p.whyReadOnly)), asks = useMemo(() => ({ ...query, channels: 'ebay' }), [query])
  const { list, notes, overlays } = useLevelList({
    view, set, replace, query: asks, ready: where.ready, phone, onlyEbay: true, testMode, channels: ['EBAY'], onEverywhere: () => where.set({ channels: ['ebay'], markets: null, places: null }), without: ['portfolio'],
    empty: view.filters.job?.[0] === job && !view.q ? <EmptyState title={words.none} description={words.noneSays} /> : undefined,
  })
  return (
    <>
      {/* The cells of this list are copied from drawn ones (`stamps.tsx`): without them a tag and a button are bare words. */}
      <Stamps channels={['ebay']} />
      <Banner tone="info" title={<>{words.title} <Tag>A rule for it is planned</Tag></>}>{words.says} {words.more && <AdsLink className="ads-link" href={words.more.href}>{words.more.label}</AdsLink>}</Banner>
      {list}
      {notes}
      <p className="am-help"><Info size={14} aria-hidden /><span>eBay gives searches only for campaigns that pay for a click. What is typed for a general campaign it does not say.</span></p>
      {overlays}
    </>
  )
}
