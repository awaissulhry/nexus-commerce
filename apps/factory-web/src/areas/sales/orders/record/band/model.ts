import { APPROVAL_LIMITS } from '@nexus/factory-domain/approvals-out/rules'
import { orderLifeOf, type LifeNote, type OrderLife, type OrderLifeAnswer, type OrderStatusFacts } from '@nexus/factory-domain/sales/order-life'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import type { SaveOrderPicture } from '../../../../../lib/record-picture/api'
import type { PictureChoice } from '../../../../../lib/record-picture/order-picture'
import type { PictureUpload } from '../../../../../lib/record-picture/upload-ports' // owr-s2-13 (step 3)
import type { Department } from '../../../../../lib/department/model'
import type { BasketCard } from '../../../../../lib/production/baskets-board'
import type { ReadOrderLog } from '../../../../../lib/change-log/api'
import type { PaymentNotice } from './api'
import { isApiError, issuePath } from '../../../../../lib/api/errors' // gh-s1-words-2: flowProblemOf

/**
 * owb-of5 step 1 (design plan § 5i "ONE frame for every record page"; prototype rec.js orderBand, office.js officeNext) — the order
 * band's rules, pure: the ONE main act of an order by its life, the tags beside its ONE state chip, and its life from the facts the
 * office reads. ONE design order is two records (a Draft or Sent order is a PortalOrderRequest, Confirm makes the SalesOrder): both
 * pages ask these rules, so the band says the same thing on both.
 *
 *   Draft · Sent        → Confirm the order…           (orders.manage)
 *   Confirmed           → Print and start the work…    (production.print.start — drawn only for who holds it; S3's window)
 *   In production       → no main act
 *   Ready to ship       → Ship…                        (shipping.manage or shipping.plan, with pieces ready; S3's window)
 *   Shipped · a leg on its way to our warehouse → It arrived     (the leg's own `may.arrived`; S3's window)
 *   At our warehouse    → Send on to the customer      (the leg's own `may.sendOn`; S3's window)
 *   Shipped (in full, straight to the customer) → The carrier says: delivered   (shipping.manage; the shipment window's Mark delivered)
 *
 * An act this reader may not do is not drawn (the section kit's rule: a button you may not use is not drawn).
 */

export const ORDER_ACTS = ['CONFIRM', 'PRINT', 'SHIP', 'ARRIVED', 'SEND_ON', /* owr-buildc-f5 (row 12) */ 'DELIVER'] as const
export type OrderAct = (typeof ORDER_ACTS)[number]

/** A warehouse leg as S3's read gives it (`GET /shipping/warehouse-legs?salesOrderId=`, owb-ss1 Shape). */
export type LegState = 'ON_THE_WAY' | 'AT_OUR_WAREHOUSE' | 'SENT_ON'
export interface LegFacts {
  readonly shipmentId: string
  readonly state: LegState
  readonly may: { readonly arrived: boolean; readonly sendOn: boolean }
  /** owr-s2-f3 (row 11): the customer's shipping label came (true) or not yet (false); absent: not read (an older answer). */
  readonly label?: boolean
  /** owr-buildc-f5 (row 15; P rec.js:102): the warehouse's name, where it waits for the label; absent: not read (an older answer). */
  readonly place?: string
}

export interface ActInput {
  readonly life: OrderLife
  readonly note?: LifeNote | null
  /**
   * What this reader may do: confirm (orders.manage), print (production.print.start), ship (a shipping right AND pieces ready), deliver
   * (owr-buildc-f5: shipping.manage — the Warehouse's own status event).
   */
  readonly may: { readonly confirm?: boolean; readonly print?: boolean; readonly ship?: boolean; readonly deliver?: boolean }
  /** owr-buildc-f5 (row 12): a shipment that left straight to the customer and is not delivered yet (directShippedOf); absent or null: none. */
  readonly delivers?: string | null
  /** The order's warehouse legs (S3's read); absent or null: none read. */
  readonly legs?: readonly LegFacts[] | null
  /** owr-s2-39a → owr-s2-reprint: the order was printed once (print/model.ts printedOnceOf — its FIRST print exists); absent: not printed. */
  readonly printed?: boolean
}

