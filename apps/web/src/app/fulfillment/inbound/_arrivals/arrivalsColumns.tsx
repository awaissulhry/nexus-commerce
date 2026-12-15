'use client'

/**
 * ISR v2 IN-2 — Inbound › Arrivals, the grid's columns (boards I01–I05, I07): Shipment · Status · Items · Received ·
 * ETA (When on Done) · Carrier · tracking · Flags · updated · Action. Built once per stage; the cells read the page's verbs
 * through a ref (never `cellRendererParams`: AG deep-copies it — the Outbound Ship queue's lesson). The server sorts.
 *
 *   Shipment           the name (a link that opens the shipment, as the row does) + the type tag, over PO · supplier ·
 *                      warehouse (+ the X07 urgent tag on that second line)
 *   Status             the board's status Pill; "not started" under Arrived; "Closed short −N" (I04)
 *   Items              photo · first product "+n more" · SKU · "3 lines · 60 units"
 *   Received           StageBar meter passed / held / failed / scrapped of expected, "56 of 60 · 6 in QC"
 *   ETA                late: DueCell-like bar (fills over 7 d) + "5 d late"; today; "In 2 d"; arrived / done words
 *   Carrier · tracking carrier name over the tracking link (9 templates; the shipment's own link wins, tagged Own link)
 *   Flags · updated    ⚠ open problems · units in QC (link to Quality check) · files; "No flags"; when it last changed
 *   Action             Receive · Open · Decide QC
 */
import { memo, type MouseEvent, type ReactElement, type RefObject } from 'react'
import { AlertTriangle, ArchiveRestore, ExternalLink, FileText, ShieldCheck } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import {
  closedShort, etaView, flagsView, itemsView, receivedSegments, receivedView, rowAction, shipmentSub, shipmentTitle, statusSub,
  statusWords, trackingView, typeTag, type ArrivalRow,
} from './arrivalsModel'
import { purgeBlock, trashedWords } from './arrivalsExtras'
import { UrgentTag } from '../_lib/UrgentTag'
import s from './arrivals.module.css'

export interface ArrivalVerbs {
  /** The address that opens this shipment over the list (`?shipment=`). */
  shipmentHref: (id: string) => string
  /** Receive / Open: opens the shipment (the receive desk is IN-7). */
  open: (id: string) => void
  /** Where "n in QC" and Decide QC go (the Quality check page). */
  qcHref: string
  /** The list shows the trash: Restore and Delete permanently instead of the row's action (I06). */
  trash: boolean
  /** Trash: put this one back (bulk-restore). */
  restore: (row: ArrivalRow) => void
  /** Trash: ask to delete this one for good (typed DELETE, bulk-hard-delete). */
  purge: (row: ArrivalRow) => void
  /** The writes are held now (no right, a write running): the reason. */
  held?: string | null
}

type Cell = ICellRendererParams<ArrivalRow> & { verbs: RefObject<ArrivalVerbs> }

/** A link or button in a cell acts alone: the click never reaches the row (which would open the shipment again). */
const ownClick = (e: MouseEvent) => e.stopPropagation()

function ShipmentCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const tag = typeTag(data.type)
  const sub = shipmentSub(data)
  return (
    <IdentityCell
      noImage
      title={(
        <span className={s.nameLine}>
          <Link href={v.shipmentHref(data.id)} className="nds-cell-title-link" title="Open the shipment" scroll={false} onClick={ownClick}>{shipmentTitle(data)}</Link>
          <Tag tone={tag.tone}>{tag.label}</Tag>
        </span>
      )}
      // X07: the urgent tag rides the second line (after the warehouse), so the reference keeps its room on the first.
      sub={(
        <span className={s.nameLine}>
          <span className={s.cut} title={sub}>{sub}</span>
          <UrgentTag urgent={data.urgentSkus} />
        </span>
      )}
    />
  )
}

export const StatusCell = memo(function StatusCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  const w = statusWords(data.status)
  const short = closedShort(data)
  const sub = statusSub(data)
  return (
    <IdentityCell
      noImage
      title={(
        <span className={s.nameLine}>
          <Pill tone={w.tone} dot size="sm">{w.label}</Pill>
          {short > 0 && <Tag tone="warning">Closed short −{short}</Tag>}
        </span>
      )}
      sub={sub ? <span className="nds-cell-muted">{sub}</span> : undefined}
    />
  )
})

export const ItemsCell = memo(function ItemsCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  const it = itemsView(data)
  return (
    <div title={it.all}>
      <IdentityCell
        image={it.photo}
        title={<span className={s.cut}>{it.title}{it.more > 0 && <span className="nds-cell-muted"> +{it.more} more</span>}</span>}
        sub={<span className={s.cut}>{it.sku && <span className={s.sku}>{it.sku}</span>} {it.words}</span>}
      />
    </div>
  )
})

