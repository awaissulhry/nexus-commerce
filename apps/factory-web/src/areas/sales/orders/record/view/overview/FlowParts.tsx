'use client'

import type { StepsThrough } from '../../overview/model'
import type { Late } from '@nexus/factory-domain/production/late'
import { StoreImage } from '../../../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Check, CheckCheck, Clock, Factory, Hand, Hourglass, Image as ImageIcon, Lock, Mail, Plus, Send, Shirt, SlidersHorizontal, Truck, Undo2, Users } from 'lucide-react'
import { ChevronRight, Tag as PriceTag, type LucideIcon } from 'lucide-react' // owr-buildc-lk1: the ONE Linked records row (LinkRow)
import type { LifeNote, OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { HandStep, LifeHand } from '../../../step/model' // N16 (Session 3): the step set by hand, in the strip
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { useRecordPicture } from '../../../../../../lib/record-picture/use-record-picture'
import type { ReadPictures } from '../../../../../../lib/record-picture/cache'
import type { PictureSource } from '../../../../../../lib/record-picture/model' // owb-of-lm14
import { DeptStrip } from '../../../../../../lib/department/view/DeptStrip'
import type { Department } from '../../../../../../lib/department/model'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import type { SectionTone } from '../../../../../../lib/record-sections/Kit' // owb-of-lm2
import { InfoTip } from '../../../../../../lib/record-sections/Kit' // owr-s2-16: the card's ONE ⓘ
import { TabLink } from '../../../../../../lib/tab-link/TabLink' // owr-buildc-lk1: a Linked row to one of the order's own tabs
import { todayIn } from '../../../../../../lib/order-draft/model' // owr-buildc-lk1: the agreed prices' year (both pages)
import { useFlowWords } from '../../flow-words'
import { useCellWords } from '../../../../../../lib/order-cells/words' // owb-of-lm2: the nine words of a life (L9)
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import { MockSheet, MockStage } from '../../../../../../lib/mockup-view/MockupView' // owr-s2-where: the shared stage
import { MockCap } from '../../../../../../lib/mockup-view/MockupView' // owr-buildc-f5f6s (row 21): the ONE file row, for "No mockup yet"
import { LINES_IN_LEAD } from '../../../../../../lib/mockup-view/where-lines'
import '../../../../../../lib/mockup-view/small.css' // Owner round 2026-12-17: the design page small in the lead card
import type { Translate } from '../../../../../../lib/i18n/messages' // owr-buildc-f5f6s (row 13): "Remake of {number}" cut at its number
import { Avatar } from '../../../../../../lib/record-thread/parts/Avatar' // owr-ord-fin1: a basket's worker (as Production › On it)
import { designSendKey, type DesignState } from '../../band/model'
import { DeptChip } from '../../../../../../lib/department/view/DeptChip' // owr-buildc-f6 (row 25): a line's department
import type { LineWhere } from '../../overview/lines-progress' // owr-buildc-f6 (row 25): where each line is
import { LinkOnce } from '../../../../../../lib/link-once/LinkOnce' // gh-s1-ask-links
import './flow-parts.css'

/**
 * owb-of5 step 2 (design plan § 5i, § 5g; prototype rec.js orderBody overview, mockViewer, nextBox, orderTextCard) — the Overview's new
 * parts, drawn in today's cards (the section kit): "Where it is now" gets the mockup (the order's picture as a whole A4 page, never
 * cut), the next box (the next step in plain words) and the departments strip (S5's baskets per department); Order facts gets "On the
 * floor" with Restrict on the floor / Open it to the department (orders.manage: sales and the owner, never the designer); People gets
 * Add people and "Give the graphics to the designer" (the conversation's followers door). Draws its model; fetches nothing (the picture's read is the container's port).
 */

/**
 * The mockup: the order's picture whole (an A4 page, contain), or one quiet line while there is none.
 * owr-s2-where (the Owner's picture; P/ui.js:226 mockViewer): on the shared face's dotted stage (lib/mockup-view), the picture laid whole on
 * the white A4 page — the same stage as an order with its design pages.
 * owr-buildc-f5f6s (OFFICE-ORDERS row 21; P/ui.js:232-234 `it.noMock`): no picture (known, not while it reads) — the design's file row under
 * the stage, "No mockup yet" + "An A4 PDF, a JPG or a PNG. It can come later.", and "Attach a mockup" when the page gives `attach` (S2's ONE
 * act: the picked file onto the first line that waits for its mockup — files.upload + orders.manage; owr-s2-f3c). Left out, named: P's
 * stage "letter" (the order's text on the page) and its TXT tile — an order without a picture is not always one that came as text.
 */
export function MockupViewer({ orderId, number, read, source = 'order', attach = null, approved = false }: { /** The customer said yes to the order's design: it is there, and on no line yet. */ readonly approved?: boolean; readonly orderId: string; readonly number: string; readonly read: ReadPictures | null; /** owb-of-lm14: a Draft/Sent order's picture is its request's (`portalOrder`). */ readonly source?: PictureSource; /** owr-buildc-f5f6s (row 21): "Attach a mockup" — the picked file (null or absent: not for this reader, or no line waits for one). */ readonly attach?: ((file: File) => void) | null }) {
  const f = useFlowWords()
  const picker = useRef<HTMLInputElement>(null)
  const { src } = useRecordPicture({ source, recordId: orderId, read })
  const none = src === null
  return (
    <figure className={none ? 'fw-flow-mock fw-mkv' : 'fw-flow-mock'}>
      <MockStage plain={!src}>
        {src ? (
          <MockSheet width={297} height={210}>
            <StoreImage className="fw-flow-mock-img" src={src} alt={f('mockup.alt', { number })} loading="lazy" />
          </MockSheet>
        ) : (
          <span className="fw-flow-mock-none">
            <ImageIcon size={24} aria-hidden />
          </span>
        )}
      </MockStage>
      {none ? (
        <MockCap
          tile={null}
          name={f(approved ? 'mockup.approvedTitle' : 'mockup.noneTitle')}
          sub={f(approved ? 'mockup.approvedSub' : 'mockup.noneSub')}
          wrap
          end={
            attach ? (
              <>
                <input
                  ref={picker}
                  type="file"
                  accept="application/pdf,image/*"
                  hidden
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (file) attach(file)
                  }}
                />
                <Button size="sm" variant="secondary" onClick={() => picker.current?.click()}>
                  <ImageIcon size={14} aria-hidden /> {f('mockup.attach')}
                </Button>
              </>
            ) : null
          }
        />
      ) : null}
    </figure>
  )
}

