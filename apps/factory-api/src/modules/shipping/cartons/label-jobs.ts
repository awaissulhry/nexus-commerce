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

type PrintedJob = { readonly recordId: string; readonly status: string; readonly createdAt: Date; readonly lastError: string | null }

/**
 * The last label of a box is not on paper, as far as the app knows: its print failed or waits too long (neverCame); the printer has it for longer
 * than a minute and never said that it is printed; or it was sent again after one that never came: a second print at a dead printer answers nothing.
 * Whoever has the label on the box says so with one press.
 */
export function notOnPaper(jobs: readonly PrintedJob[], box: { readonly id: string; readonly marksPrintedAt: Date | null }, now: Date): boolean {
  if (neverCame(jobs, box, now)) return true
  const own = jobs.filter((job) => job.recordId === box.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  // Made as a PDF since, or no print at all: nobody can say this of it.
  if (box.marksPrintedAt === null || own.length === 0 || own[0]!.createdAt < box.marksPrintedAt || own[0]!.status === 'PRINTED') return false
  // Pressed again and again at a dead printer, each print takes the one before back: the wait is counted from the first of that row.
  let since = own[0]!.createdAt
  let row = true
  for (const job of own.slice(1)) {
    if (job.status === 'PRINTED') break
    if (job.status === 'FAILED' && job.lastError !== TAKEN_BACK) return true
    row = row && job.status === 'FAILED'
    if (row) since = job.createdAt
  }
  return now.getTime() - since.getTime() > COMES_WITHIN_MS
}

/** Each printed box's own prints. */
const printsOf = async (db: CommandTx, shipmentNumber: string, boxIds: readonly string[]): Promise<PrintedJob[]> =>
  boxIds.length === 0 ? [] : ownLabelJobs(await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: [...boxIds] }, labelKind: 'CARTON' }, select: { recordId: true, scanId: true, labelKind: true, status: true, createdAt: true, lastError: true } }), shipmentNumber)

/** The closed boxes of a shipment whose good label never came out of the printer: nobody can have put it on. */
export async function boxesWithoutPaper<Box extends { readonly id: string; readonly marksPrintedAt: Date | null }>(db: CommandTx, shipmentNumber: string, boxes: readonly Box[], now: Date): Promise<Box[]> {
  const printed = boxes.filter((box) => box.marksPrintedAt !== null)
  const jobs = await printsOf(db, shipmentNumber, printed.map((box) => box.id))
  return printed.filter((box) => notOnPaper(jobs, box, now))
}

/** What the printer said of the last label of each box: it waits, it is printed, or it failed. A box with no print is left out. */
export async function atPrinter(db: CommandTx, shipmentNumber: string, boxIds: readonly string[]): Promise<Map<string, 'WAITS' | 'PRINTED' | 'FAILED'>> {
  const jobs = (await printsOf(db, shipmentNumber, boxIds)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  return new Map(jobs.map((job) => [job.recordId, job.status === 'PRINTED' || job.status === 'FAILED' ? job.status : 'WAITS'] as const))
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
