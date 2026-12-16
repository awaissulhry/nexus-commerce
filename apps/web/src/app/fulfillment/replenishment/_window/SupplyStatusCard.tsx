'use client'

/**
 * FBA v3 X10 (ISR v2 Lane R) — the M card "Supply status" of the Replenishment window (board R04 + X10): under the hero
 * and the event line, above "Why 168". Both lanes with dates and quantities, ONE next step, the ads line read only.
 * No button: the window's footer keeps the one primary ("Draft PO · 168"). "Supply story" opens the window's last tab.
 *
 * The card is the DS part and the lanes' words are the Stock window's (X06), never a copy. Read only: nothing here
 * writes, and never an Amazon FBA quantity.
 */
import { Banner } from '@/design-system/components'
import { SupplyCard, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import type { SupplyStatusRead } from '../../_area/supply/useSupplyStatus'
import { fbaMissing, supplyLanes } from '../../stock/_window/windowSupplyModel'
import { supplyPlaces, type WindowLocation } from './skuWindowModel'

const LINK = Link as unknown as SupplyLinkComponent

export interface SupplyStatusCardProps {
  read: Pick<SupplyStatusRead, 'status' | 'notJudged' | 'fbaUnread' | 'error'>
  locations: readonly WindowLocation[]
  storyHref: string
  phone: boolean
}

export function SupplyStatusCard({ read, locations, storyHref, phone }: SupplyStatusCardProps) {
  const { status } = read
  if (read.notJudged) {
    return <Banner tone="info" title="Supply status · not judged yet">No sales or supplier yet. The suggestion and the stock here are all there is to see.</Banner>
  }
  if (!status && read.error) {
    return <Banner tone="warning" title="The supply status could not be read">{`${read.error}. It is read again every minute.`}</Banner>
  }
  const places = supplyPlaces(locations)
  return (
    <SupplyCard status={status} loading={!status} layout={phone ? 'phone' : 'auto'} linkAs={LINK} storyHref={storyHref}
      lanes={status ? supplyLanes(places, status) : undefined} fbaMissing={read.fbaUnread ? 'not-read' : fbaMissing(places.apart)}
      // The footer carries the one button: an empty href hides the card's.
      action={{ href: '' }} />
  )
}
