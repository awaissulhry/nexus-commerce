import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, FactoryDatabase } from '@nexus/factory-db'
import { pinKeyring, type PinKeyring } from '@nexus/factory-domain/auth/floor/pin'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandOutcome, type CommandSpec, type CommandTools } from '../../../core/command'
import type { Authenticator, OfficeContext } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { serverClock, type Clock } from '../../../core/time'
import type { FactoryEnv } from '../../../env'
import { floorAuthenticator, sessionAuthenticator } from '../floor/authenticator'
import { linkAuthenticator, withLinkSessions } from '../../links/authenticator'
import { portalAuthenticator, withPortalSessions } from '../portal/authenticator'
import { officeAuthenticator } from './authenticator'
import { emailAuthMailer } from '../../email-out/auth-mail'
import type { AuthMailer, AuthMessage } from './mail'
import { authSecrets, type AuthSecrets } from './secrets'

/**
 * Office sign-in as one object (plan A1 §3.10): the real `Authenticator` for office cookies (and one-off link tokens,
 * platform/links; and, for a request that carries a floor session cookie, the floor's: platform/auth/floor), and what
 * the auth and link routes (platform/auth/{office,sessions,invitations,users,roles,floor}, platform/links) share.
 * `src/index.ts` makes it and hands it to `buildApp`
 * (`officeAuth`), which uses its authenticator and decorates the app with it; a route reads it with `officeAuthOf`.
 *
 * Before a session exists (sign-in, an invitation or reset link) the tenant comes from the request: the sign-in names
 * the tenant's slug (read in the platform scope, the only use of factory_platform here), a link or cookie carries the
 * tenant's id. Everything else runs in that tenant's office scope (factory_runtime), and every write goes through
 * command(), on this object's clock, with its audit rows.
 */

export interface AuthRateLimit {
  readonly max: number
  readonly timeWindowMs: number
}

/** Per client address, on top of the app's global limit (A1 §3.10: rate limits on every public route). */
export interface AuthRateLimits {
  /**
   * Sign-in: tries for one e-mail from one network. The network as a whole: SIGN_IN_PEOPLE_OF_A_NETWORK times as many. The account itself
   * locks after a few wrong passwords, wherever they come from (factory-domain auth/lockout).
   */
  readonly signIn: AuthRateLimit
  /** Asking for a reset link (each one may mean an email). */
  readonly resetRequest: AuthRateLimit
  /** Using a link or an enrolment code (long random tokens): accept an invitation, set a new password, preview, set up a tablet. */
  readonly tokenUse: AuthRateLimit
  /** Step-up and two-factor codes: per signed-in person, over all their sessions. */
  readonly codes: AuthRateLimit
  /** Opening and answering a one-off link (a long random token), a sign-in page's head and its short check: a house opens them at one time. */
  readonly linkUse: AuthRateLimit
  /** Floor sign-in, switch and PIN change: per enrolled device (a plant's tablets may share one address). */
  readonly floorSignIn: AuthRateLimit
}

/**
 * How many times `signIn` a network has as a whole: 12 × 10 = 120 a minute. A person with an authenticator asks twice (the password, then
 * the code), so a house of sixty comes in within one minute.
 */
export const SIGN_IN_PEOPLE_OF_A_NETWORK = 12

export const AUTH_RATE_LIMITS: AuthRateLimits = Object.freeze({
  signIn: { max: 10, timeWindowMs: 60_000 },
  resetRequest: { max: 5, timeWindowMs: 15 * 60_000 },
  tokenUse: { max: 120, timeWindowMs: 15 * 60_000 },
  codes: { max: 10, timeWindowMs: 5 * 60_000 },
  linkUse: { max: 120, timeWindowMs: 60_000 },
  floorSignIn: { max: 30, timeWindowMs: 60_000 },
})

/** The actor of reads made before the person is known (a sign-in looking up the email). It never writes. */
export const PRE_SESSION_ACTOR_ID = '00000000-0000-7000-8000-000000000001'

export interface OfficeAuthOptions {
  readonly database: FactoryDatabase
  readonly environment: FactoryEnv['FACTORY_ENV']
  /** FACTORY_COOKIE_SECRET: the keys of auth/sessions/secrets.ts derive from it. */
  readonly cookieSecret: string
  /** FACTORY_PIN_PEPPER (and FACTORY_PIN_PEPPER_PREVIOUS during a rotation): the floor PIN hashes' pepper. */
  readonly pinPepper: string
  readonly pinPepperPrevious?: string | undefined
  /** FACTORY_WEB_ORIGIN: invitation and reset links point at the web. */
  readonly webOrigin: string
  readonly clock?: Clock
  /** Default email out's (`emailAuthMailer`: SES through the gateway, on this object's database and clock). */
  readonly mailer?: AuthMailer
  readonly rateLimits?: Partial<AuthRateLimits>
}

