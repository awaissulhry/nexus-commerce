import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { clientNetworkOf } from '../../../core/client-address'
import { ApiError } from '../../../core/errors'
import { houseFull } from '../../../core/rate-limit'
import { normalizeEmail } from '../users/email'
import { officeAuthOf, SIGN_IN_PEOPLE_OF_A_NETWORK, type AuthRateLimit } from './office-auth'

/**
 * The two numbers of a door where people type their e-mail (the Office's sign-in, each step of the portal's): `rate` for one e-mail
 * from one network, and SIGN_IN_PEOPLE_OF_A_NETWORK times as many for the network as a whole, counted before the body is read. So
 * everybody of a house can come in at the same hour. The key is an HMAC: no address and no e-mail is ever a key. Spread it into the
 * route: `app.post(url, { schema, ...doorLimits(app, 'office', limits.signIn) }, …)`.
 */
export function doorLimits(app: FastifyInstance, door: string, rate: AuthRateLimit) {
  const triesOfOne = app.createRateLimit({
    max: rate.max,
    timeWindow: rate.timeWindowMs,
    keyGenerator: (request: FastifyRequest) =>
      `sign-in-of-one:${door}:${officeAuthOf(app).secrets.recoveryCodeHash(`${door} sign-in | ${clientNetworkOf(request)} | ${normalizeEmail((request.body as { email: string }).email)}`)}`,
  })
  return {
    config: { rateLimit: { max: rate.max * SIGN_IN_PEOPLE_OF_A_NETWORK, timeWindow: rate.timeWindowMs, errorResponseBuilder: houseFull } },
    async preHandler(request: FastifyRequest, reply: FastifyReply): Promise<void> {
      const tries = await triesOfOne(request)
      if (tries.isAllowed || !tries.isExceeded) return
      void reply.header('retry-after', tries.ttlInSeconds)
      throw new ApiError('rate_limited')
    },
  }
}
