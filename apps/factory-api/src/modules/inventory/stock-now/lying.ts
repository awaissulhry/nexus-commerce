import type { Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { balancesFromSums, type Balance } from '@nexus/factory-domain/inventory/ledger/moves'
import { holdWhyOf, isAway, type HoldWhy } from '@nexus/factory-domain/inventory/stock-now/rows'
import { ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { reasonWords } from '../../../platform/reasons/service'
import { activeHoldsOf } from '../../quality/holds/checks'
import { heldByQualityHolds, placesWithoutLot } from '../../quality/holds/stock'
import type { Reader } from '../issue/store'
import { leftInBase, lengthUom } from '../rolls/facts'

/**
 * WHAT LIES WHERE: a site's stock now, one entry for each place and lot (or hide), each saying whether somebody may take it, and when not, why.
 * Read once for the list, the panel, the windows and the commands of the page Stock, so all of them mean the same stock. Never a value.
 */

export interface Lying {
  readonly balance: Balance
  readonly place: { readonly id: string; readonly code: string; readonly name: string; readonly kind: string; readonly blocked: boolean; /** Outside the house: at a workshop, a customer, on a lorry. */ readonly away: boolean }
  readonly lot: { readonly id: string; readonly code: string; readonly receivedAt: string | null; readonly ownerPartyId: string | null; readonly supplierId: string | null } | null
  readonly hide: { readonly id: string; readonly code: string } | null
  /** Null: it may be used. `words` = the reason of a quality hold in both languages, `note` = what somebody wrote about the lot. */
  readonly hold: { readonly why: HoldWhy; readonly words: { readonly it: string; readonly en: string } | null; readonly note: string | null } | null
}

const PLACE = { id: true, code: true, name: true, kind: true, blockedAt: true, blockedUntil: true } as const satisfies Prisma.LocationSelect
const LOT = { id: true, code: true, receivedAt: true, qualityStatus: true, qualityNote: true, requiresCrViTest: true, crViStatus: true, ownerPartyId: true, supplierId: true } as const satisfies Prisma.LotSelect
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => Boolean(value)))]

