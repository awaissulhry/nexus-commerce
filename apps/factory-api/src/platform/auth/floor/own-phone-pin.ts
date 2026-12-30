import type { FastifyRequest } from 'fastify'
import { saidAlways, DomainError } from '@nexus/factory-domain/core/errors'
import { OWN_PHONE_PIN_ISSUE, staysSignedIn } from '@nexus/factory-domain/auth/floor/session'
import type { CommandTools } from '../../../core/command'
import type { Clock } from '../../../core/time'
import { floorSessionOf } from './authenticator'
import { floorSteppedUp } from './step-up'

/**
 * "Do it anyway" on a person's own phone. A shared tablet signs out after some minutes without a touch, so whoever passes a stop there has
 * just signed in. An own phone keeps its person signed in for a whole shift (./own-phone.ts): there the PIN says that it is still them. As
 * a signature: proved in the last two minutes, else a 403 that names `stepUp` (the web asks the PIN and sends the same act again, once for
 * every screen: apps/factory-web floor/own-phone/pin-gate).
 */

const WORDS = saidAlways('Enter your PIN first: this passes a stop.', 'Prima scrivi il tuo PIN: così si passa un blocco.')

/** The refusal: `stepUp` (the PIN opens it) and the issue that says the app may ask it by itself and send the act again. */
export class OwnPhonePinError extends DomainError {
  override name = 'OwnPhonePinError'
  constructor(words: string = WORDS) {
    super('forbidden', words, [
      { path: 'stepUp', message: 'Required.' },
      { path: OWN_PHONE_PIN_ISSUE, message: words },
    ])
  }
}

export async function pinOnOwnPhone({ tx, context, now }: Pick<CommandTools, 'tx'> & Partial<Pick<CommandTools, 'context' | 'now'>>): Promise<void> {
  if (context?.audience !== 'floor' || !now) return
  const device = await tx.device.findUnique({
    where: { id: context.deviceId },
    select: { mode: true, personalWorkerId: true, staySignedIn: true, currentSession: { select: { workerId: true, pinVerifiedAt: true } } },
  })
  // No open session: the request came in with one (the authenticator), so it ended this moment; the next request asks a new sign-in.
  if (!device?.currentSession || !staysSignedIn(device)) return
  if (device.currentSession.workerId !== context.actorId || !floorSteppedUp(device.currentSession.pinVerifiedAt, now)) throw new OwnPhonePinError()
}

/**
 * A yes or a no that needs the PIN, on any page of the floor and on any device, the shared tablet too: as step-up.ts requireFloorStepUp, and the
 * refusal lets the app ask the PIN over the page and send the same act again, so a page needs no PIN step of its own.
 */
export function requireFloorSignature(auth: { readonly clock: Clock }, request: FastifyRequest, words: string): void {
  const session = floorSessionOf(request)
  if (floorSteppedUp(session.pinVerifiedAt, auth.clock.now())) return
  throw new OwnPhonePinError(words)
}
