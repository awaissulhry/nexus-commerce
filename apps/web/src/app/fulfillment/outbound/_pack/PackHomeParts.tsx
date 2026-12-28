'use client'

/**
 * Outbound › Pack home — the parts the page draws (boards O15aPackHome, O15aPackHomePhone), kept apart from the page so
 * the markup test renders them in Node: a row's Order and Label cells, its Pack link, the phone row's lines, and what
 * the scan box said last.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, PackageOpen } from 'lucide-react'
import { StageBar, type StageBarLinkComponent } from '@/design-system/charts/stage-bar'
import { Banner, useNarrow } from '@/design-system/components'
import { AgeBar } from '@/design-system/components/DueCell'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { orderHref } from '../_lib/orderParam'
import { outboundHref } from '../_lib/outboundRoutes'
import { AskLine, AskWords } from '../_ui/AskLine'
import { OrderTags } from '../_ui/OrderTags'
import { standsLine } from '../../_lib/standsStill'
import { whenWords } from '../../_lib/whenWords'
import { OPEN_UNLISTED, SHELF_TITLE, heldWords, hitWords, labelWords, waitMinutes, waitRowSegments, whoWords, type PackRow, type RateRead, type ScanKind } from './packHomeModel'
import s from './packHome.module.css'
import { waitWords } from '../../_lib/ageWords'

export const PACK_PATH = outboundHref('pack')
export const stationHref = (id: string) => `${PACK_PATH}/${encodeURIComponent(id)}`
export const SHELF_PATH = outboundHref('shipQueue', { tab: 'held' })

/** What the scan box said last. */
export type Notice =
  | { kind: 'hit'; via: ScanKind; row: PackRow; why: string; code?: string }
  /** Picked after the list was read (or past its first 500): opened by its id. */
  | { kind: 'opened'; title: string; shipmentId: string }
  | { kind: 'several'; rows: PackRow[]; words: string }
  | { kind: 'held'; title: string; reason: string | null }
  | { kind: 'packed'; why: string; href: string }
  | { kind: 'none'; words: string }
  | { kind: 'looking'; code: string }

/** Why a picked parcel gets no label yet. */
const waitsWords = (w: NonNullable<PackRow['waits']>) => standsLine(w)

function RowTags({ row }: { row: PackRow }) {
  return row.channel ? <OrderTags channel={row.channel} fulfilment={row.fulfilment} prime={row.prime} business={row.business} payment={row.payment} hideChannel /> : null
}

/** Order: the number (opens the order popup), "Next" on the first row; sub "Amazon DE · Lukas Berger" + tags. */
export function OrderIdentity({ row, next }: { row: PackRow; next: boolean }) {
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row">
          {row.orderId
            ? <Link className="nds-cell-title-link" href={orderHref(PACK_PATH, row.orderId)} title="Open the order">{row.orderRef}</Link>
            : <span>{row.orderRef}</span>}
          {next && <> <Tag tone="info">Next</Tag></>}
          {row.waits && <> <span title={waitsWords(row.waits)}><Tag tone="warning">Waits</Tag></span></>}
        </div>
        <div className="nds-cell-sub">
          {/* Audit V (L9): the tags never cut; the channel · buyer words give way with an ellipsis, whole in a title. */}
          <span className={s.sub}><span className={s.who} title={whoWords(row)}>{whoWords(row)}</span><span className={s.tags}><RowTags row={row} /></span></span>
        </div>
      </div>
    </div>
  )
}

/** Label (shipping rule): "Poste Italiane Crono · €5.92" over "Amazon Buy Shipping"; no price → why. `why`: a person must look at the order before this label is bought; it comes with the row, before the price. */
export function LabelIdentity({ read, why }: { read: RateRead | undefined; why?: string }) {
  const w = labelWords(read)
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row">{w.priced ? w.title : <span className="nds-cell-muted">{w.title}</span>}</div>
        {why ? <div className="nds-cell-sub"><AskLine why={why} /></div> : w.sub && <div className="nds-cell-sub"><span className="nds-cell-value-text" title={w.sub}>{w.sub}</span></div>}
      </div>
    </div>
  )
}

/** The row's Pack: opens the station. */
export function PackLink({ row }: { row: PackRow }) {
  return (
    <Button asChild size="sm">
      <Link href={stationHref(row.id)} aria-label={`Pack ${row.orderRef}`}><PackageOpen size={13} aria-hidden /> Pack</Link>
    </Button>
  )
}

/** The phone row's lines: "Amazon DE · MOSS-BOOT-BRN-43", then the tags. */
export function PhoneRowMeta({ row, wait }: { row: PackRow; wait?: ReactNode }) {
  const channel = row.channel ? whoWords({ channel: row.channel, market: row.market, customer: null }) : null
  const sku = row.lines[0]?.sku
  return (
    <span className={s.rowMeta}>
      <span>{channel}{channel && sku && ' · '}{sku && <span className={s.whole}>{sku}</span>}</span>
      {wait && <span>{wait}</span>}
      {row.waits && <span>{waitsWords(row.waits)}</span>}
      {row.askFirst && <AskWords why={row.askFirst} />}
      <span><RowTags row={row} /></span>
    </span>
  )
}

