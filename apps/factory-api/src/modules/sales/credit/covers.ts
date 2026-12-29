import type { Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { coversFrom, NOTHING_COVERED, minus, people, piecesOf, plus, saidYes, yesEnds, type Covers, type Pieces } from '@nexus/factory-domain/shipping/holds/covers'
import { HOLDABLE_STATUSES } from '@nexus/factory-domain/shipping/holds/holds'
import type { CommandTools } from '../../../core/command'
import { waitingOf } from '../../shipping/packages/waiting'
import type { Reader } from './reading'

/**
 * What the yes to a shipment held for credit covers, and who put pieces on it that no yes covers (the rule: factory-domain shipping/holds/covers). It
 * stands on the shipment itself (`creditCovers`), written by the command that changes it, under the shipment's lock: there is one state, never a
 * newest one to look for. The audit row beside it is its history, and decides nothing.
 * A shipment without it (nothing was changed on it since it was made): its yes covers what is on it, and its people are who planned it and who put
 * its lines there.
 */
export const COVERS_ACTION = 'shipping.creditCovers'

export async function piecesOn(db: Reader, shipmentId: string): Promise<Pieces> {
  return piecesOf(await db.shipmentLine.findMany({ where: { shipmentId }, select: { salesOrderLineId: true, size: true, quantity: true } }))
}

/** `off`, `on`: what the running command took off and put on just now, for a shipment without a state of its own yet. */
export async function readCovers(db: Reader, shipmentId: string, just: { readonly off?: Pieces; readonly on?: Pieces } = {}): Promise<Covers> {
  const shipment = await db.shipment.findUnique({ where: { id: shipmentId }, select: { creditCovers: true, partyId: true, createdById: true, createdAt: true } })
  if (!shipment) return NOTHING_COVERED
  const written = coversFrom(shipment.creditCovers)
  if (written) return written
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

/** Inside the command that changed it, the shipment's row locked. */
export async function writeCovers(tools: CommandTools, shipment: { readonly id: string; readonly companyId: string; readonly siteId: string }, covers: Covers): Promise<void> {
  const creditCovers = JSON.parse(JSON.stringify(covers)) as Prisma.InputJsonObject
  await tools.tx.shipment.update({ where: { id: shipment.id }, data: { creditCovers }, select: { id: true } })
  tools.audit({ action: COVERS_ACTION, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: creditCovers })
}

interface Place {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly packageId: string | null
  /** Its goods are here still: of what left, or was cancelled, nothing is kept any more. */
  readonly here: boolean
}

/** Locked first: the yes may come from Home › Approvals, where nothing else holds the shipment. */
export async function lockedPlaceOf(tools: CommandTools, shipmentId: string): Promise<Place> {
  await tools.tx.$queryRaw`SELECT 1 FROM "Shipment" WHERE id = ${shipmentId}::uuid FOR UPDATE`
  const { status, ...place } = await tools.tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { id: true, companyId: true, siteId: true, packageId: true, status: true } })
  return { ...place, here: (HOLDABLE_STATUSES as readonly string[]).includes(status) }
}

/** The yes to what is on the shipment now. */
export async function yesCoversInCommand(tools: CommandTools, shipmentId: string, yes: { readonly by: string | null; readonly checkId: string }): Promise<void> {
  const place = await lockedPlaceOf(tools, shipmentId)
  if (!place.here) return
  const waits = place.packageId ? await waitingOf(tools.tx, place.packageId) : {}
  await writeCovers(tools, place, saidYes(await readCovers(tools.tx, shipmentId), await piecesOn(tools.tx, shipmentId), yes, waits))
}

/** The yes is past: taken back, or the credit let the goods go by itself. */
export async function yesEndsInCommand(tools: CommandTools, shipmentId: string): Promise<void> {
  const place = await lockedPlaceOf(tools, shipmentId)
  if (!place.here) return
  const covers = await readCovers(tools.tx, shipmentId)
  if (covers.yes) await writeCovers(tools, place, yesEnds(covers, toUtcIso(tools.now)))
  else await noIsPastInCommand(tools, shipmentId)
}

/** The credit let the goods go by itself: a no that came along with them is past. */
export async function noIsPastInCommand(tools: CommandTools, shipmentId: string): Promise<void> {
  const place = await lockedPlaceOf(tools, shipmentId)
  const covers = await readCovers(tools.tx, shipmentId)
  if (place.here && covers.no) await writeCovers(tools, place, { ...covers, no: null })
}

/**
 * Who asked about it since its yes (or since ever), the newest last: they stand on the asking side as whoever put the goods there does, also after a
 * no. The app's own question in somebody's name (written by nobody) makes nobody an asker, and who took their question back counts as never asked.
 * `no`: the newest question about it, when it was answered with no.
 */
export async function askedAbout(db: Reader, shipmentId: string, covers: Covers): Promise<{ readonly people: readonly string[]; readonly newest: { readonly requestedById: string | null; readonly requestedAt: Date } | null; readonly no: string | null }> {
  const yes = covers.yes?.checkId ? await db.creditCheck.findUnique({ where: { id: covers.yes.checkId }, select: { checkedAt: true } }) : null
  const checks = await db.creditCheck.findMany({ where: { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipmentId, result: 'HOLD', ...(yes ? { checkedAt: { gt: yes.checkedAt } } : {}) }, select: { id: true } })
  if (checks.length === 0) return { people: [], newest: null, no: null }
  const tasks = await db.approvalTask.findMany({
    where: { kind: 'CREDIT_OVERRIDE', recordType: 'CreditCheck', recordId: { in: checks.map((check) => check.id) }, status: { not: 'WITHDRAWN' } },
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, status: true, requestedById: true, createdById: true, requestedAt: true },
  })
  const newest = tasks.at(-1) ?? null
  return { people: people(tasks.filter((task) => task.createdById !== null).flatMap((task) => [task.createdById, task.requestedById])), newest, no: newest?.status === 'REJECTED' ? newest.id : null }
}

/** The state that goes along with pieces to another shipment: with who asked about them, and with the no that stands on them. */
export async function coversWithAskers(db: Reader, shipmentId: string, just: { readonly off?: Pieces; readonly on?: Pieces } = {}): Promise<Covers> {
  const covers = await readCovers(db, shipmentId, just)
  const asked = await askedAbout(db, shipmentId, covers)
  return { ...covers, since: people(asked.people, covers.since), no: asked.newest ? asked.no : covers.no }
}

/** Of these people the ones who are known to be no office people: floor workers, and people of a customer. */
export async function outsideOffice(db: Reader, ids: readonly (string | null)[]): Promise<ReadonlySet<string>> {
  const wanted = people(ids)
  if (wanted.length === 0) return new Set()
  const users = await db.user.findMany({ where: { id: { in: wanted }, audience: { not: 'OFFICE' } }, select: { id: true } })
  const workers = await db.worker.findMany({ where: { id: { in: wanted } }, select: { id: true } })
  return new Set([...users, ...workers].map((row) => row.id))
}
