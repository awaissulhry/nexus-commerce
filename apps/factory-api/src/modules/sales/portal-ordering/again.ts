import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FileCategory, Prisma } from '@nexus/factory-db'
import { DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { againHeaderOf, AGAIN_WORDS } from '@nexus/factory-domain/sales/portal-ordering/again'
import { DRAFT_FILE_CATEGORY, DRAFT_FILE_RECORDS } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { ORDERING_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { prepareFileCopy, recordGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { partnerUploader } from '../../../platform/threads/partner/service'
import { offerIsOver, offersOf } from './offers'
import { choicesData } from './people'
import { companyCurrencyOf, ownRequest, requestView, startDraftInCommand } from './requests'
import { dayText, draftFilesWhere, readLines, type LineRow, type RequestRow } from './store'
import { portalWriter, type DraftWriter } from './writer'

/**
 * "Change it and send again" on an order the factory refused (or one its customer withdrew, or whose offer is over):
 *
 *   POST /portal/order-requests/:requestId/again    a NEW draft with the same words, day, address and lines — sizes, choices, own columns
 *                                                   and people too — for the customer to change and send. The refused order stays as it is,
 *                                                   with its reason
 *
 * Read and written in the partner's own scope: another customer's order is as unknown as a wrong id. A day that is past and an address
 * that is archived are left out. Its files come along as copies (the first order keeps its own); one that cannot be copied stays with the
 * first order, and `filesLeft` says how many. A measurement sheet is a person's body data: it is never copied by a press on an order, the
 * customer adds it again. The factory's own hand-typed price is never copied: the prices are today's when the draft opens.
 */
export async function draftAgain(app: FastifyInstance, request: FastifyRequest, requestId: string, idempotencyKey?: string) {
  const writer = portalWriter(app, request)
  const row = await ownRequest(writer, requestId)
  const say = (words: { readonly it: string; readonly en: string }) => words[writer.locale]
  // Answered with an offer that is over, and no order came of it: it may be asked for again too.
  const offer = row.status === 'ACCEPTED' && row.quoteId ? (await writer.inTenant((client) => offersOf(client, { ids: [row.quoteId], partyId: writer.partyId }))).get(row.quoteId) : undefined
  if (row.status !== 'REFUSED' && row.status !== 'WITHDRAWN' && !offerIsOver(offer)) throw new InvalidStateError(say(AGAIN_WORDS.NOT_CLOSED))
  const [lines, address, drafts] = await writer.scoped((client) =>
    Promise.all([
      readLines(client, [row.id]),
      row.shipToAddressId ? client.partyAddress.findFirst({ where: { id: row.shipToAddressId, partyId: writer.partyId, status: 'ACTIVE', kinds: { has: 'SHIP_TO' } }, select: { id: true } }) : null,
      client.portalOrderRequest.count({ where: { companyId: writer.companyId, partyId: writer.partyId, status: 'DRAFT', discardAt: null } }),
    ]),
  )
  if (drafts >= ORDERING_LIMITS.drafts) throw new DomainError('conflict', say(AGAIN_WORDS.DRAFTS_FULL), [{ path: 'refusal/DRAFTS_FULL', message: say(AGAIN_WORDS.DRAFTS_FULL) }])
  const [currency, files] = await Promise.all([
    writer.inTenant((db) => companyCurrencyOf(db, writer.companyId)),
    // as the customer sees them: a file only the factory reads is never one of them
    writer.scoped((client) => client.storedFile.findMany({ where: { AND: [draftFilesWhere([row.id], lines.map((line) => line.id)), { partyId: writer.partyId, status: 'AVAILABLE' }] }, select: { id: true, recordId: true, recordType: true, category: true }, orderBy: { createdAt: 'asc' } })),
  ])
  const header = againHeaderOf({ subject: row.subject, customerRef: row.customerRef, note: row.note, requestedDate: dayText(row.requestedDate) }, address?.id ?? null, businessDate(appClock(app).now()))
  const { result } = await commandOn(app, request, { name: 'portalOrdering.again', idempotencyKey, input: { requestId } }, async (tools) => {
    const draftId = await startDraftInCommand(tools, { companyId: writer.companyId, partyId: writer.partyId, userId: writer.userId, door: 'portal', header, source: 'PICKER', currency, audited: { againOf: row.id } })
    const lineIds: Record<string, string> = {}
    for (const [index, line] of lines.entries()) lineIds[line.id] = await copyLineInto(tools, row, line, draftId, index + 1, writer.userId)
    tools.audit({ recordType: 'PortalOrderRequest', recordId: draftId, companyId: writer.companyId, after: { againOf: row.id, lines: lines.length, files: files.length } })
    return { id: draftId, lineIds }
  })
  const uploader = partnerUploader(request, writer.tenantId, writer.companyId, writer.partyId)
  let copied = 0
  for (const file of files) {
    if (file.category === DRAFT_FILE_CATEGORY.SHEET) continue
    const recordId = file.recordType === DRAFT_FILE_RECORDS.line ? result.lineIds[file.recordId] : result.id
    if (recordId && (await copyFile(request, uploader, writer, file.id, { recordType: file.recordType, recordId, category: file.category as FileCategory | null }, idempotencyKey))) copied += 1
  }
  return { ...(await requestView(writer, await ownRequest(writer, result.id))), filesLeft: files.length - copied }
}

/** One file as a copy on the new draft; false: the store has it not now, so it stays with the first order (the draft itself is made). */
async function copyFile(request: FastifyRequest, uploader: CommandCaller, writer: DraftWriter, fileId: string, to: { readonly recordType: string; readonly recordId: string; readonly category: FileCategory | null }, idempotencyKey: string | undefined): Promise<boolean> {
  try {
    const prepared = await prepareFileCopy(processFiles(), uploader, fileId, { companyId: writer.companyId, recordType: to.recordType, recordId: to.recordId, visibility: ['OFFICE', 'PARTNER'], partyId: writer.partyId })
    await command(uploader, { name: 'portalOrdering.copyDraftFile', idempotencyKey: idempotencyKey ? `${idempotencyKey}:file:${fileId}` : undefined, input: { fileId, recordId: to.recordId } }, async (tools) => {
      const copy = await recordGeneratedFile(tools, prepared, { category: to.category, details: { againOf: fileId } })
      return { fileId: copy.id }
    })
    return true
  } catch (error) {
    request.log.warn({ err: error, fileId }, 'a file of a refused order could not be copied to the new draft')
    return false
  }
}

/** One line whole into the new draft: what the customer wrote and chose, its sizes, its own columns' values and its people. Its new id. */
async function copyLineInto(tools: CommandTools, from: RequestRow, line: LineRow, requestId: string, seq: number, userId: string): Promise<string> {
  const { tx, now } = tools
  const id = newId()
  const made = { partyId: from.partyId, createdById: userId, createdAt: now, updatedAt: now }
  await tx.portalOrderRequestLine.create({
    data: {
      ...made,
      id,
      requestId,
      seq,
      kind: line.kind,
      styleId: line.styleId,
      colourwayId: line.colourwayId,
      sourceOrderLineId: line.sourceOrderLineId,
      unitPriceShown: line.unitPriceShown, // the price they saw: the same today needs no second yes, another one is said with what it was
      note: line.note,
      description: line.description,
      colourText: line.colourText,
      garmentType: line.garmentType,
      quantity: line.quantity,
      byPerson: line.byPerson,
      brandUnitPrice: line.brandUnitPrice,
      sizing: line.sizing,
      materialValueId: line.materialValueId,
      ...(line.choices === null ? {} : choicesData(line.choices as unknown as Parameters<typeof choicesData>[0])),
      ...(line.shipTo === null ? {} : { shipTo: line.shipTo as Prisma.InputJsonValue }),
    },
    select: { id: true },
  })
  if (line.sizes.length > 0) await tx.portalOrderRequestSize.createMany({ data: line.sizes.map((size) => ({ ...made, id: newId(), lineId: id, size: size.size, quantity: size.quantity })) })
  const values = await tx.orderLineOwnValue.findMany({ where: { portalOrderRequestLineId: line.id }, select: { columnId: true, valueText: true, valueNumber: true, valueDate: true, valueBool: true } })
  if (values.length > 0) await tx.orderLineOwnValue.createMany({ data: values.map((value) => ({ ...made, ...value, id: newId(), portalOrderRequestLineId: id })) })
  const people = await tx.portalOrderRequestPerson.findMany({ where: { lineId: line.id }, orderBy: { seq: 'asc' }, select: { seq: true, name: true, number: true, measureBy: true, size: true, note: true } })
  if (people.length > 0) await tx.portalOrderRequestPerson.createMany({ data: people.map((person) => ({ ...made, ...person, id: newId(), requestId, lineId: id })) })
  return id
}
