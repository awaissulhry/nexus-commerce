import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { garmentOnHoldWords } from '@nexus/factory-domain/insights/words'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { balancesFromSums } from '@nexus/factory-domain/inventory/ledger/moves'
import { whoBrought } from '@nexus/factory-domain/inventory/stock-now/on-hold'
import { QUALITY_LOTS_RELEASE } from '@nexus/factory-domain/quality/lab/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { reachesWholeWarehouse } from '../../inventory/ledger/access'
import { placesWithArea } from '../../inventory/locations-depth/areas'
import { returnWall } from '../../sales/returns/bar'
import { CARRIER_HOLD_KEY } from '../../shipping/shipments/held-back'
import { capped, SOURCE_LIMIT, type Source } from './common'

/** The most moves one read looks at: they are the garments' that lie there now. */
const MAX_MOVES = 5000

/** Marks a shipment among the lines of returns (what brought a garment here). */
const SHIPMENT = 'shipment:'
const heldShipmentOf = (key: string): string | null => (key.startsWith(`${CARRIER_HOLD_KEY}:`) ? `${SHIPMENT}${key.split(':')[1]!}` : null)

/**
 * Finished garments that lie on a hold place (a return put them in quarantine, or a hand did): one row for each garment and place, by the
 * ledger, for whoever says that stock is good (quality.lots.release at the site). It opens the stock, where Quality moves it to its shelf with
 * a reason, and goes when the last piece left. When nobody said which garment left, every return it may be of is named. The stock of a site is every customer's: only for a reader who sees the whole of it. The returns
 * are named only as far as the reader sees returns.
 */
export const garmentsOnHold: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const sites = scopeWhere(viewer.actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LocationWhereInput
    // A shelf inside a hold place is one too.
    const places = (await placesWithArea(db, sites)).filter((place) => place.area.hold &&
      reachesWholeWarehouse(viewer.actor, INVENTORY_STOCK_VIEW, { companyId: place.companyId, siteId: place.siteId }),
    )
    if (places.length === 0) return { kind: 'GARMENT_ON_HOLD', candidates: [], complete: true }
    const placeOf = new Map(places.map((place) => [place.id, place]))
    const ids = [...placeOf.keys()]
    const by = ['siteId', 'itemId', 'itemColourId', 'lotId', 'hideId'] as const
    const garment = { item: { is: { kind: 'FINISHED' } } } as const satisfies Prisma.StockMoveWhereInput
    const into = await db.stockMove.groupBy({ by: ['toLocationId', ...by], where: { ...garment, toLocationId: { in: ids } }, _sum: { baseQuantity: true } })
    const outOf = await db.stockMove.groupBy({ by: ['fromLocationId', ...by], where: { ...garment, fromLocationId: { in: ids } }, _sum: { baseQuantity: true } })
    const lying = balancesFromSums(
      into.map(({ toLocationId, _sum, ...key }) => ({ ...key, locationId: toLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
      outOf.map(({ fromLocationId, _sum, ...key }) => ({ ...key, locationId: fromLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
    ).filter((balance) => balance.onHand.gt(0))
    const itemIds = [...new Set(lying.map((row) => row.itemId))]
    const names = new Map(itemIds.length > 0 ? (await db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true } })).map((item) => [item.id, item.name]) : [])
    const moves =
      itemIds.length > 0
        ? await db.stockMove.findMany({
            where: { itemId: { in: itemIds }, OR: [{ toLocationId: { in: ids } }, { fromLocationId: { in: ids } }] },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: MAX_MOVES,
            select: { id: true, createdAt: true, itemId: true, fromLocationId: true, toLocationId: true, baseQuantity: true, returnLineId: true, reversalOfId: true, idempotencyKey: true, ofMoveId: true },
          })
        : []
    // One that was moved on to another hold place is still of what brought it.
    const moveOf = new Map(moves.map((move) => [move.id, move]))
    const broughtOf = (move: (typeof moves)[number] | undefined): string | null => (move ? (move.returnLineId ?? heldShipmentOf(move.idempotencyKey)) : null)
    const came = new Map(
      lying.map((row) => [
        row,
        whoBrought(
          moves.flatMap((move) => {
            if (move.itemId !== row.itemId || (move.toLocationId !== row.locationId && move.fromLocationId !== row.locationId)) return []
            const quantity = new Dec(move.baseQuantity.toString())
            return [{ id: move.id, at: move.createdAt, change: move.toLocationId === row.locationId ? quantity : quantity.negated(), returnLineId: broughtOf(move) ?? (move.ofMoveId ? broughtOf(moveOf.get(move.ofMoveId)) : null), ofMoveId: move.ofMoveId, reversalOfId: move.reversalOfId }]
          }),
          row.onHand,
        ),
      ]),
    )
    const since = (row: (typeof lying)[number]): Date => came.get(row)!.since ?? new Date(0)
    const { rows, complete } = capped([...lying].sort((a, b) => since(a).getTime() - since(b).getTime() || a.itemId.localeCompare(b.itemId)), SOURCE_LIMIT)
    // What brought it: the line of a return, or a shipment whose parcel the carrier brought back opened. Each only as far as this reader sees it.
    const broughtBy = [...new Set(rows.flatMap((row) => came.get(row)!.returnLineIds))]
    const shipmentIds = broughtBy.flatMap((id) => (id.startsWith(SHIPMENT) ? [id.slice(SHIPMENT.length)] : []))
    const lineIds = broughtBy.filter((id) => !id.startsWith(SHIPMENT))
    const numbers = new Map([
      ...(lineIds.length > 0
        ? (await db.returnLine.findMany({ where: { id: { in: lineIds }, rma: { is: returnWall(viewer.actor) } }, select: { id: true, rma: { select: { number: true } } } })).map((line): [string, string] => [line.id, line.rma.number])
        : []),
      ...(shipmentIds.length > 0
        ? (await db.shipment.findMany({ where: { id: { in: shipmentIds }, AND: [scopeWhere(viewer.actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput] }, select: { id: true, number: true } })).map((shipment): [string, string] => [`${SHIPMENT}${shipment.id}`, shipment.number])
        : []),
    ])
    const candidates = rows.map((row): AttentionCandidate => {
      const place = placeOf.get(row.locationId)!
      const pieces = row.onHand.toNumber()
      // Every return it may be of. One that this reader does not see is not named, and then it is not sure.
      const { returnLineIds, sure, more } = came.get(row)!
      const returns = [...new Set(returnLineIds.flatMap((id) => numbers.get(id) ?? []))]
      return {
        kind: 'GARMENT_ON_HOLD',
        state: 'WAITS',
        severity: 'MEDIUM',
        record: { type: 'Item', id: row.itemId, label: names.get(row.itemId) ?? '—' },
        subKey: place.id,
        scope: { companyId: place.companyId, siteId: place.siteId, partyId: null },
        ...garmentOnHoldWords({ garment: names.get(row.itemId) ?? '—', count: pieces, place: place.code, returns: returns.length > 0 ? returns.join(', ') : null, sure: sure && returnLineIds.every((id) => numbers.has(id)), more }),
        due: null,
        since: since(row),
        act: [QUALITY_LOTS_RELEASE],
      }
    })
    return { kind: 'GARMENT_ON_HOLD', candidates, complete }
  })
