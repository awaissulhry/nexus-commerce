import type { BusinessDate } from '../core/time'
import type { ShipmentStatus } from '../shipping/shipments'

/**
 * A package: what a customer asks for ("these pieces, to this address, with this courier"). It is a request, not a second shipping
 * system: after the yes the goods travel on normal shipments, so only the first part of its life is stored on it and the rest is READ
 * from its shipments. There are never two truths.
 *
 *   stored   ASKED      the customer sent it; the factory answers
 *            CHANGED    the factory changed something that needs the customer's yes
 *            CONFIRMED  the factory said yes, or the customer said yes to the change
 *            REFUSED    the factory said no, with a reason
 *            TAKEN_BACK the customer took it back
 *   read     PACKING    a first piece lies in a box, a carrier label was bought, or a shipment is packed
 *            ON_THE_WAY the first of its shipments left (from our warehouse: sent on)
 *            ARRIVED    every shipment arrived · CAME_BACK the carrier brought it back
 *
 * Pure: apps/factory-api modules/shipping/packages reads the facts and writes through command(); the …_packages_guards triggers hold
 * the moves of the stored state and the brand wall for every login.
 */

export const PACKAGE_STATES = ['ASKED', 'CHANGED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK'] as const
export type PackageState = (typeof PACKAGE_STATES)[number]

