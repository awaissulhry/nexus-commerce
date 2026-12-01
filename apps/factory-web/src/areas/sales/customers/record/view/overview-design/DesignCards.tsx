'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, Calendar, ChevronRight, Clock, FileText, Link2, MessageSquare, Pause, ShoppingBag, Tag, Users } from 'lucide-react'
import { Disclosure } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useLocale, useScopedT } from '../../../../../../lib/i18n/provider'
import { formatDate } from '../../../../../../lib/i18n/format'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import { PeoplePicture } from '../../../../../../lib/people-picture/view/PeoplePicture'
import { departmentToneClass } from '../../../../../../lib/department/model'
import type { PersonFace } from '../../people/faces'
import { thingsOf, type AsksCard, type DateRow } from '../../overview/design'
import '../../../../../../lib/orders-sheet/view/office-cards.css' // the design's flags (`.fw-oc-flag`), as the office cards draw them
import '../../../../../../lib/department/department.css' // the flags' tones
import './design-cards.css'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'

/**
 * owr-s2-39b step 6 (look round 7 C-O10b; the S2 lead's decision: the customer Overview's card bodies AS THE DESIGN; prototype rec.js:215-220,
 * v2.css:884 `.linkrow` / `.pplrow .ppl` / :883 `.kv`) — the five design cards that flow in two columns under "Where <customer> stands":
 *
 *   Asks & changes   a link row per order (its picture, "<b>number</b> · n things", "x on us · y on <customer> · z still to do", "your turn"),
 *                    the row opens that order's Changes tab; "<b>n things wait</b> on m orders." or "Nothing waits."
 *   People           the faces (the customer's people and the factory's given to it) as chips; "No person yet."; "People by customer"
 *   Next dates       a link row per order (its picture, "<b>date</b> · number", "subject · n lines", On hold, Late), the order's Overview
 *   Linked records   Agreed prices <year> (the price grain), General chat, "n orders" (the Work tab)
 *   Customer facts   CODE · COUNTRY · CUSTOMER SINCE · DELIVERY, two by two
 *
 * What each card held before (who looks after the customer with its Change… windows, the other dates, the requests by who waits, the
 * other links, every fact and Edit) is in ONE closed "More" at the card's end — the Owner's D12 rule: never dropped. Draws what it is
 * given (`more` the host's nodes); fetches nothing.
 */

export interface DesignCardsModel {
  readonly customer: string
  readonly prefix: string
  readonly asks: AsksCard
  /** null: still read. */
  readonly faces: readonly PersonFace[] | null
  /** "People by customer" (owner / admin only); null: not drawn. */
  readonly byCustomerHref: string | null
  /** null: still read; failed: the read failed (the card says no date, the More keeps today's). */
  readonly dates: readonly DateRow[] | null
  readonly linked: {
    /** Agreed prices <year> — only with the price grain; null: not drawn. */
    readonly agreed: { readonly href: string; readonly year: string } | null
    /** General chat (the customer's own conversation, docked beside the tab); null: no thread to read. */
    readonly onChat: (() => void) | null
    /** The orders of the customer (the Work tab's count); null: not read or no right. */
    readonly orders: number | null
    readonly workHref: string
  }
  /** The design's four facts; `incoterm` the commercial terms' (null: none set, or not read) — said with the Terms tab's own words. */
  readonly facts: { readonly code: string; readonly country: string; readonly since: string; readonly incoterm: string | null }
  readonly pictures: ReadPictures | null
}

/** The host's nodes for each card's ONE closed More (null: none). */
export interface DesignCardsMore {
  readonly asks?: ReactNode
  readonly people?: ReactNode
  readonly dates?: ReactNode
  readonly linked?: ReactNode
  readonly facts?: ReactNode
}

const orderPath = (prefix: string, id: string, tab: 'changes' | 'overview') => `${prefix}/sales/orders/${encodeURIComponent(id)}?tab=${tab}`

function More({ summary, children }: { summary: string; children: ReactNode }) {
  if (children === null || children === undefined || children === false) return null
  return (
    <Disclosure className="fw-cov-more" summary={summary}>
      <div className="fw-cov-moreb">{children}</div>
    </Disclosure>
  )
}

