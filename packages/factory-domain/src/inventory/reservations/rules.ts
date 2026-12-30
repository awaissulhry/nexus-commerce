import { said, inWords } from '../../core/errors'
import { inBoth, type CheckResult } from '../../core/overrides'
import { Dec, ZERO, type Decimal, type DecimalInput } from '../../tax/decimal'
import { quantityText, type ItemTracking } from '../ledger/moves'
import { withUnit } from '../../product/units/words'
import { demandIt } from './shade'

/**
 * Reservations (B-W2a-11; SCM-205 reserve to an order, SCM-209 reserve leather by area, SCM-210 release; factory-db
 * reservations.prisma), pure. Many orders compete for the same hides (SCOPE W2a rule 1): a reservation holds stock of a
 * site for ONE work order or ONE sales order line, so no two of them count on the same material.
 *
 *   QUANTITY  a quantity of an item not tracked hide by hide, in one colour, from one lot or from any lot;
 *   AREA      an area of leather (an item tracked by HIDE), from one lot (one dye batch) or any: hides chosen at cutting;
 *   HIDE      one named hide, whole, with its lot (one ACTIVE reservation per hide at most).
 *
 * Available = on hand − held − reserved, per site, item and colour, and per lot: held is the stock of a lot that is not
 * RELEASED (inventory/stock/overview); reserved is the open quantity (quantity − issued) of the ACTIVE reservations
 * whose demand is still open — a work order DRAFT, RELEASED, IN_PROGRESS or ON_HOLD (a held work order keeps its
 * material), an order line of a CONFIRMED, IN_PRODUCTION, READY or PARTLY_SHIPPED order. A reservation whose work order
 * was completed, closed or cancelled holds nothing any more (it is shown as `stale`, to release). Moves and reservations
 * change apart (a scrap, a count, a reversal): a key can end up over-reserved; the reads say so, a new reservation is
 * refused while it would be.
 *
 * A reservation is checked on the whole site's stock of its item and colour, AND on its lot when it names one: "any lot"
 * reservations take from every lot, lot reservations only from theirs, so both levels together are what can really be
 * given (Hall's condition for this shape). An issue to a work order may take stock its own reservations hold, and free
 * stock, never stock another demand holds; it then counts against its own reservations: the hide's own HIDE reservation
 * first, then those naming the lot, then those of any lot.
 */

export const RESERVATION_KINDS = ['QUANTITY', 'AREA', 'HIDE'] as const
export type ReservationKind = (typeof RESERVATION_KINDS)[number]

export const RESERVATION_STATUSES = ['ACTIVE', 'ISSUED', 'RELEASED'] as const
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number]

/** A work order stock is reserved for, and whose reservations hold stock (the …_production_w2a_guards list). */
export const OPEN_WORK_ORDER_STATUSES = ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
/** A sales order whose lines stock is reserved for (the …_stock_plan_w2a_guards list). */
export const OPEN_ORDER_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const

export const isOpenWorkOrder = (status: string): boolean => (OPEN_WORK_ORDER_STATUSES as readonly string[]).includes(status)
export const isOpenOrder = (status: string): boolean => (OPEN_ORDER_STATUSES as readonly string[]).includes(status)

/** At most this many lines in one reservation request, one release, one write-off. */
export const MAX_RESERVATION_LINES = 200

/** The kind of reservation an item's tracking takes: leather by AREA or HIDE, anything else by QUANTITY. Null: a hide named for an item not tracked by hide. */
export function kindFor(tracking: ItemTracking, hideNamed: boolean): ReservationKind | null {
  if (tracking === 'HIDE') return hideNamed ? 'HIDE' : 'AREA'
  return hideNamed ? null : 'QUANTITY'
}

const dec = (value: DecimalInput): Decimal => new Dec(value)

/** One ACTIVE reservation of an item and colour at a site, as the checks read it. */
export interface HeldReservation {
  readonly id: string
  readonly kind: ReservationKind
  readonly lotId: string | null
  readonly hideId: string | null
  readonly quantity: DecimalInput
  readonly issuedQuantity: DecimalInput
  readonly workOrderId: string | null
  readonly salesOrderLineId: string | null
  /** Its work order (or order) is still open: only then does it hold stock. */
  readonly demandOpen: boolean
}

