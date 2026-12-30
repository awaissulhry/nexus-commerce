import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { countryOfCompany } from '@nexus/factory-domain/tax/abroad'
import { isLocked } from '@nexus/factory-domain/auth/lockout/lockout'
import { hashPassword, passwordProblems } from '@nexus/factory-domain/auth/password/password'
import { said, inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { Locale } from '@nexus/factory-domain/email/rules'
import { requireContext, type OfficeContext } from '../../../core/context'
import { verifyPassword } from '../../../core/prove'
import { readableZone } from '../../../core/zones'
import { staffNoticeState } from '../../privacy/read'
import { officeSessionOf, type OfficeSession } from '../sessions/authenticator'
import { heldRoles, type HeldAssignment } from '../roles/access'
import { mfaRequired, mfaSatisfied } from '../sessions/grants'
import type { OfficeAuth } from '../sessions/office-auth'
import { endSessions, STEP_UP_VALID_MS } from '../sessions/session-store'
import { checkSecondFactor, markSession, newRecoveryCodes, newTotpSecret, otpauthUri, recordWrongSecret } from './second-factor'
import { openWaitingKey, sealWaitingKey } from './waiting-key'
import { stepUpStateOf, stepUpSwitchedOff } from './step-up-policy'
import { partsOn } from '../../admin/parts/parts'

/**
 * The signed-in person's own account (features PLT-048, PLT-063, PLT-070, PLT-127): who am I, two-factor set-up,
 * confirm and switch-off, the step-up, a new password, and the interface language.
 *
 * Step-up (A1 §3.10): bank details, issuing invoices, and user and role changes need a fresh code from the
 * authenticator app on this session, at most 5 minutes old (`requireStepUp`). B-W2b-404 (PLT-063): the code is proved by
 * office/step-up-policy.ts (every try recorded, each code once, repeated wrong codes lock step-up, never the sign-in),
 * and the company may switch an action off (office/step-up-actions.ts). While the account is locked no code is
 * accepted. Recovery codes do not step up: they are for signing in without the phone.
 */

const officeContextOf = (request: FastifyRequest): OfficeContext => requireContext(request) as OfficeContext

/** The step-up a risky route needs: a 403 that names `stepUp` when there is none this recent. */
export class StepUpRequiredError extends DomainError {
  override name = 'StepUpRequiredError'
  constructor() {
    super('forbidden', said('Confirm with a fresh code from your authenticator app first (step-up).', 'Prima conferma con un codice nuovo della tua app di autenticazione.'), [{ path: 'stepUp', message: 'Required.' }])
  }
}

export function stepUpUntil(session: Pick<OfficeSession, 'stepUpAt'>): Date | null {
  return session.stepUpAt ? new Date(session.stepUpAt.getTime() + STEP_UP_VALID_MS) : null
}

export function requireStepUp(auth: OfficeAuth, request: FastifyRequest): void {
  const session = officeSessionOf(request)
  // B-W2b-404 (PLT-063): the company switched this action off (Admin › Security; a fixed action always asks).
  if (stepUpSwitchedOff(request, session)) return
  freshCodeOrThrow(auth, session)
}

/**
 * owr-b-95 (the Owner's answer A of 2026-12-05, sessions/mail.ts): a fresh code WHATEVER the company's switch — before a
 * sign-in link is answered to an administrator to give by hand (no mail can go).
 */
export function requireFreshStepUp(auth: OfficeAuth, request: FastifyRequest): void {
  freshCodeOrThrow(auth, officeSessionOf(request))
}

function freshCodeOrThrow(auth: OfficeAuth, session: ReturnType<typeof officeSessionOf>): void {
  const until = stepUpUntil(session)
  if (until === null || until.getTime() <= auth.clock.now().getTime()) throw new StepUpRequiredError()
}

const COMPANY_VIEW = { id: true, code: true, legalName: true, tradeName: true, country: true, address: true, timezone: true } as const
const companyView = (company: { id: string; code: string; legalName: string; tradeName: string | null; country: string; address: unknown; timezone: string }) => ({
  id: company.id,
  code: company.code,
  name: company.tradeName ?? company.legalName,
  /** The country its papers are made in: what the pages ask of a customer follows it. */
  country: countryOfCompany({ country: company.country, address: company.address as { country?: string | null } | null }),
  /** Its clock (IANA): the pages show and take every time on it. */
  timeZone: company.timezone,
})

/** The active companies a person's live roles reach (any role: two-factor not yet proved still lists them). */
async function companiesOf(client: FactoryClient, held: readonly HeldAssignment[]) {
  if (held.length === 0) return []
  const every = held.some((assignment) => assignment.scope.allCompanies)
  const ids = [...new Set(held.flatMap((assignment) => assignment.scope.companyIds))]
  return client.company.findMany({ where: { status: 'ACTIVE', ...(every ? {} : { id: { in: ids } }) }, orderBy: [{ code: 'asc' }], select: COMPANY_VIEW })
}

const SITE_VIEW = { id: true, code: true, name: true, timezone: true } as const

/**
 * B-W2b-05 (PLT-008): the active sites of the screen's company that the person's live roles reach, for the top bar's
 * company and site switcher. Every site of the company when an assignment that reaches the company has no site limit
 * (`allSites`), else the sites those assignments name. Any role counts, as for the companies: the switcher only offers
 * what the grants reach, and the API checks every read against the grants themselves.
 */
async function sitesOf(client: FactoryClient, held: readonly HeldAssignment[], companyId: string) {
  const reaching = held.filter((assignment) => assignment.scope.allCompanies || assignment.scope.companyIds.includes(companyId))
  if (reaching.length === 0) return { sites: [], allSites: false }
  const allSites = reaching.some((assignment) => assignment.scope.siteIds.length === 0)
  const ids = [...new Set(reaching.flatMap((assignment) => assignment.scope.siteIds))]
  const sites = await client.site.findMany({ where: { companyId, status: 'ACTIVE', ...(allSites ? {} : { id: { in: ids } }) }, orderBy: [{ code: 'asc' }], select: SITE_VIEW })
  return { sites: sites.map(({ timezone, ...site }) => ({ ...site, timeZone: readableZone(timezone) })), allSites }
}

export async function me(auth: OfficeAuth, request: FastifyRequest) {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  const { tenant, company, companies, place, parts, user, staffNotice, stepUp } = await request.withClient(async (client) => {
    const held = await heldRoles(client, context.actorId, auth.clock.now())
    return {
      tenant: await client.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { id: true, slug: true, name: true } }),
      company: context.companyId ? await client.company.findUnique({ where: { id: context.companyId }, select: COMPANY_VIEW }) : null,
      companies: await companiesOf(client, held),
      // B-W2b-05: the screen company's sites this person reaches (the top bar's switcher).
      place: context.companyId ? await sitesOf(client, held, context.companyId) : { sites: [], allSites: false },
      parts: context.companyId ? await partsOn(client, context.companyId) : [],
      user: await client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { recoveryCodeHashes: true, totpPendingSecretEnc: true, startPage: true } }),
      // The screen's company's staff notice in force (B-W1-36): the web shows it once per version (GET /privacy/staff-notice).
      staffNotice: await staffNoticeState(client, context.companyId, context.actorId),
      // B-W2b-404: whether step-up is locked and how many wrong codes in a row lock it (the StepUpModal says so).
      stepUp: await stepUpStateOf(client, context.tenantId, context.actorId),
    }
  })
  const until = stepUpUntil(session)
  return {
    user: { id: context.actorId, email: session.user.email, displayName: session.user.displayName, locale: session.user.locale },
    tenant,
    company: company ? companyView(company) : null,
    companies: companies.map(companyView),
    sites: place.sites,
    allSites: place.allSites,
    session: {
      id: session.id,
      createdAt: toUtcIso(session.createdAt),
      idleExpiresAt: toUtcIso(session.idleExpiresAt),
      absoluteExpiresAt: toUtcIso(session.absoluteExpiresAt),
      stepUpUntil: until ? toUtcIso(until) : null,
      stepUpLockedUntil: stepUp.lockedUntil,
      stepUpFailuresLeft: stepUp.failuresLeft,
    },
    mfa: {
      enabled: session.user.totpEnabled,
      required: mfaRequired(session.user),
      satisfied: mfaSatisfied(session.user, session),
      recoveryCodesLeft: user.recoveryCodeHashes.length,
      setupWaits: openWaitingKey(auth.secrets, user.totpPendingSecretEnc, auth.clock.now()) !== null,
    },
    staffNotice,
    startPage: user.startPage,
    partsOn: [...parts],
    permissions: [...new Set(context.grants.flatMap((grant) => grant.permissions))].sort(),
  }
}