export function AsksDesignCard({ model, more }: { model: DesignCardsModel; more?: ReactNode }) {
  const t = useScopedT('parties')
  const { asks, customer, prefix, pictures } = model
  const tone = asks.mine ? 'yellow' : asks.total > 0 ? 'blue' : 'slate'
  const answer = asks.reading ? (
    t('customers.overview.design.asks.reading')
  ) : asks.total > 0 ? (
    <>
      <b>{t('customers.overview.design.asks.waits', { count: asks.total })}</b> {t('customers.overview.design.asks.onOrders', { count: asks.rows.length })}
    </>
  ) : (
    t('orders:changesTab.waiting.nothing')
  )
  return (
    <OverviewCard icon={<ArrowLeftRight aria-hidden />} tone={tone} title={t('orders:overview.requests.title')} count={asks.total > 0 ? asks.total : null} answer={answer}>
      {asks.rows.length > 0 ? (
        <ul className="fw-cov-rows" aria-label={t('orders:overview.requests.title')}>
          {asks.rows.map((row) => {
            const parts = [row.onUs > 0 ? t('customers.overview.design.asks.onUs', { count: row.onUs }) : null, row.onCustomer > 0 ? t('customers.overview.design.asks.onCustomer', { count: row.onCustomer, customer }) : null, row.still > 0 ? t('customers.overview.design.asks.still', { count: row.still }) : null].filter((part): part is string => part !== null)
            return (
              <li key={row.orderId}>
                <Link className="fw-cov-row" href={orderPath(prefix, row.orderId, 'changes')}>
                  <RecordPicture source="order" recordId={row.orderId} number={row.number} size="cell" read={pictures} />
                  <span className="fw-cov-grow">
                    <span>
                      <b>{row.number}</b> · {t('customers.overview.design.asks.things', { count: thingsOf(row) })}
                    </span>
                    <small>{parts.join(' · ')}</small>
                  </span>
                  {row.mine ? <span className={`fw-oc-flag ${departmentToneClass('blue')}`}>{t('order-record-flow:lm.draft.yourTurn')}</span> : null}
                  <ChevronRight size={15} aria-hidden className="fw-cov-go" />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
      <More summary={t('customers.overview.design.asks.more')}>{more}</More>
    </OverviewCard>
  )
}

export function PeopleDesignCard({ model, more }: { model: DesignCardsModel; more?: ReactNode }) {
  const t = useScopedT('parties')
  const faces = model.faces
  const subOf = (face: PersonFace) => (face.side === 'factory' ? t('customer-people:faces.factory') : `${face.role ?? t('customer-people:faces.contact')} · ${model.customer}`)
  return (
    <OverviewCard
      icon={<Users aria-hidden />}
      tone="blue"
      title={t('customers.overview.people.title')}
      count={faces && faces.length > 0 ? faces.length : null}
      answer={faces !== null && faces.length === 0 ? t('customer-people:faces.none') : undefined}
      aside={
        model.byCustomerHref ? (
          <Link className="nds-btn sm" href={model.byCustomerHref}>
            <Users size={14} aria-hidden />
            <span>{t('customer-people:faces.byCustomer')}</span>
          </Link>
        ) : undefined
      }
    >
      {faces === null ? (
        <Skeleton height={44} />
      ) : faces.length > 0 ? (
        <ul className="fw-cov-ppl" aria-label={t('customers.overview.people.title')}>
          {faces.map((face) => (
            <li key={face.key} className="fw-cov-face">
              <PeoplePicture source={{ name: face.name }} size="md" nameBeside />
              <span className="fw-cov-face-words">
                <b>{face.name}</b>
                <small>{subOf(face)}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <More summary={t('customers.overview.design.people.more')}>{more}</More>
    </OverviewCard>
  )
}

export function DatesDesignCard({ model, more }: { model: DesignCardsModel; more?: ReactNode }) {
  const t = useScopedT('parties')
  const locale = useLocale()
  const rows = model.dates
  const late = (rows ?? []).some((row) => row.late)
  return (
    <OverviewCard icon={<Calendar aria-hidden />} tone={late ? 'red' : 'emerald'} title={t('customers.overview.dates.title')} count={rows && rows.length > 0 ? rows.length : null} answer={rows === null ? t('customers.overview.design.dates.reading') : rows.length === 0 ? t('customers.overview.design.dates.none') : undefined}>
      {rows && rows.length > 0 ? (
        <ul className="fw-cov-rows" aria-label={t('customers.overview.dates.title')}>
          {rows.map((row) => (
            <li key={row.id}>
              <Link className="fw-cov-row" href={orderPath(model.prefix, row.id, 'overview')}>
                <RecordPicture source="order" recordId={row.id} number={row.number} picture={row.order.picture} styleCount={row.order.styleCount} size="cell" read={model.pictures} />
                <span className="fw-cov-grow">
                  <span>
                    <b>{formatDate(`${row.promise}T12:00:00Z`, { locale })}</b> · {row.number}
                  </span>
                  <small>
                    {row.subject?.trim() ? `${row.subject.trim()} · ` : ''}
                    {t('customers.overview.design.dates.lines', { count: row.lines })}
                  </small>
                </span>
                {row.held ? (
                  <span className={`fw-oc-flag ${departmentToneClass('yellow')}`}>
                    <Pause size={12} aria-hidden />
                    {t('orders-sheet:part.onHold')}
                  </span>
                ) : null}
                {row.late ? (
                  <span className={`fw-oc-flag ${departmentToneClass('red')}`}>
                    <Clock size={12} aria-hidden />
                    {t('orders-sheet:office.chip.late')}
                  </span>
                ) : null}
                <ChevronRight size={15} aria-hidden className="fw-cov-go" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <More summary={t('customers.overview.design.dates.more')}>{more}</More>
    </OverviewCard>
  )
}

export function LinkedDesignCard({ model, more }: { model: DesignCardsModel; more?: ReactNode }) {
  const t = useScopedT('parties')
  const frame = useRecordFrame() // the docked conversation shows (the full-width view on a phone), as the band's Chat
  const { agreed, onChat, orders, workHref } = model.linked
  return (
    <OverviewCard icon={<Link2 aria-hidden />} tone="violet" title={t('customers.overview.linked.title')}>
      <ul className="fw-cov-rows" aria-label={t('customers.overview.linked.title')}>
        {agreed ? (
          <li>
            <Link className="fw-cov-row" href={agreed.href}>
              <Tag size={15} aria-hidden className="fw-cov-ic" />
              <span className="fw-cov-grow">{t('order-record-flow:linked.agreed', { year: agreed.year })}</span>
              <ChevronRight size={15} aria-hidden className="fw-cov-go" />
            </Link>
          </li>
        ) : null}
        {onChat ? (
          <li>
            <button
              type="button"
              className="fw-cov-row"
              onClick={() => {
                onChat()
                frame?.showThread?.()
              }}
            >
              <MessageSquare size={15} aria-hidden className="fw-cov-ic" />
              <span className="fw-cov-grow">{t('customers.overview.design.linked.chat')}</span>
              <ChevronRight size={15} aria-hidden className="fw-cov-go" />
            </button>
          </li>
        ) : null}
        {orders !== null ? (
          <li>
            <Link className="fw-cov-row" href={workHref}>
              <ShoppingBag size={15} aria-hidden className="fw-cov-ic" />
              <span className="fw-cov-grow">{t('customers.overview.design.linked.orders', { count: orders })}</span>
              <ChevronRight size={15} aria-hidden className="fw-cov-go" />
            </Link>
          </li>
        ) : null}
      </ul>
      <More summary={t('customers.overview.design.linked.more')}>{more}</More>
    </OverviewCard>
  )
}

export function FactsDesignCard({ model, more }: { model: DesignCardsModel; more?: ReactNode }) {
  const t = useScopedT('parties')
  const { code, country, since, incoterm } = model.facts
  return (
    <OverviewCard icon={<FileText aria-hidden />} tone="slate" title={t('customers.overview.facts.title')}>
      <dl className="fw-cov-kv">
        <div>
          <dt>{t('field.code')}</dt>
          <dd className="fw-cov-mono">{code}</dd>
        </div>
        <div>
          <dt>{t('field.country')}</dt>
          <dd>{country}</dd>
        </div>
        <div>
          <dt>{t('customers.overview.facts.since')}</dt>
          <dd>{since}</dd>
        </div>
        <div>
          <dt>{t('order-record-flow:owr.facts.delivery')}</dt>
          <dd>{incoterm ? t(`customer-terms:incoterm.${incoterm}`) : '—'}</dd>
        </div>
      </dl>
      <More summary={t('order-record-flow:owr.facts.more')}>{more}</More>
    </OverviewCard>
  )
}

/** A quiet button for the More's acts (Edit…), the record's own command. */
export function MoreAct({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="quiet" onClick={onClick}>
      {label}
    </Button>
  )
}