/** What a reservation still holds: its quantity less what was issued (never below 0). */
export const openOf = (reservation: Pick<HeldReservation, 'quantity' | 'issuedQuantity'>): Decimal => Dec.max(ZERO, dec(reservation.quantity).minus(dec(reservation.issuedQuantity)))

/** The site's stock of one item and colour, per lot and hide (summed over its locations). */
export interface StockPart {
  readonly lotId: string | null
  readonly hideId: string | null
  readonly onHand: DecimalInput
  /** Its lot is not RELEASED, or a quality hold holds it or its lot (B-W2a-26). */
  readonly held: boolean
  /** owr-s5-gh-walk2-hides (walk 2 E26): why it is held — a quality hold (read first), else its lot not released; null: not held. */
  readonly heldBy?: StockHeldBy | null
  /** Whose it is: a customer's own lot (null, or left out: ours). It is free for that customer's work only, so it is never in a number of ours. */
  readonly ownerPartyId?: string | null
}

export const STOCK_HELD_BY = ['QUALITY_HOLD', 'LOT'] as const
export type StockHeldBy = (typeof STOCK_HELD_BY)[number]

export interface Availability {
  readonly onHand: Decimal
  readonly held: Decimal
  readonly reserved: Decimal
  /** On hand − held − reserved; below 0 when the key is over-reserved. */
  readonly available: Decimal
  readonly overReserved: boolean
}

export interface AvailabilityScope {
  /** One lot's figures (its stock, the reservations naming it); left out: the whole item and colour. */
  readonly lotId?: string | null
  /** Reservations left out of `reserved` (an issue's own demand). */
  readonly excluding?: (reservation: HeldReservation) => boolean
  /**
   * Held stock that is free for this one request alone (owr-ov-ffloor F31: a held lot earmarked with its reason; owr-ov-f F22/F23:
   * an issue passed under concession takes its own held hide or lot). No other demand may count on it.
   */
  readonly usableHeld?: (part: StockPart) => boolean
  /** The customer it is asked for: what they gave is free for them too. Left out: only ours is counted. A lot that is named counts whoever owns it. */
  readonly customer?: string | null
}

/**
 * On hand, held, reserved and available of an item and colour at a site (or of one of its lots).
 *
 * owr-s5-gh-walk2-hides (glitch hunt S5 walk 2 E24): held stock and a reservation that stands on that same stock count ONCE.
 * Per lot, conservatively (a hold may never lift): a HIDE reservation stands on its own hide (a held hide's absorbs it); an AREA or
 * QUANTITY reservation naming the lot stands on the lot's FREE stock first (what its reserved free hides leave), and only the part
 * beyond it stands on the lot's held stock (an earmark of a lot that is not released; a lot whose hide went on a quality hold after
 * it was reserved) — that part is absorbed there, never taken off a second time. A lot's figure is what is left free; below 0 only
 * when more of the lot is reserved than it holds. The whole item and colour adds each lot's free stock (never below 0: a lot
 * reserved beyond what it has free takes nothing from another lot — Hall's condition for this shape) and takes the reservations of
 * any lot from it. Before, a reservation on a held hide was taken from the free hides of the OTHER lots too: they could not be
 * reserved.
 */
