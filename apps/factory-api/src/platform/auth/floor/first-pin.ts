import type { FastifyRequest } from 'fastify'
import { badgeCodeHash, normalizeBadgeCode } from '@nexus/factory-domain/auth/floor/badge'
import { badgeOpensAgain, choosesFirstPin, signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { hashPin, pinProblems } from '@nexus/factory-domain/auth/floor/pin'
import { said, DomainError, ForbiddenError, InvalidStateError, NotFoundError, UnauthenticatedError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { FactoryClient } from '@nexus/factory-db'
import { idempotencyKeyFrom, type CommandTx } from '../../../core/command'
import { requireStepUp } from '../office/account'
import { assertCsrf } from '../sessions/cookies'
import type { OfficeAuth } from '../sessions/office-auth'
import { requireDevice } from './device'
import { assertReaches, officeContextOf } from './registry'
import { refuseByMode } from './sign-in'
import { endSessions, floorCommand, floorContext, floorRolesOf, siteScope } from './store'

/**
 * A worker's own first PIN, chosen at the tablet with the badge in the hand (factory-domain auth/floor/first-pin says who and how long):
 *
 *   POST /floor/badge-check                          { badgeCode } → { choosesPin, name }: does this badge choose its PIN now, and whose is
 *                                                    it (the paper prints that name; the pad shows it big, so nobody chooses a PIN for
 *                                                    somebody else)? An unknown, a dead and a normal badge get the SAME answer (false
 *                                                    and no name), so it tells nobody which codes exist.
 *   POST /floor/first-pin                            { badgeCode, newPin }: stores the PIN. It signs nobody in: the tablet then signs in
 *                                                    with the badge and the PIN like every day (one way in, one set of rules).
 *   POST /auth/floor/workers/:workerId/pin-choose    the office: the old PIN stops, the worker chooses a new one with the badge. Only
 *                                                    for a worker with an active badge that was used before or is still in its own days,
 *                                                    and whose roles sign nothing; else a new badge, or the office's PIN (…/pin-reset).
 *
 * The first two carry the device token and the CSRF double submit, like the sign-in, and share its limit of tries per device. The badge
 * code and the PIN never reach a command's input, its result, an audit row or a log.
 */

const BADGE_FACTS = {
  id: true,
  status: true,
  issuedAt: true,
  worker: { select: { id: true, displayName: true, status: true, pinHash: true, pinChangedAt: true, employeeCode: true, roles: { where: { endedAt: null, role: { audience: 'FLOOR' } }, select: { role: { select: { permissions: true } } } } } },
} as const

async function badgeAt(client: FactoryClient | CommandTx, badgeCode: string) {
  const code = normalizeBadgeCode(badgeCode)
  return code === null ? null : client.badge.findUnique({ where: { codeHash: badgeCodeHash(code) }, select: BADGE_FACTS })
}

const chooses = (badge: NonNullable<Awaited<ReturnType<typeof badgeAt>>>, now: Date): boolean =>
  choosesFirstPin(
    { workerActive: badge.worker.status === 'ACTIVE', hasPin: badge.worker.pinHash !== null, badgeActive: badge.status === 'ACTIVE', signs: signsOnFloor(badge.worker.roles.map((entry) => entry.role)), badgeIssuedAt: badge.issuedAt, pinChangedAt: badge.worker.pinChangedAt },
    now,
  )

export async function badgeCheck(auth: OfficeAuth, request: FastifyRequest, body: { badgeCode: string }) {
  assertCsrf(request)
  const place = await requireDevice(auth, request)
  refuseByMode(place, null)
  const badge = await auth.database.withScope(siteScope(place.token), (client) => badgeAt(client, body.badgeCode))
  const choosesPin = badge !== null && chooses(badge, auth.clock.now())
  return { choosesPin, name: choosesPin ? badge.worker.displayName : null }
}

const notNow = () => new UnauthenticatedError('This badge does not choose a PIN: sign in with your PIN, or ask the office for a new badge.', 'Con questo badge non si sceglie un PIN: accedi con il tuo PIN, o chiedi un nuovo badge all’ufficio.')

export async function chooseFirstPin(auth: OfficeAuth, request: FastifyRequest, body: { badgeCode: string; newPin: string }) {
  assertCsrf(request)
  const place = await requireDevice(auth, request)
  refuseByMode(place, null)
  const badge = await auth.database.withScope(siteScope(place.token), (client) => badgeAt(client, body.badgeCode))
  if (!badge || !chooses(badge, auth.clock.now())) throw notNow()
  refuseByMode(place, badge.worker.id)
  const problems = pinProblems(body.newPin, { employeeCode: badge.worker.employeeCode })
  if (problems.length > 0) throw new ValidationError('Choose another PIN.', problems.map((issue) => ({ ...issue, path: 'newPin' })), 'Scegli un altro PIN.')
  const pinHash = await hashPin(body.newPin, auth.pins)
  // The tablet is the actor: nobody is proved yet, the badge only opens this one choice.
  await floorCommand(auth, floorContext(request, place.device, place.device.id), { name: 'floor.firstPin', input: { workerId: badge.worker.id, badgeId: badge.id } }, async ({ tx, now, audit }) => {
    // The worker's row first, then what the badge may do: a role or a lost badge of the same moment is either seen here, or waits.
    await tx.$queryRaw`SELECT 1 FROM "Worker" WHERE "id" = ${badge.worker.id}::uuid FOR UPDATE`
    const still = await tx.badge.findUnique({ where: { id: badge.id }, select: BADGE_FACTS })
    if (!still || !chooses(still, now)) throw notNow()
    // Two tablets at once: the first PIN stands, the second finds one there.
    const { count } = await tx.worker.updateMany({ where: { id: badge.worker.id, status: 'ACTIVE', pinHash: null }, data: { pinHash, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
    if (count !== 1) throw notNow()
    audit({ recordType: 'Worker', recordId: badge.worker.id, after: { firstPin: true, badgeId: badge.id } })
    return null
  })
  return { status: 'chosen' as const }
}

/** Why the badge does not choose the next PIN, with a code the page has words for. */
const refusedPin = (code: 'SIGNS' | 'BADGE_UNUSED', message: string) => new DomainError('invalid_state', message, [{ path: `refusal/${code}`, message }])

/** The office: the old PIN stops now; the worker chooses the next one with the badge. */
export async function letChoosePin(auth: OfficeAuth, request: FastifyRequest, workerId: string) {
  const context = officeContextOf(request)
  const before = await request.withClient((client) =>
    client.worker.findUnique({ where: { id: workerId }, select: { companyId: true, siteId: true, userId: true, status: true, pinHash: true, badges: { where: { status: 'ACTIVE' }, take: 1, select: { id: true, issuedAt: true } } } }),
  )
  if (!before) throw new NotFoundError('Worker not found.')
  assertReaches(context, 'workers.credentials', before)
  if (before.userId !== null && before.userId === context.actorId) throw new ForbiddenError('This worker is you: ask another administrator to manage your badge or PIN.', 'Questa persona sei tu: chiedi a un altro amministratore di gestire il tuo badge o PIN.')
  if (before.status !== 'ACTIVE') throw new InvalidStateError('This sign-in is switched off: open it again first.', 'Questo accesso è spento: prima riaprilo.')
  const badge = before.badges[0]
  if (!badge) throw new InvalidStateError('No badge: print one first. The badge chooses the PIN.', 'Nessun badge: prima stampane uno. Con il badge si sceglie il PIN.')
  const { signs, used } = await request.withClient(async (client) => ({ signs: signsOnFloor(await floorRolesOf(client, workerId)), used: (await client.floorSession.count({ where: { badgeId: badge.id }, take: 1 })) > 0 }))
  if (signs) throw refusedPin('SIGNS', said('This person signs with the PIN: tell them one, they change it at once.', 'Questa persona firma con il PIN: digliene uno, lo cambia subito.'))
  if (!badgeOpensAgain({ issuedAt: badge.issuedAt, used }, auth.clock.now())) throw refusedPin('BADGE_UNUSED', said('Nobody used this badge in its first 14 days: print a new one. It chooses a new PIN.', 'Nessuno ha usato questo badge nei suoi primi 14 giorni: stampane uno nuovo. Con quello si sceglie un PIN nuovo.'))
  requireStepUp(auth, request)
  const spec = { name: 'workers.choosePin' as const, idempotencyKey: idempotencyKeyFrom(request), input: null, record: { type: 'Worker' as const, id: workerId } }
  await auth.command(context, spec, async ({ tx, now, audit }) => {
    const ended = await endSessions(tx, { workerId }, 'PIN_RESET', now)
    await tx.worker.updateMany({ where: { id: workerId }, data: { pinHash: null, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
    audit({ recordType: 'Worker', recordId: workerId, companyId: before.companyId, siteId: before.siteId, before: { hadPin: before.pinHash !== null }, after: { choosesPin: true, sessionsEnded: ended.length } })
    return null
  })
  return { choosesPin: true as const }
}
