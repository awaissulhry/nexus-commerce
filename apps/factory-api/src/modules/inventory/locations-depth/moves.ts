import type { ItemKind, LocationBlockReason, LocationKind, StockMoveReason } from '@nexus/factory-db'
import { DomainError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { blockHolds } from '@nexus/factory-domain/inventory/locations-depth/blocks'
import type { PlaceArea } from '@nexus/factory-domain/inventory/locations-depth/areas'
import { holdRefusal } from '@nexus/factory-domain/inventory/locations-depth/kinds'
import { databaseWarehouseRefusal, placeBlockedIt, WAREHOUSE_REFUSAL_ISSUES } from '@nexus/factory-domain/inventory/warehouse/refusals'
import { type CheckResult, inBoth } from '@nexus/factory-domain/core/overrides'
import { GOOD_GARMENTS, goodGarmentsAloneWords, goodGarmentsWords, goodGarmentsWordsIt, HOLD_PLACE, holdPlaceAloneWords, holdPlaceWords, holdPlaceWordsIt, LOCATION_BLOCKED } from '@nexus/factory-domain/inventory/issue/overrides'
import { blockToday, dayOf, type PlaceClock } from './places'

/**
 * The places of a batch of stock moves, checked in words before the database's guard (B-W2b-289; SCM-177, SCM-181), for
 * the ledger's one writer (modules/inventory/ledger post-moves.ts: every module's moves pass there):
 *
 *   holds    a move INTO a place of a kind that does not hold the item (a finished garment on a line-side rack, a
 *            material at a customer's or in finished goods; factory-domain inventory/locations-depth kinds.ts) is a 400
 *            at `<move>/toLocationId`. A reversal takes goods back where they were: not checked.
 *   blocked  a move in or out of a blocked place but a COUNT is a 409 in the database's own words (issue
 *            warehouse/LOCATION_BLOCKED; factory-domain inventory/warehouse/refusals), read on the database's clock.
 *            owr-ov-f (BLOCKS F33, the override kit): for a move `passable` names (an office person with
 *            inventory.counts.manage on a command that offers "Do it anyway…"), a place blocked for another reason than a
 *            count is answered as a warning (LOCATION_BLOCKED, the same words) for the ledger's passChecks; a place a count
 *            blocks never is.
 *   on hold  a material without a lot at a hold place (a QUARANTINE place) is held by that place: it is not issued from there, and not
 *            moved to an ordinary place, a 409 (issue warehouse/HOLD_PLACE); a person `good` names (Quality) moves it there with a
 *            reason (the warning HOLD_PLACE). A correction, a count and the way back of what put it there ask Quality or a second person
 *            (`said`). From one hold place to another, scrapped, sent back to its supplier and a delivery taken back pass as ever. A lot is held by its own state. A finished
 *            garment is held by its own rules (its inspection, its return, its shipment move it); but moved, corrected or
 *            counted away from a hold place by hand (`byHand`), it asks like a material: a garment there was put there for a reason.
 *   good     a protective garment that a hand puts into the finished goods from a place outside them (a move, a scan, a correction, a count, a
 *            way back) asks Quality's word (GOOD_GARMENTS): only the place tells a used one from a new one. What the garment's own act brings
 *            there (its release, its return, its shipment) and what comes from goods-in (`clean`) does not ask.
 */

interface MovePlaces {
  readonly reason: StockMoveReason
  readonly itemId: string
  readonly lotId?: string | null
  readonly fromLocationId?: string | null
  readonly toLocationId?: string | null
  readonly reversalOfId?: string | null
}

interface PlaceFacts {
  readonly items: ReadonlyMap<string, { readonly code: string; readonly kind: ItemKind; /** A finished garment of a protective product. */ readonly protective?: boolean }>
  /** `hold` / `finished`: by where the place stands (./areas). */
  readonly locations: ReadonlyMap<string, { readonly code: string; readonly kind: LocationKind; readonly hold: boolean; readonly finished: boolean; readonly blockedAt: Date | null; readonly blockReason: LocationBlockReason | null; readonly blockedUntil: Date | null } & PlaceClock>
}

/**
 * Who moves a finished garment: false: its own act (its inspection, its return, its shipment), by its own rules. True: a hand. An object: a decision
 * of a quality report, whose note is the reason; the word is Quality's own, or the second person's who approved it.
 */
export type ByHand = boolean | { readonly secondYes: boolean }

/** Moves that take goods without a lot off their hold place without giving them to anybody: a correction, a count; and the way back of what put them there. */
const TAKES_OFF: ReadonlySet<StockMoveReason> = new Set(['ADJUSTMENT', 'COUNT'])
const BACK_OFF: ReadonlySet<StockMoveReason> = new Set(['ADJUSTMENT', 'COUNT', 'TRANSFER', 'RETURN'])
/** Taking this move back takes goods without a lot off a hold place (the same rule as the ledger's, for a page that says it before the press). */
export const backTakesOffHold = (move: { readonly reason: StockMoveReason; readonly lotId: string | null; readonly from: PlaceArea | null; readonly to: PlaceArea | null }): boolean =>
  BACK_OFF.has(move.reason) && move.lotId === null && move.to?.hold === true && move.from?.hold !== true
/** Taking this move back puts a protective garment among the good ones again: it asks as a move by hand does. */
export const backMakesGood = (move: { readonly protective: boolean; readonly from: PlaceArea | null; readonly to: PlaceArea | null }): boolean =>
  move.protective && move.from?.finished === true && move.to?.finished !== true

/**
 * `passable` / `good`: a blocked place, a transfer off a hold place, passed with a reason by who may. `said`: the word that takes goods
 * without a lot off their hold place by a correction, a count or a way back was said: Quality's, a second person's, or the one who put them there takes it back at once.
 * `byHand`: a person moves or counts the goods, no act of their own does; or a decision of a quality report does (`secondYes`: a second person approved it).
 * `clean`: the goods never were anywhere but at goods-in: nobody is asked before they go among the good garments.
 */
export function placeRefusals(moves: readonly MovePlaces[], facts: PlaceFacts, at: (index: number) => string, passable: (index: number) => boolean = () => false, good: (index: number) => boolean = () => false, said: (index: number) => boolean = () => false, byHand: ByHand = false, clean: (index: number) => boolean = () => false): CheckResult[] {
  const holds: Issue[] = []
  moves.forEach((move, index) => {
    const item = facts.items.get(move.itemId)
    const into = move.toLocationId ? facts.locations.get(move.toLocationId) : undefined
    if (!item || !into || move.reversalOfId) return
    const refusal = holdRefusal(into, item.kind, item.kind === 'FINISHED' ? `finished garments (${item.code})` : `materials (${item.code})`)
    if (refusal) holds.push({ path: `${at(index)}/toLocationId`, message: refusal })
  })
  if (holds.length > 0) throw new ValidationError(holds.length === 1 ? holds[0]!.message : 'These moves put goods where they do not belong.', holds, holds.length === 1 ? undefined : 'Questi movimenti mettono la merce dove non deve stare.')

  const warnings: CheckResult[] = []
  for (const [index, move] of moves.entries()) {
    if ((move.lotId ?? null) !== null) continue
    // A garment's way back by hand asks whatever brought it there: also what a return, or the work, put there.
    const garment = facts.items.get(move.itemId)?.kind === 'FINISHED'
    const off = move.reversalOfId ? BACK_OFF.has(move.reason) || (garment && byHand !== false) : TAKES_OFF.has(move.reason)
    if (!off && (move.reversalOfId || (move.reason !== 'ISSUE' && move.reason !== 'TRANSFER'))) continue
    const from = move.fromLocationId ? facts.locations.get(move.fromLocationId) : undefined
    const into = move.toLocationId ? facts.locations.get(move.toLocationId) : undefined
    if (!from?.hold || into?.hold) continue
    if (garment && (byHand === false || (byHand !== true && (byHand.secondYes || said(index))))) continue
    if (off && said(index)) continue
    const words = off ? holdPlaceAloneWords(from.code) : holdPlaceWords(from.code)
    if (!off && move.reason === 'TRANSFER' && good(index)) {
      warnings.push({ code: HOLD_PLACE, ...inBoth(words, holdPlaceWordsIt(from.code)), overridable: true })
      continue
    }
    throw new DomainError('conflict', words, [{ path: `warehouse/${HOLD_PLACE}`, message: words }])
  }
  for (const [index, move] of moves.entries()) {
    if (byHand === false || !facts.items.get(move.itemId)?.protective) continue
    const from = move.fromLocationId ? facts.locations.get(move.fromLocationId) : undefined
    const into = move.toLocationId ? facts.locations.get(move.toLocationId) : undefined
    // Off a hold place it was asked above: one question for one move (a garment with a lot is not asked there).
    if (!into?.finished || from?.finished || (from?.hold && (move.lotId ?? null) === null) || clean(index)) continue
    const plain = !move.reversalOfId && move.reason === 'TRANSFER'
    if (plain && good(index)) {
      warnings.push({ code: GOOD_GARMENTS, ...inBoth(goodGarmentsWords(into.code), goodGarmentsWordsIt(into.code)), overridable: true })
      continue
    }
    if (!plain && said(index)) continue
    const words = plain ? goodGarmentsWords(into.code) : goodGarmentsAloneWords(into.code)
    throw new DomainError('conflict', words, [{ path: `warehouse/${GOOD_GARMENTS}`, message: words }])
  }
  for (const [index, move] of moves.entries()) {
    if (move.reason === 'COUNT') continue
    for (const id of [move.fromLocationId, move.toLocationId]) {
      const place = id ? facts.locations.get(id) : undefined
      if (!place || place.blockedAt === null || place.blockReason === null) continue
      if (!blockHolds({ blockedAt: place.blockedAt, blockReason: place.blockReason, blockNote: null, blockedUntil: dayOf(place.blockedUntil) }, blockToday(place))) continue
      // The database's words, so the screens show one sentence whichever said it first.
      const words = databaseWarehouseRefusal(`inventory: location ${place.code} is blocked (${place.blockReason})`)!
      if (place.blockReason !== 'COUNT' && passable(index)) {
        warnings.push({ code: LOCATION_BLOCKED, ...inBoth(words.message, placeBlockedIt(place.code, place.blockReason)), overridable: true })
        continue
      }
      throw new DomainError('conflict', words.message, [{ path: WAREHOUSE_REFUSAL_ISSUES.blocked, message: words.message }])
    }
  }
  return warnings
}
