import { DomainError, inWords } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { Prisma } from '@nexus/factory-db'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { returnWall } from '../../sales/returns/bar'
import { waitingAt } from '../../shipping/shipments/held-back'
import { assertWholeWarehouse, placeOf, siteFor, officeContextOf } from '../ledger/access'

/**
 * WHICH GARMENT leaves a hold place (or the shelf of the second quality). The ledger counts pieces, and a garment that came back waits by its number,
 * or by when and with what it came. Quality looks at one of them and says that it is good, or scraps it: with several of one size there, the window
 * asks which one it is. One that waits alone, all of them at once, or garments that nothing hangs on: nobody is asked.
 */
export interface Which {
  /** The move that brought it. */
  readonly moveId: string
  readonly quantity: number
}

/** GET /inventory/now/which: what waits at this place, for the window. A return and a shipment are named only to who sees them. */
export async function whichWaits(caller: CommandCaller, query: { readonly siteId: string; readonly itemId: string; readonly locationId: string }) {
  const context = officeContextOf(caller)
  const site = await siteFor(caller, query.siteId, INVENTORY_STOCK_VIEW, 'querystring/siteId')
  assertWholeWarehouse(context, INVENTORY_STOCK_VIEW, placeOf(site))
  return caller.withClient(async (client) => {
    // Only finished garments are followed one by one.
    if ((await client.item.findUnique({ where: { id: query.itemId }, select: { kind: true } }))?.kind !== 'FINISHED') return { asks: false, pieces: 0, garments: [] }
    const waits = await waitingAt(client, { siteId: site.id, itemId: query.itemId, locationId: query.locationId })
    const actor = actorOf(context)
    const lineIds = waits.garments.flatMap((garment) => garment.returnLineId ?? [])
    const shipmentIds = waits.garments.flatMap((garment) => garment.shipmentId ?? [])
    const returns = new Map(lineIds.length > 0 ? (await client.returnLine.findMany({ where: { id: { in: lineIds }, rma: { is: returnWall(actor) } }, select: { id: true, rma: { select: { number: true } } } })).map((line) => [line.id, line.rma.number]) : [])
    const shipments = new Map(shipmentIds.length > 0 ? (await client.shipment.findMany({ where: { id: { in: shipmentIds }, AND: [scopeWhere(actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput] }, select: { id: true, number: true } })).map((shipment) => [shipment.id, shipment.number]) : [])
    return {
      asks: waits.asks,
      pieces: waits.pieces,
      garments: waits.garments.map((garment) => ({
        moveId: garment.moveId,
        atMost: garment.atMost,
        number: garment.number,
        since: toUtcIso(garment.since),
        came: garment.returnLineId ? ('RETURN' as const) : garment.shipmentId ? ('PARCEL' as const) : ('HAND' as const),
        paper: (garment.returnLineId ? returns.get(garment.returnLineId) : garment.shipmentId ? shipments.get(garment.shipmentId) : null) ?? null,
      })),
    }
  })
}

export interface WhichPart {
  readonly quantity: number
  readonly ofMoveId: string | null
  readonly garmentSerial: string | null
}

export const WHICH_ONE_WORDS = 'Several garments of this size wait there: say which one it is.'
const WHICH_ONE_WORDS_IT = 'Lì aspettano più capi di questa taglia: di’ quale è.'
const refused = (words: string, it: string, path: string): DomainError => new DomainError('conflict', words, [{ path: 'refusal/WHICH_ONE', ...inWords(words, it) }, { path, ...inWords(words, it) }], { en: words, it })

/**
 * Two people who name the same garment at the same moment: the second one reads what the first one did. Taken once in a command, before `whichParts`,
 * for all of its garments in one order: then two commands never wait for each other.
 */
export async function lockWhich(tx: CommandTx, siteId: string, itemIds: readonly string[]): Promise<void> {
  for (const itemId of [...new Set(itemIds)].sort())
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.which-garment', current_setting('factory.tenant_id', true), ${siteId}::uuid, ${itemId}::uuid), 0))`
}

/**
 * Inside a move away from this place (after `lockWhich`): its pieces, garment by garment as far as it is known or said. `asks`: a person of the office is asked; a door
 * that cannot ask leaves it open, and then all that could be meant wait on.
 */
export async function whichParts(tx: CommandTx, at: { readonly siteId: string; readonly itemId: string; readonly locationId: string }, pieces: number, which: readonly Which[] | null | undefined, options: { readonly asks: boolean; readonly path: string }): Promise<WhichPart[]> {
  const waits = await waitingAt(tx, at)
  const part = (garment: (typeof waits.garments)[number], quantity: number): WhichPart => ({ quantity, ofMoveId: garment.moveId, garmentSerial: quantity === 1 ? garment.number : null })
  if (!which || which.length === 0) {
    const [only] = waits.garments
    if (only && waits.garments.length === 1) return [part(only, pieces)]
    if (waits.asks && pieces < waits.pieces && options.asks) throw refused(WHICH_ONE_WORDS, WHICH_ONE_WORDS_IT, options.path)
    // All of them leave, and nobody is in doubt: each one by itself.
    if (waits.garments.length > 1 && pieces === waits.pieces && waits.garments.reduce((sum, garment) => sum + garment.atMost, 0) === pieces) return waits.garments.map((garment) => part(garment, garment.atMost))
    return [{ quantity: pieces, ofMoveId: null, garmentSerial: null }]
  }
  const garments = new Map(waits.garments.map((garment) => [garment.moveId, garment]))
  const said = which.reduce((sum, entry) => sum + entry.quantity, 0)
  if (new Set(which.map((entry) => entry.moveId)).size !== which.length || which.some((entry) => entry.quantity > (garments.get(entry.moveId)?.atMost ?? 0)) || said > waits.pieces) throw refused('One of them does not lie there any more. Look at the list again.', 'Uno di questi non si trova più lì. Guarda di nuovo l’elenco.', options.path)
  if (said !== pieces) throw refused(`You chose ${said}, and ${pieces} go. Choose as many as go.`, `Ne hai scelti ${said}, e ne vanno ${pieces}. Scegline tanti quanti ne vanno.`, options.path)
  return which.map((entry) => part(garments.get(entry.moveId)!, entry.quantity))
}
