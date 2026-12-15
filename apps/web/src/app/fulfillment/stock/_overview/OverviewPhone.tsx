'use client'

/**
 * ISR v2 ST-2 — the Overview on a phone (≤ 760 px, board S01P): the DS card list, 44 px targets. One card per row:
 *
 *   [thumb] GALE Touring Jacket · Black · L                 [Low]
 *           GALE-JKT-BLK-L · IT-MAIN
 *   On hand ✎ 9      Reserved 3      Available 6 (+ 27 shared)
 *   🔒 FBA 14 · In transit 2
 *
 * The bar holds the search, Filters and Select; Select ticks cards and the bulk bar, kept at the bottom of the screen
 * (S02 phone), offers Adjust · Move · Reserve · ⋯ (ST-3). A card opens the product window (`?product=`).
 */
import { useMemo, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { GridCardList, type GridCardListTree } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { CountCell, type CountCellCtx } from './CountCell'
import { rowWhere, type OverviewRow } from './overviewModel'
import s from './overview.module.css'

const CARD_COLUMNS: ColDef<OverviewRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'where', headerName: 'SKU · location' },
  { colId: 'numbers', headerName: 'Numbers' },
  { colId: 'apart', headerName: 'Kept apart' },
  { colId: 'note', headerName: 'Count' },
]

const photoOf = (r: OverviewRow) => ({ src: r.thumbnailUrl })

export interface OverviewPhoneProps {
  /** The list with the open families' sizes under them, notes included (`tree` draws them). */
  rows: readonly OverviewRow[] | null
  tree: GridCardListTree<OverviewRow>
  ctx: CountCellCtx
  productHref: (sku: string) => string
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  actions: ReactNode
  /** FBA v3 X05 (lane F): the card's status word (the supply status pill). */
  statusOf: (row: OverviewRow) => ReactNode
}

export function OverviewPhone({ rows, tree, ctx, productHref, count, search, tools, state, selected, onSelect, actions, statusOf }: OverviewPhoneProps) {
  const fields = useMemo(() => ({
    status: { role: 'aside' as const, draw: (r: OverviewRow) => statusOf(r) },
    where: {
      role: 'subtitle' as const,
      draw: (r: OverviewRow) => <span className="nds-cell-sub">{r.sku} · {rowWhere(r)}</span>,
    },
    numbers: {
      role: 'subtitle' as const,
      draw: (r: OverviewRow) => (
        <span className={s.cardLine}>
          <span><span className={s.cardLabel}>On hand</span><CountCell row={r} ctx={ctx} touch /></span>
          <span><span className={s.cardLabel}>Reserved</span>{r.reserved.toLocaleString('en-GB')}</span>
          <span>
            <span className={s.cardLabel}>Available</span>
            <b className={r.available <= 0 && r.kind !== 'parent' ? s.zero : undefined}>{r.available.toLocaleString('en-GB')}</b>
            {r.shared != null && <span className={s.shared}>+ {r.shared.toLocaleString('en-GB')} shared</span>}
          </span>
        </span>
      ),
    },
    apart: {
      role: 'subtitle' as const,
      draw: (r: OverviewRow) => (r.fba == null && !r.inTransit ? null : (
        <span className={s.apartLine}>
          {r.fba != null && <span className={s.lockLabel} title="Amazon’s number, read only"><Lock size={11} aria-hidden /> {r.fba.toLocaleString('en-GB')} at Amazon FBA</span>}
          {r.inTransit != null && r.inTransit > 0 && <span>In transit {r.inTransit.toLocaleString('en-GB')}</span>}
        </span>
      )),
    },
    note: {
      role: 'subtitle' as const,
      hideWhileSelecting: true,
      draw: (r: OverviewRow) => (r.kind === 'parent' ? <span className={s.cardNote}>Open the sizes to count</span> : null),
    },
  }), [ctx, statusOf])
  return (
    <GridCardList<OverviewRow>
      touch
      className={s.phoneList}
      label="Stock"
      rows={rows}
      rowId={(r) => r.id}
      photo={photoOf}
      tree={tree}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={(r) => productHref(r.sku)}
      linkAs={Link}
      count={count}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
    />
  )
}
