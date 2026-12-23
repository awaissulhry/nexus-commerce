import type { FastifyRequest } from 'fastify'
import { ConflictError, DomainError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { DRAWING_PAGES_ACTION, pageFileName } from '@nexus/factory-domain/production/print-start/pages'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { prepareFileCopy, putGeneratedFile, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { placingOrder } from '../prints/placements'
import { cutPage } from './cut-page'
import { cutPagesOf, type CutPage } from './cut-pages'
import { approvedFilesOf, isDrawing } from './drawing'
import type { Reader } from '../scans/store'
import { designFilesOf, goodsLinesOf } from './store'

/**
 * Which page of the approved drawing belongs to which product.
 *
 *   GET /production/orders/:orderId/drawing-pages   the approved files, and each product with the page it has (`own`: a design that was put on it by hand)
 *   PUT /production/orders/:orderId/drawing-pages   says it: each page is taken out of the file as it is and filed as that product's own design. From then on
 *                                                   it is one like any other: its page prints with its scan code, its baskets show it, the customer sees it
 *
 * Who: the people who place the scan code (../prints/placements placingOrder). A yes to a NEW drawing takes the same pages out of the new one by itself
 * (`production.drawingPagesFollow`), when it has as many pages as the one before. Another number (a cover in front, a product less) says nothing about which page is
 * which: then the pages go away, and the print asks again. So with a file that cannot be read. A design put on by hand is never touched.
 */
export interface DrawingPages {
  readonly files: { readonly fileId: string; readonly name: string; readonly contentType: string }[]
  readonly lines: { readonly salesOrderLineId: string; readonly seq: number; readonly label: string; readonly name: string; readonly own: boolean; readonly page: { readonly fileId: string; readonly page: number } | null }[]
}

/** A page that another one takes the place of goes away: no older one of the line may come back in its place. Its history stays. */
async function takeOff(tools: CommandTools, fileId: string, partyId: string, reason: string): Promise<void> {
  const row = await tools.tx.storedFile.update({ where: { id: fileId }, data: { status: 'DELETED', deletedAt: tools.now }, select: { companyId: true, recordType: true, recordId: true } })
  tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: fileId, companyId: row.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED' }, reason })
  tools.emit({ type: 'file.removed', subject: fileId, companyId: row.companyId, payload: { fileId, recordType: row.recordType, recordId: row.recordId, fileIds: [fileId], partyId } })
}

/** The page each line shows now that was taken out of a drawing, by line: its file and where it came from. */
async function cutNow(db: Reader, orderId: string): Promise<Map<string, { readonly fileId: string; readonly page: CutPage }>> {
  const designs = await designFilesOf(db, await goodsLinesOf(db, orderId))
  const cut = await cutPagesOf(db, [...designs.values()].map((design) => design.fileId))
  return new Map([...designs].flatMap(([lineId, { fileId }]) => { const page = cut.get(fileId); return page ? [[lineId, { fileId, page }] as const] : [] }))
}

export async function drawingPages(caller: CommandCaller, orderId: string): Promise<DrawingPages> {
  const { order } = await placingOrder(caller, orderId)
  return caller.withClient(async (db) => {
    const files = (await approvedFilesOf(db, order.id)).filter(isDrawing)
    const lines = await goodsLinesOf(db, order.id)
    const designs = await designFilesOf(db, lines)
    const cut = await cutPagesOf(db, [...designs.values()].map((design) => design.fileId))
    const names = new Map((await db.style.findMany({ where: { id: { in: lines.map((line) => line.styleId) } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]))
    return {
      files: files.map((file) => ({ fileId: file.id, name: file.originalName, contentType: file.contentType })),
      lines: lines.map((line) => {
        const design = designs.get(line.id)
        const page = design ? cut.get(design.fileId) : undefined
        return { salesOrderLineId: line.id, seq: line.seq, label: line.label, name: names.get(line.styleId) ?? line.styleCode, own: design !== undefined && page === undefined, page: page && files.some((file) => file.id === page.from) ? { fileId: page.from, page: page.page } : null }
      }),
    }
  })
}

const OWN = { en: 'A product has a design of its own now: it keeps it. Close this window and open it again.', it: 'Un prodotto ora ha un disegno suo: lo tiene. Chiudete questa finestra e riapritela.' }
const refusal = (code: string, words: { readonly en: string; readonly it: string }): DomainError => new DomainError('conflict', words.en, [{ path: `refusal/${code}`, message: words.en, words }])

const MOVED = { en: 'Another drawing was approved since this window opened. Look at it, then say it again.', it: 'Nel frattempo è stato approvato un altro disegno. Guardatelo, poi ditelo di nuovo.' }

interface ToCut {
  readonly lineId: string
  readonly file: { readonly id: string; readonly originalName: string; readonly contentType: string }
  readonly nr: number
  readonly page: number
  /** The page follows a new yes: how many pages the drawing before had. */
  readonly was?: number
}

/** The pages of these files, each in the store and not named by any row yet. `system`: reads and stores as the tenant's system, after the walls were asked. */
async function cutAll(system: CommandCaller, order: { readonly companyId: string; readonly partyId: string }, wanted: readonly ToCut[], lost?: (one: ToCut) => void): Promise<{ readonly one: ToCut; readonly of: number; readonly prepared: PreparedGeneratedFile }[]> {
  const runtime = processFiles()
  const out: { one: ToCut; of: number; prepared: PreparedGeneratedFile }[] = []
  for (const one of wanted) {
    const target = { companyId: order.companyId, recordType: 'SalesOrderLine', recordId: one.lineId, visibility: ['OFFICE', 'PARTNER'] as const, partyId: order.partyId }
    const source = await system.withClient((db) => db.storedFile.findUniqueOrThrow({ where: { id: one.file.id }, select: { storeAccountId: true, storageKey: true, sizeBytes: true, priced: true } }))
    // One page only: it shows every product, also one whose page was another before.
    const whole = async (): Promise<void> => void out.push({ one: { ...one, page: 1 }, of: 1, prepared: await prepareFileCopy(runtime, system, one.file.id, target) })
    if (one.file.contentType !== 'application/pdf') {
      if (lost && one.was !== 1) {
        lost(one)
        continue
      }
      if (one.page !== 1) refusePage(1)
      await whole()
      continue
    }
    const bytes = await runtime.storage.read(system, source.storeAccountId, source.storageKey, source.sizeBytes)
    if (!bytes) throw new ConflictError('The drawing is missing from the file store; nothing was changed.')
    const { body, of } = await cutPage(bytes, one.page).catch((error: unknown) => {
      // The worker asks nobody: a file that is locked or damaged gives no page, and the print asks.
      if (lost && error instanceof ValidationError) return { body: null, of: 0 }
      throw error
    })
    if (lost && of !== one.was) {
      lost(one)
      continue
    }
    if (of === 1 && body) {
      await whole()
      continue
    }
    if (!body) {
      if (lost) lost(one)
      else refusePage(of)
      continue
    }
    const prepared = await putGeneratedFile(runtime, system, { ...target, kind: 'DOCUMENT', originalName: pageFileName(one.file.originalName, one.page), contentType: 'application/pdf', body, priced: source.priced })
    out.push({ one, of, prepared })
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
  const files = (await caller.withClient((db) => approvedFilesOf(db, order.id))).filter(isDrawing)
  const problems: Issue[] = pages.flatMap((page, index) => (now.lines.some((line) => line.salesOrderLineId === page.salesOrderLineId) ? [] : [{ path: `body/pages/${index}/salesOrderLineId`, message: 'Not a product of this order.' }]))
  if (new Set(pages.map((page) => page.salesOrderLineId)).size !== pages.length) problems.push({ path: 'body/pages', message: 'A product has one page.' })
  if (problems.length > 0) throw new ValidationError('These pages do not fit the order.', problems)
  if (pages.some((page) => !files.some((file) => file.id === page.fileId))) throw refusal('DRAWING_MOVED', MOVED)
  if (pages.some((page) => now.lines.some((line) => line.salesOrderLineId === page.salesOrderLineId && line.own))) throw refusal('OWN_DESIGN', OWN)
  // What stands already is not cut again.
  const wanted = pages.flatMap((page): ToCut[] => {
    const line = now.lines.find((one) => one.salesOrderLineId === page.salesOrderLineId)!
    if (line.page?.fileId === page.fileId && line.page.page === page.page) return []
    const nr = files.findIndex((file) => file.id === page.fileId)
    return [{ lineId: line.salesOrderLineId, file: files[nr]!, nr, page: page.page }]
  })
  if (wanted.length === 0) return now
  const cut = await cutAll(system, order, wanted)
  await command(caller, { name: DRAWING_PAGES_ACTION, idempotencyKey, input: { orderId: order.id, pages: pages.map((page) => ({ ...page })) } }, async (tools) => {
    const current = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { number: true, status: true } })
    if (current.status === 'CANCELLED' || current.status === 'CLOSED') throw new InvalidStateError(`Order ${current.number} is ${current.status}: its drawing changes no more.`)
    const said: { lineId: string; fileId: string; from: string; page: number }[] = []
    // Read again: a yes or a design can have come while the pages were cut.
    const approved = await approvedFilesOf(tools.tx, order.id)
    if (pages.some((page) => !approved.some((file) => file.id === page.fileId))) throw refusal('DRAWING_MOVED', MOVED)
    const before = await cutNow(tools.tx, order.id)
    const designs = await designFilesOf(tools.tx, await goodsLinesOf(tools.tx, order.id))
    if (cut.some(({ one }) => designs.has(one.lineId) && !before.has(one.lineId))) throw refusal('OWN_DESIGN', OWN)
    for (const { one, of, prepared } of cut) {
      const old = before.get(one.lineId)
      if (old) await takeOff(tools, old.fileId, order.partyId, 'Another page of the drawing took its place.')
      const { id } = await recordGeneratedFile(tools, prepared, { category: 'ARTWORK', details: { cutFrom: one.file.id, page: one.page, of, nr: one.nr, files: files.length } })
      said.push({ lineId: one.lineId, fileId: id, from: one.file.id, page: one.page })
    }
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { pages: said } })
    return { said }
  })
  return drawingPages(caller, order.id)
}

// ---- a new drawing got its yes ---------------------------------------------------------------------------------------------------------------

/** The same pages of the new drawing take the place of the old ones; one that is not there any more goes away. Returns how many moved. */
export async function pagesFollowTheYes(system: CommandCaller, orderId: string, cause: string): Promise<number> {
  const facts = await system.withClient(async (db) => {
    const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true, status: true } })
    if (!order || order.status === 'CANCELLED' || order.status === 'CLOSED') return null
    const files = (await approvedFilesOf(db, orderId)).filter(isDrawing)
    if (files.length === 0) return null
    const old = [...(await cutNow(db, orderId))].flatMap(([lineId, { fileId, page }]) => (files.some((file) => file.id === page.from) ? [] : [{ lineId, fileId, page }]))
    return old.length > 0 ? { order, files, old } : null
  })
  if (!facts) return 0
  const { order, files, old } = facts
  const gone = new Set(old.filter((one) => one.page.files !== files.length).map((one) => one.lineId))
  const wanted = old.flatMap((one): ToCut[] => (gone.has(one.lineId) ? [] : [{ lineId: one.lineId, file: files[one.page.nr]!, nr: one.page.nr, page: one.page.page, was: one.page.of }]))
  const cut = await cutAll(system, order, wanted, (one) => gone.add(one.lineId))
  await command(system, { name: DRAWING_PAGES_ACTION, idempotencyKey: `drawing-pages:${cause}`, input: { orderId }, causationId: cause }, async (tools) => {
    const said: { lineId: string; fileId: string | null; from: string | null; page: number }[] = []
    for (const one of old) await takeOff(tools, one.fileId, order.partyId, 'The customer said yes to a new drawing.')
    for (const { one, of, prepared } of cut) {
      const { id } = await recordGeneratedFile(tools, prepared, { category: 'ARTWORK', details: { cutFrom: one.file.id, page: one.page, of, nr: one.nr, files: files.length } })
      said.push({ lineId: one.lineId, fileId: id, from: one.file.id, page: one.page })
    }
    for (const one of old.filter((entry) => gone.has(entry.lineId))) {
      said.push({ lineId: one.lineId, fileId: null, from: null, page: one.page.page })
    }
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { pages: said, newDrawing: true } })
    return { moved: said.length }
  })
  return cut.length + gone.size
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
