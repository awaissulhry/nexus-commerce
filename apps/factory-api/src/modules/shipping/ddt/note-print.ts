import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { heardOf, notOnPaper } from '../cartons/label-jobs'
import { liveDdtOf } from './store'

/**
 * The live delivery note at the paper printer (../packing/packing.ts printDocuments sends it there). A note sent is not a note on paper: only the
 * printer's "printed" counts, of any of its prints, for the note never changes. One opened as a PDF since comes from there.
 */
export interface NotePrint {
  readonly id: string
  readonly number: string
  readonly state: 'WAITS' | 'PRINTED' | 'FAILED'
  /** It failed, or nobody called it printed in time. */
  readonly late: boolean
}

const NOTE_PDF = 'shipping.notePdf'

/** Null: no note, or nobody sent it to a printer (or only to one that never says anything), or it was opened as a PDF since. */
export async function notePrintOf(db: CommandTx, shipmentId: string, now: Date): Promise<NotePrint | null> {
  const note = await liveDdtOf(db, shipmentId)
  if (!note) return null
  const jobs = await heardOf(db, await db.printJob.findMany({ where: { recordType: 'Ddt', recordId: note.id }, select: { recordId: true, printerId: true, status: true, createdAt: true, lastError: true, printedAt: true }, orderBy: { createdAt: 'desc' } }))
  const [newest] = jobs
  if (!newest) return null
  if (jobs.some((job) => job.status === 'PRINTED')) return { id: note.id, number: note.number, state: 'PRINTED', late: false }
  const opened = await db.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, action: NOTE_PDF, at: { gte: newest.createdAt }, after: { path: ['ddtId'], equals: note.id } }, select: { id: true } })
  if (opened) return null
  return { id: note.id, number: note.number, state: newest.status === 'FAILED' ? 'FAILED' : 'WAITS', late: notOnPaper(jobs, { id: note.id, marksPrintedAt: new Date(0) }, now) }
}

/** The note was opened as a PDF while its print is at a silent printer: kept, so that nobody asks about that print again. The shipment's version
 * stays: whoever has it on the page presses "It left" next. */
export async function noteOpened(caller: CommandCaller, shipment: { readonly id: string; readonly companyId: string; readonly siteId: string }, now: Date, idempotencyKey?: string): Promise<void> {
  const print = await caller.withClient((client) => notePrintOf(client, shipment.id, now))
  if (!print || print.state === 'PRINTED') return
  await command(caller, { name: NOTE_PDF, idempotencyKey, input: { shipmentId: shipment.id, ddtId: print.id } }, async (tools) => {
    tools.audit({ action: NOTE_PDF, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { ddtId: print.id, number: print.number } })
    return { ddtId: print.id }
  })
}