export interface ActAnswer {
  readonly act: OrderAct
  /** ARRIVED / SEND_ON: the shipment whose leg the window acts on. */
  readonly shipmentId?: string
}

/** The ONE main act of the band, or null (none: in production, a final state, or an act this reader may not do). */
export function orderActOf(input: ActInput): ActAnswer | null {
  const legs = input.legs ?? []
  switch (input.life) {
    case 'DRAFT':
    case 'SENT':
      // A Sent order that waits for the office's yes (PENDING_APPROVAL) keeps today's yes door: the band's caller decides it.
      return input.may.confirm && input.note?.kind !== 'WAITS_FOR_APPROVAL' ? { act: 'CONFIRM' } : null
    case 'CONFIRMED':
      // owr-s2-39a (found by lead 04's S3 look): "Print and start the work…" only while nothing is printed yet — after the first print the
      // band has no main act (the design's officeNext for a printed order, office.js:63-67) and Print again… stays on Production.
      return input.may.print && !input.printed ? { act: 'PRINT' } : null
    case 'READY_TO_SHIP':
      return input.may.ship ? { act: 'SHIP' } : null
    case 'SHIPPED': {
      const leg = legs.find((entry) => entry.state === 'ON_THE_WAY' && entry.may.arrived)
      if (leg) return { act: 'ARRIVED', shipmentId: leg.shipmentId }
      // Partly shipped with pieces ready: the rest ships.
      if (input.note?.kind === 'PARTLY_SHIPPED') return input.may.ship ? { act: 'SHIP' } : null
      // owr-buildc-f5 (row 12; P office.js:71 + ship.js:120 `deliver`): shipped in full, nothing on its way to our warehouse → "The carrier
      // says: delivered" on ONE shipment that left (the lead's D2 A: one press, one shipment; the act stays while another is left).
      if (legs.some((entry) => entry.state === 'ON_THE_WAY')) return null
      return input.may.deliver && input.delivers ? { act: 'DELIVER', shipmentId: input.delivers } : null
    }
    case 'AT_OUR_WAREHOUSE': {
      const leg = legs.find((entry) => entry.state === 'AT_OUR_WAREHOUSE' && entry.may.sendOn)
      return leg ? { act: 'SEND_ON', shipmentId: leg.shipmentId } : null
    }
    case 'IN_PRODUCTION':
    case 'DELIVERED':
    case 'WITHDRAWN':
      return null
  }
}

/**
 * owr-buildc-f5 (row 12; P ship.js:120 `deliver`: the order's shipments that left, not to our warehouse): the first shipment of the order
 * that left (SHIPPED) and is not a leg to our warehouse. Null while the legs are not read (a shipment to our warehouse is never told
 * "delivered" by the carrier's word here: the warehouse says It arrived).
 */
export function directShippedOf(shipments: readonly { readonly id: string; readonly status: string }[], legs: readonly LegFacts[] | null): string | null {
  if (legs === null) return null
  const toWarehouse = new Set(legs.map((leg) => leg.shipmentId))
  return shipments.find((shipment) => shipment.status === 'SHIPPED' && !toWarehouse.has(shipment.id))?.id ?? null
}

/**
 * owr-buildc-f5 (row 11; P office.js:62 officeNext): the designer's ONE main act — "Send the design for approval" while the design is with
 * the designer (HELP) or the customer asked a change (CHANGE), for who may send it (maySendDesign). Else the band's own step.
 */
export const designerSendsOf = (can: { readonly viewOwn?: boolean }, design: Pick<OrderFlowModel['design'], 'state' | 'may'> | null | undefined): boolean =>
  !!can.viewOwn && !!design?.may && (design.state === 'HELP' || design.state === 'CHANGE' || design.state === 'BEFORE' || design.state === 'BACK')

/**
 * owr-buildc-f5 (row 15; P rec.js:141 nextBox, :102 the note at our warehouse): what the next box and its note read of the legs — the
 * order travels to our warehouse (a leg on its way), and at our warehouse whether the customer's label came and where it waits.
 */
export function warehouseFactsOf(legs: readonly LegFacts[] | null | undefined): { readonly toWarehouse: boolean; readonly here: { readonly label: boolean | null; readonly place: string | null } | null } {
  const list = legs ?? []
  const here = list.find((leg) => leg.state === 'AT_OUR_WAREHOUSE') ?? null
  return { toWarehouse: list.some((leg) => leg.state === 'ON_THE_WAY'), here: here ? { label: here.label ?? null, place: here.place ?? null } : null }
}

