import './core/light-schemas'
import { fileURLToPath } from 'node:url'
import { Redis } from 'ioredis'
import { openFactoryDatabase, type FactoryDatabase } from '@nexus/factory-db'
import { appConfig, buildApp } from './core/app'
import { endOnUncaught } from './core/uncaught'
import { DATABASE_POOL, insideTransactionOn, loadFactoryEnv } from './env'
import { assertNoFakeAccountsInProduction } from './platform/gateway/boot'
import { createOfficeAuth } from './platform/auth/sessions/office-auth'
import { watchPushKeys } from './platform/notifications/push/key-print'
import { processScanner } from './platform/files/scan/service'
import { watchScanner } from './platform/files/scan/watch'

// The env loader runs first: it refuses a wrong environment before anything opens a connection.
const env = loadFactoryEnv()

// The runtime login, audited at open (factory-db): an unsafe login (superuser, BYPASSRLS, an owner …) stops the boot.
let database: FactoryDatabase
try {
  database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: DATABASE_POOL.api }, clientCapacity: env.FACTORY_DATABASE_CLIENTS, insideTransaction: insideTransactionOn(env.FACTORY_ENV) })
} catch (error) {
  console.error(`factory-api: the database refused the boot: ${(error as Error).message}`)
  process.exit(1)
}

// Plan A1 §4: production never starts while an integration account is FAKE (platform/gateway/boot.ts).
try {
  await assertNoFakeAccountsInProduction(database, env.FACTORY_ENV)
} catch (error) {
  console.error(`factory-api: refused to start: ${(error as Error).message}`)
  await database.close().catch(() => {})
  process.exit(1)
}

// Redis reconnects by itself; until it answers, /ready says so and rate limits are not counted.
const redis = new Redis(env.FACTORY_REDIS_URL, {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 2_000,
})
let redisDown = false
redis.on('error', () => {
  redisDown = true
})

// Office sign-in: the authenticator (a one-off link's token in x-factory-link, platform/links; else a floor session
// cookie, platform/auth/floor; else the office session cookie; a partner route reads the portal cookie,
// platform/auth/portal) and the auth, floor, portal and link routes' services.
const officeAuth = createOfficeAuth({
  database,
  environment: env.FACTORY_ENV,
  cookieSecret: env.FACTORY_COOKIE_SECRET,
  pinPepper: env.FACTORY_PIN_PEPPER,
  pinPepperPrevious: env.FACTORY_PIN_PEPPER_PREVIOUS,
  webOrigin: env.FACTORY_WEB_ORIGIN,
})

// A route without a manifest entry (or an entry without a route) stops the boot here.
let app: Awaited<ReturnType<typeof buildApp>>
try {
  app = await buildApp(appConfig(env), {
    database,
    redis,
    officeAuth,
    // src/{platform,modules} under tsx; dist/{platform,modules} next to the bundle (build.mjs).
    routesRoot: fileURLToPath(new URL('.', import.meta.url)),
    logger: { level: env.FACTORY_ENV === 'test' ? 'warn' : 'info' },
  })
} catch (error) {
  console.error(`factory-api: the app refused the boot: ${(error as Error).message}`)
  await database.close().catch(() => {})
  redis.disconnect()
  process.exit(1)
}

redis.removeAllListeners('error')
redis.on('error', (error) => {
  if (!redisDown) app.log.warn({ err: error }, 'redis is unreachable')
  redisDown = true
})
redis.on('ready', () => {
  if (redisDown) app.log.info('redis is reachable again')
  redisDown = false
})
redis.connect().catch(() => {})
// A phone turns its alarm on here, and the worker and the scheduler ring it: all three need the same push keys.
redis.once('ready', () => watchPushKeys({ redis, prefix: env.FACTORY_QUEUE_PREFIX, role: 'api', log: app.log as never }))

endOnUncaught({
  log: { error: (fields, message) => app.log.fatal(fields, message) },
  close: async () => {
    await app.close()
    await database.close()
  },
})

// The doors for files from outside open when the virus scanner works, and only then (scan/watch.ts).
const scanner = processScanner()
if (scanner?.kind === 'clamav') void watchScanner({ scanner, log: app.log }).look()

let closing = false
async function shutdown(signal: string): Promise<void> {
  if (closing) return
  closing = true
  app.log.info({ signal }, 'shutting down')
  await app.close()
  await database.close()
  redis.disconnect()
  process.exit(0)
}
process.once('SIGTERM', () => void shutdown('SIGTERM'))
process.once('SIGINT', () => void shutdown('SIGINT'))

try {
  await app.listen({ host: env.FACTORY_HOST, port: env.FACTORY_PORT })
} catch (error) {
  app.log.error({ err: error }, 'listen failed')
  await database.close().catch(() => {})
  redis.disconnect()
  process.exit(1)
}
