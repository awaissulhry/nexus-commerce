/**
 * Buying — the routes of the Purchase orders and Suppliers pages. The older routes of a purchase order stay in
 * fulfillment.routes.ts. Rights: the paths stand under /fulfillment/purchase-orders (po.view, po.create) and
 * /fulfillment/suppliers (suppliers.view, suppliers.manage) in permissions-manifest.ts. Money leaves the answer of everybody
 * without its right (services/buying/buying-money.ts, read by the filter of all answers: lib/auth/answer-money.ts), refusals too.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { BuyingError } from '../services/buying/buying-error.js'
import { buying, mayApproveOrders, mayCopyLink, maySeeSupplierMoney, pressKey } from '../services/buying/buying-routes.js'
import { acceptNewDate, cancelOrder, changeSentOrder, reopenDeclined, type ChangeHead, type ChangeLine } from '../services/buying/change-order.js'
import { mailIn, setTheirNumber } from '../services/buying/edit-draft.js'
import { readOldPrices, sayOldPrices } from '../services/buying/old-prices.js'
import { readOrderCosts, saveInvoice, saveOrderCosts, type SaveCosts, type SaveInvoice } from '../services/buying/order-costs.js'
import { addInvoiceFile, INVOICE_MAX_BYTES, openOrderFile, removeInvoiceFile } from '../services/buying/order-files.js'
import { listOrders, type ListQuery } from '../services/buying/order-list.js'
import { placeOrders, planOrders, type PlaceBlock, type PlanInput } from '../services/buying/order-plan.js'
import { readOrderWindow } from '../services/buying/order-window.js'
import { markLooked, robotPrices } from '../services/buying/price-check.js'
import { answerHeard } from '../services/buying/public-order.js'
import { listRepeats, repeatOrder, restoreRepeat, setRepeatEvery, type RepeatEvery } from '../services/buying/repeat-orders.js'
import { orderLink, remindApprover, sendAgain, sendMany, toldByHand } from '../services/buying/send-order.js'
import { makeMainContact, readSupplierWindow } from '../services/buying/supplier-window.js'
import { listSupplierBoard, readSupplierProducts, savePriceList, saveSupplierCosts, type CostRow, type PriceListNote } from '../services/buying/supplier-board.js'
import { fileHeaders } from '../services/messages/sources/open-file.js'

const ORDERS = '/fulfillment/purchase-orders'
const SUPPLIERS = '/fulfillment/suppliers'
const idOf = (request: FastifyRequest) => (request.params as { id: string }).id
const body = <T,>(request: FastifyRequest) => (request.body && typeof request.body === 'object' ? request.body : {}) as Partial<T>
const actor = (request: FastifyRequest) => sessionActor(request) ?? null
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v).slice(0, 2000) : [])

const buyingRoutes: FastifyPluginAsync = async (fastify) => {
  // ── the list, the Order window, one press for many
  fastify.get(`${ORDERS}/board`, async (request, reply) => buying(reply, async () => listOrders((request.query ?? {}) as ListQuery, { mayMoney: await maySeeSupplierMoney(request) })))
  fastify.get(`${ORDERS}/price-check`, async (_request, reply) => buying(reply, () => robotPrices()))
  fastify.post(`${ORDERS}/price-check/looked`, async (request, reply) => buying(reply, () => markLooked(texts(body<{ orderIds: string[] }>(request).orderIds), actor(request))))
  // Everything that waits to be ordered, for a page that reads it again and again.
  fastify.get(`${ORDERS}/plan`, async (request, reply) => buying(reply, async () => planOrders({}, { mayApprove: await mayApproveOrders(request) })))
  fastify.post(`${ORDERS}/plan`, async (request, reply) => buying(reply, async () => {
    const input = body<PlanInput>(request), named = (ids: unknown) => (ids === undefined || ids === null ? undefined : texts(ids))
    return planOrders({ productIds: named(input.productIds), supplierIds: named(input.supplierIds), orderIds: named(input.orderIds), again: input.again === true, listId: typeof input.listId === 'string' ? input.listId : undefined, quantities: input.quantities && typeof input.quantities === 'object' ? input.quantities : undefined, forSupplier: input.forSupplier && typeof input.forSupplier.supplierId === 'string' ? input.forSupplier : undefined }, { mayApprove: await mayApproveOrders(request) })
  }))
  fastify.post(`${ORDERS}/place`, async (request, reply) => buying(reply, async () => {
    const input = body<{ action: 'send' | 'draft'; blocks: PlaceBlock[]; source: string }>(request)
    return placeOrders({ action: input.action!, blocks: input.blocks!, source: input.source }, { actor: actor(request), mayApprove: await mayApproveOrders(request), pressKey: pressKey(request, 'place') })
  }))
  fastify.post(`${ORDERS}/send`, async (request, reply) => buying(reply, async () => {
    const { ids: named, seen } = body<{ ids: string[]; /** The version of each order as the page shows it: a yes counts for those numbers. */ seen: Record<string, number> }>(request), ids = texts(named)
    if (!ids.length || ids.length > 100) throw new BuyingError('BAD_INPUT', 'Tick 1 to 100 orders.', 400)
    return { results: await sendMany(ids, { actor: actor(request), mayApprove: await mayApproveOrders(request), ...(seen && typeof seen === 'object' ? { seen } : {}) }) }
  }))

  // ── one order
  fastify.get(`${ORDERS}/:id/window`, async (request, reply) => buying(reply, async () => readOrderWindow(idOf(request), { mayApprove: await mayApproveOrders(request), mayLink: await mayCopyLink(request), mayMoney: await maySeeSupplierMoney(request) })))
  fastify.post(`${ORDERS}/:id/send-again`, async (request, reply) => buying(reply, () => {
    const { emailTo } = body<{ emailTo: string | null }>(request)
    return sendAgain(idOf(request), { actor: actor(request), ...(emailTo !== undefined ? { emailTo: mailIn(emailTo) } : {}) })
  }))
  // Saved lists with their clock ("Repeat orders").
  fastify.get(`${ORDERS}/repeat`, async (request, reply) => buying(reply, () => listRepeats((request.query as { deleted?: string }).deleted === 'true')))
  fastify.post(`${ORDERS}/:id/repeat`, async (request, reply) => buying(reply, () => repeatOrder(idOf(request), body<{ name: string; every: RepeatEvery | null }>(request), actor(request))))
  fastify.put(`${ORDERS}/repeat/:id/every`, async (request, reply) => buying(reply, () => setRepeatEvery(idOf(request), body<{ every: RepeatEvery | null }>(request).every ?? null, actor(request))))
  fastify.post(`${ORDERS}/repeat/:id/restore`, async (request, reply) => buying(reply, () => restoreRepeat(idOf(request))))
  // The supplier answered by phone or chat: a person writes it down.
  fastify.post(`${ORDERS}/:id/heard`, async (request, reply) => buying(reply, () => answerHeard(idOf(request), body<{ yes: boolean; date: string; reason: string }>(request), actor(request))))
  fastify.put(`${ORDERS}/:id/their-number`, async (request, reply) => buying(reply, () => setTheirNumber(idOf(request), body<{ number: string | null }>(request).number)))
  fastify.post(`${ORDERS}/:id/remind`, async (request, reply) => buying(reply, () => remindApprover(idOf(request))))
  fastify.post(`${ORDERS}/:id/link`, async (request, reply) => buying(reply, async () => {
    if (!(await mayCopyLink(request))) throw new BuyingError('NO_RIGHT', 'The supplier\'s link shows every price and answers for the supplier. Only a person who may see what you pay can copy it. Press "Send again", or ask them.', 403)
    return orderLink(idOf(request), actor(request))
  }))
  fastify.post(`${ORDERS}/:id/sent-by-hand`, async (request, reply) => buying(reply, async () => {
    if (!(await toldByHand(idOf(request), actor(request)))) throw new BuyingError('NOT_READY', 'Only an approved order that did not leave yet, or a change they do not know yet, is marked as sent.')
    return { ok: true }
  }))
  fastify.post(`${ORDERS}/:id/change`, async (request, reply) => buying(reply, async () => {
    const input = body<{ version: number; items: ChangeLine[]; head: ChangeHead; reason: string }>(request)
    if (typeof input.version !== 'number' || !Array.isArray(input.items)) throw new BuyingError('BAD_INPUT', 'The version and the lines are missing.', 400)
    return changeSentOrder(idOf(request), { version: input.version, items: input.items, head: input.head, reason: input.reason }, { actor: actor(request), mayApprove: await mayApproveOrders(request) })
  }))
  fastify.post(`${ORDERS}/:id/accept-date`, async (request, reply) => buying(reply, () => acceptNewDate(idOf(request))))
  fastify.post(`${ORDERS}/:id/cancel`, async (request, reply) => buying(reply, () => cancelOrder(idOf(request), body<{ reason: string }>(request), actor(request))))
  fastify.post(`${ORDERS}/:id/reopen`, async (request, reply) => buying(reply, () => reopenDeclined(idOf(request))))

  // ── costs and invoice
  fastify.get(`${ORDERS}/:id/costs`, async (request, reply) => buying(reply, () => readOrderCosts(idOf(request))))
  fastify.put(`${ORDERS}/:id/costs`, async (request, reply) => buying(reply, () => saveOrderCosts(idOf(request), body<SaveCosts>(request), actor(request))))
  fastify.put(`${ORDERS}/:id/invoice`, async (request, reply) => buying(reply, () => saveInvoice(idOf(request), body<SaveInvoice>(request), actor(request))))
  fastify.post(`${ORDERS}/:id/invoice/file`, async (request, reply) => buying(reply, async () => {
    const upload = request as unknown as { file: (options: { limits: { fileSize: number } }) => Promise<{ filename: string; toBuffer: () => Promise<Buffer> } | undefined> }
    if (!request.isMultipart?.()) throw new BuyingError('BAD_INPUT', 'Choose a file first.', 400)
    const file = await upload.file({ limits: { fileSize: INVOICE_MAX_BYTES } })
    if (!file) throw new BuyingError('BAD_INPUT', 'Choose a file first.', 400)
    const bytes = await file.toBuffer().catch(() => { throw new BuyingError('TOO_BIG', 'A file may have at most 20 MB.', 413) })
    return addInvoiceFile(idOf(request), { bytes, name: file.filename }, actor(request))
  }))
  fastify.delete(`${ORDERS}/:id/invoice/file`, async (request, reply) => buying(reply, () => removeInvoiceFile(idOf(request))))
  fastify.get(`${ORDERS}/files/:id`, async (request, reply) => buying(reply, async () => {
    const file = await openOrderFile(idOf(request), { mayMoney: await maySeeSupplierMoney(request) })
    reply.headers(fileHeaders(file.bytes, file.name))
    return file.bytes
  }))

  // ── suppliers
  fastify.get(`${SUPPLIERS}/board`, async (request, reply) => buying(reply, async () => listSupplierBoard((request.query ?? {}) as Record<string, string>, { mayMoney: await maySeeSupplierMoney(request) })))
  fastify.get(`${SUPPLIERS}/:id/products-and-costs`, async (request, reply) => buying(reply, () => readSupplierProducts(idOf(request))))
  // Prices from before: stored as euro at a supplier who sells in another currency. One press says what they are.
  fastify.get(`${SUPPLIERS}/:id/old-prices`, async (request, reply) => buying(reply, () => readOldPrices(idOf(request))))
  fastify.post(`${SUPPLIERS}/:id/old-prices`, async (request, reply) => buying(reply, async () => {
    if (!(await maySeeSupplierMoney(request))) throw new BuyingError('NO_RIGHT', 'Only a person who may see what you pay can say what these prices are.', 403)
    return sayOldPrices(idOf(request), body<{ is: string; count: number }>(request), actor(request))
  }))
  fastify.get(`${SUPPLIERS}/:id/window`, async (request, reply) => buying(reply, () => readSupplierWindow(idOf(request))))
  fastify.post(`${SUPPLIERS}/:id/contacts/:contactId/main`, async (request, reply) => buying(reply, () => makeMainContact(idOf(request), (request.params as { contactId: string }).contactId)))
  fastify.put(`${SUPPLIERS}/:id/price-list`, async (request, reply) => buying(reply, () => savePriceList(idOf(request), body<{ file: Partial<PriceListNote>; askFirst: boolean }>(request))))
  fastify.put(`${SUPPLIERS}/:id/products-and-costs`, async (request, reply) => buying(reply, () => saveSupplierCosts(idOf(request), body<{ rows: CostRow[] }>(request).rows ?? [], actor(request))))
}
export default buyingRoutes
