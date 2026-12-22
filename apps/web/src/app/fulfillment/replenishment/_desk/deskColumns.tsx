'use client'

/**
 * Replenishment › Supply desk — the grid's columns (board X19): the sizes of one product stand under it; the product's own
 * row shows its worst size (look/TABLE-RULES.md). Product · Level (+ where) · Own cover · Amazon cover ·
 * pipeline dots (PO · Inbound · Own · Send · Amazon) · Next step (late in red) · Acts in · open.
 *
 * "Acts in" is ONE link named after the page that acts, opening that page at this SKU (`status.next.href`, the
 * server's); a send to Amazon is one press here ("Send 25 units" makes the draft and opens it: easy send). A row whose step is already under way and has no page says "Waits". No column sorts
 * on the client: the server sorts (the Sort chip). The supply parts are lane F's (`@/design-system/viz/supply`).
 */
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { SupplyListRow, SupplyStatus } from '@nexus/shared/supply-status'
import { rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { SUPPLY_LABELS, SupplyDots, SupplyLevelPill, supplyDots } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { SendNeedButton } from '../../outbound/fba/send/SendNeedButton'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { sizesWords, type FamilyRow } from '../_lib/families'
import { actsInWords, amazonCoverWords, nextSubWords, ownCoverWords, sendPress, shownSize, worstWords } from './deskModel'
import s from './desk.module.css'

export interface DeskVerbs {
  /** The address that opens the `?sku=` window over the desk. */
  windowHref: (sku: string) => string
  /** Why this person may not send to Amazon, else null; and the words when a press opened no send. */
  sendHeld: string | null
  onSendFailed: (words: string) => void
  /** Which products are open (the shared child rows). */
  tree: ChildRowsControl<DeskRow>
}

/** A product with its sizes at risk, or one SKU. */
export type DeskRow = FamilyRow<SupplyListRow>

type Cell = ICellRendererParams<DeskRow> & { verbs: RefObject<DeskVerbs> }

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
  if (data.kind === 'family') {
    const { head, members } = data
    return (
      <RowIdentity
        tree={v.tree}
        row={data}
        image={head.thumbnailUrl}
        fallbackImage={members[0]?.thumbnailUrl}
        title={<span className={s.familyName} title={head.name ?? undefined}>{head.name ?? head.sku ?? 'Product family'}</span>}
        sku={head.sku}
        sub={<span>{sizesWords(members.length)}</span>}
      />
    )
  }
  const r = data.row
  return (
    <RowIdentity
      tree={v.tree}
      row={data}
      image={r.thumbnailUrl}
      fallbackImage={data.parentPhoto}
      title={<Link href={v.windowHref(r.sku)} scroll={false} className="nds-cell-title-link" title={`Open ${r.name ?? r.sku}`} onClick={own}>{r.name ?? r.sku}</Link>}
      sku={r.sku}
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

function LevelCell({ data }: ICellRendererParams<DeskRow>) {
  if (!data) return null
  const level = <LevelWhere status={shownSize(data)} />
  return data.kind === 'family' ? <div className={s.cellStack}>{level}<span className={s.cellSub}>{worstWords(data)}</span></div> : level
}

function OwnCoverCell({ data: shown }: ICellRendererParams<DeskRow>) {
  if (!shown) return null
  const data = shownSize(shown)
  return <Stack num main={<span className={data.where.own.level === 'OUT' ? s.bad : s.strong}>{ownCoverWords(data)}</span>} />
}

function AmazonCoverCell({ data: shown }: ICellRendererParams<DeskRow>) {
  if (!shown) return null
  const data = shownSize(shown)
  const fba = data.where.fba
  return <Stack num main={<span className={fba && (fba.level === 'OUT' || fba.level === 'CRITICAL') ? s.bad : s.strong}>{amazonCoverWords(data)}</span>} sub={fba ? undefined : data.where.fbaNotRead ? <span title={data.where.fbaNotRead}>{SUPPLY_LABELS.dots.unknown}</span> : SUPPLY_LABELS.notSoldOnFba} />
}

function PipelineCell({ data }: ICellRendererParams<DeskRow>) {
  return data ? <SupplyDots dots={supplyDots(shownSize(data))} /> : null
}

export function NextWords({ status }: { status: SupplyStatus }) {
  return <span className={status.next.late ? s.late : s.strong}>{status.next.words}</span>
}

function NextCell({ data: shown }: ICellRendererParams<DeskRow>) {
  if (!shown) return null
  const data = shownSize(shown)
  return <Stack main={<NextWords status={data} />} sub={nextSubWords(data)} />
}

function ActsInCell({ data: shown, verbs }: Cell) {
  if (!shown || shown.kind === 'family') return null // each size says its own page
  const data = shown.row
  const send = sendPress(data)
  if (send && verbs.current) return <SendNeedButton {...send} heldReason={verbs.current.sendHeld} onFailed={verbs.current.onSendFailed} />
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

export function deskColumns(verbs: RefObject<DeskVerbs>): ColDef<DeskRow>[] {
  const p = { verbs }
  return [
    { colId: 'product', headerName: 'Product', minWidth: 270, flex: 1.6, pinned: 'left', lockPinned: true, cellRenderer: ProductCell, cellRendererParams: p, sortable: false, suppressKeyboardEvent: rendererOwnsKeyboard },
    { colId: 'level', headerName: 'Level', width: 165, cellRenderer: LevelCell, sortable: false },
    { colId: 'ownCover', headerName: 'Own cover', width: 120, cellRenderer: OwnCoverCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'amazonCover', headerName: 'Amazon cover', width: 130, cellRenderer: AmazonCoverCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'pipeline', headerName: 'PO · Inbound · Own · Send · Amazon', width: 264, cellRenderer: PipelineCell, sortable: false },
    { colId: 'next', headerName: 'Next step', minWidth: 260, flex: 2, cellRenderer: NextCell, sortable: false },
    { colId: 'actsIn', headerName: 'Acts in · open', width: 165, pinned: 'right', lockPinned: true, cellRenderer: ActsInCell, cellRendererParams: p, sortable: false, suppressKeyboardEvent: rendererOwnsKeyboard },
  ]
}