/** What the scan box said last: a match (Open the parcel), a choice, already packed, still looking, or no match. */
export function ScanNotice({ notice, onClear }: { notice: Notice | null; onClear: () => void }) {
  // R9: a phone's banner actions are 44 px (Button touch).
  const narrow = useNarrow()
  if (!notice) return null
  if (notice.kind === 'looking') return <Banner tone="info" title="Looking it up in Shipments…">{notice.code}</Banner>
  if (notice.kind === 'hit') {
    const w = hitWords(notice.via, notice.row, notice.why, notice.code)
    return (
      <Banner
        tone="success"
        title={w.title}
        action={<Button asChild size="sm" variant="primary" touch={narrow}><Link href={stationHref(notice.row.id)}><PackageOpen size={13} aria-hidden /> Open the parcel</Link></Button>}
      >
        {w.detail} <RowTags row={notice.row} />
      </Banner>
    )
  }
  if (notice.kind === 'opened') {
    return (
      <Banner
        tone="success"
        title={notice.title}
        action={<Button asChild size="sm" variant="primary" touch={narrow}><Link href={stationHref(notice.shipmentId)}><PackageOpen size={13} aria-hidden /> Open the parcel</Link></Button>}
      >
        {OPEN_UNLISTED}
      </Banner>
    )
  }
  if (notice.kind === 'held') {
    return (
      <Banner
        tone="warning"
        title={notice.title}
        action={<Button asChild size="sm"><Link href={SHELF_PATH} title={SHELF_TITLE}><AlertTriangle size={13} aria-hidden /> Problem shelf</Link></Button>}
      >
        {heldWords(notice.reason)} It does not open here: release it on the Problem shelf first.
      </Banner>
    )
  }
  if (notice.kind === 'several') {
    return (
      <Banner tone="info" title="Several parcels match">
        {notice.words}
        <ul className={s.choices} aria-label="Matching parcels">
          {notice.rows.map((r) => (
            <li key={r.id}>
              <Button asChild size="sm"><Link href={stationHref(r.id)}>{`${r.orderRef} · ${r.lines.map((l) => `${l.sku} × ${l.qty}`).join(', ')}`}</Link></Button>
            </li>
          ))}
        </ul>
      </Banner>
    )
  }
  if (notice.kind === 'packed') {
    return (
      <Banner tone="info" title="Already packed" action={<Button asChild size="sm"><Link href={notice.href}>Open in Shipments</Link></Button>}>
        {notice.why}. Nothing to pack here.
      </Banner>
    )
  }
  return (
    <Banner tone="danger" title="No match" action={<Button size="sm" touch={narrow} onClick={onClear}>Clear</Button>}>
      {notice.words}
    </Banner>
  )
}

const FlowLink = Link as unknown as StageBarLinkComponent

/** A row's wait since it was picked (board O15a: "2 h 10" with a bar relative to the oldest); "—" without a picked time. */
export function WaitBar({ row, now, oldest }: { row: Pick<PackRow, 'pickedAt'>; now: number; oldest: number | null }) {
  const m = waitMinutes(row, now)
  if (m === null || oldest === null) return <span className="nds-cell-muted" title="No picked time read">—</span>
  return <AgeBar minutes={m} oldestMinutes={oldest} words={waitWords(m / 60)} label={`Waiting ${waitWords(m / 60)} since picked`} title={row.pickedAt ? `Picked ${whenWords(row.pickedAt, { now })}` : undefined} />
}

/**
 * The waiting row (visual pass P1 §3.3, board O15a): "Picked, to pack 2 → Packed, no label 1 | Problem shelf 3" as a small
 * flow (this page's node outlined), then "Oldest wait 2 h" (R-V2 words). A count not read shows "—", never 0.
 */
export function WaitRow({ picked, packed, shelf, oldest, oldestAt }: { picked: number | null; packed: number | null; shelf: number | null; oldest: number | null; oldestAt: string | null }) {
  return (
    <div className={s.wait}>
      <div className={s.waitFlow}>
        <StageBar variant="flow" label="Pack flow" segments={waitRowSegments({ picked, packed, shelf, hrefs: { picked: PACK_PATH, packed: outboundHref('shipments', { stage: 'packed' }), shelf: SHELF_PATH } })} current="picked" linkAs={FlowLink} />
      </div>
      {oldest !== null && (
        <span className={s.oldest}>
          <AgeBar minutes={oldest} oldestMinutes={oldest} words={waitWords(oldest / 60)} prefix="Oldest wait " title={oldestAt ? `The oldest picked parcel was picked ${whenWords(oldestAt)}` : undefined} />
        </span>
      )}
    </div>
  )
}
