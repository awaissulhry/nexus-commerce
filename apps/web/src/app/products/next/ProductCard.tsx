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
import { ProductCell, rowActions, type RowActionDeps } from './columns'
import { ChannelsCell } from './cells/ChannelsCell'
import { InventoryCell } from './InventoryCell'
import { StatusCell } from './cells/StatusCell'
import styles from './productCard.module.css'

/** Every card has this height: AG places the rows by it. */
export const CARD_HEIGHT = 158

const euros = (value: number | null | undefined) => (value == null ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(value))

export function ProductCard({ data, node, verbs, canExpand, flat }: ICellRendererParams<ProductRow> & { verbs: RowActionDeps; canExpand: (row: ProductRow) => boolean; flat: boolean }) {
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
  const channels = Object.entries(data.coverage ?? {}).map(([channel, c]) => ({ channel, state: c.error > 0 ? 'issues' as const : c.live > 0 ? 'live' as const : 'draft' as const }))
  return (
    <GridDensityProvider value="spacious">
      <article className={styles.card} data-child={data.parentId !== null && !flat || undefined} data-ticked={state.ticked || undefined} aria-label={data.name}>
        <div className={styles.head}>
          <Checkbox checked={state.ticked} onChange={() => node.setSelected(!state.ticked)} aria-label={`Select ${data.sku}`} />
          <ProductCell row={{ ...data, childCount: 0 }} isChild={data.parentId !== null} flat />
          <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} items={rowActions(data, verbs)} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More actions for ${data.sku}` }} />
        </div>
        <div className={styles.facts}>
          <StatusCell row={data} />
          <ChannelsCell row={data} channels={channels} />
          <InventoryCell row={data} />
          <b className={styles.price}>{euros(data.basePrice)}</b>
        </div>
        {family && (
          <Button size="sm" variant="quiet" className={styles.fold} aria-expanded={state.open} onClick={() => node.setExpanded(!state.open)}>
            {state.open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {data.childCount} {data.childCount === 1 ? 'variation' : 'variations'}
          </Button>
        )}
      </article>
    </GridDensityProvider>
  )
}
