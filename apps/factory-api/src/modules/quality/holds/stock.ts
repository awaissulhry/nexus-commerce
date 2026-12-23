import { areasOf } from '../../inventory/locations-depth/areas'
import type { CommandTx } from '../../../core/command'

/**
 * Held stock (B-W2a-26; design warehouse.stock "Available = on hand − reserved − on hold"; w2a-11's note): the stock of a
 * lot or hide under an ACTIVE quality hold is held, as the stock of a lot that is not RELEASED is (W1). The inventory
 * module's figures read it here, one place each: modules/inventory/reservations store.ts readStockParts (what may be
 * reserved and written off) and modules/inventory/stock stock.ts stockOverview (the Stock screen's held and available).
 * Any client (the floor's role reads its site's holds).
 *
 * A material counted without lots has no lot to hold: what of it lies at a hold place (a QUARANTINE place) is held by its place, everywhere
 * a held lot is (name the places in `placeIds`).
 */

export interface HeldByHolds {
  readonly lots: ReadonlySet<string>
  readonly hides: ReadonlySet<string>
  /** The hold places among those asked. */
  readonly places: ReadonlySet<string>
  /** Is this balance held: by a quality hold (its lot's or its own), or, without a lot, by the hold place it lies at? */
  holds(balance: { readonly lotId: string | null; readonly hideId: string | null; readonly locationId?: string | null }): boolean
}

export const NOTHING_HELD: HeldByHolds = Object.freeze({ lots: new Set<string>(), hides: new Set<string>(), places: new Set<string>(), holds: () => false })

/** The places of the stock that has no lot: what `heldByQualityHolds` asks for its hold places. */
export const placesWithoutLot = (balances: readonly { readonly lotId: string | null; readonly locationId: string }[]): string[] => balances.flatMap((balance) => (balance.lotId === null ? [balance.locationId] : []))

/** The lots and hides among these that an ACTIVE quality hold holds, and the hold places among `placeIds`. */
export async function heldByQualityHolds(
  db: Pick<CommandTx, 'qualityHold' | 'location'>,
  keys: { readonly lotIds: readonly (string | null)[]; readonly hideIds: readonly (string | null)[]; readonly placeIds?: readonly string[] },
): Promise<HeldByHolds> {
  const lotIds = [...new Set(keys.lotIds.filter((id): id is string => id !== null))]
  const hideIds = [...new Set(keys.hideIds.filter((id): id is string => id !== null))]
  const placeIds = [...new Set(keys.placeIds ?? [])]
  // By where the place stands: a shelf inside a hold place holds what lies on it, too.
  const places = new Set([...(await areasOf(db, placeIds))].flatMap(([id, area]) => (area.hold ? [id] : [])))
  if (lotIds.length === 0 && hideIds.length === 0 && places.size === 0) return NOTHING_HELD
  const rows =
    lotIds.length === 0 && hideIds.length === 0
      ? []
      : await db.qualityHold.findMany({
          where: {
            status: 'ACTIVE',
            OR: [...(lotIds.length > 0 ? [{ subjectType: 'Lot', subjectIds: { hasSome: lotIds } }] : []), ...(hideIds.length > 0 ? [{ subjectType: 'Hide', subjectIds: { hasSome: hideIds } }] : [])],
          },
          select: { subjectType: true, subjectIds: true },
        })
  const lots = new Set<string>()
  const hides = new Set<string>()
  for (const row of rows) for (const id of row.subjectIds) (row.subjectType === 'Lot' ? lots : hides).add(id)
  return {
    lots,
    hides,
    places,
    holds: (balance) => (balance.lotId !== null ? lots.has(balance.lotId) || (balance.hideId !== null && hides.has(balance.hideId)) : balance.locationId !== null && balance.locationId !== undefined && places.has(balance.locationId)),
  }
}

/**
 * The balances and lot statuses the stock overview's totals (factory-domain inventory/stock/overview itemTotals) read,
 * with quality-held stock counted as held: a balance a hold holds reads as a held lot's (a lot held by its hold as
 * BLOCKED; a hide held by its own hold, and what lies without a lot at a hold place, under a stand-in lot id of its own, which the totals
 * never show).
 */
export function heldForTotals<Balance extends { readonly lotId: string | null; readonly hideId: string | null; readonly locationId?: string | null }, Status>(
  balances: readonly Balance[],
  statusOf: (lotId: string) => Status | undefined,
  quality: HeldByHolds,
  held: Status,
): { readonly balances: Balance[]; readonly statusOf: (lotId: string) => Status | undefined } {
  const standIn = (id: string) => `quality-hold:${id}`
  return {
    balances: balances.map((balance) =>
      balance.hideId !== null && quality.hides.has(balance.hideId) && !(balance.lotId !== null && quality.lots.has(balance.lotId))
        ? { ...balance, lotId: standIn(balance.hideId) }
        : balance.lotId === null && quality.holds(balance)
          ? { ...balance, lotId: standIn(`place:${balance.locationId}`) }
          : balance,
    ),
    statusOf: (lotId) => (lotId.startsWith('quality-hold:') || quality.lots.has(lotId) ? held : statusOf(lotId)),
  }
}
