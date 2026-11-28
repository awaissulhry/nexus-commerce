'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, CalendarDays, Check, ChevronRight, FileText, Link2, Route, Users } from 'lucide-react'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import { Overview, OverviewCard, OverviewFlow } from '../../../../../lib/record-overview/Overview'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import type { SectionTone } from '../../../../../lib/record-sections/Kit'
import { useCellWords } from '../../../../../lib/order-cells/words'
import { productRowsOf, rowLabelOf, stillOpenEntries, type ProductRow } from '../../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { useFlowWords } from '../../record/flow-words'
import { LinesWhere, WhereHero } from '../../record/view/overview/FlowParts'
import { BandDoorsRow, BandLive } from '../../record/band/view/BandDoors' // owb-of-lm20
import './draft-overview.css'

/**
 * owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order, SEED-SO-0108) — a Draft or Sent order on its office page
 * (`/sales/orders/new?draft=`, L3) opens on the order page's Overview, drawn with the same parts, as far as the draft's data goes:
 * "Where it is now" (the picture | the five steps, the next box with Pieces · Promised · Open points, the lines and "Not started"),
 * then Asks & changes (the order waits for your confirmation — ONE door, the band's Confirm the order… window; what is still open),
 * Next dates, Linked records (the customer) and Order facts. Read only: every write of the draft stays on its Lines tab (the draft
 * form, L2/L3). Draws its props; fetches nothing.
 */

const TONE: Partial<Record<OrderLife, SectionTone>> = { DRAFT: 'slate', SENT: 'blue' }

/** A row's pieces in words for the lines: the total when known (sizes or a total), else none. */
export function rowPiecesOf(row: Pick<ProductRow, 'pieces'>): number {
  return row.pieces.mode === 'TOTAL' || row.pieces.mode === 'SIZES' ? row.pieces.total : row.pieces.mode === 'PEOPLE' ? row.pieces.people : 0
}

export interface DraftOverviewProps {
  readonly record: DraftRecord
  readonly life: OrderLife
  readonly number: string | null
  readonly customer: { readonly id: string; readonly name: string } | null
  readonly prefix: string
  /** The picture's batch read (null: no picture read on this page). */
  readonly picture: ReadPictures | null
  /** The ONE door: the band's Confirm the order… (null: this reader may not confirm, or nothing to confirm). */
  readonly confirm: { readonly held: string | null; readonly onOpen: () => void } | null
  /** The Lines tab's address (the draft form: every write). */
  readonly linesHref: string
}

