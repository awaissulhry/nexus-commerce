import { LABEL_COMES_WITHIN_MS } from '@nexus/factory-domain/shipping/leaving/door'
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

type PrintedJob = { readonly recordId: string; readonly status: string; readonly createdAt: Date; readonly lastError: string | null; readonly printedAt?: Date | null }

/**
 * The last label of a box is not on paper, as far as the app knows. A print of it failed, or nobody called one printed in time: the printer is off,
 * or it took the job and says nothing. The time runs from the first print since the last one that came out, however many times it is pressed again;
 * and anew with every label of the shipment that comes out meanwhile: thirty boxes need their time (`jobs`: the prints of all its boxes).
 * A label taken as a PDF since is on paper; whoever has the label on the box says so with one press.
 */
export function notOnPaper(jobs: readonly PrintedJob[], box: { readonly id: string; readonly marksPrintedAt: Date | null }, now: Date): boolean {
  const own = jobs.filter((job) => job.recordId === box.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  // Made as a PDF since, or no print at all: nobody can say this of it.
  if (box.marksPrintedAt === null || own.length === 0 || own[0]!.createdAt < box.marksPrintedAt) return false
  const came = own.findIndex((job) => job.status === 'PRINTED')
  const row = came < 0 ? own : own.slice(0, came)
  if (row.length === 0) return false
  if (row[0]!.status === 'FAILED' || row.some((job) => job.status === 'FAILED' && job.lastError !== TAKEN_BACK)) return true
  const lastOut = Math.max(0, ...jobs.map((job) => (job.status === 'PRINTED' ? (job.printedAt?.getTime() ?? 0) : 0)))
  return now.getTime() - Math.max(row.at(-1)!.createdAt.getTime(), lastOut) > LABEL_COMES_WITHIN_MS
}

/** One label of a box, printed or made as a PDF. `out`: whether it is on paper, as far as anybody knows. */
export interface LabelMade {
  readonly at: Date
  readonly out: 'YES' | 'MAYBE' | 'NO'
  /** The mark of what it says, and of how many boxes (null: it says none) (./marks). Null: made before that was kept. */
  readonly says: { readonly mark: string; readonly of: number | null } | null
  /** What was sent to the printer: compared only where a mark is missing. */
  readonly zpl: string | null
  /** Made as a PDF: no printer said anything of it. */
  readonly pdf?: boolean
}
/** The same mark; "Box 1" and "Box 1 of 3" are the same label, "of 2" and "of 3" are not. */
const sameLabel = (a: LabelMade, b: LabelMade): boolean =>
  a.says && b.says ? a.says.mark === b.says.mark && (a.says.of === b.says.of || a.says.of === null || b.says.of === null) : a.zpl !== null && a.zpl === b.zpl

/**
 * Whether the label ON the box may be an old one: the newest was sent to a printer and nobody called it printed, and the one before that came out,
 * or may have, says something else. Then "the label is on the box" is true, and says nothing: it is asked at once, not after some seconds.
 */
export function oldLabelIsOn(labels: readonly LabelMade[]): boolean {
  const [newest, ...older] = [...labels].sort((a, b) => b.at.getTime() - a.at.getTime())
  if (!newest || newest.out === 'YES') return false
  for (const label of older) {
    if (label.out === 'NO') continue
    if (!sameLabel(label, newest)) return true
    if (label.out === 'YES') return false
  }
  return false
}

/**
 * The last label of a box against what it would say now. SAID: it says the same, and the printer called it printed: no paper brings it a second time.
 * OTHER: something on it changed that makes no label due by itself, as the customer's own order number typed later. OPEN: nobody can say.
 */
export type LabelWord = 'SAID' | 'OTHER' | 'OPEN'
export function labelWord(labels: readonly LabelMade[], now: NonNullable<LabelMade['says']>): LabelWord {
  const [newest] = [...labels].sort((a, b) => b.at.getTime() - a.at.getTime())
  if (!newest?.says) return 'OPEN'
  if (!sameLabel(newest, { ...newest, says: now })) return 'OTHER'
  return newest.out === 'YES' && newest.pdf !== true ? 'SAID' : 'OPEN'
}

/** Every label of these boxes, printed or made as a PDF. */
export async function labelsMade(db: CommandTx, shipment: { readonly id: string; readonly number: string }, boxIds: readonly string[]): Promise<ReadonlyMap<string, readonly LabelMade[]>> {
  if (boxIds.length === 0) return new Map()
  const jobs = ownLabelJobs(
    await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: [...boxIds] }, labelKind: 'CARTON' }, select: { id: true, recordId: true, scanId: true, labelKind: true, status: true, createdAt: true, lastError: true, sentAt: true, reprintOfId: true } }),
    shipment.number,
  )
  const acts = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipment.id, action: { in: ['shipping.printMarks', 'shipping.marksPdf'] } }, select: { action: true, at: true, after: true } })
  const made = acts.flatMap((act) => {
    const after = act.after as { readonly cartons?: readonly { readonly parcelId: string; readonly says?: string; readonly of?: number | null }[]; readonly jobs?: readonly string[] } | null
    return (after?.cartons ?? []).map((carton, index) => ({ pdf: act.action === 'shipping.marksPdf', at: act.at, parcelId: carton.parcelId, says: carton.says ? { mark: carton.says, of: carton.of ?? null } : null, jobId: after?.jobs?.[index] ?? null }))
  })
  const saysOf = new Map(made.flatMap((one) => (one.jobId && one.says ? [[one.jobId, one.says] as const] : [])))
  // A label printed again with a reason is a copy: it says what the one it names says, however many times.
  for (const job of [...jobs].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const copied = job.reprintOfId === null ? undefined : saysOf.get(job.reprintOfId)
    if (copied && !saysOf.has(job.id)) saysOf.set(job.id, copied)
  }
  // What was printed is long: read only for the boxes with a print from before the marks were kept.
  const unmarked = new Set(jobs.filter((job) => !saysOf.has(job.id)).map((job) => job.recordId))
  const zpl = new Map(unmarked.size === 0 ? [] : (await db.printJob.findMany({ where: { id: { in: jobs.filter((job) => unmarked.has(job.recordId)).map((job) => job.id) } }, select: { id: true, zpl: true } })).map((job) => [job.id, job.zpl] as const))
  const labelsOf = (boxId: string): LabelMade[] => [
    ...jobs.filter((job) => job.recordId === boxId).map((job) => ({ at: job.createdAt, out: job.status === 'PRINTED' ? ('YES' as const) : mayComeOut(job) ? ('MAYBE' as const) : ('NO' as const), says: saysOf.get(job.id) ?? null, zpl: zpl.get(job.id) ?? null })),
    ...made.filter((one) => one.pdf && one.parcelId === boxId).map((one) => ({ at: one.at, out: 'YES' as const, says: one.says, zpl: null, pdf: true })),
  ]
  return new Map(boxIds.map((id) => [id, labelsOf(id)] as const))
}

