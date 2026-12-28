'use client'

/** The rate of every eBay listing, each listing of a product on its own line: the list of the Ad Manager, with its windows. */
import { useMemo } from 'react'
import { useCardList } from '@/design-system/grid/card-list'
import { SegmentedControl } from '@/design-system/primitives'
import { EbayListings } from '../../campaigns/_manager/EbayListings'
import { ymd } from '../../campaigns/_manager/format'
import { rangeOf } from '../../campaigns/_manager/HeadDates'
import { Stamps } from '../../campaigns/_manager/stamps'
import '../../campaigns/_manager/manager.css'

const START = { over: { runs: ['loses'] }, none: { runs: ['no_ads'] } } as const satisfies Record<string, Record<string, readonly string[]>>
export function EbayRates({ q, onWords, which, markets, testMode, views, onView, onChanged }: { q: string; onWords: (q: string) => void; /** The listings a tile counted: a rate over what a sale earns, or no ad. */ which: string | null; markets: readonly string[] | null; testMode: boolean; views: { value: string; label: string }[]; onView: (v: string) => void; onChanged: () => void }) {
  const phone = useCardList(), days = useMemo(() => { const r = rangeOf(null); return { from: ymd(r.start), to: ymd(r.end) } }, []), only = useMemo(() => (markets ? new Set(markets) : null), [markets?.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const start = which === 'over' || which === 'none' ? { runs: [...START[which].runs] } : undefined
  // The cells of this list are copied from drawn ones (`stamps.tsx`): without them a tag and a button are bare words.
  return <><Stamps channels={['ebay']} /><EbayListings key={which ?? 'all'} start={start} q={q} onWords={onWords} markets={only} days={days} phone={phone} testMode={testMode} tools={null} lead={<SegmentedControl size="sm" ariaLabel="View" options={views} value="rates" onChange={onView} wrap={false} />} onChanged={onChanged} /></>
}
