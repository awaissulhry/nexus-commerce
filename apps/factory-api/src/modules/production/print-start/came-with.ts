import { isDesignType } from '@nexus/factory-domain/files/design'
import { isSame } from '@nexus/factory-domain/production/print-start/fresh'
import { unsentPortalFiles } from '../../../platform/threads/chat/unsent-files'
import type { Reader } from '../scans/store'
import { isDrawing, type DesignRead } from './design-facts'

/** So many are named in one sentence; the rest is counted. */
const NAMED = 5

export interface CameWith {
  readonly files: { readonly name: string; readonly line: number | null }[]
  readonly more: number
}
export const NOTHING_CAME: CameWith = { files: [], more: 0 }

/**
 * Drawings that came with the order and print on no paper: what somebody put into "The design" of the new order is a reference, and nobody made it the design of a
 * line. The print window names them where they would be missed: on a line that prints no design, and on the order itself when there is such a line. Who sent
 * them is not said: the app writes them for the customer and for the office alike.
 *
 * Left out: what a question to the customer showed (the approved drawing has its own way to the paper, one that waits has its own note), what a message carries,
 * and what a person has not sent yet.
 */
export async function cameWithOf(db: Reader, orderId: string, designs: DesignRead, without: readonly { readonly id: string; readonly seq: number }[], prices: boolean): Promise<CameWith> {
  if (without.length === 0) return NOTHING_CAME
  const found = await db.storedFile.findMany({
    where: {
      category: null,
      createdById: null,
      // What people send; a paper that the app made of the order is a document.
      kind: { in: ['PHOTO', 'ATTACHMENT'] },
      status: 'AVAILABLE',
      supersededAt: null,
      ...(prices ? {} : { priced: false }),
      OR: [{ recordType: 'SalesOrder', recordId: orderId }, { recordType: 'SalesOrderLine', recordId: { in: without.map((line) => line.id) } }],
    },
    select: { id: true, recordId: true, originalName: true, contentType: true, sha256: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const drawings = found.filter((file) => isDrawing(file) || isDesignType(file.contentType))
  if (drawings.length === 0) return NOTHING_CAME
  const ids = drawings.map((file) => file.id)
  const [unsent, messages] = [await unsentPortalFiles(db, ids), await db.message.findMany({ where: { attachmentFileIds: { hasSome: ids } }, select: { attachmentFileIds: true } })]
  const said = new Set([...unsent, ...messages.flatMap((message) => message.attachmentFileIds)])
  const asked = designs.facts.questions.flatMap((question) => question.files.map((file) => file.keys))
  const seqOf = new Map(without.map((line) => [line.id, line.seq]))
  const left = drawings.filter((file) => !said.has(file.id) && !asked.some((keys) => isSame(keys, [`sha:${file.sha256}`, `id:${file.id}`])))
  return { files: left.slice(0, NAMED).map((file) => ({ name: file.originalName, line: seqOf.get(file.recordId) ?? null })), more: Math.max(0, left.length - NAMED) }
}
