'use client'

/**
 * Replenishment › Suggestions on a phone (≤ 760 px, board R16): the DS card list instead of the grid. One card per row:
 *
 *   [photo] GALE Jacket · Black · M        ● Critical (opens the ?sku= window; supply level)
 *           GALE-JKT-BLK-M / ⚠ 32 d late              (SKU, order-by)
 *   Cover     3 d · 3.8 a day
 *   Stock     12 · none on the way
 *   Order     168 · top-up → case 12
 *   Supplier  Shenzhen Ridewear Co.
 *   [ Draft PO · 168 ] [ … ]                         (one tap, 44 px)
 *
 * A family is a card of its own ("3 of 4 sizes need stock · order 264 · €9,108", "Draft PO · 3 sizes") over its sizes; its fold
 * ("3 sizes") closes and opens them.
 * The Outbound "Select" button in the list header turns the ticks on; the bottom bar holds Dismiss and Draft POs · n.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, Clock } from 'lucide-react'
import { GridCardList, type GridCardListTree } from '@/design-system/grid/card-list'
import { SkuTag, type ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowAction, RowMenu, type RowVerbs } from './suggestionColumns'
import {
  coverWords, draftHoldWords, euros, holdsTooMuch, newWords, openDraftOf, orderByWords, piecesTooMany, qtyReason, round1, supplierWords, tooManyWords, type DisplayRow,
} from './suggestionsModel'
import { SuggestionLevelPill } from './supplyParts'
import s from './suggestions.module.css'

const CARD_COLUMNS: ColDef<DisplayRow>[] = [
  { colId: 'head', headerName: 'Supply status', valueGetter: p => (p.data?.kind === 'family' ? p.data.family.name : p.data?.row.sku ?? '') },
  { colId: 'level', headerName: 'State' },
  { colId: 'product', headerName: 'Product' },
  { colId: 'cover', headerName: 'Cover' },
  { colId: 'stock', headerName: 'Stock' },
  { colId: 'order', headerName: 'Order' },
  { colId: 'supplier', headerName: 'Supplier' },
  { colId: 'action', headerName: 'Action' },
]

function OrderBy({ days, words }: { days: number | null | undefined; words: string }) {
  if (days != null && days < 0) return <span className={s.late}><AlertTriangle size={13} aria-hidden />{words}</span>
  if (days != null && days <= 7) return <span className={s.soon}><Clock size={13} aria-hidden />{words}</span>
  return <span>{words}</span>
}

function cardFields(v: RowVerbs) {
  const sku = <T,>(d: DisplayRow, draw: (r: Extract<DisplayRow, { kind: 'sku' }>['row']) => T) => (d.kind === 'sku' ? draw(d.row) : null)
  return {
    head: {
      role: 'title' as const,
      draw: (d: DisplayRow): ReactNode => d.kind === 'family'
        ? <span className={s.cardHead}><b>{d.family.name}</b></span>
        : <span className={s.cardHead}><Link href={v.windowHref(d.row.sku)} scroll={false} className="nds-cardlist-link">{d.row.name}</Link></span>,
    },
    // The state is an `aside`, not `cardMeta`: that one cut it ("O…"); an aside goes under a long name as a whole.
    level: { role: 'aside' as const, draw: levelOf },
    product: {
      role: 'subtitle' as const,
      draw: (d: DisplayRow): ReactNode => d.kind === 'family'
        ? d.family.dismissed ? `${d.family.sku ? `${d.family.sku} · ` : ''}${d.family.dismissed} of ${d.family.variations} sizes dismissed` : d.family.tooMuch && !d.family.needing ? `${d.family.sku ? `${d.family.sku} · ` : ''}${d.family.tooMuch} of ${d.family.variations} sizes with too much stock · ${tooManyWords(d.family.tooMany)}` : `${d.family.sku ? `${d.family.sku} · ` : ''}${d.family.needing} of ${d.family.variations} sizes need stock · order ${d.family.orderQty}${Number.isNaN(d.family.valueCents) ? ' · cost hidden' : ` · ${euros(d.family.valueCents)}`}${d.family.supplierName ? ` · ${d.family.supplierName}` : ''}`
        : <span className={s.cellStack}><span className={s.mutedLine}><SkuTag>{d.row.sku}</SkuTag>{d.row.isNew && <Tag tone="success" title={newWords(d.row.isNew)}>New</Tag>}</span><OrderBy days={d.row.orderByInDays} words={orderByWords(d.row)} /></span>,
    },
    cover: { role: 'field' as const, draw: (d: DisplayRow) => sku(d, r => `${coverWords(r)} · ${round1(r.velocity)} a day`) },
    stock: {
      role: 'field' as const,
      draw: (d: DisplayRow) => sku(d, r => {
        const coming = Math.max(0, r.effectiveStock - r.currentStock)
        const po = openDraftOf(r)
        return po ? `${r.currentStock} · +${po.remainingUnits} · ${po.poNumber}` : `${r.currentStock} · ${coming ? `+${coming} on the way` : 'none on the way'}`
      }),
    },
    order: { role: 'field' as const, draw: (d: DisplayRow) => sku(d, r => (holdsTooMuch(r) ? `0 · ${tooManyWords(piecesTooMany(r))}` : `${r.reorderQuantity} · ${draftHoldWords(r) ?? qtyReason(r)}`)) },
    supplier: { role: 'field' as const, draw: (d: DisplayRow) => sku(d, r => supplierWords(r)) },
    action: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: (d: DisplayRow): ReactNode => d.kind === 'family'
        ? d.family.dismissed
          ? <Button touch heldReason={v.heldReason} onClick={() => v.bringBackFamily(d.family)}>Bring back · {d.family.dismissed} sizes</Button>
          : d.family.tooMuch && !d.family.needing ? null
          : <Button touch heldReason={d.family.needing ? v.heldReason : 'No size needs an order'} onClick={() => v.draftFamily(d.family)}>Order · {d.family.needing} {d.family.needing === 1 ? 'size' : 'sizes'}</Button>
        : <span className={s.cardActions}><RowAction r={d.row} v={v} /><RowMenu r={d.row} v={v} /></span>,
    },
  }
}

const photoOf = (d: DisplayRow) => ({ src: d.kind === 'family' ? d.family.thumbnailUrl : d.row.thumbnailUrl ?? d.row.parentThumbnailUrl ?? null })
const levelOf = (d: DisplayRow) => <SuggestionLevelPill data={d} />

export interface SuggestionCardsProps {
  rows: readonly DisplayRow[] | null
  tree: GridCardListTree<DisplayRow>
  verbs: RowVerbs
  count: ReactNode
  /** Right of the count line (R16: "Updated 10:42 · live"). */
  meta?: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  /** How many SKUs are ticked (a family's box is not one). */
  selectedCount: number
  onSelect: (ids: string[]) => void
  actions: ReactNode
}

export function SuggestionCards({ rows, tree, verbs, count, meta, search, tools, state, selected, selectedCount, onSelect, actions }: SuggestionCardsProps) {
  return (
    <GridCardList<DisplayRow>
      touch
      label="Suggestions"
      rows={rows}
      rowId={d => d.id}
      tree={tree}
      photo={photoOf}
      columns={CARD_COLUMNS}
      fields={cardFields(verbs)}
      count={count}
      meta={meta}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, count: selectedCount, onChange: onSelect, actions }}
      linkAs={Link}
    />
  )
}