const TOTP_STATE = { totpSecretEnc: true, totpPendingSecretEnc: true, totpConfirmedAt: true, totpLastStep: true, recoveryCodeHashes: true, lockedUntil: true, passwordHash: true } as const

export async function startTotpSetup(auth: OfficeAuth, request: FastifyRequest): Promise<{ secret: string; otpauthUri: string }> {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { totpConfirmedAt: true } }))
  if (user.totpConfirmedAt !== null) throw new ConflictError('Two-factor is already on. Switch it off first to set up another device.', 'Il doppio fattore è già acceso. Per usare un altro dispositivo prima spegnilo.')
  const secret = newTotpSecret()
  await auth.command(context, { name: 'auth.totpSetup', input: null }, async ({ tx, now, audit }) => {
    await tx.user.update({ where: { id: context.actorId }, data: { totpPendingSecretEnc: sealWaitingKey(auth.secrets, secret, now) } })
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'pending' } })
    return null
  })
  return { secret, otpauthUri: otpauthUri(session.user.email, secret) }
}

/** "Cancel" of a set-up, the first one or a new phone's: its key is gone at once, so nobody can finish it later. The app that is on stays on. */
export async function cancelTotpSetup(auth: OfficeAuth, request: FastifyRequest): Promise<{ status: 'cancelled' }> {
  const context = officeContextOf(request)
  await auth.command(context, { name: 'auth.totpCancel', input: null }, async ({ tx, audit }) => {
    await tx.user.update({ where: { id: context.actorId }, data: { totpPendingSecretEnc: null } })
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'set-up cancelled' } })
    return null
  })
  return { status: 'cancelled' }
}