/**
 * A sales order's life from what the office reads: its status, its pieces and S3's legs (a leg arrived and not sent on) — the FACTS.
 * N16 (owner round 2026-12-17, Session 3): a step set by hand changes the step SHOWN only (the band's chip and the strip of "Where it is
 * now": step/StepChip, handLifeStepsOf) — the main button, the next step, each line's place and the dates go on reading the facts here.
 */
export function lifeOfOrder(order: { readonly status: OrderStatusFacts['status']; readonly progress: { readonly shipped: number; readonly ordered: number } }, legs?: readonly LegFacts[] | null): OrderLifeAnswer {
  return orderLifeOf({
    order: {
      status: order.status,
      pieces: { shipped: order.progress.shipped, total: order.progress.ordered },
      atOurWarehouse: legs ? legs.some((leg) => leg.state === 'AT_OUR_WAREHOUSE') : null,
    },
  })
}

// ---- the tags beside the ONE state chip ------------------------------------------------------------------------------------------

/**
 * The band's tags (prototype orderBand chips): Customer on hold (a Draft or Sent order only) · the design's state · Restricted on the
 * floor · n problems · Remake. Late is the band's health chip (Late / At risk, today's BandHealth; owr-a-f8d: "Late" with no days, as P): it is not drawn twice.
 */
export const BAND_TAGS = ['CUSTOMER_ON_HOLD', 'DESIGN', 'RESTRICTED', 'PROBLEMS', 'REMAKE'] as const
export type BandTagKind = (typeof BAND_TAGS)[number]
/** owr-s2-f1 (finish row 2; prototype office.js:74 DESIGN_WORD `help`): HELP = "The designer helps" — given to the customer's designer, no approval asked yet. */
/** BEFORE: approved, and the order has another picture since: the yes was for the picture before. BACK: the office took the customer's answer back. */
export type DesignState = 'HELP' | 'WAITS' | 'APPROVED' | 'CHANGE' | 'BEFORE' | 'BACK'

export interface TagFacts {
  readonly life: OrderLife
  readonly customerOnHold?: boolean
  readonly design?: DesignState | null
  readonly restricted?: boolean
  readonly problems?: number
  readonly remake?: boolean
}

export interface BandTag {
  readonly kind: BandTagKind
  readonly tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
  /** owr-s2-f1: a design tone the five semantic tones have not (the design's pink, "The designer helps"; owr-buildc-f5f6s: Remake's violet): a class on the Tag. */
  readonly className?: string
  /** The tag's words in the flow catalogue (`tag.*`) and their values. */
  readonly key: string
  readonly params?: Readonly<Record<string, number>>
}

const DESIGN_TONE: Readonly<Record<DesignState, BandTag['tone']>> = Object.freeze({ HELP: 'neutral', WAITS: 'info', APPROVED: 'success', CHANGE: 'warning', BEFORE: 'warning', BACK: 'warning' })

/** The tags in the design's order; a fact not known (absent) draws nothing. */
export function bandTagsOf(facts: TagFacts): BandTag[] {
  const out: BandTag[] = []
  if (facts.customerOnHold && (facts.life === 'DRAFT' || facts.life === 'SENT')) out.push({ kind: 'CUSTOMER_ON_HOLD', tone: 'danger', key: 'tag.CUSTOMER_ON_HOLD' })
  if (facts.design) out.push({ kind: 'DESIGN', tone: DESIGN_TONE[facts.design], key: `tag.DESIGN_${facts.design}`, ...(facts.design === 'HELP' ? { className: 'fw-band-tag-pink' } : {}) })
  if (facts.restricted) out.push({ kind: 'RESTRICTED', tone: 'danger', key: 'tag.RESTRICTED' })
  if ((facts.problems ?? 0) > 0) out.push({ kind: 'PROBLEMS', tone: 'danger', key: 'tag.PROBLEMS', params: { count: facts.problems ?? 0 } })
  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; prototype rec.js:81 `flag t-violet` "Remake"): the design's violet, as HELP's pink (a class).
  if (facts.remake) out.push({ kind: 'REMAKE', tone: 'neutral', key: 'tag.REMAKE', className: 'fw-band-tag-violet' })
  return out
}

