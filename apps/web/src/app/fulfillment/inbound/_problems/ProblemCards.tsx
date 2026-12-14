'use client'

/**
 * ISR v2 IN-13 — Inbound › Problems on a phone (board I34ProblemsPhone): the DS card list instead of the grid, 44 px
 * targets. One card per problem:
 *
 *   Quality                         [● New]
 *   Left sleeve seam open
 *   Expected good → 1 failed
 *   [photo] GALE Touring Jacket / GALE-JKT-BLK-L · Black · L
 *   Expected from PO-2026-0412 · Dongguan Riders Gear     (a link that opens the shipment's Problems tab)
 *   At stake   €42.50 ($46.15)
 *   Reported   9 Dec 10:05 · Luca B.
 *   [ Acknowledge ] / [ Resolve… ] / [ Reopen… ]
 */
import { useMemo, type ReactNode } from 'react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { ProductCell, type ProblemVerbs } from './problemsColumns'
import { rowMove, type ProblemRow } from './problemsModel'
import s from './problems.module.css'

const CARD_COLUMNS: ColDef<ProblemRow>[] = [
  { colId: 'reason', headerName: 'Reason', valueGetter: (p) => (p.data ? `${p.data.reason} · ${p.data.shipmentName}` : '') },
  { colId: 'status', headerName: 'Status' },
  { colId: 'happened', headerName: 'What happened' },
  { colId: 'product', headerName: 'Product' },
  { colId: 'shipment', headerName: 'Shipment' },
  { colId: 'stake', headerName: 'At stake' },
  { colId: 'reported', headerName: 'Reported' },
  { colId: 'note', headerName: 'Note' },
  { colId: 'action', headerName: 'Action' },
]
const CARD_WORDS = { selectAll: 'Select all shown', selected: (n: number) => `${n} ticked` }

export interface ProblemCardsProps {
  rows: readonly ProblemRow[] | null
  verbs: ProblemVerbs
  count: ReactNode
  meta?: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  actions: ReactNode
}

export function ProblemCards({ rows, verbs, count, meta, search, tools, state, selected, onSelect, actions }: ProblemCardsProps) {
  const fields = useMemo(() => ({
    reason: { role: 'title' as const, draw: (r: ProblemRow) => <b>{r.reason}</b> },
    status: { role: 'aside' as const, draw: (r: ProblemRow) => <Pill tone={r.pill.tone} dot size="sm">{r.pill.word}</Pill> },
    happened: {
      role: 'subtitle' as const,
      draw: (r: ProblemRow) => <span className={s.cardText}><span>{r.happened}</span>{r.change && <span className="nds-cell-sub">{r.change}</span>}</span>,
    },
    product: { role: 'subtitle' as const, draw: (r: ProblemRow) => <ProductCell {...({ data: r } as Parameters<typeof ProductCell>[0])} /> },
    shipment: {
      role: 'subtitle' as const,
      draw: (r: ProblemRow) => (
        <span className={s.cardText}>
          <span><Link href={verbs.shipmentHref(r.item.shipment.id)} className={s.cardLink} scroll={false}>{r.shipmentName}</Link>{r.supplier ? ` · ${r.supplier}` : ''}</span>
        </span>
      ),
    },
    stake: {
      role: 'field' as const,
      draw: (r: ProblemRow) => (r.money ? <span><b>{r.money.main}</b>{r.money.original && <span className="nds-cell-sub"> {r.money.original}</span>}</span> : <span className="nds-cell-muted">No amount yet</span>),
    },
    reported: { role: 'field' as const, draw: (r: ProblemRow) => <span>{r.reported}</span> },
    note: { role: 'field' as const, draw: (r: ProblemRow) => (r.note ? <span>{r.note}</span> : null) },
    action: {
      role: 'footer' as const,
      draw: (r: ProblemRow) => {
        const m = rowMove(r.status)
        if (!m) return null
        return <span className={s.cardActions}><Button touch heldReason={verbs.held} onClick={() => verbs.act(r, m.to, m.asks)}>{m.label}</Button></span>
      },
    },
  }), [verbs])
  return (
    <GridCardList<ProblemRow>
      touch
      className={s.cards}
      label="Problems"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      count={count}
      meta={meta}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
      linkAs={Link}
      labels={CARD_WORDS}
    />
  )
}