export async function confirmTotp(auth: OfficeAuth, request: FastifyRequest, code: string): Promise<{ recoveryCodes: string[] }> {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  const now = auth.clock.now()
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: TOTP_STATE }))
  if (user.totpConfirmedAt !== null) throw new ConflictError('Two-factor is already on.', 'Il doppio fattore è già acceso.')
  const pending = user.totpPendingSecretEnc
  const secret = openWaitingKey(auth.secrets, pending, now)
  if (secret === null) throw new InvalidStateError('Start the two-factor set-up first.', 'Prima inizia a impostare il doppio fattore.')
  const sealed = auth.secrets.seal(secret)
  const result = checkSecondFactor(auth.secrets, { totpSecretEnc: sealed, totpLastStep: null, recoveryCodeHashes: [] }, code, now, { recovery: false })
  if (!result.ok || result.proof.kind !== 'totp') {
    throw new ValidationError('The code does not match. Check the time on your phone and enter the current code.', [{ path: 'code', ...inWords('Does not match.', 'Non corrisponde.') }], 'Il codice non corrisponde. Controlla l’ora del telefono e scrivi il codice di adesso.')
  }
  const step = result.proof.step
  const codes = newRecoveryCodes(auth.secrets)
  await auth.command(context, { name: 'auth.totpConfirm', input: null }, async ({ tx, now: at, audit }) => {
    const { count } = await tx.user.updateMany({
      where: { id: context.actorId, totpPendingSecretEnc: pending, totpConfirmedAt: null },
      data: { totpSecretEnc: sealed, totpPendingSecretEnc: null, totpConfirmedAt: at, totpLastStep: step, recoveryCodeHashes: { set: codes.hashes } },
    })
    if (count !== 1) throw new ConflictError('Two-factor changed meanwhile. Start the set-up again.', 'Il doppio fattore è cambiato nel frattempo. Ricomincia dall’inizio.')
    // The code just proved the second factor on this session: its permissions apply from the next request.
    await markSession(tx, session.id, { mfaAt: at })
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'on', recoveryCodes: codes.hashes.length } })
    return null
  })
  return { recoveryCodes: codes.shown }
}