/** The open problems of an order: the production asks still OPEN (the issues list). */
export const openProblemsOf = (issues: readonly { readonly status: string }[] | null | undefined): number => (issues ?? []).filter((issue) => issue.status === 'OPEN').length

import type { ChatPeople } from '../../../../../lib/chat-panel' // owr-s2-41 step 3: the order chat's members (S1's ONE people read)

// ---- Restrict on the floor (owb-of5 step 2; design § 5g R23; of1 step 4) ----------------------------------------------------------

/** Restrict on the floor / Open it to the department: drawn for orders.manage (sales + owner, L6) and never for the designer. */
export const mayRestrict = (permissions: readonly string[]): boolean => permissions.includes('orders.manage')

// ---- what the band and the Overview read beside the order (the container's; absent in a design case) ------------------------------

export interface OrderFlowModel {
  /** S3's warehouse legs of the order (null: not read, or none for this reader). */
  readonly legs: readonly LegFacts[] | null
  /** The order's picture: the page's batch read, the save door (null: this reader may not change it) and the files that may be it. */
  readonly picture: {
    readonly read: ReadPictures | null
    readonly save: SaveOrderPicture | null
    readonly fileId: string | null
    readonly choices: readonly PictureChoice[]
    /** owr-s2-13 (step 3): the office's upload of a file of the order (files.upload; who may change the picture); absent or null: none. */
    readonly upload?: PictureUpload | null
  }
  /** Restrict on the floor: whether drawn, its state (null: open to the department), a write running, its refusal in words. */
  readonly restrict: { readonly may: boolean; readonly now: { readonly by: string; readonly at: string } | null; readonly busy: boolean; readonly problem: string | null }
  /** The subject the customer gave (the request it came from), null when none. */
  readonly subject: string | null
  /** The order's baskets per department (S5's board read; null before it is read or where it is not on the server). */
  readonly departments: readonly { readonly dept: Department; readonly count: number }[] | null
  // ---- owb-of6 ----
  /** Every basket of the order (S5's board read, L8); null: not read (the Baskets section keeps today's work-order rows). */
  readonly baskets: readonly { readonly card: BasketCard; readonly dept: Department | null }[] | null
  /**
   * FR-10 (fix round 2026-12-21, R2 #10): the baskets' FIRST read failed (after its one quiet 429 retry) — a key of the `orders` words;
   * Production now draws "Couldn't load Baskets" with Try again (actions.onBaskets). Absent or null: read, reading, or not asked.
   */
  readonly basketsProblem?: string | null
  /** The board is asked for this order (its status, the reader's right): while `baskets` is null and nothing failed, it is on its way. Absent: not asked. */
  readonly basketsAsked?: boolean
  /**
   * owr-ord-fin1 (P/office.js:178 the basket window's "Give it to"): the site's people by name, where the site names workers (the board
   * read's `people`); absent or null: none (the window draws no "Give it to").
   */
  readonly basketPeople?: readonly { readonly workerId: string; readonly name: string }[] | null
  /**
   * owr-a-f8b (row 30; P rec.js:462 "Solved"): a floor problem of a basket answered from Problems & holds — drawn only for who answers the
   * floor's calls (`production.calls.answer`, the API's right; the lead's pick 3), the call being solved, its refusal in words. Absent: none.
   */
  readonly solve?: { readonly may: boolean; readonly busy: string | null; readonly problem: string | null }
  /** The ONE order log's read port (Changes › What changed; the base's `GET /sales/orders/:id/log`). */
  readonly log: ReadOrderLog | null
  /** gh-s1-reread (B4): moves with the order's version and the page's "read it all again": the log reads its first page again (rows kept). */
  readonly logAgain?: string
  /** The customer's "I paid" notices (of1): the rows (null before read or before of1), the one being answered, a refusal, who may answer. */
  readonly notices: { readonly rows: readonly PaymentNotice[] | null; readonly busy: string | null; readonly problem: string | null; readonly may: boolean }
  /** Download all (of1's zip): running, the files it left out (null: not run yet), a refusal in words. */
  readonly zip: { readonly busy: boolean; readonly leftOut: number | null; /** gh-s1-money-tab (C7): files the store could not give (x-missing). */ readonly missing?: number | null; readonly problem: string | null }
  // ---- end owb-of6
  /**
   * owb-of7 step 2: the design's approval — its state (the latest ARTWORK / PROOF request on the order: the band's Design tag), the
   * door "Send the design for approval" (drawn only for who may: maySendDesign), why it waits (a key), a send
   * running, a refusal in words.
   */
  readonly design: {
    readonly state: DesignState | null
    /** owr-s4-f9 (OFFICE-ORDERS row 31; design rec.js:583 "Their approval of the design"): who approved the latest design and when; null: not approved. */
    readonly approved?: { readonly name: string; readonly at: string; /* owr-buildc-ns3 */ readonly ours?: boolean } | null
    /** Their yeses that can be taken back, or that were: one, or one for each product. */
    readonly answers?: readonly DesignAnswer[]
    readonly may: boolean
    readonly held: string | null
    readonly busy: boolean
    readonly problem: string | null
    /** owr-s2-f3 (rows 3, 4): this reader reads the order's design requests (readsDesignState) — "no request yet" is known only then. */
    readonly reads?: boolean
    /** gh-s1-ask-links (glitch hunt E1): the ask's link, once, when no e-mail carried it (no address on file, or no sending address yet). */
    readonly linkOnce?: string | null
    /** The designer's wall: what this reader sends goes to the office, which sends it to the customer; `withOffice`: the office has it now. */
    readonly toOffice?: boolean
    readonly withOffice?: boolean
  }
  /** owr-s2-f1 (finish row 3): "Give the graphics to the designer" — a give running, its refusal in words (e.g. no factory designer). */
  readonly give?: { readonly busy: boolean; readonly problem: string | null }
  /**
   * owr-s2-41 step 3 (lead 04's decision (a); prototype rec.js:74 + core.js:486 `membersOf`): the people on the order = the order chat's
   * members, S1's ONE people read (./use-order-members.ts) — the band's faces read the same. Absent or null: not read (a design case).
   */
  readonly members?: OrderMembers | null
}

