'use client'

/**
 * ISR v2 ST-6 — Transfers on a phone (≤ 760 px, board S06P): the DS card list, one card per transfer, 44 px targets.
 *
 *   TR-000128                                  [Partly received]
 *   Riccione top-up week 50 · IT-MAIN → IT-RICCIONE
 *   ███████████░░░░  7 of 10 received · 3 in transit
 *   [ Receive ]                                  (the next step, full width)
 *
 * The bar above (the shared StageBar) filters by step. Select ticks cards; the bottom bar offers Export ticked.
 * A card opens the transfer window (`?transfer=`); "3 products" opens its lines under it, each with its photo.
 */
import { useMemo, type ReactNode } from 'react'
import { PackageOpen } from 'lucide-react'
import { GridCardList, type GridCardListTree } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { NEXT_WORDS, lineName, type TransferRow } from './transferModel'
import { UnitsBarView } from './transferColumns'
import s from './transfers.module.css'

const CARD_COLUMNS: ColDef<TransferRow>[] = [
  { colId: 'number', headerName: 'Transfer', valueGetter: (p) => (p.data?.line ? lineName(p.data.line) : p.data?.number ?? '') },
  { colId: 'status', headerName: 'Status' },
  { colId: 'route', headerName: 'Route' },
  { colId: 'units', headerName: 'Units' },
  { colId: 'next', headerName: 'Next step' },
]

export interface TransfersPhoneProps {
  rows: readonly TransferRow[] | null
  tree: GridCardListTree<TransferRow>
  windowHref: (number: string) => string
  productHref: (sku: string) => string
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  actions: ReactNode
  onNext: (row: TransferRow) => void
  heldReason: string | null
  receiveHeld: string | null
  busy: string | null
}

export function TransfersPhone({ rows, tree, windowHref, productHref, count, search, tools, state, selected, onSelect, actions, onNext, heldReason, receiveHeld, busy }: TransfersPhoneProps) {
  const fields = useMemo(() => ({
    status: { role: 'aside' as const, draw: (r: TransferRow) => <Tag tone={r.statusTone}>{r.statusLabel}</Tag> },
    route: {
      role: 'subtitle' as const,
      draw: (r: TransferRow) => (r.line ? <span className="nds-cell-sub">{r.line.product?.sku}</span> : <span className="nds-cell-sub">{r.reference ? `${r.reference} · ` : ''}<b>{r.from} → {r.to}</b></span>),
    },
    units: {
      role: 'subtitle' as const,
      draw: (r: TransferRow) => (
        <span className={s.cardUnits}>
          <UnitsBarView bar={r.bar} />
          <span>{r.unitsWords}{r.slow && !r.line ? <span className={s.slow}> · {r.daysOnRoad} d on the road</span> : null}</span>
        </span>
      ),
    },
    next: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: (r: TransferRow) => (r.next ? (
        <span className={s.cardAction}>
          <Button
            touch
            variant={r.next === 'ship' ? 'secondary' : 'primary'}
            heldReason={busy === r.id ? 'Sending…' : heldReason ?? (r.next === 'receive' ? receiveHeld : null)}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onNext(r) }}
          >
            {r.next === 'receive' && <PackageOpen size={16} aria-hidden />} {NEXT_WORDS[r.next]}
          </Button>
        </span>
      ) : null),
    },
  }), [onNext, heldReason, receiveHeld, busy])
  // The search gets the whole row at 390 px; Filters and Select sit on the list's own bar below it.
  return (
    <div className={s.phoneStack}>
    {search}
    <GridCardList<TransferRow>
      touch
      className={s.phoneList}
      label="Transfers"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      tree={tree}
      photo={(r) => (r.line ? { src: r.line.product?.thumbnailUrl ?? null } : null)}
      isRowSelectable={(r) => (r.line ? 'Tick the transfer' : null)}
      hrefOf={(r) => (r.line ? (r.line.product ? productHref(r.line.product.sku) : null) : windowHref(r.number))}
      linkAs={Link}
      count={count}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
    />
    </div>
  )
}
