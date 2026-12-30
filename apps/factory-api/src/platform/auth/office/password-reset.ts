import type { FastifyRequest } from 'fastify'
import type { ToldCodeLink } from '@nexus/factory-domain/auth/events'
import { hashPassword, passwordProblems } from '@nexus/factory-domain/auth/password/password'
import { saidAlways, inWords, ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { PasswordResetKind } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { verifyPin } from '../../../core/prove'
import { holdsOwnerRole } from '../roles/assignments'
import { PRE_SESSION_ACTOR_ID, type OfficeAuth } from '../sessions/office-auth'
import { mintToken, parseToken, tokenHash } from '../sessions/secrets'
import { endSessions } from '../sessions/session-store'
import { normalizeEmail } from '../users/email'
import { admitted } from '../token-gate'

/**
 * Password resets (feature PLT-070), ported from Commerce's reset-request and reset routes:
 *
 *   request   always the same answer, at once; the work (does the address have an account? a recent link already?)
 *             runs after the answer, so neither content nor time tells whether the address is known. A link already
 *             asked for in the last 5 minutes is not made again (no mail bombing). The link lives 1 hour.
 *             From the factory's own mailbox a person without an authenticator gets none (linkIsEnough): their office gives a new
 *             link and tells its code. The page says "no mail? ask your office" to every address.
 *   confirm   the token (single use, compare-and-set on usedAt), the password rules, then in one command: the new
 *             password, the lock cleared, every other open link of the person used up, every session ended (a reset
 *             means "lock everyone out"). Two-factor stays: the next sign-in still asks for a code.
 *   required  an administrator's forced reset (users/lifecycle.ts) is met at the next sign-in, which answers with a
 *             15-minute token instead of a session (office/sign-in.ts).
 */

export const RESET_TTL_MS = 60 * 60_000
export const REQUIRED_RESET_TTL_MS = 15 * 60_000
const COALESCE_MS = 5 * 60_000

/**
 * A new reset row from its token's hash (a command's work); returns its id and expiry. The token is minted before the
 * command (`mintToken`) and given to the person after it: neither the work nor its result (which a receipt could
 * store) ever holds it.
 */
export async function createPasswordReset(
  tx: CommandTx,
  input: { readonly userId: string; readonly tokenHash: string; readonly kind: PasswordResetKind; readonly now: Date; readonly ttlMs: number; /** A code told beside the link (hashed as a PIN is); left out: the link needs none. */ readonly codeHash?: string | null },
): Promise<{ readonly id: string; readonly expiresAt: string }> {
  const id = newId()
  const expiresAt = new Date(input.now.getTime() + input.ttlMs)
  await tx.passwordReset.create({ data: { id, userId: input.userId, tokenHash: input.tokenHash, kind: input.kind, createdAt: input.now, expiresAt, codeHash: input.codeHash ?? null } })
  return { id, expiresAt: toUtcIso(expiresAt) }
}

/** The command found a link asked for in the last minutes: nothing is written, nothing mailed. */
class AlreadyRequested extends Error {}

export function requestPasswordReset(auth: OfficeAuth, request: FastifyRequest, body: { tenant: string; email: string }): { status: 'requested' } {
  const email = normalizeEmail(body.email)
  const slug = body.tenant.toLowerCase()
  auth.afterAnswer(async () => {
    const tenant = await auth.inPlatform((client) => client.tenant.findUnique({ where: { slug }, select: { id: true, status: true } }))
    if (tenant?.status !== 'ACTIVE') return
    const user = await auth.inTenant(tenant.id, PRE_SESSION_ACTOR_ID, (client) =>
      client.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email } }, select: { id: true, status: true, audience: true, passwordHash: true, totpConfirmedAt: true } }),
    )
    // A person who waits for a new phone (users/sign-in-link.ts) has no password and no code app: a link from here would let in whoever
    // reads the mailbox. Their office gives the link and tells its code. The answer is the same for every address.
    if (user?.passwordHash === null) return
    // B-W2b-159: a portal person's password is the portal's (portal/password.ts): no reset link of the Office, the same answer.
    if (!user || user.status !== 'ACTIVE' || user.audience !== 'OFFICE') return
    if (user.totpConfirmedAt === null && !(await linkIsEnough(auth, tenant.id, user.id))) {
      request.log.info({ userId: user.id }, 'no password link by mail: the own mailbox keeps it readable and this person has no authenticator; their office gives one')
      return
    }
    // Minted outside the command, only its hash goes in: the token reaches the mail and nothing else.
    const token = mintToken('office-reset', tenant.id, user.id)
    const hash = tokenHash(token.value)
    let reset: { readonly expiresAt: string }
    try {
      ;({ result: reset } = await auth.command(auth.contextFor(request, tenant.id, user.id), { name: 'auth.passwordResetRequest', input: { email } }, async ({ tx, now, audit }) => {
        // One request at a time per person (the row lock), so two at once cannot both pass the check below.
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`
        const recent = await tx.passwordReset.count({
          where: { userId: user.id, kind: 'REQUESTED', usedAt: null, createdAt: { gt: new Date(now.getTime() - COALESCE_MS) } },
        })
        if (recent > 0) throw new AlreadyRequested()
        const created = await createPasswordReset(tx, { userId: user.id, tokenHash: hash, kind: 'REQUESTED', now, ttlMs: RESET_TTL_MS })
        audit({ recordType: 'PasswordReset', recordId: created.id, after: { kind: 'REQUESTED', expiresAt: created.expiresAt } })
        return created
      }))
    } catch (error) {
      if (error instanceof AlreadyRequested) return
      throw error
    }
    await auth.deliver(
      { kind: 'password_reset', tenantId: tenant.id, userId: user.id, to: email, link: auth.link('/reset-password', token.value), expiresAt: new Date(reset.expiresAt) },
      request.log,
    )
  }, request.log)
  return { status: 'requested' }
}

/**
 * May a password link go by mail alone to a person WITHOUT an authenticator? The factory's own mailbox keeps what it sent, so whoever opens it
 * could ask for the link, read it and come in as that person: then no, and their office helps with a link and a told code
 * (users/sign-in-link.ts). Yes for an Owner whom nobody in the app could help: no other active Owner with an authenticator (which that help
 * asks for) is there. When even that help is only on paper, the server machine gives the way back (admin/first-company).
 */
async function linkIsEnough(auth: OfficeAuth, tenantId: string, userId: string): Promise<boolean> {
  if (!(await auth.mailLeavesCopy(tenantId))) return true
  return auth.inTenant(tenantId, PRE_SESSION_ACTOR_ID, async (client) => {
    const now = auth.clock.now()
    if (!(await holdsOwnerRole(client, userId, now))) return false
    const others = await client.user.findMany({ where: { id: { not: userId }, audience: 'OFFICE', status: 'ACTIVE', totpConfirmedAt: { not: null } }, select: { id: true } })
    for (const other of others) if (await holdsOwnerRole(client, other.id, now)) return false
    return true
  })
}

const INVALID = saidAlways('This reset link is not valid or has expired. Ask for a new one.', 'Questo link per la password non è valido o è scaduto. Chiedine uno nuovo.')
export const CODE_TRIES = 5

/**
 * A code told by voice beside a mailed link, for any link of the office that may ask one (a new phone here; whoever has another table says
 * which row). Each try is counted before it is looked at, so many at once are no more than CODE_TRIES. `countTry` adds one to the row's
 * failed tries while the link still stands and they are fewer than that, and answers how many they are now (null: the link is over). The one
 * that ends it tells who sent the link (office/notices.ts).
 */
export interface ToldCode {
  readonly codeHash: string
  readonly command: 'auth.passwordResetCode' | 'auth.invitationCode'
  readonly link: ToldCodeLink
  readonly record: { readonly type: string; readonly id: string }
  readonly countTry: (tx: CommandTx) => Promise<number | null>
  /** The words when the link is over. */
  readonly over: string
}
export async function proveToldCode(auth: OfficeAuth, request: FastifyRequest, token: { readonly tenantId: string; readonly userId: string }, told: ToldCode, code: string | undefined): Promise<void> {
  if (!code) throw new ValidationError('Type the code your office told you.', [{ path: 'code', ...inWords('Type the code your office told you.', 'Scrivi il codice che ti ha detto il tuo ufficio.') }])
  const context = auth.contextFor(request, token.tenantId, token.userId)
  const { result: tries } = await auth.command(context, { name: told.command, input: { recordId: told.record.id } }, async ({ tx, audit }) => {
    const count = await told.countTry(tx)
    if (count === null) throw new NotFoundError(told.over)
    audit({ recordType: told.record.type, recordId: told.record.id, after: { codeTried: true } })
    return count
  })
  if ((await verifyPin(code, told.codeHash, auth.pins)).ok) return
  if (tries >= CODE_TRIES)
    await auth.command(context, { name: 'auth.codeTriesEnded', input: { recordId: told.record.id } }, async ({ audit, emit }) => {
      audit({ recordType: told.record.type, recordId: told.record.id, after: { codeTriesEnded: true } })
      emit({ type: 'user.code_tries_ended', subject: token.userId, companyId: null, payload: { userId: token.userId, link: told.link, linkId: told.record.id } })
      return null
    })
  throw new ValidationError('This is not the code.', [{ path: 'code', ...inWords('This is not the code your office told you.', 'Non è il codice che ti ha detto il tuo ufficio.') }], 'Non è il codice giusto.')
}

/** The code of a password link (a new phone). */
const proveCode = (auth: OfficeAuth, request: FastifyRequest, token: { readonly tenantId: string; readonly userId: string }, reset: { readonly id: string; readonly codeHash: string }, code: string | undefined): Promise<void> =>
  proveToldCode(auth, request, token, { codeHash: reset.codeHash, command: 'auth.passwordResetCode', link: 'PASSWORD', record: { type: 'PasswordReset', id: reset.id }, over: INVALID, countTry: async (tx) => (await tx.passwordReset.updateManyAndReturn({ where: { id: reset.id, usedAt: null, failedCodes: { lt: CODE_TRIES } }, data: { failedCodes: { increment: 1 } }, select: { failedCodes: true } }))[0]?.failedCodes ?? null }, code)
/** B-W2b-159: a portal person signs in to the portal, never here; a customer's own password is changed there. */
export const PARTNER_NO_PASSWORD = saidAlways('A portal person has no password for the Office: they sign in to the portal, and change their own password there.', 'Una persona del portale non ha una password per l’ufficio: entra nel portale, e lì cambia la sua.')
/** B-W2b-GF1 (G011): a partner person's access is changed through their organisation (seats, admins and the end of access live there). */
export const PARTNER_STATUS_ELSEWHERE = saidAlways("A partner person is suspended, reactivated or removed through their organisation (User › Partner organisation, or the organisation's Portal access tab): its seats, admins and end of access are kept there.", 'Una persona di un partner si sospende, si riattiva o si toglie dalla sua organizzazione (la sua scheda, Accesso al portale): lì stanno i suoi posti, gli amministratori e la fine dell’accesso.')

export async function confirmPasswordReset(auth: OfficeAuth, request: FastifyRequest, body: { token: string; password: string; code?: string | undefined }): Promise<{ status: 'password_set' }> {
  const token = admitted(request, parseToken(body.token), 'office-reset')
  if (!token) throw new NotFoundError(INVALID)
  const now = auth.clock.now()
  const reset = await auth.inTenant(token.tenantId, token.userId, (client) =>
    client.passwordReset.findUnique({
      where: { tokenHash: tokenHash(token.value) },
      select: {
        id: true,
        userId: true,
        usedAt: true,
        expiresAt: true,
        codeHash: true,
        kind: true,
        user: { select: { status: true, email: true, displayName: true, audience: true, tenant: { select: { status: true } } } },
      },
    }),
  )
  if (!reset || reset.userId !== token.userId || reset.usedAt !== null || reset.expiresAt.getTime() <= now.getTime() || reset.user.status !== 'ACTIVE' || reset.user.tenant.status !== 'ACTIVE') {
    throw new NotFoundError(INVALID)
  }
  // B-W2b-159: a portal person never sets a password here (the Office's own links; the portal's: portal/password-link.ts).
  if (reset.user.audience !== 'OFFICE') throw new ConflictError(PARTNER_NO_PASSWORD)
  const problems = passwordProblems(body.password, { email: reset.user.email, displayName: reset.user.displayName })
  if (problems.length > 0) throw new ValidationError('Choose another password.', problems, 'Scegli un’altra password.')
  if (reset.codeHash !== null) await proveCode(auth, request, token, { id: reset.id, codeHash: reset.codeHash }, body.code)
  const passwordHash = await hashPassword(body.password)

  await auth.command(auth.contextFor(request, token.tenantId, token.userId), { name: 'auth.passwordReset', input: { resetId: reset.id } }, async ({ tx, now: at, audit, emit }) => {
    const { count } = await tx.passwordReset.updateMany({ where: { id: reset.id, usedAt: null, expiresAt: { gt: at } }, data: { usedAt: at } })
    if (count !== 1) throw new NotFoundError(INVALID)
    const changed = await tx.user.updateMany({
      where: { id: token.userId, status: 'ACTIVE' },
      data: { passwordHash, passwordChangedAt: at, mustChangePassword: false, failedAttempts: 0, lockedUntil: null },
    })
    if (changed.count !== 1) throw new NotFoundError(INVALID)
    await tx.passwordReset.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: at } })
    const ended = await endSessions(tx, { userId: token.userId, now: at, reason: 'PASSWORD_CHANGED' })
    audit({ recordType: 'User', recordId: token.userId, after: { passwordChangedAt: toUtcIso(at), sessionsEnded: ended } })
    audit({ action: 'auth.passwordResetUsed', recordType: 'PasswordReset', recordId: reset.id, after: { usedAt: toUtcIso(at) } })
    // A password that a sign-in asked for came after the old one: no link, nothing to tell.
    if (reset.kind === 'REQUESTED') emit({ type: 'user.password_by_link', subject: token.userId, companyId: null, payload: { userId: token.userId } })
    return null
  })
  return { status: 'password_set' }
}
