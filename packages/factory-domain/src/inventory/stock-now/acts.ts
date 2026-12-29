/**
 * THE ACTS OF THE STOCK. The ledger keeps moves, a person remembers what they did: "20 zips to order 0104" is one act, also when it was two
 * lots from three shelves; "the count of shelf A3" is one act, whatever number of lines differed. The moves one command posted share the
 * front of their key (`<command>:<key>:<n>`), so no act is kept twice. An act goes back whole, in one press, or it says where its way back
 * is. Pure.
 */

/** Material given to an order's work: one part for each lot and work order, each with its own moves. */
export const GIVE_COMMAND = 'inventory.give'
export const MOVE_COMMAND = 'inventory.moveStock'
export const ACT_BACK_COMMAND = 'inventory.takeActBack'
/** An approved substitute given to its work: one part for each hide. */
export const SUBSTITUTE_COMMAND = 'inventory.issueSubstitute'
/** All that a work still needs, in one press: one part for each lot or hide. */
export const GIVE_ALL_COMMAND = 'inventory.giveAll'
/** What a basket used, said where it was cut: `inventory.usedAtCutting:<basket>~<key>:<part>:<n>`. */
export const USED_COMMAND = 'inventory.usedAtCutting'

/** The person who did it takes it back themselves this long, with the right of the act; later it needs the right to reverse moves. */
export const OWN_UNDO_MINUTES = 5
/** The seconds left of an Undo, counted by the server: the clock of a phone may be wrong. */
export const undoSecondsLeft = (until: string | Date, now: Date): number => Math.max(0, Math.floor((new Date(until).getTime() - now.getTime()) / 1000))

/** How many moves one act of these pages may hold (the ledger's own limit of one post). */
export const ACT_MOVES = 500

/** These are written in parts, each with its own moves: `<command>:<key>:<part>:<n>`. */
const PARTED = new RegExp(`^((?:${[GIVE_COMMAND, ACT_BACK_COMMAND, SUBSTITUTE_COMMAND, GIVE_ALL_COMMAND, USED_COMMAND].map((name) => name.replaceAll('.', '\\.')).join('|')}):.+):\\d+:\\d+$`)

/** The front of the keys an act's moves share; null: a move alone. */
export function actPrefixOf(idempotencyKey: string): string | null {
  const parted = PARTED.exec(idempotencyKey)
  if (parted) return parted[1]!
  if (idempotencyKey.startsWith('move:')) return null
  return /^.+:\d+$/.test(idempotencyKey) ? idempotencyKey.replace(/:\d+$/, '') : null
}

/** The front of the keys of one part of a give (its undo reverses part by part). */
export const partPrefixOf = (idempotencyKey: string): string => idempotencyKey.replace(/:\d+$/, '')

export const ACT_KINDS = ['CAME', 'GIVEN', 'BROUGHT_BACK', 'MOVED', 'COUNTED', 'CORRECTED', 'THROWN_AWAY', 'MADE', 'LEFT', 'FROM_CUSTOMER', 'TO_SUPPLIER', 'BETWEEN_PLANTS', 'START'] as const
export type ActKind = (typeof ACT_KINDS)[number]

const KIND_OF: Readonly<Record<string, ActKind>> = Object.freeze({
  OPENING: 'START',
  RECEIPT: 'CAME',
  ISSUE: 'GIVEN',
  RETURN: 'BROUGHT_BACK',
  REMNANT: 'BROUGHT_BACK',
  TRANSFER: 'MOVED',
  ADJUSTMENT: 'CORRECTED',
  COUNT: 'COUNTED',
  SCRAP: 'THROWN_AWAY',
  PRODUCTION_RECEIPT: 'MADE',
  CUSTOMER_RETURN: 'FROM_CUSTOMER',
  SUPPLIER_RETURN: 'TO_SUPPLIER',
  SHIPMENT: 'LEFT',
  TRANSFER_OUT: 'BETWEEN_PLANTS',
  TRANSFER_IN: 'BETWEEN_PLANTS',
})
export const actKindOf = (reason: string): ActKind => KIND_OF[reason] ?? 'CORRECTED'

