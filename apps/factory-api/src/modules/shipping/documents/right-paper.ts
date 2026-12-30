import { said } from '@nexus/factory-domain/core/errors'
import type { CommandCaller, CommandTx } from '../../../core/command'
import type { FilesRuntime } from '../../../platform/files/service'
import { readShipment } from '../store'
import { attachDocuments, attachStateProblem } from './attach'

/**
 * The right paper of a product is filed after a wrong one travelled with goods: it is put on every shipment that keeps a copy of the wrong one,
 * beside it (./taken-back.ts: what travelled stays, marked "Replaced on"). The customer finds it on the page they have. No mail goes:
 * the one who took the wrong paper back read which customers have it, and tells them.
 */
export interface FiledPaper {
  readonly styleId: string
  readonly kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'
  readonly revision: number
}

/** The shipments that left with a wrong version of this paper, and keep its copy: in any language, an order may have got the paper of another one. */
async function shipmentsWithWrong(db: CommandTx, paper: FiledPaper): Promise<string[]> {
  const documents = await db.complianceDocument.findMany({ where: { styleId: paper.styleId, kind: paper.kind, revision: paper.revision }, select: { id: true } })
  const wrong = documents.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'ComplianceDocument', recordId: { in: documents.map((document) => document.id) }, status: 'REMOVED' }, select: { sha256: true } })
  const copies = wrong.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'Shipment', status: 'AVAILABLE', sha256: { in: wrong.map((file) => file.sha256) } }, select: { recordId: true } })
  return [...new Set(copies.map((copy) => copy.recordId))].sort()
}

/** One shipment after the other, each with a key of its own: one whose files can not be read stops none of the others, and a repeated job does only what is left. */
export async function putRightPaperOn(files: FilesRuntime, caller: CommandCaller, paper: FiledPaper, eventId: string, attach: typeof attachDocuments = attachDocuments): Promise<number> {
  let put = 0
  const failed: unknown[] = []
  for (const shipmentId of await caller.withClient((client) => shipmentsWithWrong(client, paper))) {
    const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
    if (!shipment || attachStateProblem(shipment.status) !== null) continue
    try {
      put += (await attach(files, caller, shipment, { idempotencyKey: `ship-docs:right:${eventId}:${shipmentId}`, causationId: eventId })).attached
    } catch (error) {
      failed.push(error)
    }
  }
  // Those that could be done are done; the job is tried again for the others.
  if (failed.length > 0) throw new AggregateError(failed, said(`The right paper is not on ${failed.length} shipment(s) yet.`, `Il documento giusto non è ancora su ${failed.length} spedizioni.`))
  return put
}
