'use client'

/**
 * A product of the Listings page on a phone: one card instead of a row of columns, so nothing is pushed sideways. The same
 * cells as the desktop (the product, its markets, the next step), the same tick, the same menu. The markets keep to
 * one line: the ones that need attention, and "+4 more". It is a full-width row of the page's grid, so filters, pages and open families are the grid's own.
 */
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'

import { Menu } from '@/design-system/components'
import { GridDensityProvider, type ICellRendererParams } from '@/design-system/grid'
import { Button, Checkbox } from '@/design-system/primitives'
import card from '@/app/products/next/productCard.module.css'
import { openDestination, openHeldReason, tabForChip } from './listingDialogModel'
import { MarketChipsCell, NextStepCell, ReadinessFamilyFooter, ReadinessTreeCell, type ReadinessGridContext } from './readinessColumns'
import { canExpand, isFamilyRow, isReadinessFooter, type ReadinessGridRow } from './readinessRows'
import { plural } from './marketChips'
import styles from './readiness.module.css'

/** The height of a card, with and without the line that opens its variations: AG places the rows by it. */
export const LISTING_CARD_HEIGHT = 172
export const LISTING_FAMILY_CARD_HEIGHT = 216

/** A full-width row: the strip under an open family, or on a phone the product as a card. */
export function ListingFullWidthRow(p: ICellRendererParams<ReadinessGridRow>) {
  return isReadinessFooter(p.data) ? <ReadinessFamilyFooter {...p} /> : <ListingCard {...p} />
}

function ListingCard(p: ICellRendererParams<ReadinessGridRow>) {
  const { data, node } = p
  const [state, setState] = useState({ ticked: !!node.isSelected(), open: !!node.expanded })
  useEffect(() => {
    const read = () => setState({ ticked: !!node.isSelected(), open: !!node.expanded })
    read()
    node.addEventListener('rowSelected', read)
    node.addEventListener('expandedChanged', read)
    return () => { node.removeEventListener('rowSelected', read); node.removeEventListener('expandedChanged', read) }
  }, [node])
  if (!data || isReadinessFooter(data)) return <div className={card.card} aria-hidden />
  const ctx = p.context as ReadinessGridContext
  const family = !ctx.flat() && canExpand(data)
  const tick = () => node.setSelected(!state.ticked)
  const place = openDestination(data)
  return (
    <GridDensityProvider value="compact">
      <article className={card.card} data-child={!isFamilyRow(data) || undefined} data-ticked={state.ticked || undefined} aria-label={data.name || data.sku}>
        <div className={card.head}>
          <span className={card.tick} onClick={(e) => { if (e.target === e.currentTarget && node.selectable) tick() }}>
            {node.selectable && <Checkbox checked={state.ticked} onChange={tick} aria-label={`Select ${data.sku}`} />}
          </span>
          <div className={styles.cardProduct}><ReadinessTreeCell {...p} card /></div>
          <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} items={ctx.rowMenu(data, null)} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More actions for ${data.sku}` }} />
        </div>
        <div className={styles.cardMarkets}><MarketChipsCell {...p} card /></div>
        <div className={styles.cardStep}>
          <NextStepCell {...p} />
          <Button size="sm" touch heldReason={openHeldReason(data)} aria-label={`Open ${data.sku}`}
            onClick={() => { if (place) ctx.openListing(data, place, { rowId: node.id ?? null, tab: data.nextStep ? 'readiness' : tabForChip(data.chips.find((c) => c.destinationKey === place)) }) }}>Open</Button>
        </div>
        {family && isFamilyRow(data) && (
          <Button size="sm" variant="quiet" touch className={card.fold} aria-expanded={state.open} onClick={() => node.setExpanded(!state.open)}>
            {state.open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {plural(data.variantCount, 'variation')}
          </Button>
        )}
      </article>
    </GridDensityProvider>
  )
}