export interface OrderFlowActions {
  onPictureSaved?: () => void
  onRestrict?: (restricted: boolean) => void
  /** owb-of6: answer a customer's "I paid" notice (Recorded: seen — the payment is then recorded with Record a payment…; Dismissed). */
  onNotice?: (noticeId: string, state: 'RECORDED' | 'DISMISSED', words?: string | null /* owr-s3-asks: what the customer reads with it */) => void
  /** owb-of6: Download all — ONE zip of what this reader may open. */
  onZip?: () => void
  /** owb-of7: Send the design for approval (ONE `POST /approvals-out`, kind ARTWORK, the order's picture as the mockup). */
  onSendDesign?: () => void
  /** owr-s2-f1 (finish row 3): "Give the graphics to the designer" — ONE press, to the customer's Factory designer. */
  onGiveDesigner?: () => void
  /** owr-ord-fin1: read the order's baskets again (the basket window moved, gave or solved one). */
  onBaskets?: () => void
  /** owr-a-f8b (row 30): "Solved" — the basket's open problem answered (its help call), then the baskets read again. */
  onSolve?: (callId: string) => void
}

/** The designer's wall: what the press of "Send the design" says — to the office (a factory designer), or for the customer's approval. */
export const designSendKey = (toOffice: boolean | undefined): 'design.sendOffice' | 'design.look' => (toOffice ? 'design.sendOffice' : 'design.look')

/** owb-of7 step 2: the design's state from the order's approval requests — the latest ARTWORK or PROOF one (withdrawn, expired: none). */
/**
 * owr-s4-f9 (OFFICE-ORDERS row 31; design rec.js:583 `des ? ['Their approval of the design', `${nm(des)} · ${fmtT(des.t)}`]`): the latest
 * ARTWORK / PROOF request of the order (designStateOf's own pick), when it is APPROVED with its answer — who said yes (the typed name) and
 * when; anything else (none, waiting, changes asked, refused): null, no row; an answer that was taken back is none.
 * owr-buildc-ns3 (no-stops S3): `ours` — the office recorded their yes for them ("Decide for <customer>", via OFFICE): the typed name is
 * the office person's, never theirs.
 */