/** How the offer that answered a sent order stands (GET …/order-requests/:id `offer.state`). */
export type OfferStands = 'PREPARED' | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'TAKEN_BACK'
/**
 * owr-buildc-f5 (row 15; P rec.js:141 nextBox): what the office's next box says — on hold first (any life), the designer's "Sales prints …",
 * a shipment on its way to our warehouse, at our warehouse without the customer's label; else the life's own words.
 */
export interface NextFacts {
  /** The production read's hold (headline.held): the order is on hold. */
  readonly onHold?: boolean
  /** A leg on its way to our warehouse (warehouseFactsOf). */
  readonly toWarehouse?: boolean
  /** At our warehouse: the customer's label came (true), not yet (false); null or absent: not read. */
  readonly label?: boolean | null
  /** gh-s1-walk2-order (E19): the order was printed once (print/model.ts printedOnceOf — its FIRST print exists). */
  readonly printed?: boolean
  /** What stops the first print (before-print): how many points; and whether they are still read. */
  readonly printStops?: number
  readonly printReading?: boolean
  /** What the print needs could not be read here: never "print" as if nothing were missing. */
  readonly printUnread?: boolean
  /** In production, every basket past its last department: Quality releases it now. */
  readonly release?: boolean
  /** The pieces that are ready stand on a shipment that did not leave yet: its number, and whether its box is packed. */
  readonly shipment?: { readonly number: string; readonly packed: boolean } | null
  /** A draft of our own (absent: the customer's): is something ordered on it yet. */
  readonly draft?: 'EMPTY' | 'FILLED'
  /** How we answered an order that a customer sent, when that did not confirm it: no, or with an offer, and how that offer stands. */
  readonly answered?: 'REFUSED' | OfferStands
  /** The way on from there. */
  readonly door?: ReactNode
  /** Some pieces left and others are still here: what those wait for — a shipment of theirs, or the work. */
  readonly here?: 'READY' | 'MAKING' | null
}
export function nextKeyOf(life: OrderLife, printsNot: boolean, next: NextFacts = {}): string {
  if (next.onHold) return 'next.onHold'
  if (next.answered) return next.answered === 'REFUSED' ? 'next.refused' : `next.offer.${next.answered}`
  // A draft of our own waits for us: its lines first, then the Confirm.
  if (life === 'DRAFT' && next.draft) return next.draft === 'EMPTY' ? 'next.fillLines' : 'next.confirmOurs'
  // gh-s1-walk2-order (E19, S5's walk 2; adds to E7): printed and started, the order is still CONFIRMED until its released work order
  // moves it (the API's sales.ordersFollowWorkOrders on workorder.released) — the box said "Print and start the work" beside "Printed ✓".
  if (life === 'CONFIRMED' && next.printed) return 'next.printed'
  if (life === 'CONFIRMED' && printsNot) return 'lm.next.salesPrints'
  if (life === 'CONFIRMED' && (next.printStops ?? 0) > 0) return 'next.printStops'
  if (life === 'CONFIRMED' && next.printReading) return 'next.printReading'
  if (life === 'CONFIRMED' && next.printUnread) return 'next.printUnread'
  if (life === 'IN_PRODUCTION' && next.release) return 'next.release'
  if (life === 'READY_TO_SHIP' && next.shipment) return next.shipment.packed ? 'next.shipmentPacked' : 'next.shipmentDraft'
  if (life === 'SHIPPED' && next.here) {
    if (next.shipment) return next.shipment.packed ? 'next.shipmentPacked' : 'next.shipmentDraft'
    return next.here === 'READY' ? 'next.READY_TO_SHIP' : next.release ? 'next.release' : 'next.IN_PRODUCTION'
  }
  if (life === 'SHIPPED' && next.toWarehouse) return 'next.toWarehouse'
  if (life === 'AT_OUR_WAREHOUSE' && next.label === false) return 'next.waitsLabel'
  return `next.${life}`
}