export const PACKAGE_STAGES = [...PACKAGE_STATES, 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK'] as const
export type PackageStage = (typeof PACKAGE_STAGES)[number]

/** The stored states in which a package still holds its pieces: nobody picks them for another package. */
export const OPEN_PACKAGE_STATES: readonly PackageState[] = Object.freeze(['ASKED', 'CHANGED', 'CONFIRMED'])

/** The moves of the stored state (the database holds the same list). Every act that takes one back is a move of its own. */
export const PACKAGE_MOVES: Readonly<Record<PackageState, readonly PackageState[]>> = Object.freeze({
  ASKED: ['CHANGED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK'],
  CHANGED: ['ASKED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK'],
  CONFIRMED: ['ASKED', 'CHANGED', 'TAKEN_BACK'],
  REFUSED: ['ASKED', 'CHANGED'],
  TAKEN_BACK: ['ASKED', 'CHANGED', 'CONFIRMED'],
})
export const mayMove = (from: PackageState, to: PackageState): boolean => from === to || PACKAGE_MOVES[from].includes(to)

export const PACKAGE_PLACES = ['FACTORY', 'OUR_WAREHOUSE'] as const
/** Where a line's pieces are: at the factory that made them, or in one of our warehouses (the whole shipment goes on, or some pieces of it on their own). */
export type PackagePlace = (typeof PACKAGE_PLACES)[number]

export const PACKAGE_MAKERS = ['CUSTOMER', 'OFFICE'] as const
/** Who made it: the customer in the portal, or the office for a customer who called or wrote (then it is confirmed at once). */
export type PackageMaker = (typeof PACKAGE_MAKERS)[number]

export const PACKAGE_ADDRESS_FROM = ['OWN_ADDRESS', 'OWN_CUSTOMER', 'TYPED'] as const
export type PackageAddressFrom = (typeof PACKAGE_ADDRESS_FROM)[number]

export const PACKAGE_COURIERS = ['FACTORY_PICKS', 'COURIER', 'OWN_LABEL', 'COLLECTS'] as const
/**
 * The factory picks · one of the couriers of this customer's list (a name: no connection is needed, the tracking number is typed or
 * scanned) · the customer's own label (a file) · the customer collects.
 */
export type PackageCourier = (typeof PACKAGE_COURIERS)[number]

export const PACKAGE_PAYERS = ['FACTORY', 'CUSTOMER', 'CUSTOMER_ACCOUNT'] as const
/** Who pays the transport: the factory · the customer, on the next invoice · the customer's own account with the courier. */
export type PackagePayer = (typeof PACKAGE_PAYERS)[number]
/** Who the office may say pays the transport, with its yes. */
export const PAYER_CHOICES = ['FACTORY', 'CUSTOMER'] as const satisfies readonly PackagePayer[]
export type PayerChoice = (typeof PAYER_CHOICES)[number]

export const WHEN_NOT_READY = ['ASK', 'WAIT', 'SEND_REST'] as const
/** What the customer said to do with a piece that is not ready: ask me · wait for it · send the rest. */
export type WhenNotReady = (typeof WHEN_NOT_READY)[number]

export const LINE_ANSWERS = ['KEEP', 'SAME_PIECE', 'WAIT_UNTIL', 'REPLACED', 'LEFT_OUT'] as const
/** What the factory answered to a line (null: nothing yet). */
export type LineAnswer = (typeof LINE_ANSWERS)[number]

export const REFUSAL_CODES = ['NOT_READY', 'ADDRESS_NOT_CLEAR', 'NOT_PAID', 'OTHER'] as const
export type RefusalCode = (typeof REFUSAL_CODES)[number]

export const PACKAGE_SIDES = ['CUSTOMER', 'OFFICE', 'FLOOR', 'APP'] as const
export type PackageSide = (typeof PACKAGE_SIDES)[number]

export const STEP_KINDS = ['ASKED', 'CHANGED', 'YES', 'NO', 'TAKEN_BACK', 'UNDONE', 'PROPOSED', 'PROPOSAL_NO', 'SWAPPED', 'JOINED', 'LEFT_WITHOUT', 'STOP_ASKED', 'STOP_TOO_LATE', 'LABEL'] as const
/**
 * What happened, one row for each act, never changed:
 *   ASKED (sent, or sent again changed) · CHANGED (the factory offers something else) · YES · NO · TAKEN_BACK · UNDONE (the act before it
 *   was taken back) · PROPOSED (the packing bench, to the office) · PROPOSAL_NO (the office keeps what was agreed) · SWAPPED (the bench put the same piece of another order in) · JOINED (a
 *   piece it waited for was released and lies on the shipment) · LEFT_WITHOUT (the goods left before a piece they waited for: it stays open
 *   on its order) · STOP_ASKED · STOP_TOO_LATE · LABEL (the customer's own label came)
 */
export type StepKind = (typeof STEP_KINDS)[number]

export const PACKAGE_LIMITS = Object.freeze({
  /** Lines of one package, pieces of one line. */
  lines: 100,
  quantity: 9_999,
  word: 500,
  name: 120,
  street: 300,
  postcode: 20,
  city: 100,
  country: 60,
  phone: 40,
  courier: 40,
  couriers: 12,
  /** Other ways offered for one line. */
  offers: 6,
  /** A day more than this ahead is a typing mistake. */
  daysAhead: 365,
})

// ---- its shipments ------------------------------------------------------------------------------------------------------------

/** One shipment of a package, as its stage reads it. */
export interface PackageBox {
  readonly place: PackagePlace
  readonly status: ShipmentStatus
  /** Pieces that lie in a box already. */
  readonly boxed: number
  /** A carrier label was bought for one of its boxes. */
  readonly labelled: boolean
  /** From our warehouse: it was sent on to the customer, whole or these pieces of it. */
  readonly sentOn: boolean
}

export type BoxStage = 'WAITS' | 'PACKING' | 'ON_THE_WAY' | 'ARRIVED' | 'CAME_BACK'

/** Where one shipment is (a cancelled one is none of the package's: leave it out). */
export function boxStage(box: PackageBox): BoxStage {
  if (box.status === 'DELIVERED') return 'ARRIVED'
  if (box.status === 'RETURNED') return 'CAME_BACK'
  // Goods in our warehouse left the factory long ago: they are on their way to the customer only once they were sent on.
  if (box.place === 'OUR_WAREHOUSE') return box.sentOn ? 'ON_THE_WAY' : 'WAITS'
  if (box.status === 'SHIPPED') return 'ON_THE_WAY'
  return box.status === 'PACKED' || box.boxed > 0 || box.labelled ? 'PACKING' : 'WAITS'
}

/** What the readers see: the stored state, and once confirmed what its shipments say. */
export function stageOf(state: PackageState, boxes: readonly PackageBox[]): PackageStage {
  if (state !== 'CONFIRMED') return state
  const stages = boxes.filter((box) => box.status !== 'CANCELLED').map(boxStage)
  if (stages.length === 0) return 'CONFIRMED'
  if (stages.every((stage) => stage === 'ARRIVED')) return 'ARRIVED'
  if (stages.every((stage) => stage === 'CAME_BACK' || stage === 'ARRIVED')) return 'CAME_BACK'
  if (stages.some((stage) => stage === 'ON_THE_WAY' || stage === 'ARRIVED' || stage === 'CAME_BACK')) return 'ON_THE_WAY'
  return stages.includes('PACKING') ? 'PACKING' : 'CONFIRMED'
}

/** The five places of the bar both sides draw: Sent · Yes · Packed · On the way · Arrived; -1: not on the bar (no, taken back). */
export const STAGE_PLACE: Readonly<Record<PackageStage, number>> = Object.freeze({ ASKED: 0, CHANGED: 1, CONFIRMED: 1, REFUSED: -1, TAKEN_BACK: -1, PACKING: 2, ON_THE_WAY: 3, ARRIVED: 4, CAME_BACK: 4 })

/** The customer's list "My packages": all that is not over. What arrived, and what the customer took back, is over. */
export const isRunning = (stage: PackageStage): boolean => stage !== 'ARRIVED' && stage !== 'TAKEN_BACK'

// ---- who may do what ------------------------------------------------------------------------------------------------------------

export interface CustomerMay {
  readonly change: boolean
  readonly takeBack: boolean
  readonly answer: boolean
  readonly stop: boolean
  readonly sendAgain: boolean
}

/** A first piece lies in a box already (a change may wait for the customer's yes while the rest is packed). */
export const isPacked = (boxes: readonly PackageBox[]): boolean => boxes.some((box) => box.status !== 'CANCELLED' && boxStage(box) !== 'WAITS')

/** A shipment of the package is still at the factory: what lies on it can change. */
export const stillHere = (boxes: readonly PackageBox[]): boolean => boxes.some((box) => box.place === 'FACTORY' && (box.status === 'DRAFT' || box.status === 'PACKED'))

/** A first shipment of the package is on its way or there: its address, its courier and its price are what they were. */
export const hasLeft = (boxes: readonly PackageBox[]): boolean => boxes.some((box) => box.status !== 'CANCELLED' && ['ON_THE_WAY', 'ARRIVED', 'CAME_BACK'].includes(boxStage(box)))

/** What the customer may do now (`packed`: isPacked). Take back and change: until the first piece lies in a box; then it can only ask to stop it. */
export function customerMay(stage: PackageStage, packed: boolean): CustomerMay {
  const open = !packed && (stage === 'ASKED' || stage === 'CHANGED' || stage === 'CONFIRMED')
  return { change: open, takeBack: open, answer: stage === 'CHANGED', stop: stage === 'PACKING' || (stage === 'CHANGED' && packed), sendAgain: stage === 'REFUSED' || stage === 'TAKEN_BACK' || stage === 'CAME_BACK' || stage === 'ARRIVED' }
}

export interface OfficeMay {
  readonly yes: boolean
  readonly change: boolean
  readonly no: boolean
  readonly takeBack: boolean
  readonly openAgain: boolean
}

/**
 * What the office may do now. Its yes comes back until a courier has the goods (a bought label or a delivery note goes first). It changes the
 * pieces as long as something of the package is still here (`here`: stillHere), also with a first piece in a box: the packing table proposes
 * then most of all.
 */
export function officeMay(stage: PackageStage, packed: boolean, here: boolean): OfficeMay {
  return {
    yes: stage === 'ASKED',
    change: stage === 'ASKED' || stage === 'CHANGED' || stage === 'CONFIRMED' || stage === 'PACKING' || (stage === 'ON_THE_WAY' && here),
    no: !packed && (stage === 'ASKED' || stage === 'CHANGED'),
    takeBack: stage === 'CHANGED' || stage === 'CONFIRMED' || stage === 'PACKING',
    openAgain: stage === 'REFUSED',
  }
}

// ---- who packs it ----------------------------------------------------------------------------------------------------------------

/** Who opened a box to pack it has it for half a day at most: then somebody forgot it. */
export const PACKER_HOLDS_MS = 12 * 3_600_000
export const packerHolds = (since: Date, now: Date): boolean => now.getTime() - since.getTime() < PACKER_HOLDS_MS

// ---- the lines ------------------------------------------------------------------------------------------------------------------

/** A piece as orders know it: a line of one of the customer's orders and a size of it. */
export interface PieceRef {
  readonly salesOrderLineId: string
  readonly size: string
}
export interface PieceShare extends PieceRef {
  readonly quantity: number
}
export const pieceKey = (piece: PieceRef): string => `${piece.salesOrderLineId}|${piece.size}`

/** A line: what was asked (never changed) and what the factory answered. */
export interface PackageLineFacts extends PieceRef {
  readonly id: string
  readonly place: PackagePlace
  readonly quantity: number
  readonly answer: LineAnswer | null
  /** With an answer: the pieces of what was asked that go now (the whole line with KEEP). */
  readonly keeps: number | null
  /** SAME_PIECE and REPLACED: the piece that goes instead of the missing ones. */
  readonly instead: PieceShare | null
  readonly waitUntil: BusinessDate | null
  /** While the customer is asked: the other ways the factory offers for the missing pieces, beside the one above. */
  readonly offers: readonly LineOffer[]
}

/** What may be offered for missing pieces: to wait for them, another piece, or to go without them. */
export const OFFER_ANSWERS = ['WAIT_UNTIL', 'REPLACED', 'LEFT_OUT'] as const satisfies readonly LineAnswer[]
export type OfferAnswer = (typeof OFFER_ANSWERS)[number]

export interface LineOffer {
  readonly id: string
  readonly answer: OfferAnswer
  readonly instead: PieceShare | null
  readonly waitUntil: BusinessDate | null
}

/** How many of the asked pieces themselves go now. */
export const keptOf = (line: Pick<PackageLineFacts, 'answer' | 'keeps' | 'quantity'>): number => (line.answer === null || line.answer === 'KEEP' ? line.quantity : (line.keeps ?? 0))

/** The pieces a confirmed line sends now, piece by piece. */
export function sendsNow(line: PackageLineFacts): PieceShare[] {
  const keeps = keptOf(line)
  return [...(keeps > 0 ? [{ salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: keeps }] : []), ...(line.instead && line.instead.quantity > 0 ? [{ ...line.instead }] : [])]
}

/**
 * The lines when these pieces do not go any more (`gone`, by piece: they lay on a shipment that was cancelled by hand): what goes is less by
 * them, the asked piece first; a line that loses some and waits for none is left without them. Only the lines that change.
 */
export function without(lines: readonly PackageLineFacts[], gone: ReadonlyMap<string, number>): PackageLineFacts[] {
  const left = new Map(gone)
  const take = (piece: PieceRef, most: number): number => {
    const taken = Math.min(most, left.get(pieceKey(piece)) ?? 0)
    if (taken > 0) left.set(pieceKey(piece), left.get(pieceKey(piece))! - taken)
    return taken
  }
  return lines.flatMap((line) => {
    if (line.place !== 'FACTORY') return []
    const kept = keptOf(line)
    const asked = take(line, kept)
    const other = line.instead ? take(line.instead, line.instead.quantity) : 0
    if (asked + other === 0) return []
    const instead = line.instead && line.instead.quantity > other ? { ...line.instead, quantity: line.instead.quantity - other } : null
    return [{ ...line, keeps: kept - asked, instead, answer: waitsFor(line) > 0 ? ('WAIT_UNTIL' as const) : instead ? line.answer : ('LEFT_OUT' as const) }]
  })
}

/** The pieces a line waits for: they join the shipment when they are released. */
export const waitsFor = (line: PackageLineFacts): number => (line.answer === 'WAIT_UNTIL' ? Math.max(0, line.quantity - (line.keeps ?? 0)) : 0)

/**
 * How many pieces of a line the packing bench may still say something about: those that wait, else those of the asked ones that lie in no
 * box yet (`boxed`: how many of each piece do). A line another piece already goes for is the office's to change again.
 */
export function benchPieces(line: PackageLineFacts, boxed: ReadonlyMap<string, number>): number {
  if (line.place !== 'FACTORY' || line.instead !== null) return 0
  return line.answer === 'WAIT_UNTIL' ? waitsFor(line) : Math.max(0, keptOf(line) - (boxed.get(pieceKey(line)) ?? 0))
}

/** Every piece an open package holds, on a shipment or not: nobody can pick it for another package. */
export function heldPieces(state: PackageState, lines: readonly PackageLineFacts[]): Map<string, PieceShare> {
  const held = new Map<string, PieceShare>()
  const add = (piece: PieceRef, quantity: number) => {
    if (quantity <= 0) return
    const key = pieceKey(piece)
    held.set(key, { salesOrderLineId: piece.salesOrderLineId, size: piece.size, quantity: (held.get(key)?.quantity ?? 0) + quantity })
  }
  if (!OPEN_PACKAGE_STATES.includes(state)) return held
  for (const line of lines) {
    if (line.place !== 'FACTORY') continue
    if (state === 'CONFIRMED') {
      for (const piece of sendsNow(line)) add(piece, piece.quantity)
      add(line, waitsFor(line))
      continue
    }
    // Until a change is agreed the asked pieces stay the customer's ask; what is offered instead is held too.
    add(line, line.quantity)
    // Each of the offered pieces is held, so that whatever the customer picks is there: its answer is the last word.
    if (state === 'CHANGED') for (const piece of [line.instead, ...line.offers.map((offer) => offer.instead)]) if (piece) add(piece, piece.quantity)
  }
  return held
}

/** A promised day as long as it is not over: then nobody can name one. */
export const stillAhead = (day: BusinessDate | null, today: BusinessDate): BusinessDate | null => (day !== null && day >= today ? day : null)

/** The day everything leaves: the latest day a line waits for, else the day of the answer, else the day that was wanted. */
export function leavingDay(input: { readonly lines: readonly PackageLineFacts[]; readonly leavesOn: BusinessDate | null; readonly wantedOn: BusinessDate | null }): BusinessDate | null {
  const days = input.lines.flatMap((line) => (waitsFor(line) > 0 && line.waitUntil ? [line.waitUntil] : []))
  if (input.leavesOn) days.push(input.leavesOn)
  if (days.length === 0) return input.wantedOn
  return days.reduce((latest, day) => (day > latest ? day : latest))
}
