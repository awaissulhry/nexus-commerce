import type { FastifyRequest } from 'fastify'
import { said, DomainError } from '@nexus/factory-domain/core/errors'
import type { Clock } from '../../../core/time'
import { floorSessionOf } from './authenticator'

/**
 * The floor's step-up (Owner answer F1 a; anatomy 3.8 "on the floor, PinPad"): at a site where a badge alone signs a
 * worker in, the PIN is still asked to sign (a release, an approval, a PPE receipt), to open My day, and with a
 * sign-in by name. The floor session keeps when the worker last proved their PIN (`FloorSession.pinVerifiedAt`): a
 * sign-in with a PIN sets it, a sign-in with a badge alone leaves it empty, and `POST /floor/step-up` (sign-in.ts)
 * sets it again.
 *
 *   requireFloorStepUp   a signing act's or My day's route calls it after its own checks: a 403 naming `stepUp`
 *                        (the web's `step_up` kind: the tablet shows the PIN pad, then retries) unless the PIN was
 *                        proved in the last FLOOR_STEP_UP_VALID_MS. A session started by a badge alone never passes
 *                        before a step-up.
 *
 *   requireFloorCheckPin   the same for ONE act only, the signature of a normal quality check (every point good, nothing passed with a reason): who checks
 *                        one basket after the other types the PIN once in CHECK_PIN_VALID_MS, counted from the PIN and never from the last check. It
 *                        is over at once when somebody else was on this device since, and with the session (signed out, the shift's end). Whatever
 *                        throws goods away, a final inspection, a second person's yes, a reason or the sentence "I made none of these garments" asks as
 *                        every signing act does. The screen says
 *                        whose PIN it is and how long it holds (`checkUntil` of GET /floor/me), so nobody signs in another name.
 *
 * Why a short window and not "once per session": a floor tablet is shared, and the step-up stands for "it is still
 * me at this tablet" at the moment of the act (anatomy 3.8: asked at the action, never at page load).
 */

/** A proved PIN opens signing acts and My day for 2 minutes (the office's step-up: 5 minutes). */
export const FLOOR_STEP_UP_VALID_MS = 2 * 60_000

/** Until when a PIN proved at `pinVerifiedAt` opens signing acts; null when none was proved. */
export function floorStepUpUntil(pinVerifiedAt: Date | null): Date | null {
  return pinVerifiedAt ? new Date(pinVerifiedAt.getTime() + FLOOR_STEP_UP_VALID_MS) : null
}

/** The step-up is still open at `now`. */
export function floorSteppedUp(pinVerifiedAt: Date | null, now: Date): boolean {
  const until = floorStepUpUntil(pinVerifiedAt)
  return until !== null && until.getTime() > now.getTime()
}

/** A proved PIN signs normal quality checks for 10 minutes. */
export const CHECK_PIN_VALID_MS = 10 * 60_000

/** Until when this session's PIN signs normal quality checks; null: it does not (none proved, too long ago, or somebody else was on the device since). */
export async function floorCheckUntil(request: Pick<FastifyRequest, 'withClient'>, session: { readonly id: string; readonly deviceId: string; readonly pinVerifiedAt: Date | null }, now: Date): Promise<Date | null> {
  const at = session.pinVerifiedAt
  if (at === null) return null
  const until = new Date(at.getTime() + CHECK_PIN_VALID_MS)
  if (until.getTime() <= now.getTime()) return null
  // A sign-in or a switch to another person of the crew: their session started, or was used, after this PIN.
  const other = await request.withClient((client) => client.floorSession.findFirst({ where: { deviceId: session.deviceId, id: { not: session.id }, OR: [{ startedAt: { gt: at } }, { lastSeenAt: { gt: at } }] }, select: { id: true } }))
  return other ? null : until
}

/** The step-up a signing act or My day needs: a 403 that names `stepUp` when no PIN was proved this recently. */
export class FloorStepUpRequiredError extends DomainError {
  override name = 'FloorStepUpRequiredError'
  constructor() {
    super('forbidden', said('Enter your PIN first (step-up).', 'Prima scrivi il tuo PIN.'), [{ path: 'stepUp', message: 'Required.' }])
  }
}

/** For a signing act's or My day's route, after its own checks. */
export function requireFloorStepUp(auth: { readonly clock: Clock }, request: FastifyRequest): void {
  if (!floorSteppedUp(floorSessionOf(request).pinVerifiedAt, auth.clock.now())) throw new FloorStepUpRequiredError()
}

/** For the signature of a normal quality check, after the route's own checks. */
export async function requireFloorCheckPin(auth: { readonly clock: Clock }, request: FastifyRequest): Promise<void> {
  const session = floorSessionOf(request)
  const now = auth.clock.now()
  if (floorSteppedUp(session.pinVerifiedAt, now)) return
  if ((await floorCheckUntil(request, { id: session.id, deviceId: session.device.id, pinVerifiedAt: session.pinVerifiedAt }, now)) === null) throw new FloorStepUpRequiredError()
}
