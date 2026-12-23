import type { Prisma } from '@nexus/factory-db'
import { hadLabels, toLookOn, unlookedHere, type LookFacts, type OnBasket } from '@nexus/factory-domain/production/serials/looks'
import { leavesNothingToLookAt, type LabelTally, type Standing } from '@nexus/factory-domain/production/serials/owed'
import { normalCode, scansOf, signedBeforeLabels } from '@nexus/factory-domain/quality/final/plan'
import { labelNotLookedAt } from '@nexus/factory-domain/quality/final/tiles'
import { derivedId } from '../../inventory/unplanned/store'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { checklistAnswers } from '../../quality/final/inspections'
import { userNames } from '../../quality/plans/store'
import { workerNames } from '../scans/store'
import { emptiedOf, type Left, type OnShipment } from './parts'
import type { Reader } from './store'

/**
 * "The label is on and good", said once of every label (production/serials/owed): what its entries in the label log have in common; the garments
 * of a BATCH style, counted (factory-domain production/serials/looks); and those of a SERIAL style, each looked at by its own number: nothing is
 * counted there, an entry names its serials.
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

// ---- a BATCH style, counted ----

/** An entry of the log that stands, whole or as a part of one press. */
export interface LookedRow extends SaidLook {
  readonly id: string
  readonly quantity: number
  readonly basketId: string | null
  readonly shipmentId: string | null
}
export interface CellLooks {
  readonly facts: LookFacts
  readonly rows: readonly LookedRow[]
}
/** A note "from elsewhere" that stands. */
interface Note {
  readonly at: string
  readonly quantity: number
  readonly reason: string
  readonly bundleId: string | null
  readonly shipmentId: string | null
}

/** The signed check says itself that it saw no label: every point of the label was "not there", or its labels came after it. */
const sawNoLabel = (checklist: unknown): boolean => signedBeforeLabels(checklist) || labelNotLookedAt(checklistAnswers(checklist))

/**
 * Of BATCH cells: what was looked at. The check of a release did it only when the garments had their labels as it was signed, whatever it says of
 * them: a label that was printed later is another matter. An inspection on a plan never did it: it reads the one number of the batch once, and no
 * label of the others. `left`: what left the house, read through the tenant's view.
 */
