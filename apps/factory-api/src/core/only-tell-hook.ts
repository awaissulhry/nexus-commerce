import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Clock } from '@nexus/factory-domain/ports/clock'
import { errorBodyFor } from './errors'
import { behindClosedDoors, type Asking } from './only-tell'
import { isUnsafeMethod } from './security'

/** The sign of a request that only asks what was done (./only-tell.ts). */
export const ASKED_AGAIN_HEADER = 'x-asked-again'
/** The browser asks after a second. Longer ago is no lost answer of a moment, and only the newest receipts are looked through (their end stands in the index). */
export const ASKED_WITHIN_MS = 5 * 60_000
/** "Too early": also what the browser's client takes for "nobody has looked yet". */
const NOT_KNOWN = 425

declare module 'fastify' {
  interface FastifyRequest {
    onlyAsks: Asking | null
  }
}

const notKnown = (request: FastifyRequest): string => JSON.stringify(errorBodyFor('not_ready', String(request.id), 'It is not known whether this was done.'))

/** `wasDone`: whether this request's id has a receipt of this person of the last minutes (command.ts). */
export function installOnlyTell(app: FastifyInstance, clock: Clock, wasDone: (request: FastifyRequest, since: Date) => Promise<boolean>): void {
  app.decorateRequest('onlyAsks', null)
  // With a callback: what runs inside it, the handler too, keeps the sign.
  app.addHook('preHandler', (request: FastifyRequest, reply: FastifyReply, done) => {
    if (request.headers[ASKED_AGAIN_HEADER] === undefined || !isUnsafeMethod(request.method)) return done()
    const now: Asking = { refused: false }
    request.onlyAsks = now
    behindClosedDoors(now, () => {
      wasDone(request, new Date(clock.now().getTime() - ASKED_WITHIN_MS)).then(
        (yes) => {
          if (yes) return done()
          now.refused = true
          void reply.code(NOT_KNOWN).type('application/json; charset=utf-8').send(notKnown(request))
        },
        (error: Error) => done(error),
      )
    })
  })
  app.addHook('onSend', async (request, reply, payload) => {
    if (!request.onlyAsks?.refused) return payload
    void reply.code(NOT_KNOWN).type('application/json; charset=utf-8').removeHeader('content-length')
    return notKnown(request)
  })
}
