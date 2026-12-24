/**
 * The Calendar. Input and status codes only; the work is in services/calendar/.
 *
 *   GET  /api/calendar?from&until        every date between two days (100 at most), "Needs you", what could not be read
 *   GET  /api/calendar/day?day=          what comes every day, as lines with a number
 *   POST /api/calendar/move              { id, from, until?, yes? }: without `yes` the question, with it the move and its Undo
 *   POST /api/calendar/entries           a note or a reminder; PATCH, …/remove and …/put-back for the same
 *
 * Own events are written with /api/fulfillment/replenishment/events, sales with /api/pricing/sales: each area keeps its own door.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { viewerOf } from '../lib/auth/viewer.js'
import { calendar, CalendarError, everyDay } from '../services/calendar/calendar.js'
import { addOwn, changeOwn, move, putBackOwn, removeOwn, type OwnInput } from '../services/calendar/calendar-write.js'

const text = (value: unknown) => (typeof value === 'string' ? value : '')
export default async function calendarRoutes(app: FastifyInstance) {
  const answer = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const body = await work()
      reply.header('Cache-Control', 'private, no-store')
      return body
    } catch (error) {
      if (error instanceof CalendarError) return reply.code(error.status).send({ error: error.message })
      request.log.error({ err: error }, 'calendar: the answer could not be made')
      return reply.code(500).send({ error: request.method === 'GET' ? 'The calendar could not be read.' : 'This did not work. Read the page again before you try once more.' })
    }
  }
  const who = (request: FastifyRequest) => sessionActor(request) ?? null
  app.get<{ Querystring: { from?: string; until?: string } }>('/calendar', (request, reply) => answer(request, reply, async () => calendar(await viewerOf(request), request.query)))
  app.get<{ Querystring: { day?: string } }>('/calendar/day', (request, reply) => answer(request, reply, async () => everyDay(await viewerOf(request), text(request.query.day))))
  app.post('/calendar/move', (request, reply) => answer(request, reply, async () => {
    const b = (request.body ?? {}) as Record<string, unknown>
    return move(await viewerOf(request), { id: text(b.id), from: text(b.from), until: typeof b.until === 'string' ? b.until : null, yes: b.yes === true }, who(request))
  }))
  app.post('/calendar/entries', (request, reply) => answer(request, reply, () => addOwn((request.body ?? {}) as OwnInput, who(request))))
  app.patch<{ Params: { id: string } }>('/calendar/entries/:id', (request, reply) => answer(request, reply, () => changeOwn(request.params.id, (request.body ?? {}) as OwnInput)))
  app.post<{ Params: { id: string } }>('/calendar/entries/:id/remove', (request, reply) => answer(request, reply, () => removeOwn(request.params.id)))
  app.post<{ Params: { id: string } }>('/calendar/entries/:id/put-back', (request, reply) => answer(request, reply, () => putBackOwn(request.params.id)))
}
