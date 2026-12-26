/**
 * The page What works over HTTP (services/advertising/works/).
 *
 *   GET  /advertising/works?days=&markets=    AdsWorks: what the judge found of the changes Nexus made alone, as lessons, and the ones that made it worse
 *   POST /advertising/works/back              { ids, look? } → { lines: AdsWorkBack[] }: put those back, each through the judge's own check; `look` writes nothing
 */
import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AdsWorkBack, AdsWorks } from '@nexus/shared/ads-works'
import { worksBack, worksNow } from '../services/advertising/works/works.js'
import { answer, rightsOf } from './advertising-manager.routes.js'

const LOOK = z.object({ days: z.coerce.number().int().refine((n) => n === 30 || n === 90 || n === 365, '30, 90 or 365').default(30), markets: z.string().regex(/^[A-Za-z]{2}(,[A-Za-z]{2})*$/).optional().transform((m) => m?.toUpperCase().split(',') ?? null) })
const BACK = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(50), look: z.boolean().default(false), confirmOwnLimits: z.boolean().default(false) })
const personOf = (request: FastifyRequest): string | null => (request as { authUser?: { id?: string } }).authUser?.id ?? null
/** Pure. The amounts of a bid and a budget, and what the ads took of the sales, leave the answer; how often it helped stays. */
export const worksFor = (w: AdsWorks, adSpend: boolean): AdsWorks => (adSpend ? w : { ...w, worse: w.worse.map((x) => ({ ...x, ...(x.lever === 'place' ? {} : { from: null, to: null }), acosWas: null, acosIs: null })) })
const linesFor = (lines: AdsWorkBack[], adSpend: boolean): AdsWorkBack[] => (adSpend ? lines : lines.map((l) => ({ ...l, from: null, to: null, ...(l.over ? { over: ['It is past a limit you set'] } : {}) })))

const advertisingWorksRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/works', (request, reply) => answer(reply, LOOK, request.query, async (q) => worksFor(await worksNow(q), rightsOf(request).adSpend)))
  app.post('/advertising/works/back', (request, reply) => answer(reply, BACK, request.body, async (b) => {
    const person = personOf(request)
    if (!person && !b.look) { void reply.code(403); return { error: 'Only a person who is signed in can put a change back.' } }
    return { lines: linesFor((await worksBack(b.ids, b.look, `user:${person ?? 'look'}`, randomUUID(), b.confirmOwnLimits)).lines, rightsOf(request).adSpend) }
  }))
}

export default advertisingWorksRoutes
