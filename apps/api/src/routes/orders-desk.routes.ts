/**
 * Orders › Needs you, All orders and the one order window. Input, right, status codes; the work is in services/orders/ (no
 * database call here).
 *
 *   GET /api/orders/needs-you?chip=&channel=&money=1   every order that waits for somebody, why, and its button
 *   GET /api/orders/all?view=&search=&…           any order: one page and the count of every view (services/orders/all-orders.ts)
 *   GET /api/orders/all/choices                   what the filters offer
 *   GET /api/orders/all/export.csv?…&columns=     the rows of the screen, all pages, as a file (needs orders.export)
 *   GET /api/orders/:id/window                    everything the order window shows when it opens (services/orders/order-window.ts)
 *   GET /api/orders/:id/history                   what happened, newest first
 *   POST /api/orders/:id/change-size              another size is sent: { lineId, toProductId, fromProductId?, way?, reason?, tookOut? }
 *   POST /api/orders/not-taken/:id/{again,by-hand,by-hand/undo}   an order that a channel sent and Nexus could not take in
 *   POST /api/orders/:id/change-size/:changeId/undo   the size before it, until there is a label
 *   POST /api/orders/:id/change-size/look         "Look again": what Shopify did, when its answer was not clear
 *   PUT /api/orders/:id/tax                      the tax data of a company, from its order (customers.edit)
 *   POST /api/orders/bulk-tag                     { orderIds, name, on }: one tag on, or off, these orders
 *   POST /api/orders/bulk-ask                     { act: release | shipped, orderIds }: which of them wait for a person, and why. Changes nothing (orders.view)
 *   GET, POST /api/orders/views · PATCH, DELETE /api/orders/views/:id   a person's own views of All orders (orders.view)
 *
 * Rights (permissions-manifest.ts): the rules of /api/orders (a change needs orders.edit). What a person may not do comes back as a grey button with its
 * reason; what they may not see (money) is not in the answer.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { viewerOf } from '../lib/auth/viewer.js'
import { forExcel } from '../lib/csv.js'
import { logger } from '../utils/logger.js'
import { saveOrderTaxData } from '../services/customers/tax-data.js'
import { allOrders, exportAllOrders, orderChoices } from '../services/orders/all-orders.js'
import { ASK_ACTS, bulkAsk } from '../services/orders/bulk-ask.js'
import { changeSize, lookAtChange, undoChange, type ChangeAnswer } from '../services/orders/change-size/change-size.service.js'
import { needsYou } from '../services/orders/needs-you.js'
import { askAgain } from '../services/orders/not-taken/again.js'
import { doneByHand, undoByHand } from '../services/orders/not-taken/store.js'
import { orderHistory } from '../services/orders/order-history.js'
import { tagOrders } from '../services/orders/order-update.service.js'
import { orderWindow } from '../services/orders/order-window.js'
import { viewRoutes } from './saved-view-persistence.routes.js'

/** A read that breaks says so in words; the reason stands in the log. */
export async function reading<T>(reply: FastifyReply, what: string, work: () => Promise<T>) {
  try { return await work() } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status === 413) return reply.code(413).send({ error: (error as Error).message, code: 'TOO_MANY' })
    logger.error(`orders: ${what} could not be read`, { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: `Nexus could not read ${what}. Try again in a moment.`, code: 'NOT_READ' })
  }
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
/** 200 = done · 202 = Shopify gave no clear answer · 404 / 409 = not changed, and why. */
async function changing(reply: FastifyReply, work: () => Promise<ChangeAnswer>) {
  try {
    const answer = await work()
    if (answer.ok === false) return reply.code(answer.status).send({ error: answer.words, code: answer.code, ...(answer.link ? { link: answer.link } : {}) })
    return reply.code(answer.state === 'DONE' ? 200 : 202).send({ state: answer.state, changeId: answer.changeId, words: answer.words })
  } catch (error) {
    // Nobody is signed in: the server's own answer (403).
    if ((error as { statusCode?: number }).statusCode) throw error
    logger.error('orders: a size could not be changed', { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: 'Nexus could not change the size. Load the order again, look, then try once more.', code: 'NOT_CHANGED' })
  }
}