export async function batchLooks(db: Reader, cellIds: readonly string[], given: { readonly left: Left; readonly since: ReadonlyMap<string, Date>; readonly tallies: ReadonlyMap<string, LabelTally>; readonly notes: ReadonlyMap<string, readonly Note[]> }): Promise<Map<string, CellLooks>> {
  const ids = [...cellIds]
  if (ids.length === 0) return new Map()
  const releases = await db.qualityRelease.findMany({
    where: { workOrderSizeId: { in: ids } },
    select: { workOrderSizeId: true, bundleId: true, quantity: true, releasedAt: true, reversals: { select: { quantity: true, reversedAt: true } }, inspection: { select: { checklist: true, decidedAt: true, planVersionId: true } } },
    orderBy: [{ releasedAt: 'asc' }, { id: 'asc' }],
  })
  const said = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: ids }, tracking: 'BATCH', kind: 'LOOKED' }, select: { id: true, workOrderSizeId: true, quantity: true, bundleId: true, shipmentId: true, createdAt: true, createdById: true, deviceId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const emptied = await emptiedOf(db, said.map((row) => row.shipmentId))
  const entries = said.filter((row) => row.shipmentId === null || !emptied.has(row.shipmentId))
  const there = new Set(entries.map((row) => row.id))
  const backs = new Set(entries.map((row) => lookedBackId(row.id)))
  return new Map(
    ids.map((id) => {
      const own = releases.filter((row) => row.workOrderSizeId === id)
      const events = own.flatMap((row) => [{ at: row.releasedAt.getTime(), quantity: row.quantity, basketId: row.bundleId }, ...row.reversals.map((entry) => ({ at: entry.reversedAt.getTime(), quantity: -entry.quantity, basketId: row.bundleId }))])
      const notes = (given.notes.get(id) ?? []).map((note) => ({ at: Date.parse(note.at), quantity: note.quantity, basketId: note.bundleId, shipmentId: note.shipmentId, reason: note.reason }))
      const tally = given.tallies.get(id)!
      const since = given.since.get(id)
      const released = own.flatMap((row) => {
        const at = row.releasedAt.getTime()
        // From before labels were counted here: nobody is asked about them.
        const looked =
          (since !== undefined && row.releasedAt < since) ||
          (row.inspection.planVersionId === null && !sawNoLabel(row.inspection.checklist) && hadLabels(tally, notes, events, { signedAt: (row.inspection.decidedAt ?? row.releasedAt).getTime(), releasedAt: at, basketId: row.bundleId, garments: row.quantity }))
        return [{ at, quantity: row.quantity, basketId: row.bundleId, looked }, ...row.reversals.map((entry) => ({ at: entry.reversedAt.getTime(), quantity: -entry.quantity, basketId: row.bundleId, looked }))]
      })
      const rows = entries
        .filter((row) => row.workOrderSizeId === id && !backs.has(row.id) && !there.has(lookedBackId(row.id)))
        .map((row): LookedRow => ({ id: row.id, quantity: row.quantity, basketId: row.bundleId, shipmentId: row.shipmentId, at: row.createdAt, byId: row.createdById, onDevice: row.deviceId !== null }))
      const facts: LookFacts = {
        released,
        entries: rows.map(({ at, quantity, basketId, shipmentId }) => ({ at: at.getTime(), quantity, basketId, shipmentId })),
        settled: notes.filter((note) => leavesNothingToLookAt(note.reason)),
        again: tally.renewed ?? [],
        leavings: given.left.get(id) ?? [],
      }
      return [id, { facts, rows }]
    }),
  )
}

/** Whose garments are asked about: of a size of the order, of one basket, or of one shipment. */
export interface LookSubject {
  readonly basketId?: string | undefined
  readonly shipment?: OnShipment | null | undefined
}
/**
 * How many labels somebody can look at now, and on which baskets a press is: what nobody looked at, less what has no label yet (`owed`, of the
 * same garments; `lacks`: of a basket). Garments that left can be looked at only while they lie in a warehouse of ours.
 */
export function toLookAt(cellId: string, { facts }: CellLooks, on: LookSubject, label: Pick<Standing, 'lacks' | 'bareOn' | 'keptFor'> & { readonly owed: number }): { readonly count: number; readonly baskets: readonly OnBasket[] } {
  if (on.shipment) {
    if (on.shipment.gone && !on.shipment.inWarehouse) return { count: 0, baskets: [] }
    const { shipment } = on
    return toLookOn(facts, { id: shipment.id, gone: shipment.gone, ...shipment.own(cellId) }, shipment.leaves.get(cellId) ?? [], label)
  }
  const house = unlookedHere(facts)
  if (on.basketId !== undefined) return { count: Math.max(0, house.lacks(on.basketId) - label.owed), baskets: [{ basketId: on.basketId, most: Number.MAX_SAFE_INTEGER }] }
  const baskets = [...new Set(facts.released.flatMap((event) => event.basketId ?? []))]
  return { count: Math.max(0, house.here - label.owed), baskets: baskets.map((basketId) => ({ basketId, most: house.lacks(basketId) - label.lacks(basketId) })) }
}
/** What was said of these garments, one press after the other. */
export const saidOf = ({ rows }: CellLooks, on: LookSubject & { readonly cellId: string }): readonly LookedRow[] => {
  const { shipment } = on
  if (shipment) return rows.filter((row) => row.shipmentId === shipment.id || (row.shipmentId === null && row.basketId !== null && shipment.own(on.cellId).boxes.has(row.basketId)))
  return on.basketId === undefined ? rows : rows.filter((row) => row.basketId === on.basketId)
}

// ---- a SERIAL style, by its numbers ----