export function availabilityOf(stock: readonly StockPart[], reservations: readonly HeldReservation[], scope: AvailabilityScope = {}): Availability {
  const lotId = scope.lotId
  const oneLot = lotId !== undefined && lotId !== null
  const parts = oneLot ? stock.filter((part) => part.lotId === lotId) : stock.filter((part) => part.ownerPartyId == null || part.ownerPartyId === scope.customer)
  const onHand = parts.reduce<Decimal>((sum, part) => sum.plus(dec(part.onHand)), ZERO)
  const held = parts.filter((part) => part.held).reduce<Decimal>((sum, part) => sum.plus(dec(part.onHand)), ZERO)
  const counted = reservations.filter((reservation) => reservation.demandOpen && !(scope.excluding?.(reservation) ?? false) && (!oneLot || reservation.lotId === lotId))
  const reserved = counted.reduce<Decimal>((sum, reservation) => sum.plus(openOf(reservation)), ZERO)
  const usable = (part: StockPart): boolean => scope.usableHeld?.(part) ?? false
  // Per lot (stock of no lot: its own group, no reservation names it): on hand, held (for everyone / free for this request alone).
  interface Group {
    onHand: Decimal
    heldStrict: Decimal
    heldUsable: Decimal
    /** AREA / QUANTITY reservations naming the lot. */
    reserved: Decimal
    /** HIDE reservations of a held hide (they stand on held stock: held for everyone / free for this request), of a free hide. */
    hideOnHeldStrict: Decimal
    hideOnHeldUsable: Decimal
    hideOnFree: Decimal
  }
  const groups = new Map<string, Group>()
  const groupOf = (key: string | null): Group => {
    const id = key ?? '-'
    const found = groups.get(id)
    if (found) return found
    const made: Group = { onHand: ZERO, heldStrict: ZERO, heldUsable: ZERO, reserved: ZERO, hideOnHeldStrict: ZERO, hideOnHeldUsable: ZERO, hideOnFree: ZERO }
    groups.set(id, made)
    return made
  }
  const heldHides = new Map<string, 'strict' | 'usable'>()
  for (const part of parts) {
    const group = groupOf(part.lotId)
    group.onHand = group.onHand.plus(dec(part.onHand))
    if (!part.held) continue
    const how = usable(part) ? 'usable' : 'strict'
    if (how === 'usable') group.heldUsable = group.heldUsable.plus(dec(part.onHand))
    else group.heldStrict = group.heldStrict.plus(dec(part.onHand))
    if (part.hideId) heldHides.set(part.hideId, how)
  }
  let anyLot = ZERO
  for (const reservation of counted) {
    const open = openOf(reservation)
    if (reservation.lotId === null) anyLot = anyLot.plus(open)
    else {
      const group = groupOf(reservation.lotId)
      const hide = reservation.kind === 'HIDE' && reservation.hideId !== null ? (heldHides.get(reservation.hideId) ?? 'free') : null
      if (hide === 'strict') group.hideOnHeldStrict = group.hideOnHeldStrict.plus(open)
      else if (hide === 'usable') group.hideOnHeldUsable = group.hideOnHeldUsable.plus(open)
      else if (hide === 'free') group.hideOnFree = group.hideOnFree.plus(open)
      else group.reserved = group.reserved.plus(open)
    }
  }
  // A lot's free stock: its free stock (on hand − held − its reserved free hides) less its AREA / QUANTITY reservations, never below
  // 0 by them — their part beyond the free stock stands on the held stock its held hides' own reservations leave; only what is
  // beyond that too (more reserved than the lot holds) makes the figure negative.
  const freeOf = (group: Group, held: Decimal, hideOnHeld: Decimal, hideOnFree: Decimal): Decimal => {
    const free = group.onHand.minus(held).minus(hideOnFree)
    const onHeld = Dec.max(ZERO, group.reserved.minus(free))
    return Dec.max(ZERO, free.minus(group.reserved)).plus(Dec.min(ZERO, held.minus(hideOnHeld).minus(onHeld)))
  }
  let strict = ZERO
  let mine = ZERO
  for (const group of groups.values()) {
    // For everyone the request's usable held stock is held; for this request it is free.
    const forAll = freeOf(group, group.heldStrict.plus(group.heldUsable), group.hideOnHeldStrict.plus(group.hideOnHeldUsable), group.hideOnFree)
    const forThis = freeOf(group, group.heldStrict, group.hideOnHeldStrict, group.hideOnFree.plus(group.hideOnHeldUsable))
    strict = strict.plus(oneLot ? forAll : Dec.max(ZERO, forAll))
    mine = mine.plus(oneLot ? forThis : Dec.max(ZERO, forThis))
  }
  const forAll = strict.minus(anyLot)
  // The request's own held stock comes on top of what is free for everyone (the any-lot reservations never count on it).
  const extra = mine.minus(strict)
  const available = extra.isZero() ? forAll : oneLot ? forAll.plus(extra) : Dec.max(ZERO, forAll).plus(extra)
  return { onHand, held, reserved, available, overReserved: available.isNegative() }
}

