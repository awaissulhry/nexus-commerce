import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { describeUrlHost, isLoopbackUrl } from '@nexus/db-kit/url-guard'
import { trustedProxies, TrustedProxiesError } from '@nexus/factory-domain/core/client-address'

/**
 * The factory API's configuration. It reads ONE file, apps/factory-api/.env, by explicit path (src/ and dist/ both sit
 * one level below the workspace), and only variables named FACTORY_…. It never reads the repository root's `.env`: on
 * the Owner's Mac that file holds Commerce's production credentials, and its DATABASE_URL can never be picked up here.
 *
 * Variables:
 *   FACTORY_ENV               local | test | own-server | staging | production (own-server: a real server on a machine of
 *                             the Owner's own, off Railway; GOLIVE step 1, see the refusals below)
 *   FACTORY_DATABASE_URL      the runtime login `factory_app` (never the owner; openFactoryDatabase audits it at boot)
 *   FACTORY_DATABASE_CLIENTS  optional, 1-64: about how many database clients each process keeps, one per tenant, floor site
 *                             and portal party; default factory-db's DEFAULT_CLIENT_CAPACITY (64). They share one engine and
 *                             cost little (factory-db's shared-engine.ts), so there is hardly a reason to set it
 *   FACTORY_REDIS_URL         Redis (queues, rate limits, cron locks)
 *   FACTORY_QUEUE_PREFIX      every Redis key of the queues, cron locks and live screens sits under it; required with
 *                             local and test (the local Redis is shared by every worktree: the worktree's step, w0_12),
 *                             `factory` by default on Railway (each environment has its own Redis)
 *   FACTORY_HOST, FACTORY_PORT
 *   FACTORY_WEB_ORIGIN        the factory web's origin, the only one allowed cross-origin (local: http://localhost:3200)
 *   FACTORY_COOKIE_SECRET     signs cookies and proves the server's own tokens (factory-domain auth/token-proof.ts); local and
 *                             test fall back to a fixed placeholder. After a change nobody is signed out by the proof: each browser and
 *                             device is looked up once more and gets a new one (platform/auth/token-gate.ts)
 *   FACTORY_PIN_PEPPER        the server-side pepper of floor PIN hashes (HMAC before scrypt, never stored), at least
 *                             32 characters; local and test fall back to a fixed placeholder
 *   FACTORY_PIN_PEPPER_PREVIOUS  optional: the pepper before a rotation, so older PIN hashes still open (each is
 *                             re-hashed with the current one at its next sign-in); drop it once they all were
 *   FACTORY_TRUSTED_PROXIES   B-W2b-F57: the proxies in front of the API whose X-Forwarded-For counts (the browser's
 *                             address behind the web; core/client-address.ts): addresses, ranges (address/prefix) and
 *                             the sets `loopback` and `private`, comma or space separated, or `none`; local and test
 *                             default `loopback` (the web beside the API); staging and production must set it (Railway:
 *                             `private`, apps/factory-api/CLAUDE.md "Client address")
 *   FACTORY_SECRETS_MASTER_KEY  local, test and own-server only: the master key that wraps the data keys of sealed secrets
 *                             (platform/secrets), 32 random bytes in base64 (`openssl rand -base64 32`); optional on local
 *                             and test (sealing and opening fail without it), required on own-server
 *   FACTORY_KMS_KEY_ID        staging and production only, and required there: the AWS KMS key that wraps them instead
 *   FACTORY_AWS_REGION        default eu-south-1
 *   FACTORY_AWS_ACCESS_KEY_ID, FACTORY_AWS_SECRET_ACCESS_KEY
 *                             staging and production only, and required there: the IAM user for KMS (passed to the AWS
 *                             client explicitly, so it never falls back to a profile or another variable)
 *   FACTORY_LOCAL_FILES_DIR   local, test and own-server only: the folder of the local file store (the store of a FAKE
 *                             R2 account; platform/files), an absolute path; local and test default to a folder under
 *                             the system's temporary directory named after FACTORY_QUEUE_PREFIX; own-server requires it,
 *                             outside the temporary directory (a restart may empty that one)
 *   FACTORY_HIDE_TEST_MODE_BANNER  local only (B-W2b-F58; the Owner's answer A of 11-15): `1` hides the office shell's top
 *                             TEST MODE bar on the Owner's local test server, while the test carrier and the fake SDI keep
 *                             working and every other TEST word stays (GET /shell/notices says the bar is hidden); refused on
 *                             any other environment, test included
 *   FACTORY_VAPID_PUBLIC_KEY, FACTORY_VAPID_PRIVATE_KEY, FACTORY_VAPID_SUBJECT
 *                             optional, B-W2b-385 (PLT-140): the server's Web Push keys (a P-256 pair, base64url: 65 and 32
 *                             bytes) and who runs it (mailto: or https), all three or none; without them push says it is not
 *                             available (platform/notifications/push/service.ts)
 *
 * Refusals:
 *   - FACTORY_HIDE_TEST_MODE_BANNER on any FACTORY_ENV but local (B-W2b-F58);
 *   - FACTORY_ENV local or test: the database and Redis must be on this machine (loopback), and FACTORY_QUEUE_PREFIX
 *     must be set; no KMS or AWS variable (nothing local reaches AWS);
 *   - FACTORY_ENV own-server (a real server off Railway, GOLIVE): never on Railway; an https web origin, a real cookie
 *     secret and PIN pepper (as staging and production), the local master key and the local files folder (outside the
 *     temporary directory) both required, no KMS or AWS variable, and FACTORY_TRUSTED_PROXIES. The database and Redis may
 *     be on another host (the containers' own network). Everything else treats it as a live server: every other `local or
 *     test` branch of the app (fakes, the local mailbox, placeholder texts, made-up GTIN ranges, unscanned outside
 *     uploads, the read log's default) stays as on production;
 *   - FACTORY_ENV staging or production: only on Railway (RAILWAY_ENVIRONMENT set by the platform, never by the file),
 *     with an https web origin, a real cookie secret and PIN pepper of at least 32 characters each (never the local
 *     placeholders), the KMS key
 *     and its AWS keys, no local master key and no local files folder (files are on R2 there), and FACTORY_TRUSTED_PROXIES
 *     (B-W2b-F57: `none` when nothing stands in front; unset, every browser behind the web would share one address).
 */