export function designApprovedOf(requests: readonly { readonly kind: string; readonly status: string; readonly createdAt: string; readonly reversed?: object | null | undefined; readonly answer?: { readonly at: string; readonly typedName: string; readonly via?: string } | null }[] | null | undefined): { readonly name: string; readonly at: string; readonly ours: boolean } | null {
  const latest = [...(requests ?? [])].filter((request) => request.kind === 'ARTWORK' || request.kind === 'PROOF').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return latest && latest.status === 'APPROVED' && !latest.reversed && latest.answer ? { name: latest.answer.typedName, at: latest.answer.at, ours: latest.answer.via === 'OFFICE' } : null
}

/** A question about a design of the order, as the list of its questions reads it. */
interface DesignQuestion {
  readonly kind: string
  readonly status: string
  readonly createdAt: string
  readonly products?: readonly { readonly line: number; readonly name: string }[] | null | undefined
}
/**
 * The questions about a design that nothing newer took the place of, the newest first: the last one; and of an order with a drawing for each product the last
 * one about each of them.
 */
export function designQuestionsOf<T extends DesignQuestion>(requests: readonly T[] | null | undefined): T[] {
  const all = [...(requests ?? [])].filter((request) => request.kind === 'ARTWORK' || request.kind === 'PROOF').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return all.filter((request, index) => index === 0 || (request.status !== 'WITHDRAWN' && request.products !== undefined && (request.products?.length ?? 1) > 0))
}

/** A yes of the customer to a design that the office can take back, or took back. A proof on paper is their own word: nobody takes it back. */
export interface DesignAnswer {
  readonly requestId: string
  readonly version: number
  /** Who said yes and when; `ours`: we wrote it down for them. */
  readonly name: string
  readonly at: string
  readonly ours: boolean
  /** The products it is about, where the order has several designs; null: all of it. */
  readonly products: readonly { readonly line: number; readonly name: string }[] | null
  readonly back: { readonly at: string; readonly name: string | null; readonly reason: string } | null
}
export function designAnswersOf(requests: readonly (DesignQuestion & { readonly id: string; readonly version: number; readonly answer?: { readonly at: string; readonly typedName: string; readonly via?: string } | null; readonly reversed?: { readonly at: string; readonly byName?: string | null | undefined; readonly reason?: string | null | undefined } | null | undefined })[] | null | undefined): DesignAnswer[] {
  return designQuestionsOf(requests).flatMap(({ id, version, kind, status, answer, products, reversed }) =>
    kind !== 'ARTWORK' || status !== 'APPROVED' || !answer
      ? []
      : [{ requestId: id, version, name: answer.typedName, at: answer.at, ours: answer.via === 'OFFICE', products: products ?? null, back: reversed ? { at: reversed.at, name: reversed.byName ?? null, reason: reversed.reason ?? '' } : null }],
  )
}

/** Whether a question about the design is open: a new one takes its place, also when it was about the picture before. */
export const designAskOpen = (requests: readonly { readonly kind: string; readonly status: string; readonly createdAt: string }[]): boolean =>
  [...requests].filter((request) => request.kind === 'ARTWORK' || request.kind === 'PROOF').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.status === 'OPEN'

export function designStateOf(requests: readonly { readonly kind: string; readonly status: string; readonly createdAt: string; readonly pictureBefore?: boolean | undefined; readonly reversed?: object | null | undefined; readonly products?: DesignQuestion['products'] }[] | null | undefined): DesignState | null {
  const [latest, ...others] = designQuestionsOf(requests)
  if (!latest) return null
  if (latest.reversed) return 'BACK'
  // Asked about a picture that the order has not any more: the customer can not say yes to it, and a yes was for the one before.
  if (latest.pictureBefore && (latest.status === 'OPEN' || latest.status === 'APPROVED')) return 'BEFORE'
  if (latest.status === 'OPEN') return 'WAITS'
  // Of a drawing for each product one yes was taken back: the design is not approved whole.
  if (latest.status === 'APPROVED') return others.some((other) => other.reversed) ? 'BACK' : 'APPROVED'
  if (latest.status === 'APPROVED_WITH_CHANGES' || latest.status === 'REFUSED') return 'CHANGE'
  return null
}

