import { Dec, ZERO, type Decimal } from '../../tax/decimal'
import { availabilityOf, issueConflict, openOf, type HeldReservation, type IssuedStock, type StockPart } from './rules'

/**
 * owr-ov-ffloor (design/finish-audit-2026-12-03 BLOCKS F30; the override kit): "take it anyway" — stock another work order or
 * order line holds, taken by an issue whose person passed RESERVED_FOR_OTHER with a reason. What the other demands give up so the
 * issue no longer conflicts (`issueConflict`), pure:
 *
 *   - the hide the issue takes: its holder's HIDE reservation is released;
 *   - then, while the issue still asks more than is free: the reservations naming the issue's lot, those naming no lot, those
 *     of another lot (each a quantity first, then another hide's HIDE reservation), lowered by what is missing — never below
 *     what was issued against them; one that would hold nothing more is released instead (a HIDE reservation always is).
 *
 * Null: even all of them would not free enough (the stock is short, or held): the issue stays refused as before. The database's
 * reservation guard lets a floor session make exactly these changes under the same code (202612032000_owr_ov_f_overrides_guards).
 */
export interface YieldChange {
  readonly id: string
  /** The reservation's new quantity (base unit), when it is lowered; its quantity as it is, when it is released. */
  readonly quantity: string
  /** Released (RELEASED, with when, by whom and why) rather than lowered. */
  readonly release: boolean
  /** What it gives up (base unit). */
  readonly freed: string
}

const text = (value: Decimal): string => value.toFixed(4)

export function yieldToIssue(
  stock: readonly StockPart[],
  reservations: readonly HeldReservation[],
  mine: (reservation: HeldReservation) => boolean,
  issue: IssuedStock,
  options: { readonly takesHeld?: boolean } = {},
): YieldChange[] | null {
  const words = { label: '', baseUom: '', lotCode: null, hideCode: null, holderOf: () => '' }
  const conflicts = (list: readonly HeldReservation[]) => issueConflict(stock, list, mine, issue, words, options) !== null
  if (!conflicts(reservations)) return []
  const quantity = new Dec(String(issue.baseQuantity))
  const working = new Map<string, HeldReservation>(reservations.map((reservation) => [reservation.id, reservation]))
  const changes = new Map<string, YieldChange>()
  const current = () => [...working.values()]
  const release = (reservation: HeldReservation): void => {
    changes.set(reservation.id, { id: reservation.id, quantity: text(new Dec(String(reservation.quantity))), release: true, freed: text(openOf(reservation).plus(new Dec(changes.get(reservation.id)?.freed ?? '0'))) })
    working.set(reservation.id, { ...reservation, demandOpen: false })
  }
  const others = reservations.filter((reservation) => reservation.demandOpen && !mine(reservation) && openOf(reservation).greaterThan(0))
  if (issue.hideId) {
    const holder = others.find((reservation) => reservation.hideId === issue.hideId)
    if (holder) release(holder)
  }
  // What the issue still lacks: of its lot (only the reservations naming it count there), and of the item and colour.
  const own = (part: StockPart): boolean => (issue.hideId ? part.hideId === issue.hideId : issue.lotId !== null && part.lotId === issue.lotId)
  const heldOwn = options.takesHeld ? stock.filter((part) => part.held && own(part)).reduce<Decimal>((sum, part) => sum.plus(new Dec(String(part.onHand))), ZERO) : ZERO
  const lacks = (): { lot: Decimal; whole: Decimal } => {
    const whole = availabilityOf(stock, current(), { excluding: mine })
    const wholeFree = heldOwn.isZero() ? whole.available : Dec.max(ZERO, whole.available).plus(heldOwn)
    const lot = issue.lotId ? availabilityOf(stock, current(), { lotId: issue.lotId, excluding: mine }).available.plus(heldOwn) : null
    return { whole: Dec.max(ZERO, quantity.minus(wholeFree)), lot: lot === null ? ZERO : Dec.max(ZERO, quantity.minus(lot)) }
  }
  const sameLot = (reservation: HeldReservation) => issue.lotId !== null && reservation.lotId === issue.lotId
  const order = [
    ...others.filter((reservation) => reservation.kind !== 'HIDE' && sameLot(reservation)),
    ...others.filter((reservation) => reservation.kind !== 'HIDE' && reservation.lotId === null),
    ...others.filter((reservation) => reservation.kind !== 'HIDE' && !sameLot(reservation) && reservation.lotId !== null),
    ...others.filter((reservation) => reservation.kind === 'HIDE' && sameLot(reservation)),
    ...others.filter((reservation) => reservation.kind === 'HIDE' && !sameLot(reservation)),
  ]
  for (const candidate of order) {
    if (!conflicts(current())) break
    const reservation = working.get(candidate.id)!
    if (!reservation.demandOpen) continue
    const missing = lacks()
    // A reservation of another lot frees nothing of the issue's lot: only the item's whole stock.
    const need = sameLot(reservation) ? Dec.max(missing.lot, missing.whole) : missing.lot.greaterThan(0) && missing.whole.isZero() ? ZERO : missing.whole
    if (!need.greaterThan(0)) continue
    const open = openOf(reservation)
    if (reservation.kind === 'HIDE' || !need.lessThan(open)) {
      release(reservation)
      continue
    }
    const lowered = new Dec(String(reservation.quantity)).minus(need)
    changes.set(reservation.id, { id: reservation.id, quantity: text(lowered), release: false, freed: text(need) })
    working.set(reservation.id, { ...reservation, quantity: text(lowered) })
  }
  return conflicts(current()) ? null : [...changes.values()]
}
