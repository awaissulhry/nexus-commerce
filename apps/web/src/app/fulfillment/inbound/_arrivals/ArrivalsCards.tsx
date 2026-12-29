'use client'

/**
 * ISR v2 IN-3 — Inbound › Arrivals on a phone (≤ 760 px, boards I40ArrivalsPhone, I40bArrivalsPhoneSelect): the DS card
 * list instead of the grid, 44 px targets. One card per shipment:
 *
 *   ⚠ 5 d late ▬▬            [● Expected]        (the ETA, as the grid's DueCell; Trash: "Trashed 10 Dec")
 *   PO-2026-0418  [Supplier]                      (the shipment, a link that opens it)
 *   Pakistan Leatherworks · IT-MAIN
 *   [photo] XAVIA Summer Gloves +2 more / 3 lines · 60 units · SKU
 *   ▬▬▬▬▬▬▬▬ 0 of 60                              (the Received meter)
 *   Tracking   GLS 6280 1923 44 ↗                 (only when there is one)
 *   Flags      ⚠ 1 · 6 in QC · 📄 3 / No flags
 *   ▸ 3 lines                                     (folds the product lines open, each a card under this one)
 *   [ Receive ] / [ Open ] / [ Decide QC ]        (Trash: Restore · Delete permanently…)
 *
 * The bar holds the search, Filters and Select (as Outbound's Shipments); under it the count, the live note and the
 * sort. Select → a box on each card and, while some are ticked, the bulk bar pinned at the bottom of the screen.
 */
import { useMemo, type ReactNode } from 'react'
import { AlertTriangle, FileText, ShieldCheck } from 'lucide-react'
import { GridCardList, type GridCardListTree } from '@/design-system/grid/card-list'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { ArrivalsSort } from '../_lib/inboundParams'
import { ItemsCell, LineQc, LineReceived, ReceivedCell, TrashActions, lineVariant, type ArrivalVerbs } from './arrivalsColumns'
import { UrgentTag } from '../_lib/UrgentTag'
import { ARRIVALS_CARD_SORTS, arrivalsSortOf, cardSortOf, trashedWords } from './arrivalsExtras'
import {
  closedShort, etaView, flagsView, isLineRow, lineView, rowAction, shipmentSub, shipmentTitle, statusWords, trackingView, typeTag,
  type ArrivalLineRow, type ArrivalRow, type ArrivalSheetRow,
} from './arrivalsModel'
import s from './arrivals.module.css'

const CARD_COLUMNS: ColDef<ArrivalSheetRow>[] = [
  // The title line is the ETA; its text (the box's name, "Select PO-2026-0418") is the shipment's.
  { colId: 'eta', headerName: 'ETA', valueGetter: (p) => (p.data ? (isLineRow(p.data) ? lineView(p.data).title : shipmentTitle(p.data)) : '') },
  { colId: 'status', headerName: 'Status' },
  { colId: 'shipment', headerName: 'Shipment' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'received', headerName: 'Received' },
  { colId: 'tracking', headerName: 'Tracking' },
  { colId: 'flags', headerName: 'Flags' },
  { colId: 'action', headerName: 'Action' },
]

const CARD_WORDS = { selectAll: 'Select all shown', selected: (n: number) => `${n} ticked` }
const SORT_CHOICES = ARRIVALS_CARD_SORTS.map(({ sort, label }) => ({ sort, label }))

/** A card's field: the shipment's, or (on a line's card) the line's; nothing when the line has none. */
const by = (doc: (r: ArrivalRow) => ReactNode, line?: (r: ArrivalLineRow) => ReactNode) =>
  (r: ArrivalSheetRow): ReactNode => (isLineRow(r) ? line?.(r) ?? null : doc(r))
/** A line's card has its product's photo; a shipment's card has none of its own (its first product stands in it). */
const photoOf = (r: ArrivalSheetRow) => (isLineRow(r) ? { src: lineView(r).photo } : null)
const lineHeld = (r: ArrivalSheetRow) => (isLineRow(r) ? 'Tick the shipment: its lines go with it' : null)

/** A grid cell drawn on a card (the cell reads `data` only). */
const asCell = (row: ArrivalRow) => ({ data: row }) as ICellRendererParams<ArrivalRow>

function EtaLine({ row, trash }: { row: ArrivalRow; trash: boolean }) {
  if (trash) return <span>{trashedWords(row)}</span>
  const e = etaView(row)
  if (e.kind === 'late') {
    return (
      <span className={s.late}>
        <AlertTriangle size={13} aria-hidden /> {e.words}
        <span className={s.lateBar} aria-hidden><span style={{ inlineSize: `${Math.round(e.fill * 100)}%` }} /></span>
      </span>
    )
  }
  if (e.kind === 'today') {
    return (
      <span className={s.today}>
        {e.words}
        <span className={s.todayBar} aria-hidden><span /></span>
      </span>
    )
  }
  return <span className={e.muted ? 'nds-cell-muted' : undefined}>{e.words}</span>
}