// ---- reserving ---------------------------------------------------------------------------------------------------------

/** One line of a reservation request, sized and named (the API reads its rows first). */
export interface ReserveRequest {
  readonly index: number
  readonly kind: ReservationKind
  readonly lotId: string | null
  readonly hideId: string | null
  /** In the item's base unit; a HIDE: its whole stock on hand. */
  readonly baseQuantity: DecimalInput
  /** 'TEST-LEATHER BLK', with the lot or hide when one is named: the words of a refusal. */
  readonly label: string
  readonly lotCode: string | null
  readonly lotHeld: boolean
  /**
   * owr-ov-ffloor (design/finish-audit-2026-12-03 BLOCKS F31): the held lot earmarked anyway, with a reason (LOT_HELD, passed by
   * the command): its own held stock is free for this request ("issued once it is released"); a reservation moves nothing.
   */
  readonly heldPassed?: boolean
  readonly hideCode: string | null
  readonly baseUom: string
  /** The customer of the work it is for (null: none): what they gave themselves counts for them. */
  readonly customer?: string | null
}

export interface ReserveRefusal {
  readonly index: number
  readonly code: 'HIDE_NOT_IN_STOCK' | 'HIDE_RESERVED' | 'LOT_HELD' | 'NOT_AVAILABLE' | 'LOT_NOT_AVAILABLE'
  readonly message: string
}

/** The lot named is a customer's own. */
export const isCustomers = (stock: readonly StockPart[], lotId: string | null): boolean => lotId !== null && stock.some((part) => part.lotId === lotId && part.ownerPartyId != null)

/**
 * The refusals of requests for one item and colour at one site, in order, each counted against the stock the earlier
 * ones of the batch already took. `holderOf(hideId)` names the demand of the ACTIVE reservation that holds a hide.
 */
