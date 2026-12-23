import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { garmentOnHoldWords } from '@nexus/factory-domain/insights/words'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { balancesFromSums } from '@nexus/factory-domain/inventory/ledger/moves'
import { QUALITY_LOTS_RELEASE } from '@nexus/factory-domain/quality/lab/permissions'
import { reachesWholeWarehouse } from '../../inventory/ledger/access'
import { returnWall } from '../../sales/returns/bar'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * Finished garments that lie on a hold place (a return put them in quarantine, or a hand did): one row for each garment and place, by the
 * ledger, for whoever says that stock is good (quality.lots.release at the site). It opens the stock, where Quality moves it to its shelf with
 * a reason, and goes when the last piece left. The stock of a site is every customer's: only for a reader who sees the whole of it. The returns
 * are named only as far as the reader sees returns.
 */
export const garmentsOnHold: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const sites = scopeWhere(viewer.actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LocationWhereInput
    const places = (await db.location.findMany({ where: { AND: [sites, { kind: 'QUARANTINE' }] }, select: { id: true, code: true, companyId: true, siteId: true } })).filter((place) =>
      reachesWholeWarehouse(viewer.actor, INVENTORY_STOCK_VIEW, { companyId: place.companyId, siteId: place.siteId }),
    )
    if (places.length === 0) return { kind: 'GARMENT_ON_HOLD', candidates: [], complete: true }
    const placeOf = new Map(places.map((place) => [place.id, place]))
    const ids = [...placeOf.keys()]
    const by = ['siteId', 'itemId', 'itemColourId', 'lotId', 'hideId'] as const
    const garment = { item: { is: { kind: 'FINISHED' } } } as const satisfies Prisma.StockMoveWhereInput
    const into = await db.stockMove.groupBy({ by: ['toLocationId', ...by], where: { ...garment, toLocationId: { in: ids } }, _sum: { baseQuantity: true }, _max: { createdAt: true } })
    const outOf = await db.stockMove.groupBy({ by: ['fromLocationId', ...by], where: { ...garment, fromLocationId: { in: ids } }, _sum: { baseQuantity: true } })
    const lying = balancesFromSums(
      into.map(({ toLocationId, _sum, _max: _, ...key }) => ({ ...key, locationId: toLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
      outOf.map(({ fromLocationId, _sum, ...key }) => ({ ...key, locationId: fromLocationId!, quantity: _sum.baseQuantity?.toString() ?? '0' })),
    ).filter((balance) => balance.onHand.gt(0))
    const since = (balance: { readonly locationId: string; readonly itemId: string }): Date =>
      into.flatMap((row) => (row.toLocationId === balance.locationId && row.itemId === balance.itemId && row._max.createdAt ? [row._max.createdAt] : [])).reduce((last, at) => (at > last ? at : last), new Date(0))
    const { rows, complete } = capped([...lying].sort((a, b) => since(a).getTime() - since(b).getTime() || a.itemId.localeCompare(b.itemId)), SOURCE_LIMIT)
    const itemIds = [...new Set(rows.map((row) => row.itemId))]
    const names = new Map(itemIds.length > 0 ? (await db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true } })).map((item) => [item.id, item.name]) : [])
    const brought =
      itemIds.length > 0
        ? await db.stockMove.findMany({
            where: { itemId: { in: itemIds }, toLocationId: { in: ids }, returnLineId: { not: null }, reversalOfId: null, reversals: { none: {} } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: SOURCE_LIMIT * 5,
            select: { itemId: true, toLocationId: true, returnLineId: true },
          })
        : []
    const lines = new Map(
      brought.length > 0
        ? (await db.returnLine.findMany({ where: { id: { in: brought.map((move) => move.returnLineId!) }, rma: { is: returnWall(viewer.actor) } }, select: { id: true, rma: { select: { number: true } } } })).map((line) => [line.id, line.rma.number])
        : [],
    )
    const candidates = rows.map((row): AttentionCandidate => {
      const place = placeOf.get(row.locationId)!
      const pieces = row.onHand.toNumber()
      // The last that came in, never more of them than pieces lie there.
      const returns = [...new Set(brought.filter((move) => move.itemId === row.itemId && move.toLocationId === row.locationId).flatMap((move) => lines.get(move.returnLineId!) ?? []))].slice(0, Math.min(3, pieces))
      return {
        kind: 'GARMENT_ON_HOLD',
        state: 'WAITS',
        severity: 'MEDIUM',
        record: { type: 'Item', id: row.itemId, label: names.get(row.itemId) ?? '—' },
        subKey: place.id,
        scope: { companyId: place.companyId, siteId: place.siteId, partyId: null },
        ...garmentOnHoldWords({ garment: names.get(row.itemId) ?? '—', count: pieces, place: place.code, returns: returns.length > 0 ? returns.join(', ') : null }),
        due: null,
        since: since(row),
        act: [QUALITY_LOTS_RELEASE],
      }
    })
    return { kind: 'GARMENT_ON_HOLD', candidates, complete }
  })