export const FACTORY_ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url))

const PREFIX = 'FACTORY_'

/** The connections of each process's database pool (beside them the inner lane's: factory-db). The worker and the scheduler each have the background's. */
export const DATABASE_POOL = Object.freeze({ api: 10, background: 8 })

/** A second database connection from inside an open transaction (factory-db): a mistake to find while building, never a reason to fail a customer. */
export const insideTransactionOn = (environment: string): 'refuse' | 'report' => (environment === 'local' || environment === 'test' ? 'refuse' : 'report')

export class FactoryEnvError extends Error {
  override name = 'FactoryEnvError'
}

/** The cookie secret of local and test runs. Public on purpose: staging and production refuse it. */
export const LOCAL_COOKIE_SECRET = 'factory-local-cookie-secret-not-for-staging-or-production'
/** The PIN pepper of local and test runs. Public on purpose: staging and production refuse it. */
export const LOCAL_PIN_PEPPER = 'factory-local-pin-pepper-not-for-staging-or-production'
const LOCAL_WEB_ORIGIN = 'http://localhost:3200'

/** A queue prefix: 1-32 lower-case letters, digits or underscores, starting with a letter. */
export const QUEUE_PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,31}$/
const RAILWAY_QUEUE_PREFIX = 'factory'

const origin = z.string().refine(
  (value) => {
    try {
      const url = new URL(value)
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
    } catch {
      return false
    }
  },
  { message: 'must be an origin: scheme, host and optional port, no path or trailing slash' },
)

