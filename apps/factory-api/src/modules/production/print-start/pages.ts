import type { FastifyRequest } from 'fastify'
import { ConflictError, DomainError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { DRAWING_PAGES_ACTION, pageFileName } from '@nexus/factory-domain/production/print-start/pages'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { prepareFileCopy, putGeneratedFile, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { placingOrder } from '../prints/placements'
import { cutPage } from './cut-page'
import { isPageOf, type CutPage } from './cut-pages'
import { ownDrawings, standingOf, type LastYes } from './drawing'
import type { Reader } from '../scans/store'

/**
 * Which page of the approved drawing belongs to which product.
 *
 *   GET /production/orders/:orderId/drawing-pages   the approved files, and each product with the page it has (`own`: a design that was put on it by hand)
 *   PUT /production/orders/:orderId/drawing-pages   says it: each page is taken out of the file as it is and filed as that product's own design. From then on
 *                                                   it is one like any other: its page prints with its scan code, its baskets show it, the customer sees it
 *
 * Who: the people who place the scan code (../prints/placements placingOrder).
 *
 * A yes to ANOTHER drawing says nothing about which page is which: it can be the drawing of one product alone, or have its pages in another order. So the pages
 * go away (`production.drawingPagesFollow`), the print asks, and a person says it again: the window is filled in where the numbers fit. The same drawing approved
 * again keeps its pages, with the place of their scan codes. Two are never touched: a design put on by hand, and the pages of the others when the yes was only about
 * some product's own design; for those the print asks if they are still right (./drawing.ts).
 */
export interface DrawingPages {
  readonly files: { readonly fileId: string; readonly name: string; readonly contentType: string }[]
  readonly lines: { readonly salesOrderLineId: string; readonly seq: number; readonly label: string; readonly name: string; readonly own: boolean; readonly page: { readonly fileId: string; readonly page: number } | null }[]
}

/** A page that another one takes the place of goes away: no older one of the line may come back in its place. Its history stays. The order's own picture is never taken away. */
async function takeOff(tools: CommandTools, fileId: string, order: { readonly id: string; readonly partyId: string }, reason: string): Promise<void> {
  if ((await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { pictureFileId: true } })).pictureFileId === fileId) return
  const row = await tools.tx.storedFile.update({ where: { id: fileId }, data: { status: 'DELETED', deletedAt: tools.now }, select: { companyId: true, recordType: true, recordId: true } })
  tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED' }, reason })
  tools.emit({ type: 'file.removed', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, fileIds: [fileId], partyId: order.partyId } })
}

