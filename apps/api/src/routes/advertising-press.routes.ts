/**
 * Many changes of one page (the Ad Manager, Suggestions) as ONE press of a person (services/advertising/person-window.ts).
 *
 *   POST /advertising/press   { stopWindow: 'person', pressId?, requests: [{ method, path, body }] }
 *                           → { answers: [{ status, body }], pressId, stopUntil }      the answers stand in the order of the requests
 *
 * "20 campaigns: budget and places" is 40 writes of routes that each take one thing. Sent one by one they were 40 presses: each
 * left at its own time, and a stop could come too late for the first and in time for the last. Here all of them are queued in one
 * press: they leave together, and one stop takes all of them back, or none.
 *
 * It does nothing itself. Every request goes to its own route, with the person's own session, so the rights, the limits, the
 * reasons and the change log are the ones of that route. Only the routes named here, and only changes that can wait: a stop (pause,
 * archive, sleep) must not wait for the others, so it is sent by itself.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { inPersonsWindow, personsWindow, pressHooks } from '../services/advertising/person-window.js'
import { stopWords } from '../services/advertising/press-record.js'

/** One change of one campaign (or its places), ad group, ad or keyword; many bids; a yes to questions of the rules, the goals and to ideas. */
const ROUTES: ReadonlyArray<readonly ['PATCH' | 'POST', RegExp]> = [
  ['PATCH', /^\/api\/advertising\/campaigns\/[\w-]{1,100}(\/placements)?$/],
  ['PATCH', /^\/api\/advertising\/(ad-groups|product-ads|ad-targets)\/[\w-]{1,100}$/],
  ['POST', /^\/api\/advertising\/ad-targets\/bulk-bid$/],
  ['POST', /^\/api\/advertising\/(suggestions|ai-decisions)\/bulk$/],
  ['POST', /^\/api\/advertising\/today\/ideas$/],
]
export const PRESS_MOST = 500
const AT_A_TIME = 4
const BODY = z.object({
  stopWindow: z.literal('person'),
  requests: z.array(z.object({ method: z.enum(['PATCH', 'POST']), path: z.string().max(200), body: z.record(z.string(), z.unknown()) })
    .refine((r) => ROUTES.some(([method, path]) => method === r.method && path.test(r.path)), { message: 'not a change that can be part of a press' })
    .refine((r) => r.body.applyImmediately !== true, { message: 'a change that goes at once is sent by itself' })).min(1).max(PRESS_MOST),
})

/** Said by the connection or meant for this answer only; all others (session, business, the page's token) go on to the route. */
const NOT_ON = new Set(['connection', 'content-length', 'content-type', 'transfer-encoding', 'accept-encoding', 'expect', 'if-none-match', 'idempotency-key'])
const headersOf = (request: FastifyRequest) => Object.fromEntries(Object.entries(request.headers).filter(([k, v]) => v !== undefined && !NOT_ON.has(k)))

const advertisingPressRoutes: FastifyPluginAsync = async (app) => {
  pressHooks(app)
  app.post('/advertising/press', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const asked = BODY.safeParse(request.body)
    if (!asked.success) { const i = asked.error.issues[0]; return reply.code(400).send({ ok: false, error: 'press_invalid', message: i ? `${i.path.join('.') || 'press'}: ${i.message}` : 'not a press' }) }
    const { requests } = asked.data, headers = headersOf(request)
    const answers = new Array<{ status: number; body: unknown }>(requests.length)
    // The whole act waits: the routes are not told so one by one, or each would be a press of its own.
    await inPersonsWindow({ stopWindow: 'person' }, async () => {
      let next = 0
      const work = async () => {
        for (let i = next++; i < requests.length; i = next++) {
          const { method, path, body } = requests[i]!, press = personsWindow()?.press
          if (press?.stopped) { answers[i] = { status: 409, body: { ok: false, error: 'press_stopped', message: stopWords(press) } }; continue }
          const { stopWindow: _, pressId: __, ...own } = body
          try {
            const r = await app.inject({ method, url: path, headers, remoteAddress: request.ip, payload: own })
            answers[i] = { status: r.statusCode, body: r.payload ? JSON.parse(r.payload) : null }
          } catch (error) {
            request.log.warn({ err: error, path }, '[ads-press] a change of a press had no answer')
            answers[i] = { status: 500, body: null }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(AT_A_TIME, requests.length) }, work))
    })
    return { answers }
  })
}

export default advertisingPressRoutes
