/**
 * Outbound › FBA automation › Review draft — the parts that hold no state (boards F05FbaDraftReview,
 * F05FbaDraftReviewPhone): the Today banner, the tiles, Compare packing (held), the At Amazon numbers, the box plan,
 * the steps after Send to Amazon and the confirms' bodies. Exported for the markup test (Node, no clicks).
 */
import { Columns3, ExternalLink, Warehouse } from 'lucide-react'

import { Card, MetricStrip, SummaryTable, Timeline } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { AFTER_SEND, REVIEW_COPY, REVIEW_HELD, reviewTiles, type AtAmazonRow, type DraftCost, type BoxLine } from './draftReviewModel'
import type { FbaSendSummary } from '@nexus/shared/fba-send'
import { AutoTodayBanner } from '../AutoTodayBanner'
import s from '../automationPages.module.css'

export function TodayDraftBanner() {
  return <AutoTodayBanner title={REVIEW_COPY.todayTitle}>{REVIEW_COPY.todayText}</AutoTodayBanner>
}

/** Units · Boxes · Weight, from what is typed now (the shared `sendSummary`). */
export function ReviewTiles({ summary, cost }: { summary: FbaSendSummary | null; cost: DraftCost | null }) {
  return <MetricStrip metrics={reviewTiles(summary, cost)} minTileWidth={120} />
}

/** "Compare packing": re-planning by a rule's packing comes with FBA rules. */
export function ComparePacking() {
  return <Button size="sm" heldReason={REVIEW_HELD.comparePacking}><Columns3 size={13} aria-hidden /> {REVIEW_COPY.comparePacking}</Button>
}

/** The draft's SKUs in today's FBA numbers: FBA cover · Amazon says · Ours (board columns). */
export function AtAmazonCard({ rows, note }: { rows: readonly AtAmazonRow[]; note?: string | null }) {
  return (
    <Card header={REVIEW_COPY.atAmazon}>
      {note
        ? <p className={s.muted}>{note}</p>
        : (
          <SummaryTable
            label={REVIEW_COPY.atAmazon}
            columns={['SKU', 'FBA cover', 'Amazon says', 'Ours']}
            align={[undefined, undefined, 'right', 'right']}
            rows={rows.map((r) => ({ id: r.id, cells: [r.sku, <Tag key="c" tone={r.coverTone} title={r.band}>{r.cover}</Tag>, r.amazonSays, r.ours] }))}
            stackOnPhone
          />
        )}
      <p className={s.note}>{REVIEW_COPY.atAmazonFoot}</p>
    </Card>
  )
}

/** The box plan: one line per kind of box, the board's sentence under it. */
export function BoxPlanCard({ boxes, count }: { boxes: readonly BoxLine[]; count: number | null }) {
  return (
    <Card header={`${REVIEW_COPY.boxPlan} · ${count ?? '—'}`}>
      {boxes.map((b) => (
        <div key={b.id} className={s.box}>
          <span><strong>{b.title}</strong><br /><span className={s.muted}>{b.detail}</span></span>
          <span className={s.num}>{b.weight}</span>
        </div>
      ))}
      <p className={s.note}>{REVIEW_COPY.boxFoot}</p>
    </Card>
  )
}

/** After Send to Amazon: the three steps; See the placement step held, FBA shipments a link. */
export function AfterSendCard({ fbaShipmentsHref }: { fbaShipmentsHref: string }) {
  return (
    <Card header={REVIEW_COPY.afterSend}>
      <Timeline label={REVIEW_COPY.afterSend} steps={AFTER_SEND} />
      <div className={s.row}>
        <Button size="sm" heldReason={REVIEW_HELD.placement}>{REVIEW_COPY.placement}</Button>
        <Button size="sm" asChild><Link href={fbaShipmentsHref}><Warehouse size={13} aria-hidden /> {REVIEW_COPY.fbaShipments}</Link></Button>
      </div>
    </Card>
  )
}

/** FNSKU labels for the draft's SKUs (the lines' header). */
export function FnskuLink({ href }: { href: string }) {
  return <Button size="sm" asChild><Link href={href}><ExternalLink size={13} aria-hidden /> {REVIEW_COPY.fnsku}</Link></Button>
}