/** Where an act's way back is: a press here, its delivery's own "Take back…", or nowhere here (`why`). */
export type ActBack =
  | { readonly way: 'PRESS'; /** Its press asks a second person: a count that needed a yes goes back with one. */ readonly second?: true }
  | { readonly way: 'DELIVERY' }
  | { readonly way: 'NONE'; readonly why: NoBackWhy }
/**
 *   IS_BACK     it is a way back itself: do the act again instead
 *   TAKEN_BACK  it was taken back already
 *   ITS_PAGE    its record holds the way back (a shipment, finished garments, goods at a workshop, between two plants, a customer's return)
 *   CUT         garments are cut from it already
 *   PART_BACK   a part of what was given is back on the shelf: all of it would be more than there ever was
 *   SIGNED      the year-end inventory is signed: its numbers are the books'
 *   WAITS       its way back is asked already and waits for a second person
 *   QUALITY     it put goods on hold (or found them there): only Quality takes them off again
 *   MAY_NOT     this person may not take it back
 */
export const NO_BACK = ['IS_BACK', 'TAKEN_BACK', 'ITS_PAGE', 'CUT', 'PART_BACK', 'SIGNED', 'WAITS', 'QUALITY', 'MAY_NOT'] as const
export type NoBackWhy = (typeof NO_BACK)[number]

export interface ActFacts {
  readonly kind: ActKind
  readonly isReversal: boolean
  /** All of its moves were taken back already. */
  readonly takenBack: boolean
  /** Its moves belong to another record: a transfer between plants, a workshop's kit. */
  readonly ofRecord: boolean
  /** Hides something was cut from. */
  readonly cut: boolean
  /** Its work holds less of it than was given. */
  readonly partBack: boolean
  /** A year-end inventory that is signed off. */
  readonly signed: boolean
  /** A count that needed a second person: null when none was needed; whether its way back is asked (WAITS), written (DONE) or neither (OPEN). */
  readonly second: 'OPEN' | 'WAITS' | 'DONE' | null
  /** Taking it back takes goods without a lot off a hold place, and the reader is not Quality. */
  readonly offHold: boolean
  /** The reader may reverse moves here. */
  readonly mayReverse: boolean
  /** The reader did it themselves a moment ago (OWN_UNDO_MINUTES) and holds the act's own right. */
  readonly ownNow: boolean
}

const PRESSED: ReadonlySet<ActKind> = new Set(['GIVEN', 'BROUGHT_BACK', 'MOVED', 'COUNTED', 'CORRECTED', 'THROWN_AWAY'])

export function actBackOf(facts: ActFacts): ActBack {
  const none = (why: NoBackWhy): ActBack => ({ way: 'NONE', why })
  if (facts.isReversal) return none('IS_BACK')
  if (facts.takenBack || facts.second === 'DONE') return none('TAKEN_BACK')
  if (facts.ofRecord || (facts.kind !== 'CAME' && !PRESSED.has(facts.kind))) return none('ITS_PAGE')
  if (facts.cut) return none('CUT')
  if (facts.partBack) return none('PART_BACK')
  if (facts.signed) return none('SIGNED')
  if (facts.second === 'WAITS') return none('WAITS')
  if (facts.kind === 'CAME') return facts.mayReverse ? { way: 'DELIVERY' } : none('MAY_NOT')
  if (!facts.mayReverse && !facts.ownNow) return none('MAY_NOT')
  // Who wrote it a moment ago takes their own press back alone: the stock is then what it was before it. Later, or with goods on hold in it, a
  // second person is asked; nothing moves before their yes, so goods on hold need no word of Quality beside it.
  if (facts.second && !(facts.ownNow && !facts.offHold)) return { way: 'PRESS', second: true }
  return facts.offHold && !facts.ownNow ? none('QUALITY') : { way: 'PRESS' }
}