const schema = z.object({
  FACTORY_ENV: z.enum(['local', 'test', 'own-server', 'staging', 'production']),
  FACTORY_DATABASE_URL: z.string().min(1),
  FACTORY_DATABASE_CLIENTS: z.coerce.number().int().min(1).max(64).optional(),
  FACTORY_REDIS_URL: z.string().min(1),
  FACTORY_QUEUE_PREFIX: z
    .string()
    .regex(QUEUE_PREFIX_PATTERN, { message: 'must be 1-32 lower-case letters, digits or underscores, starting with a letter' })
    .optional()
    .or(z.literal('').transform(() => undefined)),
  FACTORY_HOST: z.string().min(1).optional(),
  FACTORY_PORT: z.coerce.number().int().min(1).max(65535).default(8190),
  FACTORY_WEB_ORIGIN: origin.optional(),
  FACTORY_COOKIE_SECRET: z.string().min(1).optional(),
  FACTORY_PIN_PEPPER: z.string().min(16).optional(),
  FACTORY_PIN_PEPPER_PREVIOUS: z.string().min(16).optional(),
  // B-W2b-F57: checked by factory-domain's trustedProxies (words for a bad entry); the default per environment below.
  FACTORY_TRUSTED_PROXIES: z
    .string()
    .superRefine((value, context) => {
      try {
        trustedProxies(value)
      } catch (error) {
        if (!(error instanceof TrustedProxiesError)) throw error
        context.addIssue({ code: 'custom', message: error.message })
      }
    })
    .optional(),
  FACTORY_SECRETS_MASTER_KEY: z
    .string()
    .refine((value) => /^[A-Za-z0-9+/]{43}=$/.test(value) && Buffer.from(value, 'base64').length === 32, {
      message: 'must be 32 random bytes in base64 (openssl rand -base64 32)',
    })
    .optional(),
  FACTORY_KMS_KEY_ID: z.string().min(1).optional(),
  FACTORY_AWS_REGION: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, { message: 'must be an AWS region such as eu-south-1' }).default('eu-south-1'),
  FACTORY_AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  FACTORY_AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  FACTORY_LOCAL_FILES_DIR: z.string().refine(isAbsolute, { message: 'must be an absolute path' }).optional(),
  // B-W2b-F58: the Owner's local test server only (refused below on every other environment).
  FACTORY_HIDE_TEST_MODE_BANNER: z.enum(['0', '1'], { message: 'must be 1 (hide the TEST MODE bar) or 0' }).optional(),
  // B-W2b-385: the Web Push keys (base64url) and their subject; checked as a pair by the push runtime.
  FACTORY_VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{87}$/, { message: 'must be an uncompressed P-256 public key in base64url (87 characters)' }).optional(),
  FACTORY_VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{43}$/, { message: 'must be a P-256 private key in base64url (43 characters)' }).optional(),
  FACTORY_VAPID_SUBJECT: z.string().regex(/^(mailto:\S+@\S+|https:\/\/\S+)$/, { message: 'must be a mailto: address or an https address' }).optional(),
})

export type FactoryEnv = Readonly<
  z.infer<typeof schema> & {
    FACTORY_HOST: string
    FACTORY_WEB_ORIGIN: string
    FACTORY_COOKIE_SECRET: string
    FACTORY_PIN_PEPPER: string
    FACTORY_QUEUE_PREFIX: string
    FACTORY_TRUSTED_PROXIES: string
  }
>

type Sources = { file?: string; processEnv?: NodeJS.ProcessEnv }

/** FACTORY_ variables from the file, then from the process environment (the process wins, as on Railway). */
export function readFactoryVariables({ file = FACTORY_ENV_FILE, processEnv = process.env }: Sources = {}): Record<
  string,
  string
> {
  const fromFile: Record<string, string | undefined> = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
  const variables: Record<string, string> = {}
  for (const source of [fromFile, processEnv]) {
    for (const [key, value] of Object.entries(source)) {
      if (key.startsWith(PREFIX) && value !== undefined) variables[key] = value
    }
  }
  return variables
}

/**
 * What every live server needs (staging, production, own-server): an https web origin, a real cookie secret and PIN
 * pepper (32+ characters, never the public local placeholders), and the proxies in front of the API named.
 */
