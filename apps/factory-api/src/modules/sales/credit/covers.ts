import type { Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { coversFrom, NOTHING_COVERED, minus, people, piecesOf, plus, saidYes, yesEnds, type Covers, type Pieces } from '@nexus/factory-domain/shipping/holds/covers'
import type { CommandTools } from '../../../core/command'
import type { Reader } from './reading'

/**
 * What the yes to a shipment held for credit covers, and who put pieces on it that no yes covers (the rule: factory-domain shipping/holds/covers). It
 * is written down with every change as one audit row of the shipment, by the command that makes the change, and the newest one says how it stands.
 * A shipment without such a row (nothing was changed on it since it was made): its yes covers what is on it, and its people are who planned it and
 * who put its lines there.
 */
export const COVERS_ACTION = 'shipping.creditCovers'

/** What a command that is still running wrote: its audit rows come at its end. */
const running = new WeakMap<object, Map<string, Covers>>()

export async function piecesOn(db: Reader, shipmentId: string): Promise<Pieces> {
  return piecesOf(await db.shipmentLine.findMany({ where: { shipmentId }, select: { salesOrderLineId: true, size: true, quantity: true } }))
}

/** `off`, `on`: what the running command took off and put on just now, for a shipment without a row of its own yet. */
export async function readCovers(db: Reader, shipmentId: string, just: { readonly off?: Pieces; readonly on?: Pieces } = {}): Promise<Covers> {
  const now = running.get(db)?.get(shipmentId)
  if (now) return now
  const row = await db.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, action: COVERS_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  const written = coversFrom(row?.after)
  if (written) return written
  const shipment = await db.shipment.findUnique({ where: { id: shipmentId }, select: { partyId: true, createdById: true, createdAt: true } })
  if (!shipment) return NOTHING_COVERED
  const lines = await db.shipmentLine.findMany({ where: { shipmentId }, select: { createdById: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const start: Covers = {
    ...NOTHING_COVERED,
    since: people([shipment.createdById], lines.map((line) => line.createdById)),
    putAt: toUtcIso(lines.reduce((last, line) => (line.createdAt > last ? line.createdAt : last), shipment.createdAt)),
  }
  const last = await db.creditCheck.findFirst({ where: { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipmentId, partyId: shipment.partyId }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }], select: { id: true, overridesCheckId: true, overrideTaskId: true } })
  if (!last?.overridesCheckId) return start
  const task = last.overrideTaskId ? await db.approvalTask.findUnique({ where: { id: last.overrideTaskId }, select: { decidedById: true } }) : null
  return saidYes(start, minus(plus(await piecesOn(db, shipmentId), just.off ?? {}), just.on ?? {}), { by: task?.decidedById ?? null, checkId: last.id })
}

/** Inside the command that changed it. */
export function writeCovers(tools: CommandTools, shipment: { readonly id: string; readonly companyId: string; readonly siteId: string }, covers: Covers): void {
  const states = running.get(tools.tx) ?? new Map<string, Covers>()
  running.set(tools.tx, states.set(shipment.id, covers))
  tools.audit({ action: COVERS_ACTION, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: JSON.parse(JSON.stringify(covers)) as Prisma.InputJsonObject })
}

const placeOf = (tools: CommandTools, shipmentId: string) => tools.tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { id: true, companyId: true, siteId: true } })

/** The yes to what is on the shipment now. */
export async function yesCoversInCommand(tools: CommandTools, shipmentId: string, yes: { readonly by: string | null; readonly checkId: string }): Promise<void> {
  writeCovers(tools, await placeOf(tools, shipmentId), saidYes(await readCovers(tools.tx, shipmentId), await piecesOn(tools.tx, shipmentId), yes))
}

/** The yes is past: taken back, or the credit let the goods go by itself. */
export async function yesEndsInCommand(tools: CommandTools, shipmentId: string): Promise<void> {
  const covers = await readCovers(tools.tx, shipmentId)
  if (covers.yes) writeCovers(tools, await placeOf(tools, shipmentId), yesEnds(covers, toUtcIso(tools.now)))
}