export function reserveRefusals(
  stock: readonly StockPart[],
  reservations: readonly HeldReservation[],
  requests: readonly ReserveRequest[],
  holderOf: (reservation: HeldReservation) => string,
): ReserveRefusal[] {
  const refusals: ReserveRefusal[] = []
  const taken: HeldReservation[] = [...reservations]
  for (const request of requests) {
    const quantity = dec(request.baseQuantity)
    const text = (value: Decimal) => withUnit(quantityText(value), request.baseUom, 'en')
    if (request.hideId) {
      const onHand = stock.filter((part) => part.hideId === request.hideId).reduce<Decimal>((sum, part) => sum.plus(dec(part.onHand)), ZERO)
      const holder = taken.find((reservation) => reservation.hideId === request.hideId)
      if (holder) {
        refusals.push({ index: request.index, code: 'HIDE_RESERVED', ...inWords(`Hide ${request.hideCode} is reserved already, for ${holderOf(holder)}: release that reservation first.`, `La pelle ${request.hideCode} è già riservata per ${demandIt(holderOf(holder))}: prima libera quella riserva.`) })
        continue
      }
      if (!onHand.greaterThan(0)) {
        refusals.push({ index: request.index, code: 'HIDE_NOT_IN_STOCK', ...inWords(`Hide ${request.hideCode} is not in stock at this site: only a hide in stock is reserved.`, `La pelle ${request.hideCode} non è a magazzino in questo stabilimento: si riserva solo una pelle a magazzino.`) })
        continue
      }
    }
    if (request.lotId && request.lotHeld && request.heldPassed !== true) {
      refusals.push({ index: request.index, code: 'LOT_HELD', message: heldLotWords(request.lotCode) })
      continue
    }
    // owr-ov-ffloor (F31): earmarked anyway, the lot's own held stock is free for it (as an issue under concession: issueConflict).
    const passed = request.lotId !== null && request.lotHeld && request.heldPassed === true
    const usableHeld = passed ? (part: StockPart) => part.held && part.lotId === request.lotId : undefined
    const whole = availabilityOf(stock, taken, { customer: request.customer ?? null, ...(usableHeld ? { usableHeld } : {}) })
    const wholeFree = whole.available
    // A customer's own lot is held by nobody else: only its own figure counts.
    if (!isCustomers(stock, request.lotId) && quantity.greaterThan(wholeFree)) {
      refusals.push({
        index: request.index,
        code: 'NOT_AVAILABLE',
        ...inWords(`${request.label}: ${text(Dec.max(ZERO, wholeFree))} available at this site (on hand ${text(whole.onHand)}, held ${text(whole.held)}, reserved ${text(whole.reserved)}); ${text(quantity)} asked.`, `${request.label}: disponibili ${text(Dec.max(ZERO, wholeFree))} in questo stabilimento (a magazzino ${text(whole.onHand)}, in sospeso ${text(whole.held)}, riservati ${text(whole.reserved)}); ne chiedi ${text(quantity)}.`),
      })
      continue
    }
    if (request.lotId) {
      const lot = availabilityOf(stock, taken, { lotId: request.lotId, ...(usableHeld ? { usableHeld } : {}) })
      if (quantity.greaterThan(lot.available)) {
        refusals.push({
          index: request.index,
          code: 'LOT_NOT_AVAILABLE',
          ...inWords(`Lot ${request.lotCode}: ${text(Dec.max(ZERO, lot.available))} available (on hand ${text(lot.onHand)}, reserved ${text(lot.reserved)}); ${text(quantity)} asked.`, `Lotto ${request.lotCode}: disponibili ${text(Dec.max(ZERO, lot.available))} (a magazzino ${text(lot.onHand)}, riservati ${text(lot.reserved)}); ne chiedi ${text(quantity)}.`),
        })
        continue
      }
    }
    taken.push({
      id: `request:${request.index}`,
      kind: request.kind,
      lotId: request.lotId,
      hideId: request.hideId,
      quantity: quantityText(quantity),
      issuedQuantity: '0',
      workOrderId: null,
      salesOrderLineId: null,
      demandOpen: true,
    })
  }
  return refusals
}

// ---- FR-1f (review R1; the brand wall): stock held for other work, in words that name none of it ------------------------

/** What a refusal over stock held for other work names of the person's own request: a hide, a lot, or a material; an issued hide. */
export type OtherWorkStock = 'HIDE' | 'LOT' | 'STOCK' | 'ISSUED'

/**
 * FR-1f (review R1; Owner rule 2026-11-16: "One brand must not be able to see anything related to any other brand"): the words of
 * a refusal over stock that other work holds, said to a person who does not reach every customer at the site — a pick list or a
 * reception-report reserve for their own customer's work, an issue to its work order, the scrap of its stock, a return to a
 * supplier. The refusal's code stays (its path); the words name no other work order, order, number or customer, and no figure
 * the other demands make up (on hand, held, reserved, free: every customer's reservations are in them). They name only what the
 * person asked for (`{stock}`: their hide, lot or material) and what to do. A person who reaches every customer there reads the
 * refusal as before (it names the holder).
 */
export const OTHER_WORK_WORDS: Readonly<Record<'en' | 'it', Readonly<Record<OtherWorkStock, string>>>> = Object.freeze({
  en: Object.freeze({
    HIDE: 'Hide {stock} is held for other work: take another hide, or ask the warehouse to release it.',
    LOT: 'Lot {stock}: not enough of it is free now, the rest is held for other work: take another lot or less, or ask the warehouse.',
    STOCK: '{stock}: not enough is free at this site now, the rest is held for other work: take less, or ask the warehouse.',
    ISSUED: 'Hide {stock} is already issued to other work.',
  }),
  it: Object.freeze({
    HIDE: "La pelle {stock} è impegnata per altro lavoro: prendi un'altra pelle, o chiedi al magazzino di liberarla.",
    LOT: 'Lotto {stock}: ora non ne è libero abbastanza, il resto è impegnato per altro lavoro: prendi un altro lotto o di meno, o chiedi al magazzino.',
    STOCK: '{stock}: ora non è libero abbastanza in questo stabilimento, il resto è impegnato per altro lavoro: prendine di meno, o chiedi al magazzino.',
    ISSUED: 'La pelle {stock} è già prelevata per altro lavoro.',
  }),
})