function CardFlags({ row, qcHref }: { row: ArrivalRow; qcHref: string }) {
  const f = flagsView(row)
  if (f.none) return <span className="nds-cell-muted">No flags</span>
  return (
    <span className={s.flags}>
      {f.problems > 0 && (
        <span className={s.flagTag} data-tone="warning" title={`${f.problems} open ${f.problems === 1 ? 'problem' : 'problems'}`}>
          <AlertTriangle size={11} aria-hidden /> {f.problems}
        </span>
      )}
      {f.qcUnits > 0 && (
        <Link href={qcHref} className={s.qcLink} title="Open Quality check"><ShieldCheck size={11} aria-hidden /> {f.qcUnits} in QC</Link>
      )}
      {f.files > 0 && (
        <span className={s.flagTag} title={`${f.files} ${f.files === 1 ? 'file' : 'files'}`}><FileText size={11} aria-hidden /> {f.files}</span>
      )}
    </span>
  )
}

function CardAction({ row, verbs }: { row: ArrivalRow; verbs: ArrivalVerbs }) {
  if (verbs.trash) return <span className={s.cardActions}><TrashActions row={row} verbs={verbs} touch /></span>
  const a = rowAction(row, false, verbs.mayReceive)
  if (!a) return null
  if (a.kind === 'decide-qc') {
    return <span className={s.cardActions}><Button touch asChild><Link href={verbs.qcHref}>{a.label}</Link></Button></span>
  }
  return <span className={s.cardActions}><Button touch variant={a.kind === 'receive' ? 'primary' : 'secondary'} onClick={() => verbs.open(row.id)}>{a.label}</Button></span>
}

export interface ArrivalsCardsProps {
  /** The cards shown; null while the first answer is read. */
  rows: readonly ArrivalSheetRow[] | null
  /** The open shipments' lines, each a card under its shipment. */
  tree: GridCardListTree<ArrivalSheetRow>
  verbs: ArrivalVerbs
  count: ReactNode
  /** Beside the count: the live note. */
  meta?: ReactNode
  search: ReactNode
  tools: ReactNode
  /** Drawn in place of the cards: a failed read, nothing yet, nothing matching. */
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  /** The bulk bar's buttons while cards are ticked. */
  actions: ReactNode
  more: { label: string; onMore: () => void } | null
  sort: ArrivalsSort
  onSort: (sort: ArrivalsSort) => void
}

export function ArrivalsCards({ rows, tree, verbs, count, meta, search, tools, state, selected, onSelect, actions, more, sort, onSort }: ArrivalsCardsProps) {
  const fields = useMemo(() => ({
    eta: { role: 'title' as const, draw: by((r) => <EtaLine row={r} trash={verbs.trash} />, (r) => lineView(r).title) },
    status: {
      role: 'aside' as const,
      draw: by((r) => {
        const w = statusWords(r.status)
        const short = closedShort(r)
        return <span className={s.nameLine}><Pill tone={w.tone} dot size="sm">{w.label}</Pill>{short > 0 && <Tag tone="warning">Short −{short}</Tag>}</span>
      }, (r) => <LineQc row={r} />),
    },
    shipment: {
      role: 'subtitle' as const,
      draw: by((r) => {
        const tag = typeTag(r.type)
        return (
          <span className={s.cardShipment}>
            <span className={s.cardName}>
              <Link href={verbs.shipmentHref(r.id)} className={s.cardLink} scroll={false}>{shipmentTitle(r)}</Link>
              <Tag tone={tag.tone}>{tag.label}</Tag>
              <UrgentTag urgent={r.urgentSkus} />
            </span>
            <span className="nds-cell-sub">{shipmentSub(r)}</span>
          </span>
        )
      }, (r) => <span className="nds-cell-sub"><span className={s.sku}>{r.line.sku}</span>{lineVariant(r)}</span>),
    },
    items: { role: 'subtitle' as const, draw: by((r) => <ItemsCell {...asCell(r)} />) },
    received: { role: 'subtitle' as const, draw: by((r) => <ReceivedCell {...asCell(r)} />, (r) => <LineReceived row={r} />) },
    tracking: {
      role: 'field' as const,
      draw: by((r) => {
        const t = trackingView(r)
        if (!t.number && !t.carrier) return null
        return (
          <span className={s.cardTrack}>
            <span>{t.carrier ?? 'Carrier not set'}</span>
            {t.number && (t.href
              ? <a href={t.href} target="_blank" rel="noopener noreferrer" className={s.track}>{t.number} ↗</a>
              : <span className={s.sku}>{t.number}</span>)}
          </span>
        )
      }),
    },
    flags: { role: 'field' as const, draw: by((r) => <CardFlags row={r} qcHref={verbs.qcHref} />) },
    action: { role: 'footer' as const, draw: by((r) => <CardAction row={r} verbs={verbs} />) },
  }), [verbs])
  return (
    <GridCardList<ArrivalSheetRow>
      touch
      className={s.cards}
      label="Arrivals"
      rows={rows}
      rowId={(r) => r.id}
      photo={photoOf}
      tree={tree}
      isRowSelectable={lineHeld}
      columns={CARD_COLUMNS}
      fields={fields}
      count={count}
      meta={meta}
      search={search}
      tools={tools}
      sort={cardSortOf(sort)}
      onSortChange={(next) => onSort(arrivalsSortOf(next))}
      sortChoices={SORT_CHOICES}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
      more={more}
      linkAs={Link}
      labels={CARD_WORDS}
    />
  )
}