/**
 * owr-s2-f1 (finish row 2; prototype core.js:746 designHelp, office.js:74): the band's design state — the approvals' state (designStateOf),
 * else HELP while the customer's Factory designer is on the order (the server's `withDesigner`, designer-helps.ts), else none.
 */
export const designWithHelpOf = (approvals: DesignState | null, withDesigner: boolean | null | undefined): DesignState | null => approvals ?? (withDesigner ? 'HELP' : null)

/** The design work is on: nobody is asked any more to give it to the designer (the confirmed order's rule, for a draft too). */
export const designIsOn = (withDesigner: boolean, state: DesignState | null | undefined): boolean => withDesigner || !!state

/**
 * owb-of7 step 2 + owb-b8 (the Owner's pick (b) of 2026-11-28): who may send the design for approval — partners.approvals.ask AND the
 * order's write right (orders.manage), or orders.view.own: the office designer, who opens an order only while it is on it (the API
 * checks "on the order" for an ARTWORK / PROOF: platform/approvals-out office.ts DESIGN_KINDS). ONE rule for the door.
 */
export const maySendDesign = (permissions: readonly string[]): boolean => permissions.includes('partners.approvals.ask') && (permissions.includes('orders.manage') || permissions.includes('orders.view.own'))

/**
 * owb-b8: who reads the design's state (the order's ARTWORK / PROOF requests): partners.approvals.view, or one who may send it (the
 * designer reads that order's design requests only — GET /approvals-out's order-scoped path; never partners.approvals.view).
 */
export const readsDesignState = (permissions: readonly string[]): boolean => permissions.includes('partners.approvals.view') || maySendDesign(permissions)

/**
 * What "Send the design…" asks the customer about: the order's picture when one is chosen, and every line's design, each once. An order of four
 * suits is asked with its four designs, not with the one that happens to be its picture. Of a drawing with versions only the newest. A page that was cut out of the approved drawing is that drawing, and goes with
 * it: beside a new one it would be the old design again. None: there is
 * nothing to send yet.
 */
export function designFilesOf(order: { readonly pictureFileId?: string | null | undefined; readonly lines: readonly { readonly takenOut?: boolean | undefined; readonly artwork?: readonly { readonly fileId: string; readonly current?: boolean | undefined; readonly cutPage?: boolean | undefined }[] | undefined }[] } | null): string[] {
  if (!order) return []
  return [...new Set([...(order.pictureFileId ? [order.pictureFileId] : []), ...order.lines.filter((line) => !line.takenOut).flatMap((line) => (line.artwork ?? []).filter((file) => file.current !== false && !file.cutPage).map((file) => file.fileId))])]
}
/** One question holds so many designs; the others are said in the window. */
export const DESIGNS_IN_ONE = APPROVAL_LIMITS.files