/** The words above in the person's language (Italian, the factory's, unless it is English), naming their own stock. */
export const otherWorkWords = (locale: string | null | undefined, stock: OtherWorkStock, named: string | null): string =>
  OTHER_WORK_WORDS[locale?.toLowerCase().startsWith('en') ? 'en' : 'it'][stock].replace('{stock}', () => named ?? '—')

/** The words a reserve refusal takes for such a person: those that name a holder or the site's figures; null: said as it is. */
export const otherWorkOf = (code: ReserveRefusal['code']): Exclude<OtherWorkStock, 'ISSUED'> | null =>
  code === 'HIDE_RESERVED' ? 'HIDE' : code === 'LOT_NOT_AVAILABLE' ? 'LOT' : code === 'NOT_AVAILABLE' ? 'STOCK' : null

/**
 * owr-ov-ffloor (design/finish-audit-2026-12-03 BLOCKS F31; the override kit): a lot that is not released is earmarked anyway with a
 * reason, under the act's own right (inventory.reserve) — the warning: it is issued once it is released; a reservation moves nothing.
 */
export const LOT_HELD = 'LOT_HELD'
/** The refusal's words of a held lot (no reason given, or a route that offers none). */
export const heldLotWords = (lotCode: string | null): string => said(`Lot ${lotCode ?? ''} is not released: its stock is held, and held stock is not reserved.`, `Il lotto ${lotCode ?? ''} non è rilasciato: la sua merce è bloccata, e non si riserva.`)
export const heldLotWarning = (lotCode: string | null): CheckResult => ({ code: LOT_HELD, ...inBoth(`Lot ${lotCode ?? ''} is not released: it is earmarked now and issued once it is released.`, `Il lotto ${lotCode ?? ''} non è rilasciato: si mette da parte adesso e si preleva quando è rilasciato.`), overridable: true })

// ---- issuing against reservations ----------------------------------------------------------------------------------------

/** What an issue names: its lot and hide (or neither), and how much it takes (base unit). */
export interface IssuedStock {
  readonly lotId: string | null
  readonly hideId: string | null
  readonly baseQuantity: DecimalInput
}

/**
 * Why an issue to a demand may not take this stock, or null: a hide another demand holds; more than the stock the other
 * demands leave free, for the item and colour or for the lot. `mine` tells the issuing demand's own reservations.
 *
 * owr-ov-f (design/finish-audit-2026-12-03 BLOCKS F22, F23; the override kit): `takesHeld` — the issue was let through under
 * concession or under a quality hold, so it takes its own lot's (or hide's) held stock: that part is free for it (no other
 * demand's reservation stands on held stock; one naming this very lot still does), the item's other stock as before.
 */
