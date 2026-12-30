import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { said, ARRIVED_PATH, ARRIVED_WORDS } from '@nexus/factory-domain/core/errors'
import type { Clock } from '@nexus/factory-domain/ports/clock'
import type { DoneSince } from './command'
import { errorBodyFor, STATUS_OF } from './errors'
import { REQUEST_ID_HEADER } from './ids'
import { duringWrite, requestOf, type Asking } from './only-tell'
import { isUnsafeMethod } from './security'

/** The sign of a request that only asks what was done (./only-tell.ts). */
export const ASKED_AGAIN_HEADER = 'x-asked-again'
/** The browser asks after a second. Longer ago is no lost answer of a moment, and only the newest receipts are looked through (their end stands in the index). */
export const ASKED_WITHIN_MS = 5 * 60_000
/** "Too early": also what the browser's client takes for "nobody has looked yet". */
const NOT_KNOWN = 425

declare module 'fastify' {
  interface FastifyRequest {
    onlyAsks: (Asking & { done: DoneSince | null }) | null
  }
}

const notKnown = (request: FastifyRequest): string => JSON.stringify(errorBodyFor('not_ready', String(request.id), said('It is not known whether this was done.', 'Non si sa se è stato fatto: ricarica la pagina e controlla.')))
const arrived = (request: FastifyRequest): string =>
  JSON.stringify(errorBodyFor('invalid_state', String(request.id), ARRIVED_WORDS.en, [{ path: ARRIVED_PATH, message: ARRIVED_WORDS.en, words: ARRIVED_WORDS }], ARRIVED_WORDS))

/** The handler said no because of what it saw before it came to a command: a state that is over, or what was taken away is no longer there. */
const saidNoByState = (request: FastifyRequest, reply: FastifyReply): boolean => reply.statusCode === 409 || (reply.statusCode === 404 && request.method === 'DELETE')

/** `senderOf`: who is signed in. `wasDone`: what this very request did for this person in the last minutes (command.ts); null: nothing that is known. */
export function installOnlyTell(app: FastifyInstance, clock: Clock, senderOf: (request: FastifyRequest) => string | null, wasDone: (request: FastifyRequest, of: string, since: Date) => Promise<DoneSince | null>): void {
  app.decorateRequest('onlyAsks', null)
  // With a callback: what runs inside it, the handler too, knows which request it works for, and whether that only asks.
  app.addHook('preHandler', (request: FastifyRequest, reply: FastifyReply, done) => {
    if (!isUnsafeMethod(request.method)) return done()
    const [of, actorId] = [requestOf(request.method, request.url), senderOf(request)]
    if (request.headers[ASKED_AGAIN_HEADER] === undefined) return duringWrite({ of, actorId, asking: null }, done)
    const now = { refused: false, toldAgain: false, done: null as DoneSince | null }
    request.onlyAsks = now
    duringWrite({ of, actorId, asking: now }, () => {
      wasDone(request, of, new Date(clock.now().getTime() - ASKED_WITHIN_MS)).then(
        (did) => {
          now.done = did
          if (did) {
            // The history has the first request's number, and "Undo" goes by it (platform/shell/undo-keep.ts).
            void reply.header(REQUEST_ID_HEADER, did.requestId)
            return done()
          }
          now.refused = true
          void reply.code(NOT_KNOWN).type('application/json; charset=utf-8').send(notKnown(request))
        },
        (error: Error) => done(error),
      )
    })
  })
  app.addHook('onSend', async (request, reply, payload) => {
    const now = request.onlyAsks
    if (!now) return payload
    const says = now.refused ? { status: NOT_KNOWN, body: notKnown } : now.done?.exactly && !now.toldAgain && saidNoByState(request, reply) ? { status: STATUS_OF.invalid_state, body: arrived } : null
    if (!says) return payload
    // "It arrived" keeps the number of the request that did it: the page knows by it that a change was its own (factory-web lib/api/own-acts.ts).
    void reply.code(says.status).type('application/json; charset=utf-8').header(REQUEST_ID_HEADER, now.refused || !now.done ? String(request.id) : now.done.requestId).removeHeader('content-length')
    return says.body(request)
  })
}
