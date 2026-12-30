import type { FastifyReply, FastifyRequest } from 'fastify'
import { hashPassword, passwordProblems } from '@nexus/factory-domain/auth/password/password'
import { ADMIN_PERMISSION } from '@nexus/factory-domain/auth/roles/roles'
import { saidAlways, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { mailRefused } from '@nexus/factory-domain/email/mailbox'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { StaleVersionError, type CommandTx } from '../../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { requireFreshStepUp, requireStepUp } from '../office/account'
import { CODE_TRIES, proveToldCode } from '../office/password-reset'
import { signedIn } from '../office/sign-in'
import { tellPinOf, type ToldPin } from '../floor/workers'
import { assignmentAudit, endAllAssignments, giveRoles } from '../roles/assignments'
import { assertCsrf } from '../sessions/cookies'
import { requiresMfa } from '../sessions/grants'
import type { OfficeAuth } from '../sessions/office-auth'
import { mintToken, parseToken, tokenHash } from '../sessions/secrets'
import { sessionPlaceOf } from '../sessions/place'
import { mintSessionSecrets, startSession, type StartedSession } from '../sessions/session-store'
import { emailOrThrow } from '../users/email'
import { adminFacts, userStatus } from '../users/status'
import { refuseBlockedAddress } from './blocked'
import type { AcceptInvitationBody, InviteBody } from './contract'
import { clientAddressOf } from '../../../core/client-address'
import { admitted } from '../token-gate'

/**
 * Invitations by email (feature PLT-015), ported from Commerce's invitation routes (apps/api/src/routes/auth.routes.ts):
 *
 *   invite    an administrator (users.invite, with a step-up) names an address, a display name and the person's
 *             first roles with their scopes (naming any also needs roles.assign; B-CP-011: a role that sees prices only
 *             from the Owner, 403 `roles/<i>/roleId/onlyOwnerGivesPrices`, roles/assignments.ts). The user row is made INVITED at once
 *             (or an earlier invited or deactivated one is reused, so history keeps one person) with those role
 *             assignments (an earlier invitation's are ended: the newest invitation says what the person gets);
 *             earlier open invitations of the person stop; the link (72 hours) goes to the mail seam after the commit.
 *             An address that is already an active or suspended user is refused. The token is minted BEFORE the
 *             command and only its hash goes in: the command's result (an Idempotency-Key receipt stores it) never
 *             holds it. A repeated request with the same Idempotency-Key answers the stored invitation with
 *             `delivery: already_sent` and sends no second mail.
 *             When the mail leaves from the factory's own mailbox, its "Sent" keeps the link: so the link asks a six-digit code too,
 *             shown ONCE to who invited (`code`), to be told by voice. It is no part of the mail; five wrong ones end the link.
 *   again     the same open invitation once more by mail (with a new code where one is asked), with a new link; nothing else changes.
 *   revoke    the open invitation stops; the invited user becomes DEACTIVATED (and can be invited again), and the
 *             roles it gave end.
 *   preview   what the accept page shows (tenant, address, name), for a valid link only.
 *   accept    once: the invitation is claimed by compare-and-set, the password set (the rules of factory-domain's
 *             auth/password), the user ACTIVE (status machine), a session started; all in one command. Two-factor is set
 *             up next on that session when the person needs it (office/account.ts): until then it holds no permission.
 *
 * The assignments give nothing before the invitation is accepted (an invited person has no session); a role that
 * requires two-factor gives nothing until it is set up and proved on a session.
 */

export const INVITATION_TTL_MS = 72 * 60 * 60_000
const INVALID = saidAlways('This invitation is not valid or has expired. Ask for a new one.', 'Questo invito non è valido o è scaduto. Chiedine uno nuovo.')
/** B-W2b-159: the office invitation of an address that belongs to a partner person (sign-in by e-mail code). */
export const PARTNER_ADDRESS = saidAlways('This address belongs to a partner person, who signs in to the portal with a code sent by e-mail. Give the Office to another address.', 'Questo indirizzo è di una persona di un partner, che entra nel portale con un codice via e-mail. Per l’ufficio usa un altro indirizzo.')

const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

/** The language an invited person starts in: that of the company they are invited to, else of the one their inviter stands in, else of the first. */
async function companyLanguage(tx: CommandTx, invitedTo: readonly string[], standsIn: string | null): Promise<string> {
  const ids = invitedTo.length > 0 ? [...invitedTo] : standsIn ? [standsIn] : []
  const company = await tx.company.findFirst({ where: ids.length > 0 ? { id: { in: ids } } : { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { locale: true } })
  return company?.locale ?? 'it'
}

export async function invite(auth: OfficeAuth, request: FastifyRequest, body: InviteBody, idempotencyKey?: string) {
  const context = requireContext(request) as OfficeContext
  requireStepUp(auth, request)
  const email = emailOrThrow(body.email)
  if (body.roles.length > 0 && !holds(actorOf(context), ADMIN_PERMISSION)) {
    throw new ForbiddenError('Giving roles with an invitation also needs the right to give roles.', 'Per dare dei ruoli con un invito ti serve anche il permesso di dare ruoli.')
  }
  const existing = await request.withClient((client) =>
    client.user.findUnique({ where: { tenantId_email: { tenantId: context.tenantId, email } }, select: { id: true, status: true, version: true, audience: true } }),
  )
  // B-W2b-159: a partner person's address is invited to the portal (by e-mail code), never to the Office.
  if (existing?.audience === 'PARTNER') throw new ConflictError(PARTNER_ADDRESS)
  if (existing && (existing.status === 'ACTIVE' || existing.status === 'SUSPENDED')) {
    throw new ConflictError('This address already belongs to a user of the tenant.', 'Questo indirizzo è già di un utente.')
  }
  const userId = existing?.id ?? newId()

  // Minted outside the command: the receipt of a keyed request stores the command's result, never this.
  const token = mintToken('office-invitation', context.tenantId, userId)
  // owr-b-95 (the Owner's 12-05 A, sessions/mail.ts): no mail can go → the link is answered ONCE to this administrator,
  // for them to give by hand, and only after a fresh code even where the company switched the step-up off. Read before
  // the command: its audit says so.
  // The same where the address is blocked: a mail would never arrive.
  const byHand = !(await auth.mailReady(context.tenantId, email))
  if (byHand) requireFreshStepUp(auth, request)
  const told = byHand ? null : await codeToTell(auth, context.tenantId)
  let outcome
  try {
    // The spec names only the request (no record read before it), so a repeated Idempotency-Key finds the same request
    // hash and answers from its receipt. The person's row is guarded inside the work instead: compare-and-set on the
    // version read above, and the status machine's move from DEACTIVATED.
    outcome = await auth.command(context, { name: 'users.invite', idempotencyKey, input: { email, displayName: body.displayName, locale: body.locale ?? null, roles: body.roles } }, async ({ tx, now, audit }) => {
      const locale = body.locale ?? (await companyLanguage(tx, body.roles.flatMap((role) => role.companyIds ?? []), context.companyId ?? null))
      if (existing) {
        const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true, version: true } })
        if (!current) throw new NotFoundError('User not found.')
        if (current.version !== existing.version) throw new StaleVersionError('User', userId, current.version, existing.version)
        if (current.status === 'DEACTIVATED') assertTransition(userStatus, current.status, 'INVITED', undefined)
        const { count } = await tx.user.updateMany({
          where: { id: userId, version: current.version },
          data: { version: current.version + 1, status: 'INVITED', displayName: body.displayName, locale },
        })
        if (count !== 1) throw new StaleVersionError('User', userId, current.version + 1, current.version)
        const revoked = await tx.invitation.updateMany({ where: { userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
        const assignmentsEnded = await endAllAssignments(tx, userId, { now, endedById: context.actorId })
        audit({ recordType: 'User', recordId: userId, before: { status: existing.status }, after: { status: 'INVITED', displayName: body.displayName, invitationsRevoked: revoked.count, assignmentsEnded } })
      } else {
        await tx.user.create({ data: { id: userId, email, displayName: body.displayName, locale, status: 'INVITED', createdAt: now, createdById: context.actorId } })
        audit({ recordType: 'User', recordId: userId, after: { email, displayName: body.displayName, status: 'INVITED' } })
      }
      const roleIds: string[] = []
      for (const view of await giveRoles(tx, body.roles, { userId, now, grantedById: context.actorId, assignerGrants: context.grants, path: (index) => `roles/${index}/` })) {
        audit({ recordType: 'RoleAssignment', recordId: view.id, after: assignmentAudit(view) })
        roleIds.push(view.roleId)
      }
      const id = newId()
      const expiresAt = toUtcIso(new Date(now.getTime() + INVITATION_TTL_MS))
      await tx.invitation.create({ data: { id, userId, email, tokenHash: tokenHash(token.value), codeHash: told?.hash ?? null, invitedById: context.actorId, createdAt: now, expiresAt } })
      audit({ recordType: 'Invitation', recordId: id, after: { userId, email, expiresAt, roleIds, ...(byHand ? { linkGivenByHand: true } : {}), ...(told ? { asksCode: true } : {}) } })
      return { invitation: { id, userId, email, expiresAt, roleIds } }
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError('This address was just invited by someone else. Reload the list.', 'Qualcun altro ha appena invitato questo indirizzo. Ricarica l’elenco.')
    throw error
  }
  const { invitation } = outcome.result
  // A repeat answers from the receipt: the first request already mailed (or showed) the link, and this token was never
  // stored: a link given by hand is never shown twice.
  if (outcome.replayed) return byHand ? { invitation, delivery: 'link_given' as const } : { invitation, delivery: 'already_sent' as const, ...(await codeGoneOf(auth, context, invitation.id)) }
  if (byHand) return { invitation, delivery: 'link' as const, link: auth.link('/accept-invitation', token.value), because: (await auth.mailReady(context.tenantId)) ? ('BLOCKED_ADDRESS' as const) : ('NO_MAIL' as const) }
  const handed = await auth.deliver(
    {
      kind: 'invitation',
      tenantId: context.tenantId,
      userId,
      to: email,
      link: auth.link('/accept-invitation', token.value),
      expiresAt: new Date(invitation.expiresAt),
      invitedById: context.actorId,
    },
    request.log,
  )
  // owr-b-94 (no-stops § 2): the mailer refused it (no verified sending identity, or it failed): the answer says so.
  return { invitation, delivery: handed ? ('sent' as const) : ('not_sent' as const), ...(handed && told ? { code: told.pin } : {}) }
}

/** A repeat: does the link ask a code that the first answer showed? It is kept nowhere, so the way on is another invitation. */
async function codeGoneOf(auth: OfficeAuth, context: OfficeContext, invitationId: string): Promise<{ codeGone?: true }> {
  const row = await auth.inTenant(context.tenantId, context.actorId, (client) => client.invitation.findUnique({ where: { id: invitationId }, select: { codeHash: true } }))
  return row?.codeHash ? { codeGone: true } : {}
}

/** The code of an invitation whose mail stays readable in the factory's own mailbox; null: it needs none. */
const codeToTell = async (auth: OfficeAuth, tenantId: string): Promise<ToldPin | null> => ((await auth.mailLeavesCopy(tenantId)) ? tellPinOf(auth)({}) : null)

/**
 * POST /auth/invitations/:invitationId/again — the open invitation goes out once more, with a NEW link (the one given before stops):
 * the person, their roles and their name stay as they are (POST /auth/invitations would end the roles and ask for them again).
 * Only by mail: while no mail can go, or its address is blocked, the answer is 409 and nothing changes (the link made then is given by
 * hand).
 */
export async function sendInvitationAgain(auth: OfficeAuth, request: FastifyRequest, invitationId: string, idempotencyKey?: string) {
  const context = requireContext(request) as OfficeContext
  requireStepUp(auth, request)
  if (!(await auth.mailReady(context.tenantId))) throw mailRefused('NO_MAIL')
  const open = await request.withClient((client) => client.invitation.findUnique({ where: { id: invitationId }, select: { userId: true, audience: true, user: { select: { email: true } } } }))
  if (!open || open.audience !== 'OFFICE') throw new NotFoundError('Invitation not found.')
  await request.withClient((client) => refuseBlockedAddress(client, open.user.email))
  const token = mintToken('office-invitation', context.tenantId, open.userId)
  const told = await codeToTell(auth, context.tenantId)
  const outcome = await auth.command(context, { name: 'users.inviteAgain', idempotencyKey, input: { invitationId } }, async ({ tx, now, audit }) => {
    const before = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId }, select: { email: true, acceptedAt: true, revokedAt: true, user: { select: { status: true, email: true } } } })
    if (before.acceptedAt !== null || before.revokedAt !== null || before.user.status !== 'INVITED') throw mailRefused('INVITATION_OVER')
    const { count } = await tx.invitation.updateMany({ where: { userId: open.userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
    const id = newId()
    const expiresAt = toUtcIso(new Date(now.getTime() + INVITATION_TTL_MS))
    await tx.invitation.create({ data: { id, userId: open.userId, email: before.user.email, tokenHash: tokenHash(token.value), codeHash: told?.hash ?? null, invitedById: context.actorId, createdAt: now, expiresAt } })
    audit({ recordType: 'Invitation', recordId: id, before: { invitationId }, after: { userId: open.userId, email: before.user.email, expiresAt, invitationsRevoked: count, ...(told ? { asksCode: true } : {}) } })
    return { invitation: { id, userId: open.userId, email: before.user.email, expiresAt } }
  })
  const { invitation } = outcome.result
  if (outcome.replayed) return { invitation, delivery: 'already_sent' as const, ...(await codeGoneOf(auth, context, invitation.id)) }
  const handed = await auth.deliver(
    { kind: 'invitation', tenantId: context.tenantId, userId: open.userId, to: invitation.email, link: auth.link('/accept-invitation', token.value), expiresAt: new Date(invitation.expiresAt), invitedById: context.actorId },
    request.log,
  )
  return { invitation, delivery: handed ? ('sent' as const) : ('not_sent' as const), ...(handed && told ? { code: told.pin } : {}) }
}

export async function revokeInvitation(auth: OfficeAuth, request: FastifyRequest, invitationId: string) {
  const context = requireContext(request) as OfficeContext
  requireStepUp(auth, request)
  const invitation = await request.withClient((client) =>
    client.invitation.findUnique({ where: { id: invitationId }, select: { id: true, userId: true, acceptedAt: true, revokedAt: true, user: { select: { status: true } } } }),
  )
  if (!invitation) throw new NotFoundError('Invitation not found.')
  if (invitation.acceptedAt !== null || invitation.revokedAt !== null) throw new InvalidStateError('This invitation was already accepted or revoked.', 'Questo invito è già stato accettato o ritirato.')
  const stillInvited = invitation.user.status === 'INVITED'
  const { result } = await auth.command(
    context,
    {
      name: 'users.revokeInvitation',
      input: { invitationId },
      ...(stillInvited ? { record: { type: 'User' as const, id: invitation.userId, transition: { machine: userStatus, to: 'DEACTIVATED' as const, facts: adminFacts(invitation.userId, auth.clock.now()) } } } : {}),
    },
    async ({ tx, now, audit }) => {
      const { count } = await tx.invitation.updateMany({ where: { id: invitationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
      if (count !== 1) throw new InvalidStateError('This invitation was already accepted or revoked.', 'Questo invito è già stato accettato o ritirato.')
      audit({ recordType: 'Invitation', recordId: invitationId, after: { revokedAt: toUtcIso(now) } })
      if (stillInvited) {
        const assignmentsEnded = await endAllAssignments(tx, invitation.userId, { now, endedById: context.actorId })
        audit({ recordType: 'User', recordId: invitation.userId, before: { status: 'INVITED' }, after: { status: 'DEACTIVATED', assignmentsEnded } })
      }
      return { id: invitationId, revokedAt: toUtcIso(now) }
    },
  )
  return result
}

/** The open invitation of a link, or a 404 (unknown, used, revoked, expired: the same answer). */
async function openInvitation(auth: OfficeAuth, request: FastifyRequest, text: string) {
  const token = admitted(request, parseToken(text), 'office-invitation')
  if (!token) throw new NotFoundError(INVALID)
  const now = auth.clock.now()
  const invitation = await auth.inTenant(token.tenantId, token.userId, (client) =>
    client.invitation.findUnique({
      where: { tokenHash: tokenHash(token.value) },
      select: {
        id: true,
        userId: true,
        email: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        codeHash: true,
        failedCodes: true,
        user: { select: { status: true, email: true, displayName: true, locale: true, requireMfa: true, tenant: { select: { status: true } } } },
      },
    }),
  )
  if (
    !invitation ||
    invitation.userId !== token.userId ||
    invitation.acceptedAt !== null ||
    invitation.revokedAt !== null ||
    invitation.expiresAt.getTime() <= now.getTime() ||
    (invitation.codeHash !== null && invitation.failedCodes >= CODE_TRIES) ||
    invitation.user.status !== 'INVITED' ||
    invitation.user.tenant.status !== 'ACTIVE'
  ) {
    throw new NotFoundError(INVALID)
  }
  return { token, invitation }
}

export async function previewInvitation(auth: OfficeAuth, request: FastifyRequest, text: string) {
  const { token, invitation } = await openInvitation(auth, request, text)
  const tenant = await auth.inTenant(token.tenantId, token.userId, (client) => client.tenant.findUniqueOrThrow({ where: { id: token.tenantId }, select: { name: true } }))
  return { tenant, email: invitation.email, displayName: invitation.user.displayName, expiresAt: toUtcIso(invitation.expiresAt), asksCode: invitation.codeHash !== null }
}

export async function acceptInvitation(auth: OfficeAuth, request: FastifyRequest, reply: FastifyReply, body: AcceptInvitationBody) {
  assertCsrf(request)
  const { token, invitation } = await openInvitation(auth, request, body.token)
  const displayName = body.displayName ?? invitation.user.displayName
  const problems = passwordProblems(body.password, { email: invitation.user.email, displayName })
  if (problems.length > 0) throw new ValidationError('Choose another password.', problems, 'Scegli un’altra password.')
  if (invitation.codeHash !== null) {
    const { id, codeHash } = invitation
    await proveToldCode(auth, request, token, { codeHash, command: 'auth.invitationCode', link: 'INVITATION', record: { type: 'Invitation', id }, over: INVALID, countTry: async (tx) => (await tx.invitation.updateManyAndReturn({ where: { id, acceptedAt: null, revokedAt: null, failedCodes: { lt: CODE_TRIES } }, data: { failedCodes: { increment: 1 } }, select: { failedCodes: true } }))[0]?.failedCodes ?? null }, body.code)
  }
  const passwordHash = await hashPassword(body.password)
  const locale = body.locale ?? invitation.user.locale
  // The session's secrets are minted outside the command: its result (which a receipt could store) never holds them.
  const secrets = mintSessionSecrets(token.tenantId, token.userId)

  const { result } = await auth.command(
    auth.contextFor(request, token.tenantId, token.userId),
    { name: 'users.acceptInvitation', input: { invitationId: invitation.id }, record: { type: 'User', id: token.userId, transition: { machine: userStatus, to: 'ACTIVE' } } },
    async ({ tx, now, audit }) => {
      const { count } = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now } })
      if (count !== 1) throw new NotFoundError(INVALID)
      await tx.user.update({
        where: { id: token.userId },
        data: { passwordHash, passwordChangedAt: now, displayName, locale, mustChangePassword: false, failedAttempts: 0, lockedUntil: null },
      })
      const session = await startSession(tx, {
        tenantId: token.tenantId,
        userId: token.userId,
        now,
        mfaProved: false,
        ipHash: auth.secrets.ipHash(clientAddressOf(request)),
        userAgent: request.headers['user-agent'],
        place: sessionPlaceOf(request),
        secrets,
      })
      audit({ recordType: 'User', recordId: token.userId, before: { status: 'INVITED' }, after: { status: 'ACTIVE', displayName, locale } })
      audit({ recordType: 'Invitation', recordId: invitation.id, after: { acceptedAt: toUtcIso(now) } })
      audit({ action: 'auth.signIn', recordType: 'Session', recordId: session.id, after: { userId: token.userId, secondFactor: null, companyId: session.companyId } })
      const { token: _token, csrfToken: _csrf, ...stored } = session
      return stored
    },
  )
  const started: StartedSession = { ...result, token: secrets.token.value, csrfToken: secrets.csrfToken }
  const requireMfa = await auth.inTenant(token.tenantId, token.userId, (client) => requiresMfa(client, { id: token.userId, requireMfa: invitation.user.requireMfa }, auth.clock.now()))
  return signedIn(reply, started, { id: token.userId, email: invitation.user.email, displayName, locale, requireMfa, totpConfirmedAt: null }, false, auth.clock.now())
}
