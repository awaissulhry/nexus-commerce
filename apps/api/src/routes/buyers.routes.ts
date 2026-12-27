/**
 * Orders › Buyers. Input, right, status codes; the work is in services/customers/ (no database call here).
 *
 *   GET  /api/buyers?view=&search=&…      the list, the count of every view, and how many are only on Amazon
 *   GET  /api/buyers/export.csv?…         the rows of the screen as a file (customers.export)
 *   GET  /api/buyers/:id                  one buyer
 *   PUT  /api/buyers/:id/decision         { decision: SAFE | CHECK | BLOCKED | null }: "can we ship to them?"
 *   PUT  /api/buyers/:id/tax              the tax data; their orders without an invoice take it over
 *   POST /api/buyers/join                 { into, ids }: two into one     POST /api/buyers/:id/apart: the way back
 *   GET, POST /api/buyers/views · PATCH, DELETE /api/buyers/views/:id     a person's own views of Buyers (customers.view)
 *
 * Tags and notes: the routes of /api/customers (one row, two pages). Rights: customers.view reads, customers.edit writes.
 */
import type { FastifyPluginAsync } from 'fastify'
import type { BuyerDecision } from '@nexus/shared/buyers'
import { requestUserId } from '../lib/auth/request-permission.js'
import { viewerOf } from '../lib/auth/viewer.js'
import { forExcel } from '../lib/csv.js'
import { buyerDetail, buyersList, exportBuyers } from '../services/customers/buyers.js'
import { setManualReviewState } from '../services/customers/customer-update.service.js'
import { joinBuyers, takeApart } from '../services/customers/join-buyers.js'
import { saveTaxData } from '../services/customers/tax-data.js'
import { reading } from './orders-desk.routes.js'
import { viewRoutes } from './saved-view-persistence.routes.js'

type Id = { Params: { id: string } }
const STATE: Record<BuyerDecision, string> = { SAFE: 'APPROVED', CHECK: 'PENDING', BLOCKED: 'REJECTED' }
const gone = { error: 'This buyer is not here.', code: 'NOT_FOUND' }

const buyersRoutes: FastifyPluginAsync = async (app) => {
  viewRoutes(app, '/buyers/views', 'buyers')
  app.get('/buyers', async (request, reply) => reading(reply, 'the buyers', async () => buyersList(request.query as Record<string, unknown>, await viewerOf(request))))
  app.get('/buyers/export.csv', async (request, reply) => reading(reply, 'the file', async () => {
    const file = await exportBuyers(request.query as Record<string, unknown>, await viewerOf(request))
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${file.filename}"`).send(forExcel(file.body))
  }))
  app.get<Id>('/buyers/:id', async (request, reply) => reading(reply, 'this buyer', async () => (await buyerDetail(request.params.id, await viewerOf(request))) ?? reply.code(404).send(gone)))

  app.put<Id>('/buyers/:id/decision', async (request, reply) => {
    const decision = (request.body as { decision?: unknown } | null)?.decision
    if (decision !== null && !(typeof decision === 'string' && decision in STATE)) return reply.code(400).send({ error: 'Say Safe, Check first or Blocked.', code: 'BAD_INPUT' })
    const viewer = await viewerOf(request)
    if (!(await buyerDetail(request.params.id, viewer))) return reply.code(404).send(gone)
    await setManualReviewState(request.params.id, decision === null ? null : STATE[decision as BuyerDecision], requestUserId(request))
    return buyerDetail(request.params.id, viewer)
  })
  app.put<Id>('/buyers/:id/tax', async (request, reply) => {
    // `orderId`: the order whose invoice waits, as the page shows it; it takes the data also when it has left.
    const { orderId, ...tax } = (request.body ?? {}) as Record<string, unknown>
    const answer = await saveTaxData(request.params.id, tax, requestUserId(request), { orderId: typeof orderId === 'string' ? orderId : null })
    return reply.code(answer.status).send(answer.body)
  })
  app.post('/buyers/join', async (request, reply) => {
    const body = (request.body ?? {}) as { into?: unknown; ids?: unknown }
    const answer = await joinBuyers(typeof body.into === 'string' ? body.into : '', Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : [], requestUserId(request))
    return reply.code(answer.status).send(answer.body)
  })
  app.post<Id>('/buyers/:id/apart', async (request, reply) => {
    const answer = await takeApart(request.params.id, requestUserId(request))
    return reply.code(answer.status).send(answer.body)
  })
}
export default buyersRoutes
