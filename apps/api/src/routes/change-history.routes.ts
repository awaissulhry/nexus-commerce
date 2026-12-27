/**
 * Settings › Change history, "Who changed what" beside a channel, and Undo (`services/change-history/`).
 *
 *   GET  /api/change-history             ?kind&q&person&since&until&channel&account&product&page&pageSize
 *   GET  /api/change-history/events      ?type&q&days&page&pageSize — what the shop wrote down about products (`ProductEvent`)
 *   GET  /api/change-history/people      the names for the filter
 *   GET  /api/change-history/export      the same filter as a file
 *   GET  /api/change-history/:id/undo    what an Undo would do, and what it asks first
 *   POST /api/change-history/:id/undo    { yes?: true } → { words }, or 409 with the question
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { viewerOf } from '../lib/auth/viewer.js'
import { listHistory, historyPeople, type HistoryQuery } from '../services/change-history/history.service.js'
import { listProductEvents } from '../services/change-history/product-events.service.js'
import { lookUndo, runUndo } from '../services/change-history/undo.service.js'
import { csv } from '../services/pricing/prices/prices-file.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

const FILE_ROWS = 10_000
type Query = Record<string, string | undefined>
const day = (value: string | undefined): Date | null => { const at = value ? new Date(value) : null; return at && !Number.isNaN(at.getTime()) ? at : null }
const queryOf = (q: Query): HistoryQuery => ({ kind: q.kind, q: q.q?.slice(0, 120), person: q.person, since: day(q.since), until: day(q.until), channel: q.channel, accountId: q.account, product: q.product, page: Number(q.page) || undefined, pageSize: Number(q.pageSize) || undefined })

const changeHistoryRoutes: FastifyPluginAsync = async (app) => {
  const at = '/change-history'
  const idOf = (request: FastifyRequest) => (request.params as { id: string }).id
  app.get(at, async (request) => listHistory(queryOf(request.query as Query), await viewerOf(request)))
  app.get(`${at}/events`, async (request) => {
    const q = request.query as Query
    return listProductEvents({ type: q.type, q: q.q?.slice(0, 120), days: Number(q.days) || undefined, page: Number(q.page) || undefined, pageSize: Number(q.pageSize) || undefined }, await viewerOf(request))
  })
  app.get(`${at}/people`, async () => ({ people: await historyPeople() }))
  app.get(`${at}/export`, async (request, reply) => {
    const viewer = await viewerOf(request), q = queryOf(request.query as Query)
    const lines: Array<Array<string | number | null>> = []
    for (let page = 1; lines.length < FILE_ROWS; page++) {
      const { rows, total } = await listHistory({ ...q, page, pageSize: 200 }, viewer)
      for (const r of rows) for (const c of r.changes) lines.push([r.at, r.title, r.detail, c.label, c.from, c.to, c.currency, r.who.name, r.undo.done ? r.undo.words : ''])
      if (rows.length === 0 || page * 200 >= total) break
    }
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="change-history-${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(csv(['When (UTC)', 'What', 'Detail', 'Field', 'Before', 'After', 'Currency', 'Who', 'Undo'], lines.slice(0, FILE_ROWS)))
  })
  app.get(`${at}/:id/undo`, async (request, reply) => {
    const look = await lookUndo(idOf(request), await viewerOf(request))
    return look.ok === false ? reply.code(look.status).send({ error: look.words }) : look
  })
  app.post(`${at}/:id/undo`, async (request, reply) => {
    const viewer = await viewerOf(request)
    const bulk = { formulaCascade: false, userId: viewer.userId ?? undefined, ip: request.ip, logger: request.log, can: permissionCheckerFor(request), readinessAfterResponse: true } as never
    const answer = await runUndo(idOf(request), { ...viewer, bulk }, (request.body as { yes?: unknown } | null)?.yes === true)
    return answer.ok === false ? reply.code(answer.status).send({ error: answer.words, ...(answer.question ? { question: answer.question } : {}) }) : answer
  })
}

export default changeHistoryRoutes