/** The released serials in the house whose label nobody looked at: it came when the check was signed or after it, or was printed again since (`lost`: the printer did not print it). */
export async function serialLooks(db: Reader, cellIds: readonly string[], since: ReadonlyMap<string, Date>, lost: ReadonlySet<string>, where: Prisma.GarmentSerialWhereInput = {}): Promise<SerialLook[]> {
  if (cellIds.length === 0) return []
  const serials = await db.garmentSerial.findMany({ where: { AND: [{ workOrderSizeId: { in: [...cellIds] }, status: 'RELEASED', releaseId: { not: null } }, where] }, select: { id: true, serial: true, workOrderSizeId: true, releaseId: true, createdAt: true }, orderBy: [{ serial: 'asc' }] })
  const releases = await db.qualityRelease.findMany({ where: { id: { in: [...new Set(serials.flatMap((row) => row.releaseId ?? []))] } }, select: { id: true, workOrderSizeId: true, releasedAt: true, inspection: { select: { checklist: true, decidedAt: true, planVersionId: true } } } })
  const releaseOf = new Map(releases.filter((row) => row.releasedAt >= (since.get(row.workOrderSizeId) ?? row.releasedAt)).map((row) => [row.id, row]))
  const log = await db.garmentLabelPrint.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, tracking: 'SERIAL', kind: { in: ['LOOKED', 'REPRINT'] } }, select: { id: true, kind: true, serialIds: true, createdAt: true, createdById: true, deviceId: true }, orderBy: [{ createdAt: 'asc' }] })
  const entries = log.filter((row) => row.kind === 'LOOKED')
  /** Printed again: another piece of paper than the one that was looked at. */
  const renewed = new Map(log.filter((row) => row.kind === 'REPRINT').flatMap((row) => row.serialIds.map((id) => [id, row.createdAt] as const)))
  const byId = new Map(entries.map((row) => [row.id, row]))
  const backs = new Set(entries.map((row) => lookedBackId(row.id)))
  const said = new Map<string, NonNullable<SerialLook['said']>>()
  for (const entry of entries.filter((row) => !backs.has(row.id))) {
    const back = new Set(byId.get(lookedBackId(entry.id))?.serialIds ?? [])
    for (const id of entry.serialIds) if (!back.has(id)) said.set(id, { entryId: entry.id, at: entry.createdAt, byId: entry.createdById, onDevice: entry.deviceId !== null })
  }
  return serials.flatMap((row) => {
    const release = releaseOf.get(row.releaseId!)
    if (!release || lost.has(row.id)) return []
    const newer = (than: Date) => (renewed.get(row.id) ?? than) > than
    // Its label came with its number: the check looked at it only when that was before it was signed.
    const signedAt = release.inspection.decidedAt ?? release.releasedAt
    // On a plan it read the number of every garment it was for: of this one only when it is among them.
    const { checklist, planVersionId } = release.inspection
    const read = planVersionId === null || scansOf(checklist).some((scan) => scan.code !== null && normalCode(scan.code) === normalCode(row.serial))
    if (read && !sawNoLabel(checklist) && row.createdAt < signedAt && !newer(signedAt)) return []
    const look = said.get(row.id) ?? null
    return [{ id: row.id, serial: row.serial, workOrderSizeId: row.workOrderSizeId, said: look && look.at >= release.releasedAt && !newer(look.at) ? look : null }]
  })
}

/** Who said it, for the office: its own people by name, a worker only where the site may name workers. */
export async function lookedBy(db: Reader, looks: readonly (SaidLook & { readonly siteId: string })[]): Promise<(look: SaidLook & { readonly siteId: string }) => string | null> {
  const users = await userNames(db, looks.filter((look) => !look.onDevice).map((look) => look.byId))
  const gates = await workerGatesFor(db, looks.map((look) => look.siteId))
  const workers = await workerNames(db, looks.flatMap((look) => (look.onDevice ? gates.at(look.siteId).lookup([look.byId]) : [])))
  return (look) => (look.onDevice ? gates.at(look.siteId).name(look.byId, workers) : ((look.byId && users.get(look.byId)) ?? null))
}