export async function disableTotp(auth: OfficeAuth, request: FastifyRequest, password: string): Promise<{ status: 'off' }> {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  if (mfaRequired(session.user)) throw new InvalidStateError('Two-factor is required for your account; it cannot be switched off.', 'Per il tuo accesso il doppio fattore è obbligatorio: non si può spegnere.')
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: TOTP_STATE }))
  if (user.totpConfirmedAt === null) throw new InvalidStateError('Two-factor is not on.', 'Il doppio fattore non è acceso.')
  if (isLocked(user, auth.clock.now())) throw new ForbiddenError('Too many wrong attempts. Wait a few minutes, then try again.', 'Troppi tentativi sbagliati. Aspetta qualche minuto, poi riprova.')
  if (!(await verifyPassword(password, user.passwordHash)).ok) {
    await recordWrongSecret(auth, context, 'auth.passwordCheckFailed', 'password')
    throw new ValidationError('The password is wrong.', [{ path: 'password', ...inWords('Wrong password.', 'Password sbagliata.') }], 'La password è sbagliata.')
  }
  await auth.command(context, { name: 'auth.totpDisable', input: null }, async ({ tx, now, audit }) => {
    await tx.user.update({
      where: { id: context.actorId },
      data: { totpSecretEnc: null, totpPendingSecretEnc: null, totpConfirmedAt: null, totpLastStep: null, recoveryCodeHashes: { set: [] } },
    })
    // A link that lies in a mailbox was made for an account with two locks: it stops with the second one.
    const { count } = await tx.passwordReset.updateMany({ where: { userId: context.actorId, usedAt: null }, data: { usedAt: now } })
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'off', ...(count > 0 ? { linksStopped: count } : {}) } })
    return null
  })
  return { status: 'off' }
}

/**
 * gh-b-5 (glitch hunt 12-07, BASE B4; design shell.profile two-factor: "Replace authenticator" · "New recovery codes", each
 * after a fresh code): a person whose role requires two-factor (the Owner, an Administrator, every role that sees money) could
 * never move the authenticator to a new phone (switching off is refused for them, set-up is refused while it is on) nor get
 * new recovery codes. Replace: a fresh code from the current app (requireFreshStepUp), then a new secret waits (pending) until
 * a code of the NEW app proves it; then it takes the old one's place, with 10 new recovery codes (shown once, the old ones
 * stop). New recovery codes: a fresh code, 10 new ones shown once. The sessions go on (each already proved two-factor).
 */
export async function startTotpReplace(auth: OfficeAuth, request: FastifyRequest): Promise<{ secret: string; otpauthUri: string }> {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { totpConfirmedAt: true } }))
  if (user.totpConfirmedAt === null) throw new InvalidStateError('Two-factor is not on: set it up first.', 'Il doppio fattore non è acceso: prima impostalo.')
  requireFreshStepUp(auth, request)
  const secret = newTotpSecret()
  await auth.command(context, { name: 'auth.totpReplaceStart', input: null }, async ({ tx, now, audit }) => {
    await tx.user.update({ where: { id: context.actorId }, data: { totpPendingSecretEnc: sealWaitingKey(auth.secrets, secret, now) } })
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'replace pending' } })
    return null
  })
  return { secret, otpauthUri: otpauthUri(session.user.email, secret) }
}