export function issueConflict(
  stock: readonly StockPart[],
  reservations: readonly HeldReservation[],
  mine: (reservation: HeldReservation) => boolean,
  issue: IssuedStock,
  words: { readonly label: string; readonly baseUom: string; readonly lotCode: string | null; readonly hideCode: string | null; readonly holderOf: (reservation: HeldReservation) => string },
  options: { readonly takesHeld?: boolean; readonly locale?: 'en' | 'it' } = {},
): string | null {
  const it = options.locale === 'it'
  const others = reservations.filter((reservation) => reservation.demandOpen && !mine(reservation))
  const text = (value: Decimal) => withUnit(quantityText(value), words.baseUom, it ? 'it' : 'en')
  const quantity = dec(issue.baseQuantity)
  if (issue.hideId) {
    const holder = others.find((reservation) => reservation.hideId === issue.hideId)
    if (holder && it) return `La pelle ${words.hideCode} è riservata per ${words.holderOf(holder)}: prelevane un’altra, o prima libera quella riserva.`
    if (holder) return `Hide ${words.hideCode} is reserved for ${words.holderOf(holder)}: issue another hide, or release that reservation first.`
  }
  const holders = (list: readonly HeldReservation[]) => [...new Set(list.map(words.holderOf))].slice(0, 3).join(', ')
  const usableHeld = options.takesHeld ? heldOwnOf(issue) : undefined
  const whole = availabilityOf(stock, reservations, { excluding: mine, ...(usableHeld ? { usableHeld } : {}) })
  // Ours is counted without what customers gave; a customer's own lot is held by nobody else, so only its own figure counts.
  if (!isCustomers(stock, issue.lotId) && quantity.greaterThan(whole.available)) {
    const free = Dec.max(ZERO, whole.available)
    if (it) return `${words.label}: in questa sede solo ${text(free)} è libero; il resto è riservato per ${holders(others)}. Preleva al massimo ${text(free)}, o prima libera una riserva.`
    return `${words.label}: only ${text(free)} is free at this site; the rest is reserved for ${holders(others)}. Issue at most ${text(free)}, or release a reservation first.`
  }
  if (issue.lotId) {
    const lot = availabilityOf(stock, reservations, { lotId: issue.lotId, excluding: mine, ...(usableHeld ? { usableHeld } : {}) })
    if (quantity.greaterThan(lot.available)) {
      const free = Dec.max(ZERO, lot.available)
      const theirs = holders(others.filter((reservation) => reservation.lotId === issue.lotId))
      if (it) return `Lotto ${words.lotCode}: solo ${text(free)} è libero; il resto è riservato per ${theirs}. Prendi un altro lotto, o prima libera una riserva.`
      return `Lot ${words.lotCode}: only ${text(free)} is free; the rest is reserved for ${theirs}. Take another lot, or release a reservation first.`
    }
  }
  return null
}

/** The held stock an issue under concession (or a quality hold) takes as its own: its hide's, or its lot's when it names no hide. */
export const heldOwnOf =
  (issue: Pick<IssuedStock, 'lotId' | 'hideId'>) =>
  (part: StockPart): boolean =>
    part.held && (issue.hideId ? part.hideId === issue.hideId : issue.lotId !== null && part.lotId === issue.lotId)

/** A reservation after an issue counted against it (or after a reversal gave it back). */
export interface ReservationChange {
  readonly id: string
  readonly issuedQuantity: string
  /** All of it is issued now: ISSUED. */
  readonly issued: boolean
}

/**
 * How an issue counts against the demand's own ACTIVE reservations of its item and colour: the issued hide's HIDE
 * reservation (the hide went whole: all of it is issued), then the AREA or QUANTITY reservations naming the lot, then
 * those of any lot, oldest first, each up to what it still holds. What is left over is free stock the demand took.
 */
export function consumption(mine: readonly (HeldReservation & { readonly createdAt?: string })[], issue: IssuedStock): ReservationChange[] {
  const changes: ReservationChange[] = []
  let left = dec(issue.baseQuantity)
  if (issue.hideId) {
    const own = mine.find((reservation) => reservation.kind === 'HIDE' && reservation.hideId === issue.hideId)
    if (own) return [{ id: own.id, issuedQuantity: quantityText(own.quantity), issued: true }]
  }
  const pool = mine.filter((reservation) => reservation.kind !== 'HIDE')
  const order = [...pool.filter((reservation) => issue.lotId !== null && reservation.lotId === issue.lotId), ...pool.filter((reservation) => reservation.lotId === null)]
  for (const reservation of order) {
    if (!left.greaterThan(0)) break
    const open = openOf(reservation)
    if (!open.greaterThan(0)) continue
    const take = Dec.min(left, open)
    const issued = dec(reservation.issuedQuantity).plus(take)
    changes.push({ id: reservation.id, issuedQuantity: quantityText(issued), issued: issued.greaterThanOrEqualTo(dec(reservation.quantity)) })
    left = left.minus(take)
  }
  return changes
}

/**
 * How the undo or reversal of an issue gives its quantity back to the demand's reservations that are still ACTIVE (an
 * ISSUED one is final): in the reverse order of `consumption` — any lot, then the lot's — up to what each had issued.
 */