/**
 * gh-s1-walk2-order (E19): the words of "Where it is now" for a confirmed order (keys of `order-life`): printed already, "Confirmed ·
 * Printed"; else "Confirmed: waits for the print" — the card said it waits for the print while the same page said "Printed ✓".
 */
export const confirmedPlaceKeysOf = (printed: boolean): readonly string[] => (printed ? ['life.CONFIRMED', 'note.PRINTED'] : ['note.WAITS_FOR_PRINT'])

/** The next step in plain words, by the order's life (prototype nextBox): what happens next and who does it, then the order's three facts. */
export function NextBox({ life, facts, tone = 'slate', printsNot = false, next }: { readonly life: OrderLife; /** owb-of-lm8: the reader does not print (the designer): "Sales prints the pages and starts the work." */ readonly printsNot?: boolean; /** owb-of-lm2: the tile's tone (the life's, as the card's). */ readonly tone?: SectionTone; /** owb-of-lm2: Pieces · Promised · Open points (prototype nextBox's kv). */ readonly facts?: readonly { readonly label: string; readonly value: string }[]; /** owr-buildc-f5 (row 15): on hold, to our warehouse, the label. */ readonly next?: NextFacts }) {
  const f = useFlowWords()
  return (
    <div className="fw-flow-next" role="note">
      <span className="fw-flow-next-row">
        <span className={`fw-flow-next-i fw-sec-tone-${tone}`} aria-hidden="true">
          <ArrowRight size={15} />
        </span>
        <span className="fw-flow-next-said">
          <span className="fw-flow-next-h">{f('next.title')}</span>
          <span className="fw-flow-next-w">{f(nextKeyOf(life, printsNot, next), { count: next?.printStops ?? 0, number: next?.shipment?.number ?? '' })}</span>
        </span>
        {next?.door ? <span className="fw-flow-next-door">{next.door}</span> : null}
      </span>
      {facts && facts.length > 0 ? (
        <dl className="fw-flow-next-kv">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}

/**
 * owb-of-lm2 (LOOK MATCH; prototype ui.js lifeLine) — the order's five steps, Sent · Confirmed · In production · Shipped · Delivered,
 * each done, now or to come (owr-s2-16: the design's own dots, below). The step words are the base's nine (`order-life`, L9: no second word
 * map); "now" in production names the department (`stage`). A draft has none done; a withdrawn order draws no steps.
 */
const LIFE_STEPS = ['SENT', 'CONFIRMED', 'IN_PRODUCTION', 'SHIPPED', 'DELIVERED'] as const
const LIFE_STEP_AT: Record<OrderLife, number> = { DRAFT: -1, SENT: 0, CONFIRMED: 1, IN_PRODUCTION: 2, READY_TO_SHIP: 2, SHIPPED: 3, AT_OUR_WAREHOUSE: 3, DELIVERED: 4, WITHDRAWN: -2 }
export function lifeStepsOf(life: OrderLife): { readonly id: (typeof LIFE_STEPS)[number]; readonly state: 'done' | 'todo'; readonly current: boolean }[] {
  const at = LIFE_STEP_AT[life]
  if (at < -1) return []
  return LIFE_STEPS.map((step, index) => ({ id: step, state: index < at || (index === at && life === 'DELIVERED') ? 'done' : 'todo', current: index === at }))
}
// owr-s2-16 (look round 2 S2-12 "Step bar": prototype ui.js lifeLine, v2.css .lifeline): the design's five steps — a big round dot per step
// (a tick when done; else the step's own icon: Sent mail · Confirmed tick · In production factory · Shipped truck · Delivered two ticks),
// green when done, filled blue when now, the line between them green after a done step; the word, then Done · Now · To come (in
// production: the department; ready: Ready to ship; at our warehouse: its words). Not the DS MilestoneTracker: it draws no step icon.
const LIFE_STEP_ICON = { SENT: Mail, CONFIRMED: Check, IN_PRODUCTION: Factory, SHIPPED: Truck, DELIVERED: CheckCheck } as const

// ---- N16 (owner round 2026-12-17, Session 3; pictures 01–03): the strip while a step set by hand stands (its words: step/model lifeHandOf)
const HAND_STEP_AT: Readonly<Record<HandStep, number>> = Object.freeze({ CONFIRMED: 1, IN_PRODUCTION: 2, READY: 2, SHIPPED: 3, DELIVERED: 4 })
/** The facts finished this step: the order left it, or nothing is left to do in it (ready to ship: the work is done). */
const FACTS_DONE: ReadonlySet<OrderLife> = new Set<OrderLife>(['SENT', 'CONFIRMED', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED'])
/**
 * The strip while a hand step stands: the hand step is "now", every other step says what the FACTS say — a tick only on a step the facts
 * finished, "work" on the one they stand in, to come after it. `pill`: on the line after the facts' step (Delivered has no line: before it).
 */
export function handLifeStepsOf(life: OrderLife, hand: Pick<LifeHand, 'step' | 'partly'>): { readonly id: (typeof LIFE_STEPS)[number]; readonly state: 'hand' | 'done' | 'work' | 'todo'; readonly pill: boolean }[] {
  const at = LIFE_STEP_AT[life]
  if (at < -1) return []
  const now = HAND_STEP_AT[hand.step]
  const pillAt = Math.min(Math.max(at, 0), LIFE_STEPS.length - 2)
  const factsDone = FACTS_DONE.has(life) && !hand.partly
  return LIFE_STEPS.map((id, index) => ({ id, state: index === now ? 'hand' : index < at || (index === at && factsDone) ? 'done' : index === at ? 'work' : 'todo', pill: index === pillAt }))
}

function HandLifeSteps({ life, stage, hand }: { readonly life: OrderLife; readonly stage: string | null; readonly hand: LifeHand }) {
  const f = useFlowWords()
  const words = useCellWords()
  const steps = handLifeStepsOf(life, hand)
  if (steps.length === 0) return null
  return (
    <ol className="fw-flow-lifeline has-hand" aria-label={f('lm.steps.list')}>
      {steps.map((step) => {
        const Icon = step.state === 'hand' ? Hand : step.state === 'done' ? Check : LIFE_STEP_ICON[step.id]
        const sub = step.state === 'done' ? f('lm.steps.done') : step.state === 'work' ? (life === 'IN_PRODUCTION' && stage ? stage : words.life(`life.${life}`)) : f('lm.steps.todo')
        return (
          <li key={step.id} className={[step.state === 'hand' ? 'is-hand' : step.state === 'done' ? 'is-done' : '', step.pill ? 'has-facts' : ''].filter(Boolean).join(' ') || undefined} aria-current={step.state === 'hand' ? 'step' : undefined}>
            <span className="fw-flow-lifeline-dot" aria-hidden="true">
              <Icon size={16} />
            </span>
            {step.pill ? <span className="fw-flow-lifeline-facts">{hand.facts}</span> : null}
            <span className="fw-flow-lifeline-lab">
              {step.id === 'IN_PRODUCTION' ? (
                <>
                  <span className="fw-flow-wide">{words.life('life.IN_PRODUCTION')}</span>
                  <span className="fw-flow-narrow">{hand.makingShort}</span>
                </>
              ) : (
                words.life(`life.${step.id}`)
              )}
            </span>
            <span className="fw-flow-lifeline-sub">
              {step.state === 'hand' ? (
                <>
                  <span className="fw-flow-wide">{hand.now}</span>
                  <span className="fw-flow-narrow">{hand.nowShort}</span>
                </>
              ) : (
                sub
              )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

// ---- end N16

export function LifeSteps({ life, stage, hand = null }: { readonly life: OrderLife; /** The department the order is in now (production), in words. */ readonly stage?: string | null; /** N16: the step set by hand while it stands; absent: the facts, as before. */ readonly hand?: LifeHand | null }) {
  const f = useFlowWords()
  const words = useCellWords()
  const shown = lifeStepsOf(life)
  if (shown.length === 0) return null
  if (hand) return <HandLifeSteps life={life} stage={stage ?? null} hand={hand} />
  const sub = (step: (typeof shown)[number]): string => {
    if (step.state === 'done') return f('lm.steps.done')
    if (!step.current) return f('lm.steps.todo')
    if (step.id === 'IN_PRODUCTION' && life === 'IN_PRODUCTION' && stage) return stage
    if (step.id !== life) return words.life(`life.${life}`)
    return f('lm.steps.now')
  }
  return (
    <ol className="fw-flow-lifeline" aria-label={f('lm.steps.list')}>
      {shown.map((step) => {
        const Icon = step.state === 'done' ? Check : LIFE_STEP_ICON[step.id]
        return (
          <li key={step.id} className={step.state === 'done' ? 'is-done' : step.current ? 'is-now' : undefined} aria-current={step.current ? 'step' : undefined}>
            <span className="fw-flow-lifeline-dot" aria-hidden="true">
              <Icon size={16} />
            </span>
            <span className="fw-flow-lifeline-lab">{words.life(`life.${step.id}`)}</span>
            <span className="fw-flow-lifeline-sub">{sub(step)}</span>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * owr-s2-16 (look round 2 S2-12 "Next dates"; prototype rec.js:414 stepsLine, v2.css:914 .steps2) — the six steps to shipping as small
 * chips, two rows of three: Confirmed · Printed · In production · Quality check · Packed · Shipped, each done (green, a tick) or to come
 * (an empty circle). From the order's life (and its printed work orders); a draft or sent order draws none.
 */
export const SHIP_STEPS = ['CONFIRMED', 'PRINTED', 'IN_PRODUCTION', 'QUALITY', 'PACKED', 'SHIPPED'] as const
export function shipStepsOf(life: OrderLife, printed: boolean, packing = false, through: StepsThrough | null = null): { readonly id: (typeof SHIP_STEPS)[number]; readonly done: boolean; /** Not all its pieces are through it: how many are. */ readonly part?: { readonly count: number; readonly of: number } }[] {
  if (life === 'DRAFT' || life === 'SENT' || life === 'WITHDRAWN') return []
  const after = (lives: readonly OrderLife[]) => lives.includes(life)
  const made = after(['READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED'])
  const done: Record<(typeof SHIP_STEPS)[number], boolean> = {
    CONFIRMED: true,
    PRINTED: printed || after(['IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED']),
    IN_PRODUCTION: after(['IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED']),
    QUALITY: made,
    PACKED: made && !packing,
    SHIPPED: after(['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED']),
  }
  return SHIP_STEPS.map((id) => {
    const count = through && (id === 'QUALITY' || id === 'PACKED' || id === 'SHIPPED') ? through[id] : null
    return through && count !== null && count < through.of ? { id, done: false, part: { count, of: through.of } } : { id, done: done[id] }
  })
}
export function ShipSteps({ life, printed, packing = false, through = null }: { readonly life: OrderLife; readonly printed: boolean; /** Quality released it and a basket is still being packed: "Packed" is not done. */ readonly packing?: boolean; /** Only some pieces left: how many are through each step. */ readonly through?: StepsThrough | null }) {
  const f = useFlowWords()
  const steps = shipStepsOf(life, printed, packing, through)
  if (steps.length === 0) return null
  return (
    <ol className="fw-flow-steps2" aria-label={f('owr.steps.list')}>
      {steps.map((step) => (
        <li key={step.id} className={step.done ? 'is-done' : undefined}>
          <span className="fw-flow-steps2-d" aria-hidden="true">
            {step.done ? <Check size={10} /> : null}
          </span>
          <span>{step.part ? f('owr.steps.part', { step: f(`owr.steps.${step.id}`), count: step.part.count, of: step.part.of }) : f(`owr.steps.${step.id}`)}</span>
          {step.part ? null : <span className="fw-flow-vh">{step.done ? f('lm.steps.done') : f('lm.steps.todo')}</span>}
        </li>
      ))}
    </ol>
  )
}

/** owr-s2-16 (look round 2 S2-12 "ⓘ: one on every card"; prototype rec.js sec() `info`): a card's ONE ⓘ, at the end of its head. */
export function CardInfo({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <span className="fw-flow-cardinfo">
      <InfoTip section={title}>{children}</InfoTip>
    </span>
  )
}

/**
 * owb-of-lm2 (LOOK MATCH; prototype rec.js whereTable compact) — "Progress by line" inside "Where it is now" while the order is not in
 * production: one row a line — its picture, its name and pieces, and where it is (Not started · Waits for the print · the order's life).
 * owr-s2-where (prototype rec.js:61 `qline('slate', 'hourglass', …)`, v2.css:73 `.chip.line`): a waiting place is the design's line chip.
 * owr-buildc-f6 (row 25; P rec.js:48-51 pieceWhere): each line its own place when the page gives one (`where`, lines-progress whereNowOf:
 * "2 of 3 shipped", Shipped, its department, Ready, In production); none, or the life (`kind: 'life'`): the order's life chip as before.
 * Owner round 2026-12-17 (question 1 = A): the first LINES_IN_LEAD lines, so the customer's message under the card is in sight; the count stays
 * the whole order's and the host's button says it ("All 12 lines"). No place in this table is a warning or a wait: those are the card's strips.
 */
export function LinesWhere({ lines, life, note = null, onAll }: { readonly lines: readonly { readonly id: string; readonly name: string; readonly pieces: number; readonly picture: string | null; /** owr-buildc-f6 (row 25): this line's own place; absent: the order's life. */ readonly where?: LineWhere | null }[]; readonly life: OrderLife; readonly note?: LifeNote | null; readonly onAll?: ReactNode }) {
  const f = useFlowWords()
  if (lines.length === 0) return null
  const where =
    life === 'DRAFT' || life === 'SENT' ? (
      <Tag tone="neutral" className="fw-flow-lw-chip">
        <Hourglass size={13} aria-hidden /> {f('lm.where.notStarted')}
      </Tag>
    ) : life === 'CONFIRMED' ? (
      <Tag tone="neutral" className="fw-flow-lw-chip">
        <Hourglass size={13} aria-hidden /> {f('lm.where.waitsPrint')}
      </Tag>
    ) : (
      <StateChip life={life} note={note} />
    )
  return (
    <div className="fw-flow-lw">
      <div className="fw-flow-lw-h">
        <span className="fw-flow-lw-t">{f('lm.where.lines')}</span>
        <span className="fw-sec-n">{lines.length}</span>
        <span className="fw-flow-lw-grow" />
        {onAll}
      </div>
      <LinesTable rows={lines.slice(0, LINES_IN_LEAD).map((line) => ({ ...line, where: line.where && line.where.kind !== 'life' ? <LineWhereChip where={line.where} life={life} /> : where }))} />
    </div>
  )
}

/**
 * Where a line's pieces are, as the design's chips say it (rec.js:48-51 pieceWhere; ui.js stageChip, lifeChip). owr-buildc-f6 (row 25): moved
 * here from FlowProgressCard — "Progress by line" and "Where it is now"'s lines draw the ONE chip.
 */
export function LineWhereChip({ where, life }: { readonly where: LineWhere; readonly life: OrderLife }) {
  const f = useFlowWords()
  const cells = useCellWords()
  switch (where.kind) {
    case 'dept':
      return <DeptChip dept={where.dept} />
    case 'ready':
      return <Tag tone="success">{f('baskets.ready')}</Tag>
    case 'release':
      return <StateChip life="IN_PRODUCTION" note={{ kind: 'WAITS_FOR_RELEASE' }} />
    case 'shipped':
      return <StateChip life="SHIPPED" />
    case 'partlyShipped':
      // P: qline('emerald', 'truck', 'k of n shipped') — the design's line chip in its emerald.
      return (
        <Tag tone="neutral" className="fw-flow-lw-chip is-emerald">
          <Truck size={13} aria-hidden /> {cells.life('note.PARTLY_SHIPPED', { shipped: where.shipped, total: where.total })}
        </Tag>
      )
    case 'making':
      return <StateChip life="IN_PRODUCTION" />
    case 'closed':
      return <Tag tone="neutral">{f('baskets.closedShort')}</Tag> // owr-gh-s2-flow-words (T7)
    case 'life':
      return <StateChip life={life} />
  }
}

/** owr-ord-fin1: one row of the lines' table — its picture, its name and pieces, where it is; with `more` its basket and its worker. */
export interface LinesTableRow {
  readonly id: string
  readonly name: string
  readonly pieces: number
  readonly picture: string | null
  readonly where: ReactNode
  readonly basket?: string | null
  readonly worker?: string | null
}

/**
 * owr-ord-fin1 (prototype rec.js:71 whereTable) — the lines' table of "Progress by line": pic · Piece · Where it is, and with `more` (the
 * office, in production) Basket · Worker (P qworker: the face and the name; none: "—"). The compact one sits in "Where it is now".
 */
export function LinesTable({ rows, more = false }: { readonly rows: readonly LinesTableRow[]; readonly more?: boolean }) {
  const f = useFlowWords()
  return (
    <table className="fw-flow-lw-table">
      <thead>
        <tr>
          <th>
            <span className="fw-flow-vh">{f('lm.where.picture')}</span>
          </th>
          <th>{f('lm.where.piece')}</th>
          <th>{f('lm.where.where')}</th>
          {more ? <th>{f('owr.baskets.basket')}</th> : null}
          {more ? <th>{f('owr.baskets.worker')}</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((line) => (
          <tr key={line.id}>
            <td className="fw-flow-lw-pic">{line.picture ? <StoreImage src={line.picture} alt="" loading="lazy" /> : <Shirt size={18} aria-hidden />}</td>
            <td className="fw-flow-lw-name">
              {line.name} <span className="fw-so-hint">· {f('lm.where.pieces', { count: line.pieces })}</span>
            </td>
            <td data-label={f('lm.where.where')}>{line.where}</td>
            {more ? (
              <td className="fw-flow-lw-code" data-label={f('owr.baskets.basket')}>
                {line.basket ?? <span className="fw-so-hint">—</span>}
              </td>
            ) : null}
            {more ? (
              <td data-label={f('owr.baskets.worker')}>
                {line.worker ? (
                  <span className="fw-flow-lw-who">
                    <Avatar name={line.worker} size="sm" /> {line.worker}
                  </span>
                ) : (
                  <span className="fw-so-hint">—</span>
                )}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * The mockup beside the order's steps, the next box and — in production — the departments strip, else the lines and where each is (the
 * hero of "Where it is now"; one column in a narrow card). owb-of-lm2: the prototype's order (lifeLine · nextBox · deptStrip | whereTable).
 */
export function WhereHero({ orderId, number, read, life, departments, stage, facts, lines, tone, printsNot = false, source = 'order', mockup, next, warehouse = null, said = null, hand = null }: { /** N16 (Session 3; picture 01): the head line over the steps ("Shipped · set by hand. The facts say: …") and the strip's hand step; absent: as before. */ readonly said?: ReactNode; readonly hand?: LifeHand | null; /** owr-s2-4 step 1 (O7): the mockup viewer (each line's design page); absent: the order's ONE picture. */ readonly mockup?: ReactNode; readonly tone?: SectionTone; readonly printsNot?: boolean; /* owb-of-lm14 */ readonly source?: PictureSource; readonly orderId: string; readonly number: string; readonly read: ReadPictures | null; readonly life: OrderLife; /** owr-buildc-f5 (row 15): the next box's facts. */ readonly next?: NextFacts; /** owr-buildc-f5 (row 15): at our warehouse — the label came, where it waits (warehouseFactsOf's `here`). */ readonly warehouse?: { readonly label: boolean | null; readonly place: string | null } | null; readonly departments: readonly { readonly dept: Department; readonly count: number }[] | null; /* owb-of-lm2 */ readonly stage?: string | null; readonly facts?: readonly { readonly label: string; readonly value: string }[]; readonly lines?: ReactNode }) {
  return (
    <div className={said ? 'fw-flow-hero fw-mk-small has-said' : 'fw-flow-hero fw-mk-small'}>
      {said ? <div className="fw-flow-hero-said">{said}</div> : null}
      {mockup ?? <MockupViewer orderId={orderId} number={number} read={read} source={source} />}
      <div className="fw-flow-hero-side">
        <LifeSteps life={life} stage={stage ?? null} hand={hand} />
        <NextBox life={life} facts={facts} tone={tone} printsNot={printsNot} {...(next ? { next } : {})} />
        {life === 'AT_OUR_WAREHOUSE' && warehouse ? <WarehouseNote label={warehouse.label} place={warehouse.place} /> : null}
        {life === 'IN_PRODUCTION' && departments && departments.length > 0 ? <DeptStrip tiles={departments} kind="baskets" /> : null}
        {life !== 'IN_PRODUCTION' ? lines : null}
      </div>
    </div>
  )
}

/**
 * owr-buildc-f5 (row 15; P rec.js:102): under the next box at our warehouse — "The label is here. Send it on." (info) or "It waits at
 * {place} for the customer’s label." (warning). Not read (an older leg answer, no warehouse name): nothing (the box says it).
 */
export function WarehouseNote({ label, place }: { readonly label: boolean | null; readonly place: string | null }) {
  const f = useFlowWords()
  if (label === true) return <Banner tone="info" icon={<Check size={18} aria-hidden />} title={f('warehouse.labelHere')} />
  if (label === false && place) return <Banner tone="warning" icon={<Hourglass size={18} aria-hidden />} title={f('warehouse.waitsAt', { place })} />
  return null
}

/**
 * owr-buildc-f6 (row 18; P rec.js:119 `custom`): the design's "Custom fields" card while no custom field applies — its mark, "No custom field
 * yet." and its ⓘ. The Draft / Sent page draws it; the confirmed page hands it to RecordCustomFields as its `empty` card (always drawn).
 */
export function NoCustomFieldCard() {
  const f = useFlowWords()
  return <OverviewCard icon={<SlidersHorizontal aria-hidden />} tone="slate" title={f('owr.custom.title')} answer={f('owr.custom.none')} aside={<CardInfo title={f('owr.custom.title')}>{f('owr.info.custom')}</CardInfo>} />
}

/** owr-buildc-f5 (W15; P ui.js:49 lateFlag): the red "Late" flag after the promised day while the order is late (the day is over, or the floor says so). */
export function LateFlag({ late }: { readonly late: Late | null }) {
  const f = useFlowWords()
  if (!late) return null
  return (
    <Tag tone="danger">
      <Clock size={12} aria-hidden /> {late.why === 'DAY_OVER' ? f('lm.dates.lateFlag') : f('lm.dates.floorSays', { count: late.days })}
    </Tag>
  )
}

/**
 * owr-s2-16 (look round 2 S2-12, S2-14; prototype rec.js:117 Order facts head, rec.js Problems & holds head): Restrict on the floor / Open
 * it to the department as a head button (outlined, its icon). Drawn only for who may (orders.manage, not closed); held while it saves.
 */
export function RestrictDoor({ restricted, busy, onRestrict, short = false }: { readonly restricted: boolean; readonly busy: boolean; readonly onRestrict?: (restricted: boolean) => void; /** Problems & holds: the design's short words "Restrict" / "Open to the department" (rec.js:461; owr-a-f8d). */ readonly short?: boolean }) {
  const f = useFlowWords()
  return (
    <Button size="sm" variant="secondary" heldReason={busy ? f('floor.busy') : null} onClick={() => onRestrict?.(!restricted)}>
      {restricted ? <Users size={14} aria-hidden /> : <Lock size={14} aria-hidden />} {restricted ? (short ? f('owr.liftShort') : f('floor.lift')) : short ? f('owr.restrictShort') : f('floor.restrict')}
    </Button>
  )
}

/**
 * People's two doors (prototype: Add people · Give the graphics to the designer). Add people: the conversation's followers, where it
 * lives. owr-s2-f1 (finish row 3; prototype core.js:746 designHelp): Give the graphics to the designer is ONE press (`onGive`: to the
 * customer's Factory designer), held while it runs, its refusal in words under the doors; it is gone once the design work is on.
 */
export function PeopleDoors({ onFollowers, designer, onGive, give }: { readonly onFollowers: () => void; /** "Give the graphics to the designer": sales, before the print. */ readonly designer: boolean; readonly onGive?: () => void; readonly give?: { readonly busy: boolean; readonly problem: string | null } | null }) {
  const f = useFlowWords()
  return (
    <div className="fw-flow-peopledoors">
      {/* owb-of-lm2 (prototype rec.js "People"): outline buttons with their icons (+ · picture). */}
      <Button size="sm" variant="secondary" onClick={onFollowers}>
        <Plus size={14} aria-hidden /> {f('people.add')}
      </Button>
      {designer && onGive ? (
        <Button size="sm" variant="secondary" heldReason={give?.busy ? f('people.giving') : null} onClick={onGive}>
          <ImageIcon size={14} aria-hidden /> {f('people.designer')}
        </Button>
      ) : null}
      {designer && give?.problem ? (
        <p className="fw-pt-sub" role="alert">
          {give.problem === 'give.failed' ? f('people.giveFailed') : f(give.problem) /* gh-s1-words-2 (A13) */}
        </p>
      ) : null}
    </div>
  )
}

/** owr-buildc-f5f6s (OFFICE-ORDERS row 13): the order this one remakes — its office number and the door to its page (drawn only with the number). */
export interface RemakeLink {
  readonly href: string
  readonly number: string
}

/** owr-buildc-f5f6s (row 13): the door to the remade order — only with its office number (none: no door; a door built from an id alone could
 * lead to an order this reader may not see). The ONE rule of both pages. Pure. */
export function remakeLinkOf(prefix: string, remakeOf: { readonly id: string; readonly number?: string | null } | null | undefined): RemakeLink | null {
  return remakeOf?.number ? { href: `${prefix}/sales/orders/${encodeURIComponent(remakeOf.id)}`, number: remakeOf.number } : null
}

const NUMBER_MARK = '\u0001'
/**
 * owr-buildc-f5f6s (OFFICE-ORDERS row 13; P rec.js:110 "Remake of <b>SEED-SO-0013</b>" ›): `linked.remakeOf` cut at its number — the words
 * before it and after it (en and it put it last), so the number can stand bold or as the row's value. Pure.
 */
export function remakeOfWordsOf(f: Translate): { readonly lead: string; readonly tail: string } {
  const [lead = '', tail = ''] = f('linked.remakeOf', { number: NUMBER_MARK }).split(NUMBER_MARK)
  return { lead: lead.trim(), tail: tail.trim() }
}

/**
 * owr-buildc-lk1 (the last walk, look/BUILD-C.md difference 1; P rec.js:110-112 `.linkrow`): ONE Linked records row for both order pages —
 * the Draft / Sent page and the confirmed page's flow face: the icon, the words with the record in bold, › when it opens a page. `href`: a
 * door (a Link; `tab`: one of the order's own tabs, TabLink, no prefetch); none: a plain row (Deliver directly to). `sub`: P's small second
 * line. Its look: flow-parts.css `.fw-flow-link` (the Draft page's own rows before, moved here).
 */
export function LinkRow({ icon: Icon, href, tab = false, sub, children }: { icon: LucideIcon; href?: string | null; tab?: boolean; sub?: ReactNode; children: ReactNode }): ReactNode {
  const body = (
    <>
      <Icon size={14} aria-hidden />
      <span className="fw-flow-link-grow">
        {children}
        {sub ? <small>{sub}</small> : null}
      </span>
      {href ? <ChevronRight size={14} aria-hidden /> : null}
    </>
  )
  if (!href) return <div className="fw-flow-link">{body}</div>
  return tab ? (
    <TabLink className="fw-flow-link" href={href}>
      {body}
    </TabLink>
  ) : (
    <Link className="fw-flow-link" href={href}>
      {body}
    </Link>
  )
}

/** owr-buildc-lk1 (P rec.js:110): "Remake of <b>number</b> ›" — the order this one remakes, the FIRST row on both pages (row 13). */
export function RemakeLinkRow({ remake, words }: { remake: RemakeLink; words: { readonly lead: string; readonly tail: string } }): ReactNode {
  return (
    <LinkRow icon={Undo2} href={remake.href}>
      {words.lead} <b>{remake.number}</b>
      {words.tail ? ` ${words.tail}` : null}
    </LinkRow>
  )
}

/** owr-buildc-lk1 (P rec.js:112): "Agreed prices <year> ›" — Finance's Agreed prices page, both pages (the caller checks the price grain). */
export function AgreedPricesLinkRow({ prefix }: { prefix: string }): ReactNode {
  const f = useFlowWords()
  return (
    <LinkRow icon={PriceTag} href={`${prefix}/finance/agreed-prices`}>
      {f('linked.agreed', { year: todayIn().slice(0, 4) })}
    </LinkRow>
  )
}

/**
 * owb-of7 step 2 (design plan § 5f, § 5zk; prototype office.js designAsk) — "Send the design for approval": ONE `POST /approvals-out`
 * (kind ARTWORK on the order, its picture as the mockup); the state then shows as the band's Design tag (waits / approved / change).
 * Drawn only for who may (band/model.ts maySendDesign: partners.approvals.ask + orders.manage, or the office designer on the order —
 * owb-b8); held in words while the order has no picture or a request waits.
 */
export function SendDesignDoor({ design, onSend, bare = false }: { readonly design: { readonly state: DesignState | null; readonly may: boolean; readonly held: string | null; readonly busy: boolean; readonly problem: string | null; /* gh-s1-ask-links */ readonly linkOnce?: string | null; /** The designer's wall: the press gives it to the office (`withOffice`: it has it). */ readonly toOffice?: boolean; readonly withOffice?: boolean }; readonly onSend?: () => void; /** owr-s2-16b: the button alone (a card head's door; the card says the state and a refusal itself). */ readonly bare?: boolean }) {
  const f = useFlowWords()
  if (!design.may) return null
  // Nothing to send yet: said in words where a button would stand, never a grey button whose reason hides.
  if (design.held) return bare ? <span className="fw-so-hint">{f(design.held)}</span> : null
  if (bare)
    return (
      <Button size="sm" variant="secondary" heldReason={design.busy ? f('design.busy') : design.held ? f(design.held) : null} onClick={() => onSend?.()}>
        <Send size={14} aria-hidden /> {f((design.state === 'BEFORE' || design.state === 'BACK') && !design.toOffice ? 'design.again' : designSendKey(design.toOffice))}
      </Button>
    )
  return (
    <div className="fw-flow-design">
      <Button size="sm" variant="secondary" heldReason={design.busy ? f('design.busy') : design.held ? f(design.held) : null} onClick={() => onSend?.()}>
        <Send size={14} aria-hidden /> {f((design.state === 'BEFORE' || design.state === 'BACK') && !design.toOffice ? 'design.again' : designSendKey(design.toOffice))}
      </Button>
      {design.withOffice ? <Banner tone="success" title={f('design.withOffice')} /> : null}
      {design.state ? <span className="fw-so-hint">{f(`design.state.${design.state}`)}</span> : null}
      {design.problem ? <Banner tone="danger" title={f(design.problem) /* gh-s1-words-2 (E8) */} /> : null}
      {/* gh-s1-ask-links (glitch hunt E1): the ask's link, once, when no e-mail carried it. */}
      {design.linkOnce ? (
        <Banner tone="warning" title={f('design.linkOnce')}>
          <LinkOnce url={design.linkOnce} />
        </Banner>
      ) : null}
    </div>
  )
}
