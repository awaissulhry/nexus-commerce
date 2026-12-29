'use client'

/**
 * FBA v3 X06 (ISR v2 Lane S) — the supply add-on of the Stock product window (board S03 + X06). S03 stays as approved;
 * only this:
 *
 *   StockSupplyCard   the M card "Supply status" between "Stock by location" and the three cards: both lanes with dates
 *                     and quantities, ONE next step, the ads line read only. The hero above carries the one button, so
 *                     the card shows the sentence without one. "Supply story" opens the window's last tab.
 *   useStoryCount     the "Supply story" tab's count: the story's events in 90 days (lane F's story read, first page)
 *
 * The reads are lane F's (`_area/supply`): GET /api/fulfillment/supply/:productId and …/story, both read again on
 * `supply.status_changed` for this SKU. Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { Banner } from '@/design-system/components'
import { SupplyCard, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { isNoRight, noRightTitle, NO_RIGHT_WORDS } from '../../_lib/readErrorWords'
import { DEFAULT_RANGE, storyUrl, type SupplyStoryAnswer } from '../../_area/supply/supplyStoryModel'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import type { SupplyStatusRead } from '../../_area/supply/useSupplyStatus'
import type { LocationRow } from './productWindowModel'
import { fbaMissing, supplyLanes } from './windowSupplyModel'

const LINK = Link as unknown as SupplyLinkComponent

/** The "Supply story" tab's count (events in the story's 90 days); null while not read or when the read failed. */
export function useStoryCount(productId: string | null, enabled: boolean): number | null {
  const on = enabled && !!productId
  const read = usePolledList<SupplyStoryAnswer>({ url: on ? storyUrl(productId!, DEFAULT_RANGE) : null, intervalMs: 60_000 })
  useSupplyStatusChanged({ enabled: on, productId, onEvent: read.refetch })
  const a = read.data
  return on && a && a.productId === productId && a.rangeDays === DEFAULT_RANGE && typeof a.total === 'number' ? a.total : null
}

export interface StockSupplyCardProps {
  supply: Pick<SupplyStatusRead, 'status' | 'loading' | 'notJudged' | 'fbaUnread' | 'error'>
  view: { own: LocationRow[]; apart: LocationRow[] }
  storyHref: string
  phone: boolean
}

export function StockSupplyCard({ supply, view, storyHref, phone }: StockSupplyCardProps) {
  const { status } = supply
  if (supply.notJudged) {
    return <Banner tone="info" title="Supply status · not judged yet">New SKUs are judged after 14 days of sales. The stock above is all there is to see.</Banner>
  }
  if (!status && isNoRight(supply.error)) return <Banner tone="info" title={noRightTitle('the supply status')}>{NO_RIGHT_WORDS}</Banner>
  if (!status && supply.error) {
    return <Banner tone="warning" title="The supply status could not be read">{`${supply.error}. It is read again every minute.`}</Banner>
  }
  return (
    <SupplyCard status={status} loading={!status} layout={phone ? 'phone' : 'auto'} linkAs={LINK} storyHref={storyHref}
      lanes={status ? supplyLanes(view, status) : undefined} fbaMissing={supply.fbaUnread ? 'not-read' : fbaMissing(view.apart)}
      // The hero above carries the one button: an empty href hides the card's.
      action={{ href: '' }} />
  )
}