export function giveBack(mine: readonly HeldReservation[], reversed: IssuedStock): ReservationChange[] {
  const changes: ReservationChange[] = []
  let left = dec(reversed.baseQuantity)
  const pool = mine.filter((reservation) => reservation.kind !== 'HIDE')
  const order = [...pool.filter((reservation) => reservation.lotId === null).reverse(), ...pool.filter((reservation) => reversed.lotId !== null && reservation.lotId === reversed.lotId).reverse()]
  for (const reservation of order) {
    if (!left.greaterThan(0)) break
    const issuedBefore = dec(reservation.issuedQuantity)
    if (!issuedBefore.greaterThan(0)) continue
    const give = Dec.min(left, issuedBefore)
    changes.push({ id: reservation.id, issuedQuantity: quantityText(issuedBefore.minus(give)), issued: false })
    left = left.minus(give)
  }
  return changes
}

// ---- releasing ---------------------------------------------------------------------------------------------------------

/** A release says why (SCM-210): 1 to 500 characters once trimmed. */
export function releaseReasonProblem(reason: string | null | undefined): string | null {
  const text = (reason ?? '').trim()
  if (!text) return said('A release says why.', 'Per liberare una riserva serve il motivo.')
  if (text.length > 500) return said('At most 500 characters.', 'Al massimo 500 caratteri.')
  return null
}

/** Why one reservation cannot be released now, or null. */
export function releaseRefusal(reservation: { readonly status: ReservationStatus }, label: string): string | null {
  if (reservation.status === 'RELEASED') return `${label} is released already.`
  if (reservation.status === 'ISSUED') return `${label} is fully issued to its work order: there is nothing left to release.`
  return null
}

// ---- released by the system (B-W2b-15; SCM-211) -------------------------------------------------------------------------

/**
 * A work order whose reservations hold nothing any more: completed, closed or cancelled. The …_followups_stock_w2b_guards
 * reservation trigger lets the system (no person) release the rest of a reservation only then.
 */
export const DONE_WORK_ORDER_STATUSES = ['COMPLETED', 'CLOSED', 'CANCELLED'] as const
export const isDoneWorkOrder = (status: string): boolean => (DONE_WORK_ORDER_STATUSES as readonly string[]).includes(status)

/** At most this many reservations in one system release (the nightly clean-up takes the rest on its next round). */
export const MAX_SYSTEM_RELEASE = 200

/** What a reservation's demand is when the system looks at it: its work order, or its order line and order. */
export type ReservationDemand =
  | { readonly type: 'WorkOrder'; readonly number: string; readonly status: string }
  | { readonly type: 'SalesOrderLine'; readonly number: string; readonly seq: number; readonly orderStatus: string; readonly closedShort: boolean }

/** Is the demand done (the system may release the rest of its reservation)? The trigger's own rule. */
export function demandDone(demand: ReservationDemand): boolean {
  if (demand.type === 'WorkOrder') return isDoneWorkOrder(demand.status)
  return demand.closedShort || !isOpenOrder(demand.orderStatus)
}

/**
 * The reason a system release keeps (Reservation.releaseReason, in English like every stored reason): who released it
 * (the system) and why (the demand is done), so a person reading the reservation later knows it was not a person's act.
 * `by` says which run: the work order's own event, or the nightly clean-up.
 */
export function systemReleaseReason(demand: ReservationDemand, by: 'WORK_ORDER_DONE' | 'NIGHTLY_CLEANUP'): string {
  const what =
    demand.type === 'WorkOrder'
      ? `work order ${demand.number} is ${demand.status.toLowerCase()}`
      : demand.closedShort
        ? `line ${demand.seq} of order ${demand.number} was closed short`
        : `order ${demand.number} is ${demand.orderStatus.toLowerCase().replace(/_/g, ' ')}`
  return by === 'NIGHTLY_CLEANUP' ? `Released by the nightly clean-up: ${what}, so nothing needs it any more.` : `Released by the system: ${what}, so nothing needs the rest any more.`
}
