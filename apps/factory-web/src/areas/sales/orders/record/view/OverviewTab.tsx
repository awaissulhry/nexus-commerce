'use client'

import type { ReactNode } from 'react' // F-OO-211
import { Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { HealthPill } from '../../../../../lib/production/view/HealthPill'
import type { Order } from '../../api'
import { bandHealthOf, healthInputOf, readOf } from '../overview/model'
import { orderWaitingOf } from '../overview/model' // F-OP-301 (walk #1–#3): the ONE call of the waiting list
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
// ---- F-OO-100 (order overview lane): one file per card; this file keeps the layout and the band's two parts ----
import { WhereCard } from './overview/WhereCard'
import { ProgressCard } from './overview/ProgressCard'
import { PeopleCard } from './overview/PeopleCard'
import { DatesCard } from './overview/DatesCard'
import { RequestsCard } from './overview/RequestsCard'
import { LinkedCard } from './overview/LinkedCard'
import { FactsCard } from './overview/FactsCard'
// ---- end F-OO-100
import { OrderTextCard } from './overview/FlowParts' // owb-of5 step 2: "The order as it was written" (a text order)
import { remakeLinkOf } from './overview/FlowParts' // owr-buildc-f5f6s (row 13): the remade order's door (only with its number)
import { NOTHING_WRITTEN } from '../../../../../lib/order-draft/written' // owr-buildc-f5f6s (row 13): a remake with nothing written
import { FlowProgressCard } from './overview/FlowProgressCard' // owr-ord-fin1: the design's "Progress by line" (rec.js:103)
// ---- F-CO-K1 (the shared overview kit): the tab's column and its pairs are the kit's parts; the kit brings its ONE stylesheet (the
// old overview.css moved there: F-OO-201's pairs and the shared card row). Imported after the cards, where overview.css was. ----
import { Overview, OverviewPair } from '../../../../../lib/record-overview/Overview'
import { OverviewFlow } from '../../../../../lib/record-overview/Overview' // owb-of-lm2: the design's flow of cards
import { lifeOfOrder } from '../band/model' // owb-of-lm2: the order's life (L9)
// ---- end F-CO-K1

/**
 * F-SA-232 (sales page plan N2, picks P2, P3, P4, P15, R9; 10-order-page §2.1 O1, O2; review OW-6, OW-7) — Overview, the order page's
 * first tab: "Where it is now" (the plain stage and "1 line ahead" — or before / after production the commercial words —, who acts
 * next, the ex-factory date and how often it moved, the health, the customer's own urgency, the bundles in work as counts, the five
 * plain stages with the blocked mark, "Live · as of 10:42") and "Progress by line" (the order's OWN pieces per colour line, the
 * made-to-measure units of one style × colourway as one row; "Not counted here", never 0) whose row opens the line's sizes in a
 * centred window (‹ › walk the lines). The production lane's parts in place (StageStrip, HealthPill, WaitingOnPill, PiecesGrid,
 * FreshnessLine) and the one picture part. Office face only: no operator, no station, no other customer.
 * F-OO-100: each card is its own file in view/overview/ (its rules in overview/<section>.ts); this file draws them in order.
 * F-OO-103: "Where it is now" is now the headline (status · stage), its strips, the stages and the order's moves — what it showed
 * before (who acts next, the ex-factory date, the health, Urgent, the bundles) lives in one other place each (WhereCard.tsx says where).
 * F-OO-211 (11-design §8.1): `customFields` — the order's custom fields (the container's, built once) are the 7 + 8 pair's second card,
 * beside Order facts; when no field applies (or the reader may not see them) they draw nothing and Order facts takes the row.
 * F-CO-K1: the column, the pairs and each card's frame are the shared overview kit's parts (lib/record-overview) — the same
 * markup as before, now drawn by `Overview`, `OverviewPair` and `OverviewCard`.
 */
export function OverviewTab({ order, model, actions, customFields }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; /* F-OO-211 */ customFields?: ReactNode }) {
  const locale = useLocale()
  // F-OP-103: the ONE waiting list — the Requests & changes card its rows (the Changes badge, R-22). F-OO-202: each row has its place:
  // Where it is now reads `waiting.holds`, Next dates `waiting.dates`, Requests & changes `waiting.card` (no "who acts next", F14).
  // F-OP-301 (walk #1–#3): through the ONE call the badge and the Changes tab make too; nothing claimed before the production read.
  const waiting = orderWaitingOf(order, model, locale)
  // owb-of-lm2 (LOOK MATCH): with the flow's reads the tab is the design's (FlowOverview, below); without them — a design case — today's.
  if (model.flow) return <FlowOverview order={order} model={model} actions={actions} customFields={customFields} waiting={waiting} />
  return (
    <Overview>
      <WhereCard order={order} model={model} actions={actions} waiting={waiting} />
      <ProgressCard order={order} model={model} actions={actions} />
      {/* F-OO-201 (F4): then the cards in pairs, each pair its own row — 2 equal columns while the Overview is 720 px or wider, 1
          below; a card alone takes the whole row; the two cards of a pair stretch to one height (the kit's stylesheet). */}
      <OverviewPair>
        <PeopleCard order={order} model={model} actions={actions} />
        <DatesCard order={order} model={model} actions={actions} waiting={waiting /* F-OO-143: its DATE rows */} />
      </OverviewPair>
      <OverviewPair>
        <RequestsCard order={order} model={model} actions={actions} waiting={waiting} />
        <LinkedCard order={order} model={model} actions={actions /* F-OO-207: its doors (Make work orders…, Create shipment…) */} />
      </OverviewPair>
      {/* Order facts, with Custom fields as the pair's second card (F-OO-211); alone, Order facts takes the row. */}
      <OverviewPair>
        <FactsCard order={order} model={model} actions={actions /* F-OO-209: its doors */} />
        {customFields /* F-OO-211: the order's custom fields (RecordCustomFields: nothing when no field applies) */}
      </OverviewPair>
    </Overview>
  )
}

