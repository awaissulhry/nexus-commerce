import { labelJobKind } from '@nexus/factory-domain/shipping/reprint/rules'
import type { CommandTx } from '../../../core/command'
import { TAKEN_BACK } from '../../../platform/print/rules'
import { takeBackJobs } from '../../../platform/print/take-back'
import { tenantOf, type PackCallers } from '../cells'

/**
 * The print jobs of a box's OWN label. The courier's label is a job of the same box and the same kind (../labels/labels.ts): the code printed
 * on it says which one it is.
 */
export const ownLabelJobs = <Job extends { readonly scanId: string | null; readonly labelKind: string | null }>(jobs: readonly Job[], shipmentNumber: string): Job[] => jobs.filter((job) => labelJobKind(job, shipmentNumber) === 'MARKS')

/** At the printer with no answer: sent, or taken back a moment after the relay had it. It may come out, or it has. */
export const mayComeOut = (job: { readonly status: string; readonly lastError: string | null; readonly sentAt: Date | null }): boolean => job.status === 'SENT' || (job.status === 'FAILED' && job.lastError === TAKEN_BACK && job.sentAt !== null)

/** A label comes out in seconds. After this it is said to wait. */
const COMES_WITHIN_MS = 60_000

/**
 * The good label of a closed box never came: its newest print failed, or still waits after a minute (the printer is off, nobody serves it). A label
 * made as a PDF has no print job, and nobody can say this of it.
 */
export function neverCame(jobs: readonly { readonly recordId: string; readonly status: string; readonly createdAt: Date }[], parcel: { readonly id: string; readonly marksPrintedAt: Date | null }, now: Date): boolean {
  if (parcel.marksPrintedAt === null) return false
  const [newest] = jobs.filter((job) => job.recordId === parcel.id && job.createdAt >= parcel.marksPrintedAt!).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  return newest !== undefined && (newest.status === 'FAILED' || (newest.status === 'QUEUED' && now.getTime() - newest.createdAt.getTime() > COMES_WITHIN_MS))
}

/** The closed boxes of a shipment whose good label never came out of the printer: nobody can have put it on. */
export async function boxesWithoutPaper<Box extends { readonly id: string; readonly marksPrintedAt: Date | null }>(db: CommandTx, shipmentNumber: string, boxes: readonly Box[], now: Date): Promise<Box[]> {
  const printed = boxes.filter((box) => box.marksPrintedAt !== null)
  const jobs = printed.length === 0 ? [] : await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: printed.map((box) => box.id) }, labelKind: 'CARTON' }, select: { recordId: true, scanId: true, labelKind: true, status: true, createdAt: true } })
  const own = ownLabelJobs(jobs, shipmentNumber)
  return printed.filter((box) => neverCame(own, box, now))
}

/**
 * The labels of these boxes that still wait at the printer are taken back: the box was opened again, or its label is printed anew or as a PDF.
 * Else two labels "Box 1" come out when the printer is switched on, the old one first. Only those OLDER than `before`, the moment of the command
 * that makes them old: two people who print the same box in one second leave one label, and a press sent again later takes nothing newer.
 * After that command, and again when it is sent again; as the tenant's system, whatever the caller (who may pack was asked).
 */
export async function takeBackLabels(callers: PackCallers, shipment: { readonly number: string }, parcelIds: readonly string[], before: string | undefined): Promise<readonly string[]> {
  // A command kept from before it said its moment.
  if (parcelIds.length === 0 || before === undefined) return []
  const system = callers.system(tenantOf(callers.caller.factoryContext!))
  const jobs = await system.withClient((client) => client.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: [...parcelIds] }, labelKind: 'CARTON', status: 'QUEUED', createdAt: { lt: new Date(before) } }, select: { id: true, scanId: true, labelKind: true } }))
  return takeBackJobs(system, ownLabelJobs(jobs, shipment.number).map((job) => job.id))
}
