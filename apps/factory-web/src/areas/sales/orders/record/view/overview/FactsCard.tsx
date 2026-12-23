'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { isHiddenAddress } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { BandDoorsRow } from '../../band/view/BandDoors' // owb-of-lm20
import { FileText, Lock } from 'lucide-react' // owb-of-lm2; owr-s2-16: the restricted mark
import { Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { useSearchParams } from 'next/navigation' // F-OM-204
import { TabLink } from '../../../../../../lib/tab-link/TabLink' // F-OM-204
import { tabHref } from '../../../../../_shared/record-frame/address' // F-OM-204
import type { Order } from '../../../api'
import { dayInstant, readOnlyOnPage, type Phrase } from '../../../model'
import { isFinal } from '../../../model' // owb-of5: a closed or cancelled order is not restricted any more
import { CardInfo, RestrictDoor } from './FlowParts' // owr-s2-16: the card's ⓘ; Restrict on the floor / Open it to the department in the head
import { NAMESPACE as DEPTH } from '../../../depth/model'
import { sentByCustomer } from '../../overview/linked'
import { factsDoorsOf, incotermOf, languageOf, madeOf, shipToFactOf } from '../../overview/facts'
import { deliveryWayOf, orderPiecesOf } from '../../overview/facts' // owr-s2-4 step 2 (O9)
import { orderMaterialsOf } from '../../lines-table' // owr-s2-16b: the lines' materials (the read's owr-s2-2 field)
import { useFlowWords } from '../../flow-words' // owr-s2-4 step 2
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-37a: the customer's short name (the ONE rule)
import { Banner, Disclosure } from '@nexus/ui/components' // owr-s2-4 step 2: More facts; owr-s2-16: a refused floor setting
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview' // F-CO-K1: the card's frame is the shared overview kit's
// F-CO-K2: the facts' list, each fact and its door are the kit's parts (their look comes with them); "Could not be read" is its word
import { Door, Fact, FactCols, useOverviewWords } from '../../../../../../lib/record-overview/Overview'

/** The quote's delivery terms words (the Incoterm's name, ship complete / as ready): the words the quote showed (one word per meaning). */
const QUOTE_TERMS = 'sales-quotes-depth'

/**
 * F-OO-209 (order overview 11-design §7; Owner §7) — Order facts: two columns of the facts found nowhere else on the Overview.
 * Customer PO and Ship to with Change… (the ONE edit path: the Lines edit mode with that field focused — use-overview-acts and the
 * band's own ⋯ Change ship-to…), Priority and Season with Set… (the depth's own dialogs), the rest Fixed (set when the order was
 * made: payment · currency, Incoterm, language · tax mode) and Made (derived). Each door is held with words (amendHeld,
 * depthEditHeld: a closed or cancelled order holds them all); a read-only reader sees the facts and no door. Fetches nothing.
 * F-OO-210 (Owner D4): the office note as the last, whole row — "Only the office sees it", Change… opens its dialog in the page's
 * one slot ({ kind: 'note' }), saved by the Orders sheet's own write.
 * F-CO-K2: the list, each fact and its door are the shared overview kit's `FactCols`, `Fact`, `Door` (moved out of this file as
 * they were); this card hands them the order's facts, words and commands.
 */
interface FactsCardProps {
  readonly order: Order
  readonly model: OrderRecordModel
  readonly actions?: OrderRecordActions
  /** The real page: the linked records' rows and the custom fields stand in this card, under its fold. */
  readonly links?: ReactNode
  readonly customFields?: ReactNode
}

export function FactsCard(props: FactsCardProps) {
  return (
    <WithMessages namespaces={[QUOTE_TERMS]}>
      <Facts {...props} />
    </WithMessages>
  )
}

function Facts({ order, model, actions, links, customFields }: FactsCardProps) {
  const [opened, setOpened] = useState(false) // "More facts and links"
  const t = useT('orders')
  const d = useT(DEPTH)
  const q = useT(QUOTE_TERMS)
  const kit = useOverviewWords() // F-CO-K2: the kit's words
  const f = useFlowWords() // owr-s2-4 step 2
  const locale = useLocale()
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  const doors = factsDoorsOf(order, { can: model.can, readOnly, busy: model.busy, depthCan: model.depth?.can })
  const depth = model.depth?.depth ?? null
  const read = depth?.value ?? null
  const say = (phrase: Phrase | null) => (phrase ? t(phrase.key, phrase.params) : null)
  // The depth's own part: Skeleton while it reads, "—" + "Could not be read" when it failed (never drawn as a fact).
  const depthValue = (value: (depth: NonNullable<typeof read>) => string): ReactNode =>
    read ? value(read) : depth && depth.problem === null ? <Skeleton height={16} /> : depth?.problem ? `— · ${kit.unreadOne}` : '—'
  const made = madeOf(order)
  const madeWords = [
    t(made.by ? 'facts.madeBy' : 'facts.madeNoName', { date: formatDate(order.createdAt, { locale }), name: made.by ?? '', changed: formatDate(order.updatedAt, { locale }) }),
    ...(made.ordered ? [t('facts.ordered', { date: formatDate(dayInstant(made.ordered), { locale }) })] : []),
  ].join(' · ')
  const terms = incotermOf(order)
  const incotermName = (code: string) => {
    const words = q(`incoterm.${code}`)
    return words === `incoterm.${code}` ? code : words
  }
  const fixed = <span className="fw-so-hint fw-so-fact-fixed" title={t('facts.fixedTitle')}>{t('facts.fixed')}</span>
  const search = useSearchParams()?.toString() ?? '' // F-OM-204: the terms row's door keeps the dock's scope
  const shipFact = shipToFactOf(order) // owr-s2-ov3 (BLOCKS A18)
  const today = (
      <FactCols>
        <Fact
          label={t('overview.facts.customerRef')}
          value={order.customerRef ?? '—'}
          door={doors ? (describedBy) => <Door label={t('doors.change')} held={say(doors.customerRef)} describedBy={describedBy} onClick={() => actions?.onCustomerRefChange?.()} /> : null}
        />
        <Fact
          label={d('priority.legend')}
          value={depthValue((value) => `${d(`priority.level.${value.priority.level}`)}${value.priority.level === 'URGENT' && value.priority.urgentReason ? ` · ${value.priority.urgentReason}` : ''}`)}
          door={doors && read ? (describedBy) => <Door label={t('facts.set')} held={say(doors.priority)} describedBy={describedBy} onClick={() => actions?.depth?.onDialog?.({ kind: 'priority', level: read.priority.level, reason: read.priority.urgentReason ?? '' })} /> : null}
        />
        <Fact
          label={t('edit.shipTo')}
          value={
            isHiddenAddress(order.shipTo) ? (
              // N22 (session 6): the lock and "Hidden by the customer"
              <span className="fw-flow-hidden">
                <Lock size={14} aria-hidden /> {t('facts.hiddenByBrand')}
              </span>
            ) : typeof shipFact === 'string' ? (
              shipFact
            ) : (
              t(shipFact.key, shipFact.params) /* owr-s2-ov3 (BLOCKS A18): "To follow" */
            )
          }
          door={doors ? (describedBy) => <Door label={t('doors.change')} held={say(doors.shipTo)} describedBy={describedBy} onClick={() => actions?.onChangeShipTo?.()} /> : null}
        />
        <Fact
          label={d('season.label')}
          value={depthValue((value) => (value.season ? `${value.season.code} · ${value.season.name}` : d('season.noSeason')))}
          door={doors && read ? (describedBy) => <Door label={t('facts.set')} held={say(doors.season)} describedBy={describedBy} onClick={() => actions?.depth?.onDialog?.({ kind: 'season', seasonId: read.season?.id ?? '' })} /> : null}
        />
        {/* F-OM-204 (L7, a reversal of F-OO-209's "Fixed"): the terms change on Money now (Change payment terms…, orders.moneyPlan) —
            "Change on Money ›" for the plan right, plain words for everyone else; never "Fixed" (it would lie). */}
        <Fact
          label={t('facts.payment')}
          value={`${order.paymentTerms?.trim() || '—'} · ${order.currency}`}
          door={
            model.can.moneyPlan && !readOnly
              ? () => (
                  <TabLink className="fw-so-link" href={`${tabHref(`${model.prefix}/sales/orders/${order.id}`, 'money', search)}#payments`}>
                    {t('moneyTab.facts.changeOnMoney')}
                  </TabLink>
                )
              : null
          }
        />
        <Fact label={t('facts.languageTax')} value={`${languageOf(order, locale)} · ${t(`newOrder.taxModes.${order.taxMode ?? 'none'}`)}`} door={() => fixed} />
        {terms && (
          <Fact
            label={q('terms.incoterm')}
            value={[terms.code ? incotermName(terms.code) : '—', ...(terms.place ? [terms.place] : []), ...(terms.ship ? [q(terms.ship === 'complete' ? 'terms.shipComplete' : 'terms.shipAsReady')] : [])].join(' · ')}
            door={() => fixed}
          />
        )}
        <Fact label={t('facts.made')} value={madeWords} door={null} />
        {/* F-OO-210 (Owner D4): the office note, the whole row — only when the read sends it (never an empty note over one not read). */}
        {order.internalNote !== undefined && (
          <Fact
            wide
            label={
              <>
                {t('facts.note.label')} <Tag tone="neutral">{t('facts.note.tag')}</Tag>
              </>
            }
            value={order.internalNote?.trim() ? <span className="fw-so-fact-text">{order.internalNote}</span> : <span className="fw-so-hint">{t('facts.note.empty')}</span>}
            door={doors ? (describedBy) => <Door label={t('doors.change')} held={say(doors.note)} describedBy={describedBy} onClick={() => actions?.onDialog?.({ kind: 'note' })} /> : null}
          />
        )}
      </FactCols>
  )
  // owr-s2-4 step 2 (O9; prototype rec.js orderBody "Order facts"): with the flow's reads the card is the design's — Order · Customer ·
  // Pieces · Material · Delivery · On the floor (+ Restrict), then today's rows under ONE "More facts" fold in the same card (the
  // Incoterm and the payment terms print on legal documents: they stay readable, with their doors).
  if (model.flow) {
    const way = deliveryWayOf(order, model.flow.legs)
    // owr-s2-16 (look round 2 S2-12 "Order facts"; prototype rec.js:117-118): the design's face — the head "Restrict on the floor" (or
    // "Open it to the department") and the card's ⓘ; the six facts in two columns with capital labels: Order · Customer (+ its code) ·
    // Pieces · Material · Delivery · On the floor. Kept beside them (owb-of-lm20, never lost): the band's former More ▾ (owr-s2-25: no Print)
    // and today's working facts under ONE closed "More facts" (the customer's PO, ship-to, priority, season, terms, the office note).
    const restrict = model.flow.restrict
    const mayRestrict = restrict.may && !readOnly && !isFinal(order)
    const materials = orderMaterialsOf(order) // owr-s2-16b
    return (
      <OverviewCard
        title={links ? f('tb.facts.title') : t('overview.facts.title')}
        icon={<FileText aria-hidden />}
        tone="slate"
        aside={
          <>
            {mayRestrict ? <RestrictDoor restricted={restrict.now !== null} busy={restrict.busy} onRestrict={actions?.flow?.onRestrict} /> : null}
            <BandDoorsRow />
            <CardInfo title={t('overview.facts.title')}>{f('owr.info.facts')}</CardInfo>
          </>
        }
      >
        {/* The four facts everybody looks for; the rest, the links and the custom fields under the fold. */}
        <dl className="fw-flow-kv fw-flow-kv2">
          <div>
            <dt>{f('owr.facts.customer')}</dt>
            <dd>
              {order.party ? (
                <Link className="fw-so-link" href={`${model.prefix}/sales/customers/${encodeURIComponent(order.partyId)}`}>
                  {customerNameOf(order.party)}
                </Link>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt>{f('tb.facts.theirNumber')}</dt>
            <dd>{order.customerRef ?? '—'}</dd>
          </div>
          <div>
            <dt>{f('tb.facts.goesTo')}</dt>
            <dd>
              {isHiddenAddress(order.shipTo) ? (
                <span className="fw-flow-hidden">
                  <Lock size={14} aria-hidden /> {t('facts.hiddenByBrand')}
                </span>
              ) : typeof shipFact === 'string' ? (
                shipFact
              ) : (
                t(shipFact.key, shipFact.params)
              )}
            </dd>
          </div>
          <div>
            <dt>{f('tb.facts.madeFrom')}</dt>
            <dd>
              {order.chain.quote && model.can.viewQuotes ? (
                <Link className="fw-so-link" href={`${model.prefix}/sales/quotes/${encodeURIComponent(order.chain.quote.id)}`}>
                  {f('tb.facts.quote', { number: order.chain.quote.number })}
                </Link>
              ) : order.chain.quote ? (
                f('tb.facts.quote', { number: order.chain.quote.number })
              ) : model.madeFrom ? (
                <Link className="fw-so-link" href={`${model.prefix}/sales/incoming/${encodeURIComponent(model.madeFrom.id)}`}>
                  {model.madeFrom.number}
                </Link>
              ) : (
                f(sentByCustomer(order) ? 'tb.facts.portal' : 'tb.facts.office', { name: order.chain.portalOrder?.sentBy ?? '' })
              )}
            </dd>
          </div>
        </dl>
        {restrict.problem ? <Banner tone="danger" title={restrict.problem === 'restrict.failed' ? f('floor.failed') : f(restrict.problem)} /> : null}
        <Disclosure className="fw-flow-morefacts" summary={f('tb.facts.more')} onToggle={(event) => event.currentTarget.open && setOpened(true)}>
        <dl className="fw-flow-kv fw-flow-kv2">
          <div>
            <dt>{f('lm.facts.pieces')}</dt>
            <dd>{String(orderPiecesOf(order))}</dd>
          </div>
          {/* owr-s2-16b (prototype rec.js:118 leatherWord): each line's material once ("Kangaroo · Not decided yet"); an older answer: "—". */}
          <div>
            <dt>{f('owr.facts.material')}</dt>
            <dd>{materials.length > 0 ? materials.map((name) => name ?? f('owr.facts.notDecided')).join(' · ') : '—'}</dd>
          </div>
          <div>
            <dt>{f('owr.facts.delivery')}</dt>
            <dd>{f(`owr.facts.way.${way ?? 'NONE'}`)}</dd>
          </div>
          <div>
            <dt>{f('floor.label')}</dt>
            <dd>
              {restrict.now ? (
                <span className="fw-flow-restricted" title={f('floor.by', { name: restrict.now.by, at: formatDate(restrict.now.at, { locale }) })}>
                  <Lock size={12} aria-hidden /> {f('floor.restricted')}
                </span>
              ) : (
                f('floor.open')
              )}
            </dd>
          </div>
        </dl>
          {today}
          {links}
          {opened ? customFields : null /* they read their own values: when somebody looks */}
        </Disclosure>
      </OverviewCard>
    )
  }
  return <OverviewCard title={t('overview.facts.title')}>{today}</OverviewCard>
}
