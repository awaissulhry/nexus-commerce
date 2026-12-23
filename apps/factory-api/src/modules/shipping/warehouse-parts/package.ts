import { pieceKey } from '@nexus/factory-domain/shipping-packages/rules'
import { piecesHeld, type PartLine, type PartRefusalCode } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import type { CommandTools } from '../../../core/command'
import { tenantOf } from '../cells'
import { piecesAskedOf, readPackage, refused, shipToOfPackage, tryLockCustomer, type AskedPiece, type PackageRow, type Reader } from '../packages/store'

/**
 * Some pieces of a box in our warehouse that a customer's package asks for (../packages): they leave as a sending of their own (./acts.ts),
 * with the package's address and courier, exactly the pieces it asks for. Who sends other pieces of the box never takes one of these.
 *
 * Lock: the command holds the shipment's row, and an act on the package takes the customer's lock before a shipment's row: so here the lock is
 * only tried, never waited for without an end (as ../packages/leaving.ts).
 */

/** The piece of each line of the shipment, as packages name it. */
export async function pieceOfLines(db: Reader, shipmentId: string): Promise<Map<string, string>> {
  const lines = await db.shipmentLine.findMany({ where: { shipmentId }, select: { id: true, salesOrderLineId: true, size: true } })
  return new Map(lines.map((line) => [line.id, pieceKey(line)]))
}

export const askedOfLines = (asked: readonly AskedPiece[]) => asked.map((ask) => ({ piece: pieceKey(ask), packageId: ask.packageId, quantity: ask.quantity }))

/** The customer's packages stand still until this command ends. */
export async function holdPackages(tools: CommandTools, partyId: string): Promise<void> {
  if (!(await tryLockCustomer(tools.tx, tenantOf(tools.context), partyId))) refused('ANSWERED_NOW')
}

/** Whether these pieces may go beside what packages ask for, and the package they go with (null: with none). */
export async function goesWith(
  tools: CommandTools,
  shipment: { readonly id: string; readonly partyId: string },
  going: { readonly lines: readonly PartLine[]; readonly pieces: readonly { readonly shipmentLineId: string; readonly quantity: number }[]; readonly packageId: string | null },
): Promise<{ readonly refusal: PartRefusalCode } | { readonly refusal: null; readonly pack: PackageRow | null; readonly to: Record<string, string> | null; readonly lineIds: readonly string[] }> {
  await holdPackages(tools, shipment.partyId)
  const asked = await piecesAskedOf(tools.tx, shipment.id)
  const names = await pieceOfLines(tools.tx, shipment.id)
  const refusal = piecesHeld(going.lines.map((line) => ({ ...line, piece: names.get(line.shipmentLineId) ?? '' })), going.pieces, askedOfLines(asked), going.packageId)
  if (refusal) return { refusal }
  if (going.packageId === null) return { refusal: null, pack: null, to: null, lineIds: [] }
  const pack = await readPackage(tools.tx, going.packageId)
  // Only once both sides said yes to it: until then its address and its courier may still change.
  if (!pack || pack.partyId !== shipment.partyId || pack.state !== 'CONFIRMED') return { refusal: 'PACKAGE_MOVED' }
  return { refusal: null, pack, to: shipToOfPackage(pack), lineIds: asked.filter((ask) => ask.packageId === pack.id).map((ask) => ask.lineId) }
}
