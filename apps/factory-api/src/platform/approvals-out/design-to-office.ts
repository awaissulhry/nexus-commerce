import type { FastifyRequest } from 'fastify'
import { PARTNERS_APPROVALS_ASK } from '@nexus/factory-domain/approvals-out/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandTx } from '../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../core/context'
import { designWaits } from '../threads/designer/passes'
import type { OrderType } from '../threads/designer/office-contacts'
import { officeReadersOf } from '../threads/office-readers'
import { readsCustomerWords } from '../threads/records'
import { attachmentProblems, ensureThread, writeMessage, type RecordRef } from '../threads/threads'
import { twoLanguages } from '@nexus/factory-domain/threads/two-languages'
import { adapterOf } from './records'
import { DESIGN_KINDS, DESIGN_RECORDS, designerPath, wordsOfDesign, type AskBody } from './office'

/**
 * The designer's wall: "Send the design" pressed by a factory designer who has no word with the customer (factory-domain
 * threads/designer/contact). The press is the same (POST /approvals-out of an ARTWORK or a PROOF, on an order they are on), and nothing
 * reaches the customer: the design goes to the office — ONE note in the order's conversation in the designer's name, with the pictures of
 * the ask, that names the office people who may send it (they are told at once). One of them looks and sends it to the customer with
 * their own ask. Answers null for everybody else: the ask goes on as always (./office.ts askApproval).
 *
 *   told   the office people who follow the order and may ask its customer for approval; none: everybody who may (orders.manage and
 *          partners.approvals.ask over the order), at most TOLD_MAX.
 */

export const TOLD_MAX = 20

const READY = { it: 'La grafica è pronta. Guardala e mandala al cliente.', en: 'The design is ready. Look at it and send it to the customer.' }
/** The note; each reader reads their own language (factory-domain threads/two-languages). The designer's own words stand before it in both. */
export const designReadyNote = (words = ''): string => twoLanguages(words ? { it: `${words}\n\n${READY.it}`, en: `${words}\n\n${READY.en}` } : READY)
export const DESIGN_READY_NOTE = designReadyNote()

export async function designToOffice(request: FastifyRequest, body: AskBody, idempotencyKey?: string): Promise<{ readonly messageId: string; readonly told: number; readonly passId: string; readonly version: number } | null> {
  const context = requireContext(request)
  if (context.audience !== 'office' || !DESIGN_KINDS.includes(body.kind) || !DESIGN_RECORDS.includes(body.recordType)) return null
  const adapter = adapterOf(body.kind, body.recordType)
  if (!adapter) return null
  const actor = actorOf(context)
  const found = await request.withClient(async (client) => {
    const record = await adapter.read(client, body.recordId, body.kind, { partyId: body.partyId ?? null, now: new Date() })
    if (!record || !record.partyId) return null
    if ((await designerPath(client, context as OfficeContext, body.recordType, body.recordId, record)) !== 'on') return null
    const place = await wordsOfDesign(client, body.recordType, body.recordId, record)
    return readsCustomerWords(actor, place.type, place.scope) ? null : { record, place }
  })
  if (!found) return null
  const order: RecordRef = { type: found.place.type, id: found.place.id }
  const words = cleanBody(body.officeNote ?? '')
  const { result } = await command(request, { name: 'partners.approvals.designToOffice', idempotencyKey, input: { kind: body.kind, recordType: body.recordType, recordId: body.recordId, fileIds: [...(body.fileIds ?? [])], officeNote: words } }, async (tools) => {
    const { thread } = await ensureThread(tools, order, context.actorId)
    const fileIds = [...new Set(body.fileIds ?? [])]
    // The pictures that are files of this order go with the note; any other stays where the office finds it (on its line, in Files).
    const problems = await attachmentProblems(tools.tx, context, thread, fileIds, 'OFFICE')
    const attachments = fileIds.filter((_, index) => !problems.some((problem) => problem.path === `body/attachments/${index}`))
    const designs = await designsAmong(tools.tx, await adapter.fileRecords(tools.tx, body.recordId), fileIds)
    const told = await sendersOf(tools.tx, context as OfficeContext, order, tools.now)
    const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
    const note = await writeMessage(tools, thread, {
      direction: 'INTERNAL_NOTE',
      channel: 'APP',
      author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null },
      bodyText: cleanBody(designReadyNote(words)),
      attachments,
      mentions: told,
    })
    // It waits for one look and one press of the office (../threads/designer/passes.ts; the office's own ask sends it: ./office.ts).
    const passId = await designWaits(tools, { at: { type: found.place.type as OrderType, id: found.place.id }, partyId: found.record.partyId!, companyId: thread.companyId, userId: context.actorId, threadId: thread.id, noteId: note.id, words, fileIds: designs })
    tools.audit({ action: 'orders.design.ready', recordType: order.type, recordId: order.id, companyId: thread.companyId, after: { kind: body.kind, recordType: body.recordType, recordId: body.recordId, messageId: note.id, told } })
    return { messageId: note.id, told: told.length, passId, version: 1 }
  })
  return result
}

/**
 * The files the designer hands over: of this order or of its lines (a design belongs to its product), in their order, the version in force; never one that
 * shows prices and never a sheet of measures. The note carries only the order's own; the office's look shows them all.
 */
async function designsAmong(tx: CommandTx, records: readonly { readonly type: string; readonly id: string }[], fileIds: readonly string[]): Promise<string[]> {
  const files = await tx.storedFile.findMany({ where: { id: { in: [...fileIds] }, status: 'AVAILABLE', supersededAt: null, priced: false }, select: { id: true, recordType: true, recordId: true, kind: true, category: true } })
  const good = new Set(files.filter((file) => !isMeasurementSheet(file) && records.some((own) => own.type === file.recordType && own.id === file.recordId)).map((file) => file.id))
  return fileIds.filter((id) => good.has(id))
}

/** The office people who may send this order's design to its customer: those who follow it, else everybody who may (see the head). */
async function sendersOf(tx: CommandTx, context: OfficeContext, order: RecordRef, now: Date): Promise<string[]> {
  const readers = await officeReadersOf(tx, context.tenantId, order, now)
  const may = readers.people.filter((person) => person.id !== context.actorId && person.readsCustomer && can(person.actor, ORDERS_MANAGE, readers.scope) && can(person.actor, PARTNERS_APPROVALS_ASK, readers.scope))
  const following = may.filter((person) => person.follows)
  return (following.length > 0 ? following : may).slice(0, TOLD_MAX).map((person) => person.id)
}