export async function drawingPages(caller: CommandCaller, orderId: string): Promise<DrawingPages> {
  const { order } = await placingOrder(caller, orderId)
  return caller.withClient(async (db) => {
    const { drawings, lines, shows } = await standingOf(db, order.id)
    const names = new Map((await db.style.findMany({ where: { id: { in: lines.map((line) => line.styleId) } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
    return {
      files: drawings.map((file) => ({ fileId: file.id, name: file.originalName, contentType: file.contentType })),
      lines: lines.map((line) => {
        const { at, page } = shows.get(line.id) ?? { at: null, page: null }
        const from = at === 'NOW' && page ? drawings.find((file) => isPageOf(page, file)) : undefined
        return { salesOrderLineId: line.id, seq: line.seq, label: line.label, name: names.get(line.styleId) ?? line.styleCode, own: at === 'OWN', page: page && from ? { fileId: from.id, page: page.page } : null }
      }),
    }
  })
}

const OWN = { en: 'A product has a design of its own now: it keeps it. Close this window and open it again.', it: 'Un prodotto ora ha un disegno suo: lo tiene. Chiudete questa finestra e riapritela.' }
const refusal = (code: string, words: { readonly en: string; readonly it: string }): DomainError => new DomainError('conflict', words.en, [{ path: `refusal/${code}`, message: words.en, words }])

const MOVED = { en: 'Another drawing was approved since this window opened. Look at it, then say it again.', it: 'Nel frattempo è stato approvato un altro disegno. Guardatelo, poi ditelo di nuovo.' }

interface ToCut {
  readonly lineId: string
  readonly file: LastYes['files'][number]
  readonly page: number
}

/** The pages of these files, each in the store and not named by any row yet. `system`: reads and stores as the tenant's system, after the walls were asked. */
async function cutAll(system: CommandCaller, order: { readonly companyId: string; readonly partyId: string }, wanted: readonly ToCut[]): Promise<{ readonly one: ToCut; readonly of: number; readonly prepared: PreparedGeneratedFile }[]> {
  const runtime = processFiles()
  const out: { one: ToCut; of: number; prepared: PreparedGeneratedFile }[] = []
  for (const one of wanted) {
    const target = { companyId: order.companyId, recordType: 'SalesOrderLine', recordId: one.lineId, visibility: ['OFFICE', 'PARTNER'] as const, partyId: order.partyId }
    const whole = async (): Promise<void> => void out.push({ one, of: 1, prepared: await prepareFileCopy(runtime, system, one.file.id, target) })
    if (one.file.contentType !== 'application/pdf') {
      if (one.page !== 1) refusePage(1)
      await whole()
      continue
    }
    const source = await system.withClient((db) => db.storedFile.findUniqueOrThrow({ where: { id: one.file.id }, select: { storeAccountId: true, storageKey: true, sizeBytes: true, priced: true } }))
    const bytes = await runtime.storage.read(system, source.storeAccountId, source.storageKey, source.sizeBytes)
    if (!bytes) throw new ConflictError('The drawing is missing from the file store; nothing was changed.')
    const { body, of } = await cutPage(bytes, one.page)
    if (!body) refusePage(of)
    if (of === 1) await whole()
    else out.push({ one, of, prepared: await putGeneratedFile(runtime, system, { ...target, kind: 'DOCUMENT', originalName: pageFileName(one.file.originalName, one.page), contentType: 'application/pdf', body, priced: source.priced }) })
  }
  return out
}
function refusePage(of: number): never {
  const words = of === 1 ? 'This drawing has one page.' : `This drawing has ${of} pages.`
  throw new ValidationError(words, [{ path: 'body/pages', message: words }])
}

export async function setDrawingPages(request: FastifyRequest, orderId: string, pages: readonly { readonly salesOrderLineId: string; readonly fileId: string; readonly page: number }[], idempotencyKey?: string): Promise<DrawingPages> {
  const caller = request as unknown as CommandCaller
  const { order, context } = await placingOrder(caller, orderId)
  const system = systemCallerOf(request)(context.tenantId)
  const now = await drawingPages(caller, order.id)
  const files = (await caller.withClient((db) => standingOf(db, order.id))).drawings
  const problems: Issue[] = pages.flatMap((page, index) => (now.lines.some((line) => line.salesOrderLineId === page.salesOrderLineId) ? [] : [{ path: `body/pages/${index}/salesOrderLineId`, message: 'Not a product of this order.' }]))
  if (new Set(pages.map((page) => page.salesOrderLineId)).size !== pages.length) problems.push({ path: 'body/pages', message: 'A product has one page.' })
  if (problems.length > 0) throw new ValidationError('These pages do not fit the order.', problems)
  if (pages.some((page) => !files.some((file) => file.id === page.fileId))) throw refusal('DRAWING_MOVED', MOVED)
  if (pages.some((page) => now.lines.some((line) => line.salesOrderLineId === page.salesOrderLineId && line.own))) throw refusal('OWN_DESIGN', OWN)
  // What stands already is not cut again.
  const wanted = pages.flatMap((page): ToCut[] => {
    const line = now.lines.find((one) => one.salesOrderLineId === page.salesOrderLineId)!
    if (line.page?.fileId === page.fileId && line.page.page === page.page) return []
    return [{ lineId: line.salesOrderLineId, file: files.find((file) => file.id === page.fileId)!, page: page.page }]
  })
  if (wanted.length === 0) return now
  const cut = await cutAll(system, order, wanted)
  await command(caller, { name: DRAWING_PAGES_ACTION, idempotencyKey, input: { orderId: order.id, pages: pages.map((page) => ({ ...page })) } }, async (tools) => {
    const current = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { number: true, status: true } })
    if (current.status === 'CANCELLED' || current.status === 'CLOSED') throw new InvalidStateError(`Order ${current.number} is ${current.status}: its drawing changes no more.`)
    const said: { lineId: string; fileId: string; from: string; page: number }[] = []
    // Read again: a yes or a design can have come while the pages were cut.
    const { drawings, shows } = await standingOf(tools.tx, order.id)
    if (pages.some((page) => !drawings.some((file) => file.id === page.fileId))) throw refusal('DRAWING_MOVED', MOVED)
    if (cut.some(({ one }) => shows.get(one.lineId)?.at === 'OWN')) throw refusal('OWN_DESIGN', OWN)
    for (const { one, of, prepared } of cut) {
      const old = shows.get(one.lineId)
      if (old) await takeOff(tools, old.fileId, order, 'Another page of the drawing took its place.')
      const { id } = await recordGeneratedFile(tools, prepared, { category: 'ARTWORK', details: { cutFrom: one.file.id, page: one.page, of, sha256: one.file.sha256 } })
      said.push({ lineId: one.lineId, fileId: id, from: one.file.id, page: one.page })
    }
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { pages: said } })
    return { said }
  })
  return drawingPages(caller, order.id)
}

// ---- another drawing got its yes -------------------------------------------------------------------------------------------------------------

/** The pages of a drawing that another one took the place of: a yes that is only about some product's own design takes no place. */
async function pagesToTakeOff(db: Reader, orderId: string): Promise<{ readonly lineId: string; readonly fileId: string; readonly page: CutPage }[]> {
  const standing = await standingOf(db, orderId)
  const own = await ownDrawings(db, standing)
  if (standing.drawings.every((file) => own.has(file.id))) return []
  return [...standing.shows].flatMap(([lineId, { at, fileId, page }]) => (at === 'BEFORE' && page ? [{ lineId, fileId, page }] : []))
}

/** Returns how many pages went away. */
export async function pagesFollowTheYes(system: CommandCaller, orderId: string, cause: string): Promise<number> {
  const order = await system.withClient(async (db) => {
    const row = await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true, status: true } })
    return row && row.status !== 'CANCELLED' && row.status !== 'CLOSED' && (await pagesToTakeOff(db, orderId)).length > 0 ? row : null
  })
  if (!order) return 0
  const { result } = await command(system, { name: DRAWING_PAGES_ACTION, idempotencyKey: `drawing-pages:${cause}`, input: { orderId }, causationId: cause }, async (tools) => {
    // Read here, with the write: a person can have said the pages of the new drawing already.
    const old = await pagesToTakeOff(tools.tx, order.id)
    for (const one of old) await takeOff(tools, one.fileId, order, 'The customer said yes to another drawing.')
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { pages: old.map((one) => ({ lineId: one.lineId, fileId: null, from: null, page: one.page.page })), newDrawing: true } })
    return { gone: old.length }
  })
  return result.gone
}

/** Listed in background.ts HANDLERS for the worker. */
export function pagesFollowHandler(): EventHandler {
  return defineHandler({
    name: 'production.drawingPagesFollow',
    events: ['approval_request.answered', 'approval_request.decided_for_party'],
    async handle(event, { caller }) {
      const { kind, recordType, recordId } = event.payload as { kind: string; recordType: string; recordId: string }
      if (kind !== 'ARTWORK' && kind !== 'PROOF') return
      const orderId = recordType === 'SalesOrder' ? recordId : recordType === 'PortalOrderRequest' ? ((await caller.withClient((db) => db.portalOrderRequest.findUnique({ where: { id: recordId }, select: { salesOrderId: true } })))?.salesOrderId ?? null) : null
      if (orderId) await pagesFollowTheYes(caller, orderId, event.eventId)
    },
  })
}