/** The ask's due day: the ARTWORK rule's default, 7 days (YYYY-MM-DD plus 7, as an instant at noon UTC). */
export function designDueOf(today: string): string {
  const day = new Date(`${today}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 7)
  return day.toISOString()
}

/**
 * owr-s1-f12b (OFFICE-ORDERS 45; prototype core.js:749 designAsk): the ONE body of "Send the design for approval" — an ARTWORK request on
 * the order, the order's picture as the mockup, due in 7 days, sent at once, in the customer's language. The order page (use-order-flow)
 * and the design desk build it here; `question` gives the words in that language (the order's number in them).
 */
/**
 * gh-s1-ask-links (glitch hunt 12-07, E1): `send: true` went with NO address, so the API refused every ask ("An address to send the
 * link to.") — the customer was never asked. Now the revised order's rule (revised-order-ask.ts): an e-mail only to a known recipient
 * (the confirmation's: the quote's contact, else the first active orders contact with one); none: the portal task only, and the API
 * answers the link once (also when no e-mail can go: no sending address yet) for the office to pass on.
 */
/**
 * owr-s1-r5-3 (no-stops row 5; P rec.js:505-506, office.js:84): `recordType` PortalOrderRequest — the same send on a Draft / Sent order (its
 * request: `orderId` is then the request's id, r5-1 asks an ARTWORK there); absent: the confirmed order (SalesOrder), as before.
 */
export function designAskBodyOf(input: { readonly orderId: string; readonly recordType?: 'SalesOrder' | 'PortalOrderRequest'; readonly number: string | null; readonly pictureFileId: string; /** The other designs of the order: the customer is asked about all of them at once. */ readonly others?: readonly string[]; readonly language: 'it' | 'en'; readonly today: string; readonly question: (number: string) => string; readonly recipient?: { readonly email: string } | null }): { kind: 'ARTWORK'; recordType: 'SalesOrder' | 'PortalOrderRequest'; recordId: string; question: string; dueAt: string; fileIds: string[]; send: boolean; email?: string; language: 'it' | 'en' } {
  const recipient = input.recipient ?? null
  return { kind: 'ARTWORK', recordType: input.recordType ?? 'SalesOrder', recordId: input.orderId, question: input.question(input.number ?? ''), dueAt: designDueOf(input.today), fileIds: [...new Set([input.pictureFileId, ...(input.others ?? [])])], send: recipient !== null, ...(recipient ? { email: recipient.email } : {}), language: input.language }
}

/** The open notices (the Waiting entry and the Money row count them). */
export const openNoticesOf = (rows: readonly { readonly state: string }[] | null | undefined): number => (rows ?? []).filter((row) => row.state === 'OPEN').length

/** The order's total in its money: its gross, the VAT its invoices added when it was made without tax details, and what they ask beside its lines (transport). */
export const moneyTotalOf = (order: { readonly grossAmount?: number | null | undefined; readonly money?: { readonly vatInvoiced?: number | undefined; readonly charged?: number | undefined } | null | undefined }): number | null => (order.grossAmount == null ? null : order.grossAmount + (order.money?.vatInvoiced ?? 0) + (order.money?.charged ?? 0))

/**
 * "Paid too much" (price grain only): the amount paid over what the order asks, in minor units; else null. gh-s1-money-tab (glitch hunt
 * 12-07, C8): what it asks is its total less what is never billed (closed short), credited and written off — the same parts as "Still to
 * pay" — not the gross alone (a 100 % paid order closed short said nothing, and its sum did not add up).
 */
export function paidTooMuchOf(input: { readonly total: number | null | undefined; readonly paid: number | null | undefined; readonly neverBilled?: number | null; readonly credited?: number | null; readonly writtenOff?: number | null }): number | null {
  if (input.total == null || input.paid == null) return null
  const asked = input.total - (input.neverBilled ?? 0) - (input.credited ?? 0) - (input.writtenOff ?? 0)
  return input.paid > asked ? input.paid - asked : null
}

/**
 * owr-s2-41 step 3: what the order chat's people read answered (./use-order-members.ts reads it). `hidden` = out of the reader's reach
 * (no face, no "Nobody is on this order yet."). Here, not in the hook file: the Overview's People card reads the type (F-OO-100).
 */
export type OrderMembers =
  | { readonly state: 'reading' }
  | { readonly state: 'ready'; readonly people: ChatPeople['people'] }
  | { readonly state: 'hidden' }
  | { readonly state: 'failed' }

/**
 * gh-s1-words-2 (glitch hunt 12-07, A13, E8): a refusal of the band's own acts (Restrict on the floor, Give the graphics to the designer,
 * Solved, Send the design for approval) in the page's words — a key of order-record-flow, never the API's English — and whether the
 * page reads itself again (the order moved on, or it no longer exists). `fallback`: the act's own "could not" key.
 */
export function flowProblemOf(error: unknown, fallback: string): { readonly key: string; readonly reread: boolean } {
  if (!isApiError(error)) return { key: fallback, reread: false }
  const paths = error.issues.map(issuePath)
  if (paths.includes('designer/NONE')) return { key: 'flowProblem.noDesigner', reread: false }
  if (paths.some((path) => path.startsWith('body/fileIds'))) return { key: 'flowProblem.fileGone', reread: true }
  if (error.kind === 'conflict') {
    const moved = error.code === 'version_conflict' || paths.some((path) => path.split(/[./]/).includes('version'))
    return { key: moved ? 'flowProblem.changed' : 'flowProblem.state', reread: true }
  }
  if (error.kind === 'forbidden') return { key: 'flowProblem.forbidden', reread: false }
  if (error.kind === 'not_found') return { key: 'flowProblem.gone', reread: true }
  return { key: fallback, reread: false }
}
