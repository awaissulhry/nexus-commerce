import type { Prisma } from '@nexus/factory-db'
import { labelNotLookedAt } from '@nexus/factory-domain/quality/final/tiles'
import { derivedId } from '../../inventory/unplanned/store'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { checklistAnswers } from '../../quality/final/inspections'
import { userNames } from '../../quality/plans/store'
import { workerNames } from '../scans/store'
import type { Reader } from './store'

/**
 * "The label is on and good", said once of every label (production/serials/owed): what its entries in the label log have in common, and the
 * garments of a SERIAL style, each looked at by its own number. Nothing is counted there: an entry names its serials.
 */

/** What takes an entry back, found by it. */
export const lookedBackId = (lookId: string): string => derivedId(`label-looked-back|${lookId}`)

/** One press: when, and by whom (the worker of a device, or the office user; null: the site records no person). */
export interface SaidLook {
  readonly at: Date
  readonly byId: string | null
  readonly onDevice: boolean
}

export interface SerialLook {
  readonly id: string
  readonly serial: string
  readonly workOrderSizeId: string
  /** The entry that says it, and its press; null: nobody looked at its label yet. */
  readonly said: (SaidLook & { readonly entryId: string }) | null
}

/** The released serials in the house whose check could look at no label, and whose label is there now (`lost`: the printer did not print it). */
export async function serialLooks(db: Reader, cellIds: readonly string[], since: ReadonlyMap<string, Date>, lost: ReadonlySet<string>, where: Prisma.GarmentSerialWhereInput = {}): Promise<SerialLook[]> {
  if (cellIds.length === 0) return []
  const serials = await db.garmentSerial.findMany({ where: { AND: [{ workOrderSizeId: { in: [...cellIds] }, status: 'RELEASED', releaseId: { not: null } }, where] }, select: { id: true, serial: true, workOrderSizeId: true, releaseId: true }, orderBy: [{ serial: 'asc' }] })
  const releases = await db.qualityRelease.findMany({ where: { id: { in: [...new Set(serials.flatMap((row) => row.releaseId ?? []))] } }, select: { id: true, workOrderSizeId: true, releasedAt: true, inspection: { select: { checklist: true } } } })
  const bare = new Map(releases.filter((row) => row.releasedAt >= (since.get(row.workOrderSizeId) ?? row.releasedAt) && labelNotLookedAt(checklistAnswers(row.inspection.checklist))).map((row) => [row.id, row.releasedAt]))
  const entries = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, tracking: 'SERIAL', kind: 'LOOKED' }, select: { id: true, serialIds: true, createdAt: true, createdById: true, deviceId: true }, orderBy: [{ createdAt: 'asc' }] })
  const byId = new Map(entries.map((row) => [row.id, row]))
  const backs = new Set(entries.map((row) => lookedBackId(row.id)))
  const said = new Map<string, NonNullable<SerialLook['said']>>()
  for (const entry of entries.filter((row) => !backs.has(row.id))) {
    const back = new Set(byId.get(lookedBackId(entry.id))?.serialIds ?? [])
    for (const id of entry.serialIds) if (!back.has(id)) said.set(id, { entryId: entry.id, at: entry.createdAt, byId: entry.createdById, onDevice: entry.deviceId !== null })
  }
  return serials.flatMap((row) => {
    const from = bare.get(row.releaseId!)
    if (!from || lost.has(row.id)) return []
    const look = said.get(row.id) ?? null
    return [{ id: row.id, serial: row.serial, workOrderSizeId: row.workOrderSizeId, said: look && look.at >= from ? look : null }]
  })
}

/** Who said it, for the office: its own people by name, a worker only where the site may name workers. */
export async function lookedBy(db: Reader, looks: readonly (SaidLook & { readonly siteId: string })[]): Promise<(look: SaidLook & { readonly siteId: string }) => string | null> {
  const users = await userNames(db, looks.filter((look) => !look.onDevice).map((look) => look.byId))
  const gates = await workerGatesFor(db, looks.map((look) => look.siteId))
  const workers = await workerNames(db, looks.flatMap((look) => (look.onDevice ? gates.at(look.siteId).lookup([look.byId]) : [])))
  return (look) => (look.onDevice ? gates.at(look.siteId).name(look.byId, workers) : ((look.byId && users.get(look.byId)) ?? null))
}
