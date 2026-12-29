import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requireStepUp, StepUpRequiredError } from '../auth/office/account'
import { officeSessionOf } from '../auth/sessions/authenticator'

/**
 * The session's step-up for a signed yes (PLT-105): a code from the authenticator app on this office session in the last 5
 * minutes, else 403 `stepUp` (a session that is no office sign-in, a test's included, has none).
 */
export function freshStepUpAt(app: FastifyInstance, request: FastifyRequest): Date {
  const auth = app.officeAuth
  if (!auth) throw new StepUpRequiredError()
  let stepUpAt: Date | null
  try {
    stepUpAt = officeSessionOf(request).stepUpAt
  } catch {
    throw new StepUpRequiredError()
  }
  requireStepUp(auth, request)
  if (!stepUpAt) throw new StepUpRequiredError()
  return stepUpAt
}