export const ReceivedCell = memo(function ReceivedCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  const r = receivedView(data)
  return (
    <div className={s.meterCell} title={r.words}>
      <StageBar
        variant="meter"
        size="sm"
        label={`Received on ${shipmentTitle(data)}`}
        segments={receivedSegments(r)}
        max={Math.max(r.expected, r.received, 1)}
        words={<><b>{r.lead}</b> {r.rest}</>}
        wordsText={r.words}
      />
    </div>
  )
})

export const EtaCell = memo(function EtaCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  const e = etaView(data)
  if (e.kind === 'late') {
    return (
      <IdentityCell
        noImage
        title={(
          <span className={s.late}>
            <AlertTriangle size={13} aria-hidden /> {e.words}
            <span className={s.lateBar} aria-hidden><span style={{ inlineSize: `${Math.round(e.fill * 100)}%` }} /></span>
          </span>
        )}
        sub={<span className="nds-cell-muted">{e.sub}</span>}
      />
    )
  }
  if (e.kind === 'today') {
    return (
      <IdentityCell
        noImage
        title={(
          <span className={s.today}>
            {e.words}
            <span className={s.todayBar} aria-hidden><span /></span>
          </span>
        )}
        sub={<span className="nds-cell-muted">{e.sub}</span>}
      />
    )
  }
  return (
    <IdentityCell
      noImage
      title={<span className={e.muted ? 'nds-cell-muted' : undefined}>{e.words}</span>}
      sub={e.sub ? <span className={`nds-cell-muted ${s.cut}`} title={e.sub}>{e.sub}</span> : undefined}
    />
  )
})

export const TrackingCell = memo(function TrackingCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  const t = trackingView(data)
  if (!t.number && !t.carrier) return <IdentityCell noImage title={<span className="nds-cell-muted">No tracking yet</span>} />
  const head = (
    <span className={s.nameLine}>
      <span>{t.carrier ?? 'Carrier not set'}</span>
      {t.ownLink && t.number && <Tag tone="neutral">Own link</Tag>}
    </span>
  )
  const number = t.number ?? (t.href ? 'Tracking page' : null)
  return (
    <IdentityCell
      noImage
      title={head}
      sub={number ? (t.href ? (
        <a href={t.href} target="_blank" rel="noopener noreferrer" className={s.track} onClick={ownClick} title="Opens the carrier's tracking page">
          {number} <ExternalLink size={11} aria-hidden />
        </a>
      ) : <span className={s.sku}>{number}</span>) : <span className="nds-cell-muted">No tracking yet</span>}
    />
  )
})

function FlagsCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const f = flagsView(data)
  return (
    <IdentityCell
      noImage
      title={f.none ? <span className="nds-cell-muted">No flags</span> : (
        <span className={s.flags}>
          {f.problems > 0 && (
            <span className={s.flagTag} data-tone="warning" title={`${f.problems} open ${f.problems === 1 ? 'problem' : 'problems'}`}>
              <AlertTriangle size={11} aria-hidden /> {f.problems}
            </span>
          )}
          {f.qcUnits > 0 && (
            <Link href={v.qcHref} className={s.qcLink} onClick={ownClick} title="Open Quality check">
              <ShieldCheck size={11} aria-hidden /> {f.qcUnits} in QC
            </Link>
          )}
          {f.files > 0 && (
            <span className={s.flagTag} title={`${f.files} ${f.files === 1 ? 'file' : 'files'}`}>
              <FileText size={11} aria-hidden /> {f.files}
            </span>
          )}
        </span>
      )}
      sub={<span className="nds-cell-muted">{f.updated}</span>}
    />
  )
}

/** Trash's When cell (I06): "Trashed 10 Dec". */
export const TrashedCell = memo(function TrashedCell({ data }: ICellRendererParams<ArrivalRow>) {
  if (!data) return null
  return <IdentityCell noImage title={trashedWords(data)} />
})

/** Trash's two buttons (I06): Restore, and Delete permanently… held for a shipment that received stock. */
export function TrashActions({ row, verbs, touch = false }: { row: ArrivalRow; verbs: ArrivalVerbs; touch?: boolean }) {
  return (
    <span className={s.trashActions}>
      <Button size="sm" touch={touch} onClick={(e) => { e.stopPropagation(); verbs.restore(row) }} heldReason={verbs.held ?? null}>
        <ArchiveRestore size={13} aria-hidden /> Restore
      </Button>
      <Button size="sm" touch={touch} variant="danger-outline" aria-label={`Delete ${shipmentTitle(row)} permanently`} title="Delete permanently" onClick={(e) => { e.stopPropagation(); verbs.purge(row) }} heldReason={verbs.held ?? purgeBlock(row)}>
        Delete…
      </Button>
    </span>
  )
}

function ActionCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  if (v.trash) return <TrashActions row={data} verbs={v} />
  const a = rowAction(data, v.trash)
  if (!a) return null
  if (a.kind === 'decide-qc') {
    return <Button size="sm" asChild><Link href={v.qcHref} onClick={ownClick}>{a.label}</Link></Button>
  }
  return <Button size="sm" onClick={(e) => { e.stopPropagation(); v.open(data.id) }}>{a.label}</Button>
}

/** A cell bound to the LIVE verbs ref (see the file comment). */
function live(Render: (p: Cell) => ReactElement | null, verbs: RefObject<ArrivalVerbs>, name: string) {
  const Bound = (p: ICellRendererParams<ArrivalRow>) => <Render {...p} verbs={verbs} />
  Bound.displayName = name
  return Bound
}

/** Every column the Columns dialog lists, in board order. */
export const ARRIVALS_COLUMN_SPECS = [
  { key: 'shipment', label: 'Shipment', locked: true },
  { key: 'status', label: 'Status' },
  { key: 'items', label: 'Items' },
  { key: 'received', label: 'Received' },
  { key: 'eta', label: 'ETA' },
  { key: 'tracking', label: 'Carrier · tracking' },
  { key: 'flags', label: 'Flags · updated' },
  { key: 'action', label: 'Action' },
] as const
export const ARRIVALS_DEFAULT_COLUMNS: readonly string[] = ARRIVALS_COLUMN_SPECS.map((c) => c.key)

/**
 * The columns. `done`: the ETA column is "When" (I04). `closedRows`: Status is wide enough for a pill and its "Closed
 * short −n" tag (I04, I05). No header ⋮ menu, as every Outbound grid (lead L5).
 */
export function arrivalsColumns(verbs: RefObject<ArrivalVerbs>, done: boolean, closedRows = done, trash = false): ColDef<ArrivalRow>[] {
  // Widths at 1440 (board I01): the grid has ~1372 px, the tick 43. Shipment and Items share what is left (1 : 1).
  // Widths at 1440 (board I01, ~1326 px of grid with the 43 px tick): Shipment 260 and Items 250 flex, the rest fixed —
  // Status 124 (200 with closed rows), Received 130, ETA 190, Carrier 130, Flags 110, Action 96 ("Decide QC") — so the
  // row fits with no sideways scroll.
  const cols: ColDef<ArrivalRow>[] = [
    { colId: 'shipment', headerName: 'Shipment', valueGetter: (p) => (p.data ? shipmentTitle(p.data) : ''), cellRenderer: live(ShipmentCell, verbs, 'ArrivalShipmentCell'), minWidth: 220, width: 260, flex: 1.04, lockPosition: 'left' },
    { colId: 'status', headerName: 'Status', valueGetter: (p) => (p.data ? statusWords(p.data.status).label : ''), cellRenderer: StatusCell, minWidth: closedRows ? 200 : 124, width: closedRows ? 200 : 124 },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => (p.data ? itemsView(p.data).title : ''), cellRenderer: ItemsCell, minWidth: 210, width: 250, flex: 1 },
    { colId: 'received', headerName: 'Received', valueGetter: (p) => (p.data ? receivedView(p.data).received : 0), cellRenderer: ReceivedCell, minWidth: 130, width: 130 },
    trash
      ? { colId: 'eta', headerName: 'When', valueGetter: (p) => p.data?.deletedAt ?? '', cellRenderer: TrashedCell, minWidth: 140, width: 140 }
      : { colId: 'eta', headerName: done ? 'When' : 'ETA', valueGetter: (p) => p.data?.expectedAt ?? '', cellRenderer: EtaCell, minWidth: 190, width: 190 },
    { colId: 'tracking', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.trackingNumber ?? '', cellRenderer: TrackingCell, minWidth: 130, width: 130 },
    { colId: 'flags', headerName: 'Flags · updated', valueGetter: (p) => p.data?.updatedAt ?? '', cellRenderer: live(FlagsCell, verbs, 'ArrivalFlagsCell'), minWidth: 110, width: 110 },
    { colId: 'action', headerName: 'Action', cellRenderer: live(ActionCell, verbs, 'ArrivalActionCell'), minWidth: trash ? 200 : 96, width: trash ? 200 : 96, resizable: false },
  ]
  return cols.map((c) => ({ ...c, sortable: false, suppressHeaderMenuButton: true }))
}
