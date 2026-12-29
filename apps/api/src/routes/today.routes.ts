/**
 * Today (Home). Input and status codes; the work is in services/today/ (no database call here). Four small answers, so that the
 * page shows each part as soon as it is there, and one that breaks takes nothing else with it.
 *
 *   GET /api/today              the list of work, "All good", the first waiting orders, the next 7 days
 *   GET /api/today/sales        today, yesterday, this month, 14 days; the profit for a person who may see money
 *   GET /api/today/channels     one line per account
 *   GET, PUT /api/today/layout  { order, hidden }: what THIS person sees
 *   GET /api/today/setup        "What is left to set up": one next step; only an owner gets one. POST /api/today/setup/later: not for a week
 *
 * "What happened" is GET /api/notifications (exists). Right: pages.dashboard; each line asks the right of its own area.
 */
import type { FastifyPluginAsync } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { viewerOf } from '../lib/auth/viewer.js'
import { setupLater, setupLeft } from '../services/setup-left/setup-left.service.js'
import { todayChannels, todaySales } from '../services/today/sales.js'
import { readLayout, saveLayout, today } from '../services/today/today.js'
import { reading } from './orders-desk.routes.js'

const todayRoutes: FastifyPluginAsync = async (app) => {
  app.get('/today', async (request, reply) => reading(reply, 'what waits today', async () => today(await viewerOf(request))))
  app.get('/today/sales', async (request, reply) => reading(reply, 'the sales', async () => todaySales(await viewerOf(request))))
  app.get('/today/channels', async (_request, reply) => reading(reply, 'the channels', () => todayChannels()))
  app.get('/today/setup', async (request, reply) => reading(reply, 'what is left to set up', async () => {
    const viewer = await viewerOf(request)
    return viewer.isOwner ? setupLeft(viewer.userId) : { next: null, left: 0 }
  }))
  app.post('/today/setup/later', async (request, reply) => {
    const viewer = await viewerOf(request)
    return viewer.isOwner && viewer.userId ? setupLater(viewer.userId) : reply.code(403).send({ error: 'Only an owner sees this.' })
  })
  app.get('/today/layout', async (request, reply) => reading(reply, 'your layout', () => readLayout(requestUserId(request))))
  app.put('/today/layout', async (request) => saveLayout(requestUserId(request), (request.body ?? {}) as { order?: unknown; hidden?: unknown }))
}
export default todayRoutes
