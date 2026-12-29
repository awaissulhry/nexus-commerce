/**
 * Messages › Settings — "Answers from Nexus go out": one switch per channel, per business, born Off. Input and status codes; the work is in
 * services/messages/way-switch.ts.
 *
 *   GET   /api/messages/ways            one line per channel: on or off, since when, by whom, what stands in the way
 *   GET   /api/messages/ways/:way       what starts with "On" and what stays, with today's numbers (messages.manage: only who may press)
 *   POST  /api/messages/ways/:way       { on: true, readAt } or { on: false } → { way, back }: `back` messages are drafts again
 *
 * Right (permissions-manifest.ts): messages.manage for the window and for Off, messages.view for the lines. On is for an owner alone: from then
 * on words reach buyers.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { resolvePermissions } from '../lib/auth/rbac.js'
import { requestUserId } from '../lib/auth/request-permission.js'
import { answering, bodyOf } from '../services/messages/route-answer.js'
import { readWayAsk, readWays, switchWay, wayIn } from '../services/messages/way-switch.js'

const isOwner = async (request: FastifyRequest): Promise<boolean> => !!request.authUser && (request.__rbacResolved ?? await resolvePermissions(request.authUser)).isOwner
type Way = { Params: { way: string } }
const messageWaysRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/ways', async (_request, reply) => answering(reply, 'the switches of the channels', () => readWays()))
  app.get<Way>('/messages/ways/:way', async (request, reply) => answering(reply, 'what a switch starts', () => readWayAsk(wayIn(request.params.way))))
  app.post<Way>('/messages/ways/:way', async (request, reply) => answering(reply, 'a switch of a channel', async () => switchWay(wayIn(request.params.way), bodyOf(request), { actor: requestUserId(request), isOwner: await isOwner(request) })))
}
export default messageWaysRoutes