export function DraftOverview({ record, life, number, customer, prefix, picture, confirm, linesHref }: DraftOverviewProps): ReactNode {
  const { t } = useDraftWords()
  const f = useFlowWords()
  const cells = useCellWords()
  const locale = useLocale()
  const rows = productRowsOf(record.request)
  const open = stillOpenEntries(record.request.stillOpen, rows, t)
  const waitsOnUs = confirm ? 1 : 0
  const count = waitsOnUs + open.length
  const day = (value: string | null) => (value ? formatDate(`${value.slice(0, 10)}T12:00:00Z`, { locale }) : null)
  const facts = [
    { label: f('lm.facts.pieces'), value: String(record.request.summary.pieces) },
    { label: f('lm.facts.promised'), value: '—' },
    { label: f('lm.facts.open'), value: String(count) },
  ]
  const lines = rows.map((row) => ({ id: row.id, name: [rowLabelOf(row, t), row.colour].filter(Boolean).join(' · '), pieces: rowPiecesOf(row), picture: null }))
  return (
    <Overview>
      <OverviewCard lead icon={<Route aria-hidden />} tone={TONE[life] ?? 'slate'} title={f('lm.draft.where')} answer={<b>{cells.life(`life.${life}`)}.</b>} aside={<BandLive /> /* owb-of-lm20: the shell's Live, out of the band */}>
        <WhereHero
          orderId={record.request.id}
          source="portalOrder"
          number={number ?? record.request.id}
          read={picture}
          life={life}
          departments={null}
          facts={facts}
          tone={TONE[life] ?? 'slate'}
          lines={
            <LinesWhere
              lines={lines}
              life={life}
              onAll={
                <Button size="sm" variant="secondary" asChild>
                  <Link href={linesHref}>{f('lm.where.allLines')}</Link>
                </Button>
              }
            />
          }
        />
      </OverviewCard>
      <OverviewFlow>
        <OverviewCard
          icon={<ArrowLeftRight aria-hidden />}
          tone={waitsOnUs > 0 ? 'yellow' : count > 0 ? 'blue' : 'slate'}
          count={count}
          title={f('lm.draft.asks')}
          answer={waitsOnUs > 0 ? <b>{f('lm.asks.yours', { count: waitsOnUs })}</b> : count > 0 ? null : f('lm.asks.nothing')}
        >
          {confirm ? (
            <div className="fw-dov-group">
              <span className="fw-dov-gh">{f('lm.draft.onUs')}</span>
              <div className="fw-dov-row is-yours">
                <Check size={14} aria-hidden />
                <span className="fw-dov-grow">{f('lm.draft.waitsConfirm')}</span>
                <Tag tone="info">{f('lm.draft.yourTurn')}</Tag>
                <Button size="sm" variant="secondary" heldReason={confirm.held} onClick={confirm.onOpen}>
                  {f('act.confirm')}
                </Button>
              </div>
            </div>
          ) : null}
          {open.length > 0 ? (
            <div className="fw-dov-group">
              <span className="fw-dov-gh">{f('lm.draft.stillOpen')}</span>
              {open.map((entry) => (
                <div key={entry.id} className="fw-dov-row">
                  <span className="fw-dov-grow">
                    <b>{entry.label}</b>
                    {entry.what ? `: ${entry.what}` : ''}
                  </span>
                  <Button size="sm" variant="secondary" asChild>
                    <Link href={linesHref}>{f('lm.draft.openLines')}</Link>
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </OverviewCard>
        <OverviewCard icon={<CalendarDays aria-hidden />} tone="emerald" title={f('lm.draft.dates')} answer={f('lm.dates.none')}>
          <dl className="fw-dov-kv">
            <div>
              <dt>{f('lm.draft.wanted')}</dt>
              <dd>{day(record.request.requestedDate) ?? f('lm.draft.notGiven')}</dd>
            </div>
            <div>
              <dt>{f('lm.facts.promised')}</dt>
              <dd>{f('lm.draft.promisedLater')}</dd>
            </div>
          </dl>
        </OverviewCard>
        {customer ? (
          <OverviewCard icon={<Link2 aria-hidden />} tone="violet" count={1} title={f('lm.draft.linked')}>
            <Link className="fw-dov-link" href={`${prefix}/sales/customers/${encodeURIComponent(customer.id)}`}>
              <Users size={14} aria-hidden />
              <span className="fw-dov-grow">
                {f('lm.draft.customer')} <b>{customer.name}</b>
              </span>
              <ChevronRight size={14} aria-hidden />
            </Link>
          </OverviewCard>
        ) : null}
        <OverviewCard icon={<FileText aria-hidden />} tone="slate" title={f('lm.draft.facts')} aside={<BandDoorsRow /> /* owb-of-lm20: Print and the Keyboard window, out of the band */}>
          <dl className="fw-dov-kv">
            <div>
              <dt>{f('lm.draft.order')}</dt>
              <dd>{number ?? cells.life('life.DRAFT')}</dd>
            </div>
            {customer ? (
              <div>
                <dt>{f('lm.draft.customer')}</dt>
                <dd>{customer.name}</dd>
              </div>
            ) : null}
            <div>
              <dt>{f('lm.facts.pieces')}</dt>
              <dd>{record.request.summary.pieces}</dd>
            </div>
            {record.request.customerRef ? (
              <div>
                <dt>{f('lm.draft.theirPo')}</dt>
                <dd>{record.request.customerRef}</dd>
              </div>
            ) : null}
          </dl>
        </OverviewCard>
      </OverviewFlow>
    </Overview>
  )
}