const ordersDeskRoutes: FastifyPluginAsync = async (app) => {
  viewRoutes(app, '/orders/views', 'orders')
  app.get('/orders/needs-you', async (request, reply) => reading(reply, 'the orders that need you', async () => {
    const q = request.query as Record<string, string | undefined>
    return needsYou(await viewerOf(request), { chip: q.chip || null, channel: q.channel || null, money: q.money === '1' })
  }))

  app.get('/orders/all', async (request, reply) => reading(reply, 'the orders', async () => allOrders(await viewerOf(request), request.query as Record<string, unknown>)))
  app.get('/orders/all/choices', async (_request, reply) => reading(reply, 'the filters', orderChoices))
  app.get('/orders/all/export.csv', async (request, reply) => reading(reply, 'the file', async () => {
    const file = await exportAllOrders(await viewerOf(request), request.query as Record<string, unknown>)
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${file.filename}"`)
    // More orders than one file holds: the page says so instead of a short file that looks whole.
    return reply.header('X-Orders-Rows', String(file.rows)).header('X-Orders-Cut', file.cut ? '1' : '0').send(forExcel(file.body))
  }))

  const gone = { error: 'This order is not here.', code: 'NOT_FOUND' }
  app.get<{ Params: { id: string } }>('/orders/:id/window', async (request, reply) => reading(reply, 'this order', async () => (await orderWindow(request.params.id, await viewerOf(request))) ?? reply.code(404).send(gone)))
  app.get<{ Params: { id: string } }>('/orders/:id/history', async (request, reply) => reading(reply, 'the history of this order', async () => {
    const events = await orderHistory(request.params.id, { chats: (await viewerOf(request)).can('messages.view') })
    return events ? { events } : reply.code(404).send(gone)
  }))

  app.put<{ Params: { id: string } }>('/orders/:id/tax', async (request, reply) => {
    const answer = await saveOrderTaxData(request.params.id, (request.body ?? {}) as Record<string, unknown>, requestUserId(request))
    return reply.code(answer.status).send(answer.body)
  })
  app.post('/orders/bulk-tag', async (request, reply) => {
    const body = (request.body ?? {}) as { orderIds?: unknown; name?: unknown; on?: unknown }
    const ids = Array.isArray(body.orderIds) ? body.orderIds.filter((id): id is string => typeof id === 'string').slice(0, 500) : []
    const name = text(body.name)?.slice(0, 40)
    if (!ids.length || !name) return reply.code(400).send({ error: 'Say which orders, and the name of the tag.', code: 'BAD_INPUT' })
    try { return await tagOrders(ids, name, body.on !== false) } catch (error) {
      logger.error('orders: a tag could not be changed', { error: error instanceof Error ? error.message : String(error) })
      return reply.code(500).send({ error: 'Nexus could not change the tag. Try again.', code: 'NOT_CHANGED' })
    }
  })

  // The question before a button for many orders (services/orders/bulk-ask.ts). A POST because of its long list; it writes nothing.
  app.post('/orders/bulk-ask', async (request, reply) => {
    const body = (request.body ?? {}) as { act?: unknown; orderIds?: unknown }
    const act = ASK_ACTS.find((one) => one === body.act)
    const ids = Array.isArray(body.orderIds) ? body.orderIds.filter((id): id is string => typeof id === 'string' && !!id) : []
    if (!act || !ids.length || ids.length > 500) return reply.code(400).send({ error: 'Say what to do, and with which orders (500 at most).', code: 'BAD_INPUT' })
    return reading(reply, 'which orders wait for you', () => bulkAsk(act, ids))
  })

  // An order that a channel sent and Nexus could not take in (services/orders/not-taken/): "Try again", and "I did it by hand".
  const closed = { error: 'This order does not wait any more: it is in, or somebody did it by hand.', code: 'CLOSED' }
  app.post<{ Params: { id: string } }>('/orders/not-taken/:id/again', async (request, reply) => {
    try { return (await askAgain(request.params.id)) ?? reply.code(409).send(closed) } catch (error) {
      logger.error('orders: an order could not be asked for again', { error: error instanceof Error ? error.message : String(error) })
      return reply.code(500).send({ error: 'Nexus could not try again. Wait a moment, then press once more.', code: 'NOT_TRIED' })
    }
  })
  app.post<{ Params: { id: string } }>('/orders/not-taken/:id/by-hand', async (request, reply) => {
    try { return (await doneByHand(request.params.id, requestUserId(request))) ? { ok: true } : reply.code(409).send(closed) } catch (error) {
      if ((error as { statusCode?: number }).statusCode) throw error
      logger.error('orders: an order done by hand could not be written down', { error: error instanceof Error ? error.message : String(error) })
      return reply.code(500).send({ error: 'Nexus could not write it down. Press once more.', code: 'NOT_CHANGED' })
    }
  })

  app.post<{ Params: { id: string } }>('/orders/not-taken/:id/by-hand/undo', async (request, reply) => {
    try { return (await undoByHand(request.params.id, requestUserId(request))) ? { ok: true } : reply.code(409).send({ error: 'It waits already, or the order is in.', code: 'CLOSED' }) } catch (error) {
      if ((error as { statusCode?: number }).statusCode) throw error
      logger.error('orders: an order done by hand could not be opened again', { error: error instanceof Error ? error.message : String(error) })
      return reply.code(500).send({ error: 'Nexus could not take it back. Press once more.', code: 'NOT_CHANGED' })
    }
  })

  app.post<{ Params: { id: string } }>('/orders/:id/change-size', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    const [lineId, toProductId] = [text(body.lineId), text(body.toProductId)]
    if (!lineId || !toProductId) return reply.code(400).send({ error: 'Say which line, and which size.', code: 'BAD_INPUT' })
    const way = body.way === 'HERE' || body.way === 'SHOP' ? body.way : null
    return changing(reply, () => changeSize({ orderId: request.params.id, lineId, toProductId, fromProductId: text(body.fromProductId), way, reason: text(body.reason), tookOut: body.tookOut === true }, requestUserId(request)))
  })
  app.post<{ Params: { id: string } }>('/orders/:id/change-size/look', async (request, reply) => changing(reply, () => lookAtChange(request.params.id, requestUserId(request))))
  app.post<{ Params: { id: string; changeId: string } }>('/orders/:id/change-size/:changeId/undo', async (request, reply) => changing(reply, () => undoChange({ orderId: request.params.id, changeId: request.params.changeId, tookOut: (request.body as { tookOut?: unknown } | null)?.tookOut === true }, requestUserId(request))))
}
export default ordersDeskRoutes