export async function confirmTotpReplace(auth: OfficeAuth, request: FastifyRequest, code: string): Promise<{ recoveryCodes: string[] }> {
  const context = officeContextOf(request)
  const now = auth.clock.now()
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: TOTP_STATE }))
  if (user.totpConfirmedAt === null) throw new InvalidStateError('Two-factor is not on: set it up first.', 'Il doppio fattore non è acceso: prima impostalo.')
  const pending = user.totpPendingSecretEnc
  const secret = openWaitingKey(auth.secrets, pending, now)
  if (secret === null) throw new InvalidStateError('Start "Replace authenticator" first.', 'Prima premi «Sostituisci l’app di autenticazione».')
  const sealed = auth.secrets.seal(secret)
  const result = checkSecondFactor(auth.secrets, { totpSecretEnc: sealed, totpLastStep: null, recoveryCodeHashes: [] }, code, now, { recovery: false })
  if (!result.ok || result.proof.kind !== 'totp') {
    throw new ValidationError('The code does not match. Enter the current code of the NEW app; check the time on that phone.', [{ path: 'code', ...inWords('Does not match.', 'Non corrisponde.') }], 'Il codice non corrisponde. Scrivi il codice di adesso della NUOVA app; controlla l’ora di quel telefono.')
  }
  const step = result.proof.step
  const codes = newRecoveryCodes(auth.secrets)
  await auth.command(context, { name: 'auth.totpReplace', input: null }, async ({ tx, now: at, audit }) => {
    const { count } = await tx.user.updateMany({
      where: { id: context.actorId, totpPendingSecretEnc: pending, totpConfirmedAt: { not: null } },
      data: { totpSecretEnc: sealed, totpPendingSecretEnc: null, totpConfirmedAt: at, totpLastStep: step, recoveryCodeHashes: { set: codes.hashes } },
    })
    if (count !== 1) throw new ConflictError('Two-factor changed meanwhile. Start "Replace authenticator" again.', 'Il doppio fattore è cambiato nel frattempo. Ricomincia da «Sostituisci l’app di autenticazione».')
    audit({ recordType: 'User', recordId: context.actorId, after: { totp: 'replaced', recoveryCodes: codes.hashes.length } })
    return null
  })
  return { recoveryCodes: codes.shown }
}

export async function renewRecoveryCodes(auth: OfficeAuth, request: FastifyRequest): Promise<{ recoveryCodes: string[] }> {
  const context = officeContextOf(request)
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { totpConfirmedAt: true } }))
  if (user.totpConfirmedAt === null) throw new InvalidStateError('Two-factor is not on: set it up first.', 'Il doppio fattore non è acceso: prima impostalo.')
  requireFreshStepUp(auth, request)
  const codes = newRecoveryCodes(auth.secrets)
  await auth.command(context, { name: 'auth.recoveryCodesRenew', input: null }, async ({ tx, audit }) => {
    const { count } = await tx.user.updateMany({ where: { id: context.actorId, totpConfirmedAt: { not: null } }, data: { recoveryCodeHashes: { set: codes.hashes } } })
    if (count !== 1) throw new ConflictError('Two-factor changed meanwhile. Try again.', 'Il doppio fattore è cambiato nel frattempo. Riprova.')
    audit({ recordType: 'User', recordId: context.actorId, after: { recoveryCodes: codes.hashes.length } })
    return null
  })
  return { recoveryCodes: codes.shown }
}

