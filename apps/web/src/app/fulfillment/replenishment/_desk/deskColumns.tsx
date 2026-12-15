'use client'

/**
 * Replenishment › Supply desk — the grid's columns (board X19): Product · Level (+ where) · Own cover · Amazon cover ·
 * pipeline dots (PO · Inbound · Own · Send · Amazon) · Next step (late in red) · Acts in · open.
 *
 * Nothing is decided here: "Acts in" is ONE link named after the page that acts, opening that page at this SKU
 * (`status.next.href`, the server's). A row whose step is already under way and has no page says "Waits". No column sorts
 * on the client: the server sorts (the Sort chip). The supply parts are lane F's (`@/design-system/viz/supply`).
 */
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { IdentityCell, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { SUPPLY_LABELS, SupplyDots, SupplyLevelPill, supplyDots } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { actsInWords, amazonCoverWords, nextSubWords, ownCoverWords } from './deskModel'
import s from './desk.module.css'

export interface DeskVerbs {
  /** The address that opens the `?sku=` window over the desk. */
  windowHref: (sku: string) => string
}

type Cell = ICellRendererParams<SupplyStatus> & { verbs: RefObject<DeskVerbs> }

/** A control in a cell acts alone: the click never reaches the row. */
const own = (e: MouseEvent) => e.stopPropagation()

function Stack({ main, sub, num }: { main: ReactNode; sub?: ReactNode; num?: boolean }) {
  return (
    <div className={`${s.cellStack}${num ? ` ${s.num}` : ''}`}>
      <span className={s.cellMain}>{main}</span>
      {sub != null && <span className={s.cellSub}>{sub}</span>}
    </div>
  )
}

function ProductCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  return (
    <IdentityCell
      noImage
      title={<Link href={v.windowHref(data.sku)} scroll={false} className="nds-cell-title-link" title="Open the SKU window" onClick={own}>{data.name ?? data.sku}</Link>}
      sub={<span className={s.mono}>{data.sku}</span>}
    />
  )
}

function LevelWhere({ status }: { status: SupplyStatus }) {
  return (
    <span className={s.levelWhere}>
      <SupplyLevelPill level={status.level} title={status.rule} />
      <Tag tone="neutral" title={SUPPLY_LABELS.whereTitle[status.where.which]}>{SUPPLY_LABELS.where[status.where.which]}</Tag>
    </span>
  )
}

function LevelCell({ data }: ICellRendererParams<SupplyStatus>) {
  return data ? <LevelWhere status={data} /> : null
}

function OwnCoverCell({ data }: ICellRendererParams<SupplyStatus>) {
  if (!data) return null
  return <Stack num main={<span className={data.where.own.level === 'OUT' ? s.bad : s.strong}>{ownCoverWords(data)}</span>} />
}

function AmazonCoverCell({ data }: ICellRendererParams<SupplyStatus>) {
  if (!data) return null
  const fba = data.where.fba
  return <Stack num main={<span className={fba && (fba.level === 'OUT' || fba.level === 'CRITICAL') ? s.bad : s.strong}>{amazonCoverWords(data)}</span>} sub={fba ? undefined : SUPPLY_LABELS.notSoldOnFba} />
}

function PipelineCell({ data }: ICellRendererParams<SupplyStatus>) {
  return data ? <SupplyDots dots={supplyDots(data)} /> : null
}

export function NextWords({ status }: { status: SupplyStatus }) {
  return <span className={status.next.late ? s.late : s.strong}>{status.next.words}</span>
}

function NextCell({ data }: ICellRendererParams<SupplyStatus>) {
  if (!data) return null
  return <Stack main={<NextWords status={data} />} sub={nextSubWords(data)} />
}

function ActsInCell({ data }: ICellRendererParams<SupplyStatus>) {
  if (!data) return null
  const page = actsInWords(data)
  if (page && data.next.href) {
    return (
      <Button size="sm" asChild>
        <Link href={data.next.href} title={`Opens ${page} at ${data.sku}`} onClick={own}><ArrowUpRight size={13} aria-hidden /> {page}</Link>
      </Button>
    )
  }
  return <span className={s.muted}>{data.next.waits ? 'Waits' : '—'}</span>
}

/** The Columns dialog's list (Product stays). */
export const COLUMN_SPECS = [
  { key: 'product', label: 'Product', locked: true },
  { key: 'level', label: 'Level' },
  { key: 'ownCover', label: 'Own cover' },
  { key: 'amazonCover', label: 'Amazon cover' },
  { key: 'pipeline', label: 'PO · Inbound · Own · Send · Amazon' },
  { key: 'next', label: 'Next step' },
  { key: 'actsIn', label: 'Acts in · open' },
] as const

export const DEFAULT_VISIBLE: string[] = COLUMN_SPECS.map((c) => c.key)

export function deskColumns(verbs: RefObject<DeskVerbs>): ColDef<SupplyStatus>[] {
  const p = { verbs }
  return [
    { colId: 'product', headerName: 'Product', minWidth: 220, flex: 1.6, pinned: 'left', lockPinned: true, cellRenderer: ProductCell, cellRendererParams: p, sortable: false, suppressKeyboardEvent: rendererOwnsKeyboard },
    { colId: 'level', headerName: 'Level', width: 150, cellRenderer: LevelCell, sortable: false },
    { colId: 'ownCover', headerName: 'Own cover', width: 120, cellRenderer: OwnCoverCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'amazonCover', headerName: 'Amazon cover', width: 130, cellRenderer: AmazonCoverCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'pipeline', headerName: 'PO · Inbound · Own · Send · Amazon', width: 264, cellRenderer: PipelineCell, sortable: false },
    { colId: 'next', headerName: 'Next step', minWidth: 260, flex: 2, cellRenderer: NextCell, sortable: false },
    { colId: 'actsIn', headerName: 'Acts in · open', width: 180, cellRenderer: ActsInCell, sortable: false, suppressKeyboardEvent: rendererOwnsKeyboard },
  ]
}
