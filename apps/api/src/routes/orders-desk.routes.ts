/**
 * Orders › Needs you, All orders and the one order window. Input, right, status codes; the work is in services/orders/ (no
 * database call here).
 *
 *   GET /api/orders/needs-you?chip=&channel=     every order that waits for somebody, why, and its button
 *   GET /api/orders/all?view=&search=&…           any order: one page and the count of every view (services/orders/all-orders.ts)
 *   GET /api/orders/all/choices                   what the filters offer
 *   GET /api/orders/all/export.csv?…&columns=     the rows of the screen, all pages, as a file (needs orders.export)
 *   GET /api/orders/:id/window                    everything the order window shows when it opens (services/orders/order-window.ts)
 *   GET /api/orders/:id/history                   what happened, newest first
 *
 * Rights (permissions-manifest.ts): the rules of /api/orders. What a person may not do comes back as a grey button with its
 * reason; what they may not see (money) is not in the answer.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { viewerOf } from '../lib/auth/viewer.js'
import { logger } from '../utils/logger.js'
import { allOrders, exportAllOrders, orderChoices } from '../services/orders/all-orders.js'
import { needsYou } from '../services/orders/needs-you.js'
import { orderHistory } from '../services/orders/order-history.js'
import { orderWindow } from '../services/orders/order-window.js'

/** A read that breaks says so in words; the reason stands in the log. */
export async function reading<T>(reply: FastifyReply, what: string, work: () => Promise<T>) {
  try { return await work() } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status === 413) return reply.code(413).send({ error: (error as Error).message, code: 'TOO_MANY' })
    logger.error(`orders: ${what} could not be read`, { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: `Nexus could not read ${what}. Try again in a moment.`, code: 'NOT_READ' })
  }
}

const ordersDeskRoutes: FastifyPluginAsync = async (app) => {
  app.get('/orders/needs-you', async (request, reply) => reading(reply, 'the orders that need you', async () => {
    const q = request.query as Record<string, string | undefined>
    return needsYou(await viewerOf(request), { chip: q.chip || null, channel: q.channel || null })
  }))

  app.get('/orders/all', async (request, reply) => reading(reply, 'the orders', async () => allOrders(await viewerOf(request), request.query as Record<string, unknown>)))
  app.get('/orders/all/choices', async (_request, reply) => reading(reply, 'the filters', orderChoices))
  app.get('/orders/all/export.csv', async (request, reply) => reading(reply, 'the file', async () => {
    const file = await exportAllOrders(await viewerOf(request), request.query as Record<string, unknown>)
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${file.filename}"`)
    // More orders than one file holds: the page says so instead of a short file that looks whole.
    return reply.header('X-Orders-Rows', String(file.rows)).header('X-Orders-Cut', file.cut ? '1' : '0').send(file.body)
  }))

  const gone = { error: 'This order is not here.', code: 'NOT_FOUND' }
  app.get<{ Params: { id: string } }>('/orders/:id/window', async (request, reply) => reading(reply, 'this order', async () => (await orderWindow(request.params.id, await viewerOf(request))) ?? reply.code(404).send(gone)))
  app.get<{ Params: { id: string } }>('/orders/:id/history', async (request, reply) => reading(reply, 'the history of this order', async () => {
    const events = await orderHistory(request.params.id, { chats: (await viewerOf(request)).can('messages.view') })
    return events ? { events } : reply.code(404).send(gone)
  }))
}
export default ordersDeskRoutes