/** What lies at a site, per place and stock key (one query after another: a command's client has one connection). */
async function balancesNow(db: Reader, siteId: string, narrow: Prisma.StockMoveWhereInput): Promise<Balance[]> {
  const by = ['siteId', 'itemId', 'itemColourId', 'lotId', 'hideId'] as const
  const into = await db.stockMove.groupBy({ by: ['toLocationId', ...by], where: { AND: [{ siteId, toLocationId: { not: null } }, narrow] }, _sum: { baseQuantity: true } })
  const outOf = await db.stockMove.groupBy({ by: ['fromLocationId', ...by], where: { AND: [{ siteId, fromLocationId: { not: null } }, narrow] }, _sum: { baseQuantity: true } })
  return balancesFromSums(
    into.map(({ toLocationId, _sum, ...key }) => ({ ...key, locationId: toLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
    outOf.map(({ fromLocationId, _sum, ...key }) => ({ ...key, locationId: fromLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
  ).filter((balance) => balance.onHand.gt(0))
}

export async function lyingAt(client: Reader, siteId: string, narrow: Prisma.StockMoveWhereInput = {}): Promise<Lying[]> {
  const balances = await balancesNow(client, siteId, narrow)
  if (balances.length === 0) return []
  const places = new Map((await client.location.findMany({ where: { id: { in: unique(balances.map((row) => row.locationId)) } }, select: PLACE })).map((row) => [row.id, row]))
  const lots = new Map((await client.lot.findMany({ where: { id: { in: unique(balances.map((row) => row.lotId)) } }, select: LOT })).map((row) => [row.id, row]))
  const hides = new Map((await client.hide.findMany({ where: { id: { in: unique(balances.map((row) => row.hideId)) } }, select: { id: true, code: true } })).map((row) => [row.id, row]))
  const finished = new Set((await client.item.findMany({ where: { id: { in: unique(placesWithoutLotItems(balances)) }, kind: 'FINISHED' }, select: { id: true } })).map((row) => row.id))
  const quality = await heldByQualityHolds(client, { lotIds: balances.map((row) => row.lotId), hideIds: balances.map((row) => row.hideId), placeIds: placesWithoutLot(balances) })
  const holds = [...(await activeHoldsOf(client, 'Lot', [...quality.lots])), ...(await activeHoldsOf(client, 'Hide', [...quality.hides]))]
  const reasons = holds.length > 0 ? await reasonWords(client as Prisma.TransactionClient, 'HOLD') : new Map<string, { labelIt: string; labelEn: string }>()
  const today = new Date()
  return balances.flatMap((balance): Lying[] => {
    const place = places.get(balance.locationId)
    if (!place) return []
    const lot = balance.lotId ? lots.get(balance.lotId) : undefined
    const byHold = balance.lotId !== null && quality.holds(balance)
    const why = holdWhyOf(lot ? { qualityStatus: lot.qualityStatus, requiresCrViTest: lot.requiresCrViTest, crViStatus: lot.crViStatus, noted: lot.qualityNote !== null } : null, { byHold, atHoldPlace: balance.lotId === null && !finished.has(balance.itemId) && quality.holds(balance) })
    const hold = byHold ? holds.find((entry) => entry.subjectIds.includes(balance.lotId ?? '') || entry.subjectIds.includes(balance.hideId ?? '')) : undefined
    const reason = hold ? reasons.get(hold.reasonCode) : undefined
    return [
      {
        balance,
        place: { id: place.id, code: place.code, name: place.name, kind: place.kind, away: isAway(place.kind), blocked: place.blockedAt !== null && (place.blockedUntil === null || place.blockedUntil.getTime() + 86_400_000 > today.getTime()) },
        lot: lot ? { id: lot.id, code: lot.code, receivedAt: lot.receivedAt ? toUtcIso(lot.receivedAt) : null, ownerPartyId: lot.ownerPartyId, supplierId: lot.supplierId } : null,
        hide: balance.hideId ? (hides.get(balance.hideId) ?? null) : null,
        hold: why === null ? null : { why, words: reason ? { it: reason.labelIt, en: reason.labelEn } : null, note: lot?.qualityNote ?? null },
      },
    ]
  })
}

const placesWithoutLotItems = (balances: readonly Balance[]): string[] => balances.flatMap((balance) => (balance.lotId === null ? [balance.itemId] : []))

/** The oldest first: what came in first leaves first; what has no day last, then by code. */
export const oldestFirst = (a: Lying, b: Lying): number => (a.lot?.receivedAt ?? '9999').localeCompare(b.lot?.receivedAt ?? '9999') || (a.lot?.code ?? '').localeCompare(b.lot?.code ?? '') || a.place.code.localeCompare(b.place.code)

/**
 * What of these parts lies in rolls with their own tags, by lot in the base unit (../rolls keeps their length): only the rolls at the places
 * of these parts, so a roll at a workshop or at a closed place takes nothing away from what lies here. "Give to an order…" leaves them alone:
 * the cutting table takes a roll by its tag.
 */
export async function inRollsOf(db: Reader, parts: readonly Lying[], baseUom: string): Promise<Map<string, Decimal>> {
  const at = new Set(parts.flatMap((part) => (part.balance.lotId ? [`${part.balance.lotId}|${part.place.id}`] : [])))
  const inRolls = new Map<string, Decimal>()
  if (at.size === 0) return inRolls
  const rolls = await db.fabricRoll.findMany({ where: { lotId: { in: [...new Set(parts.flatMap((part) => (part.balance.lotId ? [part.balance.lotId] : [])))] }, locationId: { not: null } }, select: { lotId: true, locationId: true, lengthLeft: true, uom: true } })
  for (const roll of rolls) if (at.has(`${roll.lotId}|${roll.locationId}`)) inRolls.set(roll.lotId, (inRolls.get(roll.lotId) ?? ZERO).plus(leftInBase(roll, lengthUom(baseUom))))
  return inRolls
}