function assertLiveBasics(env: z.infer<typeof schema>): void {
  if (env.FACTORY_WEB_ORIGIN === undefined || !env.FACTORY_WEB_ORIGIN.startsWith('https://')) {
    throw new FactoryEnvError(`FACTORY_WEB_ORIGIN must be set to the https origin of the factory web with FACTORY_ENV=${env.FACTORY_ENV}`)
  }
  const secret = env.FACTORY_COOKIE_SECRET
  if (secret === undefined || secret.length < 32 || secret === LOCAL_COOKIE_SECRET) {
    throw new FactoryEnvError(
      `FACTORY_COOKIE_SECRET must be a random secret of at least 32 characters with FACTORY_ENV=${env.FACTORY_ENV} (not the local placeholder)`,
    )
  }
  for (const key of ['FACTORY_PIN_PEPPER', 'FACTORY_PIN_PEPPER_PREVIOUS'] as const) {
    const pepper = env[key]
    if ((key === 'FACTORY_PIN_PEPPER' && pepper === undefined) || (pepper !== undefined && (pepper.length < 32 || pepper === LOCAL_PIN_PEPPER))) {
      throw new FactoryEnvError(`${key} must be a random secret of at least 32 characters with FACTORY_ENV=${env.FACTORY_ENV} (not the local placeholder)`)
    }
  }
  // B-W2b-F57: behind the web every browser would be the web's one address (one rate-limit budget for everybody).
  if (env.FACTORY_TRUSTED_PROXIES === undefined || env.FACTORY_TRUSTED_PROXIES.trim() === '') {
    throw new FactoryEnvError(
      `FACTORY_TRUSTED_PROXIES must be set with FACTORY_ENV=${env.FACTORY_ENV}: the proxies in front of the API (on Railway \`private\`), or \`none\``,
    )
  }
}

/** A folder as written and as its real path (macOS: /tmp is a link into /private); the folder as written when it is missing. */
function bothPaths(folder: string): string[] {
  const written = resolve(folder)
  try {
    return [written, realpathSync(written)]
  } catch {
    return [written]
  }
}

/** Whether a folder sits in the system's temporary directory, /tmp or /var/tmp (or their real paths): a restart may empty them. */
function insideTemporaryFolder(folder: string): boolean {
  const paths = bothPaths(folder).map((path) => path + sep)
  const temporaries = [tmpdir(), '/tmp', '/var/tmp'].flatMap(bothPaths).map((path) => path + sep)
  return paths.some((path) => temporaries.some((temporary) => path.startsWith(temporary)))
}