/** The boxes that may carry an old label while their new one is not on paper: by all their prints and PDFs. */
export async function boxesWithOldLabel(db: CommandTx, shipment: { readonly id: string; readonly number: string }, boxIds: readonly string[]): Promise<ReadonlySet<string>> {
  const made = await labelsMade(db, shipment, boxIds)
  return new Set(boxIds.filter((id) => oldLabelIsOn(made.get(id)!)))
}

/**
 * The jobs somebody can say something of. One that a printer took is lost only at a printer that has said "printed" once: a relay that never reports
 * would call every label and every delivery note lost. What such a printer took may have come out: it hides the older prints of the same paper too, but
 * never one that did come out.
 */
export async function heardOf<Job extends { readonly recordId: string; readonly status: string; readonly printerId: string; readonly createdAt: Date }>(db: CommandTx, jobs: readonly Job[]): Promise<Job[]> {
  const speaks = new Set<string>()
  for (const printerId of new Set(jobs.filter((job) => job.status === 'SENT').map((job) => job.printerId)))
    if (await db.printJob.findFirst({ where: { printerId, status: 'PRINTED' }, select: { id: true } })) speaks.add(printerId)
  return withoutMute(jobs, speaks)
}
export function withoutMute<Job extends { readonly recordId: string; readonly status: string; readonly printerId: string; readonly createdAt: Date }>(jobs: readonly Job[], speaks: ReadonlySet<string>): Job[] {
  const mute = jobs.filter((job) => job.status === 'SENT' && !speaks.has(job.printerId))
  return jobs.filter((job) => job.status === 'PRINTED' || !mute.some((taken) => taken.recordId === job.recordId && taken.createdAt >= job.createdAt))
}

/** Each printed box's own prints. */
const printsOf = async (db: CommandTx, shipmentNumber: string, boxIds: readonly string[]): Promise<PrintedJob[]> =>
  boxIds.length === 0 ? [] : heardOf(db, ownLabelJobs(await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: [...boxIds] }, labelKind: 'CARTON' }, select: { recordId: true, printerId: true, scanId: true, labelKind: true, status: true, createdAt: true, lastError: true, printedAt: true } }), shipmentNumber))

/** The closed boxes of a shipment whose good label never came out of the printer: nobody can have put it on. */
export async function boxesWithoutPaper<Box extends { readonly id: string; readonly marksPrintedAt: Date | null }>(db: CommandTx, shipmentNumber: string, boxes: readonly Box[], now: Date): Promise<Box[]> {
  const printed = boxes.filter((box) => box.marksPrintedAt !== null)
  const jobs = await printsOf(db, shipmentNumber, printed.map((box) => box.id))
  return printed.filter((box) => notOnPaper(jobs, box, now))
}

/**
 * What the printer said of the last label of each box: it waits, it is printed, or it failed. A box with no print is left out, and so is one whose
 * label was made as a PDF since: that one never comes out of the printer, and nobody waits for it.
 */
export async function atPrinter(db: CommandTx, shipmentNumber: string, boxes: readonly { readonly id: string; readonly marksPrintedAt: Date | null }[]): Promise<Map<string, 'WAITS' | 'PRINTED' | 'FAILED'>> {
  const jobs = (await printsOf(db, shipmentNumber, boxes.map((box) => box.id))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const said = new Map(jobs.map((job) => [job.recordId, job] as const))
  return new Map(boxes.flatMap((box) => {
    const job = said.get(box.id)
    if (!job || (box.marksPrintedAt !== null && job.createdAt < box.marksPrintedAt)) return []
    return [[box.id, job.status === 'PRINTED' || job.status === 'FAILED' ? job.status : 'WAITS'] as const]
  }))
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