export interface OfficeAuth {
  readonly database: FactoryDatabase
  readonly clock: Clock
  readonly secrets: AuthSecrets
  /** The floor PIN peppers (factory-domain auth/floor/pin): the current one hashes, previous ones still verify. */
  readonly pins: PinKeyring
  readonly rateLimits: AuthRateLimits
  /**
   * Reads the session of a request (core/context.ts Authenticator): a one-off link's token in the `x-factory-link`
   * header (platform/links/authenticator.ts), else for a partner route the portal cookie's (portal/authenticator.ts,
   * B-W2b-159: no office fallback), else the floor session cookie's (floor/authenticator.ts: no office fallback), else
   * the office session cookie.
   */
  readonly authenticate: Authenticator
  /** Reads inside a tenant before a session exists, as `actorId` (a link's user, or PRE_SESSION_ACTOR_ID). */
  inTenant<T>(tenantId: string, actorId: string, work: (client: FactoryClient) => Promise<T>): Promise<T>
  /** Reads the platform tables (the tenant of a slug). */
  inPlatform<T>(work: (client: FactoryClient) => Promise<T>): Promise<T>
  /** command() on this object's clock, for an office context. */
  command<Result, State extends string = string, Facts = undefined>(
    context: OfficeContext,
    spec: CommandSpec<State, Facts>,
    work: (tools: CommandTools) => Promise<Result>,
  ): Promise<CommandOutcome<Result>>
  /** The office context of a person before their session exists (a sign-in, an accepted link): no grants. */
  contextFor(request: FastifyRequest, tenantId: string, userId: string, grants?: readonly Grant[]): OfficeContext
  /** A web link with a token in its fragment (never sent to a server, never in an access log). */
  link(path: string, token: string): string
  /**
   * Hands a message to the mailer after its command committed; a failure is logged, never thrown. Resolves to whether the
   * mailer took it (owr-b-94: false when it refused, e.g. no verified sending identity), so an invite says "not sent"
   * instead of "sent"; the anonymous reset request ignores it (its answer never tells).
   */
  deliver(message: AuthMessage, log: FastifyBaseLogger): Promise<boolean>
  /**
   * owr-b-95 (the Owner's 12-05 A, sessions/mail.ts): whether a sign-in mail of this tenant can go now. False on an own
   * server before its mail: then an invitation and an administrator's new sign-in link answer the link once instead. With `to`: can
   * it reach that address too? False while the address is blocked (it came back, "spam", or we stopped it): the same link by hand.
   */
  mailReady(tenantId: string, to?: string): Promise<boolean>
  /** Does a sign-in mail of this tenant stay readable in the factory's own mailbox (sessions/mail.ts leavesCopy)? */
  mailLeavesCopy(tenantId: string): Promise<boolean>
  /** Work that must not delay the answer (so its time says nothing); a failure is logged. */
  afterAnswer(work: () => Promise<void>, log: FastifyBaseLogger): void
  /** Resolves when all `afterAnswer` work has ended (tests). */
  settled(): Promise<void>
}

export function createOfficeAuth(options: OfficeAuthOptions): OfficeAuth {
  const clock = options.clock ?? serverClock
  const mailer = options.mailer ?? emailAuthMailer({ database: options.database, clock })
  const secrets = authSecrets(options.cookieSecret)
  const settings = { ...COMMAND_SETTINGS, clock }
  const pending = new Set<Promise<void>>()
  const origin = options.webOrigin.replace(/\/+$/, '')

  return {
    database: options.database,
    clock,
    secrets,
    pins: pinKeyring(options.pinPepper, options.pinPepperPrevious ? [options.pinPepperPrevious] : []),
    rateLimits: { ...AUTH_RATE_LIMITS, ...options.rateLimits },
    authenticate: withLinkSessions(
      linkAuthenticator({ database: options.database, clock }),
      // B-W2b-159: a partner route is a portal session (the __Host-factory_portal cookie) or nothing; the rest as before.
      withPortalSessions(
        portalAuthenticator({ database: options.database, clock }),
        sessionAuthenticator(officeAuthenticator({ database: options.database, clock }), floorAuthenticator({ database: options.database, clock })),
      ),
    ),
    inTenant: (tenantId, actorId, work) => options.database.withScope({ audience: 'office', tenantId, actorId }, work),
    inPlatform: (work) => options.database.withScope({ audience: 'platform' }, work),
    command: (context, spec, work) => runCommand(callerFor(options.database, context), spec, work, settings),
    contextFor: (request, tenantId, userId, grants = []) => ({ audience: 'office', tenantId, actorId: userId, grants, requestId: String(request.id) }),
    link: (path, token) => `${origin}${path}#token=${encodeURIComponent(token)}`,
    mailLeavesCopy: (tenantId) => (mailer.leavesCopy ? mailer.leavesCopy(tenantId) : Promise.resolve(false)),
    mailReady: (tenantId, to) => (mailer.canDeliver ? mailer.canDeliver(tenantId, to) : Promise.resolve(true)),
    async deliver(message, log) {
      try {
        await mailer.deliver(message)
        return true
      } catch (error) {
        log.error({ err: error, kind: message.kind }, 'an office sign-in message could not be handed to the mailer')
        return false
      }
    },
    afterAnswer(work, log) {
      const task: Promise<void> = work()
        .catch((error: unknown) => log.error({ err: error }, 'office sign-in background work failed'))
        .finally(() => pending.delete(task))
      pending.add(task)
    },
    async settled() {
      while (pending.size > 0) await Promise.allSettled([...pending])
    },
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Office sign-in (platform/auth/sessions/office-auth.ts), or null when the app was built without it. */
    officeAuth: OfficeAuth | null
  }
}

/** The app's office sign-in; a 503 when the app was built without it (a test of another part). */
export function officeAuthOf(instance: FastifyInstance): OfficeAuth {
  const auth = instance.officeAuth
  if (!auth) throw new ApiError('not_ready', 'Office sign-in is not configured in this process.')
  return auth
}