/** Validates the variables and applies the refusals. `railwayEnvironment` comes from the platform, never the file. */
export function parseFactoryEnv(variables: Record<string, string>, railwayEnvironment: string | undefined): FactoryEnv {
  const parsed = schema.safeParse(variables)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    throw new FactoryEnvError(`apps/factory-api configuration is not valid: ${problems.join('; ')}`)
  }
  const env = parsed.data
  // B-W2b-F57: a hop count trusted whoever came N hops deep (a direct request could forge its address); it is gone.
  if (variables.FACTORY_TRUST_PROXY_HOPS !== undefined) {
    throw new FactoryEnvError('FACTORY_TRUST_PROXY_HOPS is gone: name the proxies in front of the API in FACTORY_TRUSTED_PROXIES instead')
  }
  const local = env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test'
  // B-W2b-F58: hiding the TEST MODE bar is for the Owner's local test server only; anywhere else the bar must show.
  if (env.FACTORY_HIDE_TEST_MODE_BANNER !== undefined && env.FACTORY_ENV !== 'local') {
    throw new FactoryEnvError(
      `FACTORY_HIDE_TEST_MODE_BANNER is for the local test server only (FACTORY_ENV=local); with FACTORY_ENV=${env.FACTORY_ENV} the TEST MODE bar always shows while a test mode is on`,
    )
  }
  if (local) {
    for (const key of ['FACTORY_DATABASE_URL', 'FACTORY_REDIS_URL'] as const) {
      if (!isLoopbackUrl(env[key])) {
        throw new FactoryEnvError(
          `${key} points at ${describeUrlHost(env[key])}; with FACTORY_ENV=${env.FACTORY_ENV} only a loopback host is allowed`,
        )
      }
    }
    if (env.FACTORY_QUEUE_PREFIX === undefined) {
      throw new FactoryEnvError(
        `FACTORY_QUEUE_PREFIX is required with FACTORY_ENV=${env.FACTORY_ENV}: the local Redis is shared by every worktree, so name this worktree's own (e.g. w0_12)`,
      )
    }
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      if (env[key] !== undefined) {
        throw new FactoryEnvError(`${key} is for staging and production only; with FACTORY_ENV=${env.FACTORY_ENV} secrets use FACTORY_SECRETS_MASTER_KEY`)
      }
    }
  } else if (env.FACTORY_ENV === 'own-server') {
    // GOLIVE step 1: a real server on the Owner's own machine. The live rules first, then what only this mode has.
    if (railwayEnvironment !== undefined && railwayEnvironment !== '') {
      throw new FactoryEnvError('FACTORY_ENV=own-server is for a machine of your own, not Railway (RAILWAY_ENVIRONMENT is set); use staging or production there')
    }
    assertLiveBasics(env)
    if (env.FACTORY_SECRETS_MASTER_KEY === undefined) {
      throw new FactoryEnvError('FACTORY_SECRETS_MASTER_KEY must be set with FACTORY_ENV=own-server: it wraps the stored secrets there (no AWS KMS)')
    }
    const files = env.FACTORY_LOCAL_FILES_DIR
    if (files === undefined) {
      throw new FactoryEnvError('FACTORY_LOCAL_FILES_DIR must be set with FACTORY_ENV=own-server: the files are kept in that folder there (no R2)')
    }
    if (insideTemporaryFolder(files)) {
      throw new FactoryEnvError(`FACTORY_LOCAL_FILES_DIR must not be inside a temporary folder with FACTORY_ENV=own-server (${files}): a restart may empty it`)
    }
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      if (env[key] !== undefined) throw new FactoryEnvError(`${key} is refused with FACTORY_ENV=own-server: secrets use FACTORY_SECRETS_MASTER_KEY there`)
    }
  } else if (railwayEnvironment === undefined || railwayEnvironment === '') {
    throw new FactoryEnvError(
      `FACTORY_ENV=${env.FACTORY_ENV} runs only on Railway (RAILWAY_ENVIRONMENT is not set); use local or test here, or own-server on a machine of your own`,
    )
  } else {
    assertLiveBasics(env)
    if (env.FACTORY_SECRETS_MASTER_KEY !== undefined) {
      throw new FactoryEnvError(`FACTORY_SECRETS_MASTER_KEY (a local master key) is refused with FACTORY_ENV=${env.FACTORY_ENV}; secrets are wrapped by AWS KMS there`)
    }
    if (env.FACTORY_LOCAL_FILES_DIR !== undefined) {
      throw new FactoryEnvError(`FACTORY_LOCAL_FILES_DIR (the local file store) is refused with FACTORY_ENV=${env.FACTORY_ENV}; files are on R2 there`)
    }
    for (const key of ['FACTORY_KMS_KEY_ID', 'FACTORY_AWS_ACCESS_KEY_ID', 'FACTORY_AWS_SECRET_ACCESS_KEY'] as const) {
      if (env[key] === undefined) throw new FactoryEnvError(`${key} must be set with FACTORY_ENV=${env.FACTORY_ENV}: secrets are wrapped by AWS KMS there`)
    }
  }
  return Object.freeze({
    ...env,
    FACTORY_HOST: env.FACTORY_HOST ?? (local ? '127.0.0.1' : '::'),
    FACTORY_WEB_ORIGIN: env.FACTORY_WEB_ORIGIN ?? LOCAL_WEB_ORIGIN,
    FACTORY_COOKIE_SECRET: env.FACTORY_COOKIE_SECRET ?? LOCAL_COOKIE_SECRET,
    FACTORY_PIN_PEPPER: env.FACTORY_PIN_PEPPER ?? LOCAL_PIN_PEPPER,
    FACTORY_QUEUE_PREFIX: env.FACTORY_QUEUE_PREFIX ?? RAILWAY_QUEUE_PREFIX,
    FACTORY_TRUSTED_PROXIES: env.FACTORY_TRUSTED_PROXIES ?? 'loopback',
  })
}

export function loadFactoryEnv(sources: Sources = {}): FactoryEnv {
  const processEnv = sources.processEnv ?? process.env
  return parseFactoryEnv(readFactoryVariables({ ...sources, processEnv }), processEnv.RAILWAY_ENVIRONMENT)
}