/**
 * A new password from the signed-in person (PLT-070, SCR-007): the current one first, checked as at sign-in (a wrong one
 * counts towards the lockout; while locked nothing is accepted), then the password rules, then in one command: the new
 * hash (only if the stored one is still the one checked), the lock cleared, every open reset link used up, and every
 * OTHER session ended (a changed password means "lock out whoever had it"). This session goes on; two-factor stays.
 */
export async function changePassword(
  auth: OfficeAuth,
  request: FastifyRequest,
  body: { readonly currentPassword: string; readonly password: string },
): Promise<{ status: 'password_changed'; sessionsEnded: number }> {
  const context = officeContextOf(request)
  const session = officeSessionOf(request)
  const user = await request.withClient((client) => client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { passwordHash: true, lockedUntil: true } }))
  if (isLocked(user, auth.clock.now())) throw new ForbiddenError('Too many wrong attempts. Wait a few minutes, then try again.', 'Troppi tentativi sbagliati. Aspetta qualche minuto, poi riprova.')
  if (!(await verifyPassword(body.currentPassword, user.passwordHash)).ok) {
    await recordWrongSecret(auth, context, 'auth.passwordCheckFailed', 'password')
    throw new ValidationError('The current password is wrong.', [{ path: 'currentPassword', ...inWords('Wrong password.', 'Password sbagliata.') }], 'La password di adesso è sbagliata.')
  }
  const problems = passwordProblems(body.password, { email: session.user.email, displayName: session.user.displayName })
  if (problems.length > 0) throw new ValidationError('Choose another password.', problems, 'Scegli un’altra password.')
  const passwordHash = await hashPassword(body.password)
  const { result } = await auth.command(context, { name: 'auth.passwordChange', input: null }, async ({ tx, now, audit }) => {
    const { count } = await tx.user.updateMany({
      where: { id: context.actorId, status: 'ACTIVE', passwordHash: user.passwordHash },
      data: { passwordHash, passwordChangedAt: now, mustChangePassword: false, failedAttempts: 0, lockedUntil: null },
    })
    if (count !== 1) throw new ConflictError('The password changed meanwhile. Sign in again.', 'La password è cambiata nel frattempo. Entra di nuovo.')
    await tx.passwordReset.updateMany({ where: { userId: context.actorId, usedAt: null }, data: { usedAt: now } })
    const sessionsEnded = await endSessions(tx, { userId: context.actorId, now, reason: 'PASSWORD_CHANGED', exceptSessionId: session.id })
    audit({ recordType: 'User', recordId: context.actorId, after: { passwordChangedAt: toUtcIso(now), sessionsEnded } })
    return { sessionsEnded }
  })
  return { status: 'password_changed', sessionsEnded: result.sessionsEnded }
}

/** The signed-in person's interface language (PLT-127): the office layout reads it on every page. */
/** "Start with this page": kept with the person; null goes back to Today. */
export async function setStartPage(auth: OfficeAuth, request: FastifyRequest, startPage: string | null): Promise<{ startPage: string | null }> {
  const context = officeContextOf(request)
  await auth.command(context, { name: 'auth.setStartPage', input: { startPage } }, async ({ tx, audit }) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { startPage: true } })
    await tx.user.update({ where: { id: context.actorId }, data: { startPage } })
    audit({ recordType: 'User', recordId: context.actorId, before: { startPage: before.startPage }, after: { startPage } })
    return null
  })
  return { startPage }
}

export async function setLocale(auth: OfficeAuth, request: FastifyRequest, locale: Locale): Promise<{ locale: Locale }> {
  const context = officeContextOf(request)
  await auth.command(context, { name: 'auth.setLocale', input: { locale } }, async ({ tx, audit }) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { locale: true } })
    await tx.user.update({ where: { id: context.actorId }, data: { locale } })
    audit({ recordType: 'User', recordId: context.actorId, before: { locale: before.locale }, after: { locale } })
    return null
  })
  return { locale }
}
