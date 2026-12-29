'use client'

/**
 * Quality check on a phone (board I29OnHoldPhone; one structure for all tables, look/TABLE-RULES.md rule 10): the DS card
 * list, as Arrivals and Problems. A card starts with the product: photo · name · SKU, then the shipment, what waits, its
 * money, photos and note; at the foot the same verbs as the grid (Pass n · ⋯ Scrap). Select ticks lines for the same bulk
 * verbs. Decided: the same cards, read only.
 */
import { useMemo, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Menu } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { withLock } from '../../../_shared/hidden/Hidden'
import { qcRowItems, type QcVerbs } from './qcColumns'
import {
  atStakeOf, claimedWords, decidedProblem, decidedTitle, decidedWarehouse, euro, fromWords, heldDays, splitWords, stockWords, unitsIn, whenWords,
  type DecidedItem, type QcRow,
} from './qcModel'
import s from './qc.module.css'

const CARD_WORDS = { selectAll: 'Select all shown', selected: (n: number) => `${n} ticked` }

const WAITING: ColDef<QcRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' },
  { colId: 'age', headerName: 'Held for' },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'shipment', headerName: 'Shipment' },
  { colId: 'split', headerName: 'Units' },
  { colId: 'stake', headerName: 'At stake' },
  { colId: 'note', headerName: 'Photos · note' },
  { colId: 'action', headerName: '' },
]
const waitingPhoto = (r: QcRow) => ({ src: r.image })

export function QcCards({ rows, verbs, count, tools, state, selected, onSelect, actions }: {
  rows: readonly QcRow[] | null
  verbs: QcVerbs
  count: ReactNode
  tools?: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  actions: ReactNode
}) {
  const fields = useMemo(() => ({
    age: {
      role: 'aside' as const,
      draw: (r: QcRow) => {
        const d = heldDays(r, verbs.now)
        return d == null ? <span className={s.muted}>Not known</span> : <Tag tone={d > 7 ? 'danger' : d >= 3 ? 'warning' : 'neutral'}>{d} d held</Tag>
      },
    },
    sku: { role: 'subtitle' as const, draw: (r: QcRow) => <span className="nds-cell-sub"><span className="nds-cell-sku">{r.sku}</span>{r.variant ? ` · ${r.variant}` : ''}</span> },
    shipment: {
      role: 'subtitle' as const,
      draw: (r: QcRow) => <span><Link href={verbs.rowHref(r)} scroll={false} data-qc-line={r.id} className={s.cardLink}>{r.shipmentTitle}</Link>{r.supplier ? ` · ${r.supplier}` : ''}</span>,
    },
    split: { role: 'field' as const, draw: (r: QcRow) => <span>{r.good} good · {splitWords(r, verbs.bucket).split(' of ')[0]}{claimedWords(r, verbs.bucket) ? ` · ${claimedWords(r, verbs.bucket)}` : ''}</span> },
    stake: { role: 'field' as const, draw: (r: QcRow) => <b>{withLock(euro(atStakeOf(r, verbs.bucket)))}</b> },
    note: {
      role: 'field' as const,
      draw: (r: QcRow) => (
        <span>
          {r.photos.length > 0 ? <Button size="sm" variant="link" inline touch={false} className={s.photoLink} onClick={() => verbs.photos(r)}>{r.photos.length} {r.photos.length === 1 ? 'photo' : 'photos'}</Button> : 'No photos'}
          {r.note ? ` · ${r.note}` : ''}
        </span>
      ),
    },
    action: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: (r: QcRow) => (
        <span className={s.cardActions}>
          {verbs.bucket === 'HELD'
            ? <Button touch variant="primary" onClick={() => verbs.pass(r)} heldReason={verbs.held}>Pass {unitsIn(r, 'HELD')}</Button>
            : <Button touch variant="danger-outline" onClick={() => verbs.scrap(r)} heldReason={verbs.held}>Scrap {unitsIn(r, 'FAILED')}…</Button>}
          <Menu label={<MoreHorizontal size={18} aria-hidden />} items={qcRowItems(r, verbs)} align="right" triggerProps={{ className: `nds-btn icon ${s.cardMore}`, 'aria-label': `More for ${r.sku}` }} />
        </span>
      ),
    },
  }), [verbs])
  return (
    <GridCardList<QcRow>
      touch
      className={s.cardList}
      label="Quality check"
      rows={rows}
      rowId={(r) => r.id}
      photo={waitingPhoto}
      columns={WAITING}
      fields={fields}
      hrefOf={(r) => verbs.rowHref(r)}
      count={count}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
      linkAs={Link}
      labels={CARD_WORDS}
    />
  )
}

const DECIDED: ColDef<DecidedItem>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.line.product?.title ?? p.data?.line.sku ?? '' },
  { colId: 'decision', headerName: 'Decision' },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'shipment', headerName: 'Shipment' },
  { colId: 'units', headerName: 'Units' },
  { colId: 'reason', headerName: 'Reason' },
  { colId: 'who', headerName: 'Who · when' },
  { colId: 'stock', headerName: 'Stock' },
  { colId: 'problem', headerName: 'Problem' },
]
const decidedPhoto = (r: DecidedItem) => ({ src: r.line.product?.thumbnailUrl ?? null })

export function DecidedCards({ rows, verbs, count, tools, state }: { rows: readonly DecidedItem[] | null; verbs: QcVerbs; count: ReactNode; tools: ReactNode; state: ReactNode }) {
  const fields = useMemo(() => {
    const at = (r: DecidedItem) => verbs.details.get(r.shipment.id)
    return {
      decision: { role: 'aside' as const, draw: (r: DecidedItem) => (r.action === 'passed' ? <Pill tone="info" dot size="sm">Passed</Pill> : <Pill tone="danger" dot size="sm">Scrapped</Pill>) },
      sku: { role: 'subtitle' as const, draw: (r: DecidedItem) => <span className="nds-cell-sub"><span className="nds-cell-sku">{r.line.sku}</span>{r.line.product?.variant ? ` · ${r.line.product.variant}` : ''}</span> },
      shipment: { role: 'subtitle' as const, draw: (r: DecidedItem) => <Link href={verbs.windowHref(r.shipment.id)} scroll={false} className={s.cardLink}>{decidedTitle(r, at(r))}</Link> },
      units: { role: 'field' as const, draw: (r: DecidedItem) => <span><b>{r.quantity}</b> · from {fromWords(r)}</span> },
      reason: { role: 'field' as const, draw: (r: DecidedItem) => r.reason ?? null },
      who: { role: 'field' as const, draw: (r: DecidedItem) => `${r.decidedBy?.name ?? '—'} · ${whenWords(r.decidedAt, verbs.now)}` },
      stock: { role: 'field' as const, draw: (r: DecidedItem) => stockWords(r, decidedWarehouse(r, at(r))) },
      problem: { role: 'field' as const, draw: (r: DecidedItem) => decidedProblem(r, at(r)) ?? null },
    }
  }, [verbs])
  return (
    <GridCardList<DecidedItem>
      touch
      className={s.cardList}
      label="Decided"
      rows={rows}
      rowId={(r) => r.id}
      photo={decidedPhoto}
      columns={DECIDED}
      fields={fields}
      count={count}
      tools={tools}
      state={state}
      linkAs={Link}
    />
  )
}
