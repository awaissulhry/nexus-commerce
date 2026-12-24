'use client'

/**
 * A product on a phone: one card instead of a row of columns, so nothing is pushed sideways. The same cells as the desktop
 * (picture, status, channels, tags, stock: each opens or changes where it stands), the same tick, the same menu. It is a
 * full-width row of the page's grid, so filters, pages and open families are the grid's own.
 */
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'

import type { ProductRow } from '../_types'
import { Menu } from '@/design-system/components'
import { GridDensityProvider, type ICellRendererParams } from '@/design-system/grid'
import { Button, Checkbox } from '@/design-system/primitives'
import { ProductCell, channelsOf, rowActions, type RowActionDeps } from './columns'
import { ChannelsCell } from './cells/ChannelsCell'
import { InventoryCell } from './InventoryCell'
import { StatusCell } from './cells/StatusCell'
import styles from './productCard.module.css'

/** The height of a card, with and without the line that opens its variations: AG places the rows by it. */
export const CARD_HEIGHT = 128
export const FAMILY_CARD_HEIGHT = 172

const euros = (value: number | null | undefined) => (value == null ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(value))

export function ProductCard({ data, node, verbs, activeChannels, canExpand, flat }: ICellRendererParams<ProductRow> & { verbs: RowActionDeps; activeChannels: readonly string[]; canExpand: (row: ProductRow) => boolean; flat: boolean }) {
  const [state, setState] = useState({ ticked: !!node.isSelected(), open: !!node.expanded })
  useEffect(() => {
    const read = () => setState({ ticked: !!node.isSelected(), open: !!node.expanded })
    read()
    node.addEventListener('rowSelected', read)
    node.addEventListener('expandedChanged', read)
    return () => { node.removeEventListener('rowSelected', read); node.removeEventListener('expandedChanged', read) }
  }, [node])
  if (!data) return <div className={styles.card} aria-hidden />
  const family = !flat && canExpand(data)
  const tick = () => node.setSelected(!state.ticked)
  return (
    <GridDensityProvider value="spacious">
      <article className={styles.card} data-child={data.parentId !== null && !flat || undefined} data-ticked={state.ticked || undefined} aria-label={data.name}>
        <div className={styles.head}>
          {/* The whole square around the box ticks it: a finger is wider than the box. */}
          <span className={styles.tick} onClick={(e) => { if (e.target === e.currentTarget) tick() }}><Checkbox checked={state.ticked} onChange={tick} aria-label={`Select ${data.sku}`} /></span>
          <ProductCell row={{ ...data, childCount: 0 }} isChild={data.parentId !== null} flat />
          <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} items={rowActions(data, verbs)} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More actions for ${data.sku}` }} />
        </div>
        <div className={styles.facts}>
          <StatusCell row={data} />
          <ChannelsCell row={data} channels={channelsOf(data, activeChannels)} />
          <InventoryCell row={data} />
          {data.basePrice ? <b className={styles.price}>{euros(data.basePrice)}</b> : <span className={styles.price}>No price</span>}
        </div>
        {family && (
          <Button size="sm" variant="quiet" touch className={styles.fold} aria-expanded={state.open} onClick={() => node.setExpanded(!state.open)}>
            {state.open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {data.childCount} {data.childCount === 1 ? 'variation' : 'variations'}
          </Button>
        )}
      </article>
    </GridDensityProvider>
  )
}
