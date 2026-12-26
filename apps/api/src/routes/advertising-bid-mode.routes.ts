/**
 * KAPI-B (2026-10-10, Bid page "keyword Auto + goal + max bid") — one keyword's Auto / Manual
 * (services/advertising/bid-mode.service.ts).
 *
 *   POST /api/advertising/bids/:targetId/mode   { mode: 'AUTO' | 'MANUAL' }
 *       → { targetId, campaignId, mode, before, changed, holdId, ended[], undo: { mode }, words }
 *
 *   MANUAL   a person's hold with no end: the bid brain leaves the keyword until he switches it back
 *   AUTO     hand back: his holds of the keyword end, the bid brain runs it again from its next tick
 *   undo     the same route with `undo.mode` puts it back
 *
 *   POST /api/advertising/bids/modes            { changes: [{ targetId, mode }] }  (1 to 200)
 *       → { results: [{ targetId, ok, words, before }] }: the same for many keywords in one request, each line with the checks
 *       and the answer it would have alone. One that is refused stops no other.
 *
 * ads.bids.edit (permissions-manifest.ts, named on its own). 404 a keyword not in this business (the request's workspace,
 * the global workspace hook) · 409 a campaign the bid brain does not run, or Auto while the campaign's pinned bids, a hold
 * on the whole campaign or the Owner's lock of the keyword's bid keeps it Manual (each said with what lifts it) · 400 a
 * body that is not one mode. Nothing is sent to Amazon. Answers are not cached. No Prisma here
 * (scripts/check-route-prisma-ratchet.mjs).
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BID_MODES, setBidMode } from '../services/advertising/bid-mode.service.js'

const PARAMS = z.object({ targetId: z.string().trim().min(1).max(64) })
const BODY = z.object({ mode: z.enum(BID_MODES) }).strict()
const MANY = z.object({ changes: z.array(z.object({ targetId: z.string().trim().min(1).max(64), mode: z.enum(BID_MODES) }).strict()).min(1).max(200) }).strict()

/** The signed-in person (`user:<id>`), as the other Bid page writes name him. */
function personActor(request: FastifyRequest): string {
  const user = (request as { authUser?: { id?: string } }).authUser?.id
  if (user) return `user:${user}`
  const header = request.headers['x-actor-id']
  return typeof header === 'string' && header ? `user:${header}` : 'user:anonymous'
}

const advertisingBidModeRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/advertising/bids/:targetId/mode', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const params = PARAMS.safeParse(request.params ?? {})
    const body = BODY.safeParse(request.body ?? {})
    if (!params.success || !body.success) {
      const issue = (params.success ? null : params.error.issues[0]) ?? (body.success ? null : body.error.issues[0])
      return reply.code(400).send({ error: issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'the body is { mode: "AUTO" | "MANUAL" }' })
    }
    const out = await setBidMode(params.data.targetId, body.data.mode, personActor(request))
    if ('error' in out) return reply.code(out.status).send({ error: out.error })
    return out.data
  })

  fastify.post('/advertising/bids/modes', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const body = MANY.safeParse(request.body ?? {})
    if (!body.success) return reply.code(400).send({ error: 'the body is { changes: [{ targetId, mode: "AUTO" | "MANUAL" }] }, 1 to 200 of them' })
    const actor = personActor(request)
    const results: Array<{ targetId: string; ok: boolean; words: string; before: string | null }> = []
    // One after the other: a hold on a whole campaign is read and written by more than one of them.
    for (const c of body.data.changes) {
      try {
        const out = await setBidMode(c.targetId, c.mode, actor)
        results.push('error' in out ? { targetId: c.targetId, ok: false, words: out.error, before: null } : { targetId: c.targetId, ok: true, words: out.data.words, before: out.data.before })
      } catch (e) {
        request.log.error({ err: e, targetId: c.targetId }, 'bids/modes: one keyword failed')
        results.push({ targetId: c.targetId, ok: false, words: 'Nexus could not save this one. Try again.', before: null })
      }
    }
    return { results }
  })
}

export default advertisingBidModeRoutes