// owb-of-lm2 (LOOK MATCH; prototype rec.js orderBody overview): with the flow's reads the tab is the design's — "Where it is now", then
// "Progress by line" only while the order is in production (before, the lines sit inside the hero; owr-ord-fin1: the design's own card,
// FlowProgressCard — its lines with their place, basket and worker, no stage counts), then the cards FLOW in two
// columns in the design's order: Asks & changes · People · Next dates · Linked records · Order facts · Custom fields.
// owb-of5 step 2 (design § 5g): an order that came as text keeps "The order as it was written" — the customer's words and files.
function FlowOverview({ order, model, actions, customFields, waiting }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; customFields?: ReactNode; waiting: ReturnType<typeof orderWaitingOf> }) {
  if (!model.flow) return null
  const life = lifeOfOrder(order, model.flow.legs).life
  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; P ui.js:239-240): a remake keeps the written card even with nothing written (once the request's
  // words are read), its head the flag "Remake of <number>" — the order read's remakeOf (null when this reader may not see that order).
  const remake = remakeLinkOf(model.prefix, order.remakeOf)
  const written = model.flow.text ?? (order.remakeOf && model.flow.textRead !== false ? NOTHING_WRITTEN : null)
  return (
    <Overview>
      <WhereCard order={order} model={model} actions={actions} waiting={waiting} />
      {/* owr-ord-fin1 (prototype rec.js:103, :71): pic · Piece · Where it is · Basket · Worker, "N lines, N pieces.", All lines. */}
      {life === 'IN_PRODUCTION' ? <FlowProgressCard order={order} model={model} /> : null}
      <OverviewFlow>
        <RequestsCard order={order} model={model} actions={actions} waiting={waiting} />
        <PeopleCard order={order} model={model} actions={actions} />
        <DatesCard order={order} model={model} actions={actions} waiting={waiting} />
        <LinkedCard order={order} model={model} actions={actions} />
        <FactsCard order={order} model={model} actions={actions} />
        {customFields}
      </OverviewFlow>
      {written ? <OrderTextCard card={written} remake={remake} /> : null}
    </Overview>
  )
}

/** The band's health chip from the production read (Late or At risk only), with its why; the order read's lateness until it comes. */
export function BandHealth({ order, model }: { order: Order; model: OrderRecordModel }) {
  const read = readOf(model.production)
  const input = healthInputOf(order, read?.headline ?? null, read?.dates ?? null)
  if (!bandHealthOf(input)) return null
  // owr-a-f8d (P ui.js:49 lateFlag, rec.js:81): the band says "Late", never "Late · N d" — P shows no days for a late order. The chip's
  // short form: its why (the popover) still says the dates and the days.
  return <HealthPill face="office" {...input} short />
}

/** "Urgent (customer)" in the band when the customer marked it (read only). */
export function BandUrgency({ model }: { model: OrderRecordModel }) {
  const t = useT('orders')
  const read = readOf(model.production)
  return read?.headline?.urgency.customer?.code === 'URGENT' ? <Tag tone="warning">{t('board.customerUrgent')}</Tag> : null
}
