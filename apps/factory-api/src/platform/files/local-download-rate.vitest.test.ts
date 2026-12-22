import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LocalFileError } from '../../adapters/local-files/local'
import { buildApp } from '../../core/app'
import { testAuthenticator } from '../../core/context'
import { DEFAULT_REQUEST_LIMITS } from '../../core/rate-limit'
import { LOCAL_COOKIE_SECRET } from '../../env'
import filesRoutes, { LOCAL_DOWNLOAD_RATE } from './routes'
import { useFiles, type FilesRuntime } from './service'

/**
 * PR-13 (a customer-portal dry run at 3231b090ce: 69 pictures of one page, `GET /api/local-files?token=…`, answered 429 at the same
 * moment): the local store's download (local runs, and own-server, where the live files sit in the server's folder) is a page's own
 * pictures, each a signed address, and every view asks again. It spent the budget of a request without a session (300 a minute per
 * address); it now keeps a limit of its own as high as the address ceiling, which still counts it. The real files routes, the Owner's
 * numbers, a documentation-range address; the store here refuses every token (403), so nothing is read.
 */

const ADDRESS = '198.51.100.23'
let app: FastifyInstance

beforeAll(async () => {
  useFiles({
    clock: { now: () => new Date() },
    local: {
      openDownload: () => {
        throw new LocalFileError(403, 'This address has expired.')
      },
    },
  } as unknown as FilesRuntime)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: DEFAULT_REQUEST_LIMITS },
    { routes: [filesRoutes], authenticate: testAuthenticator(() => null) },
  )
})

afterAll(async () => {
  await app?.close()
  useFiles(undefined)
})

const download = async () =>
  (await app.inject({ method: 'GET', url: `/local-files?token=${'t'.repeat(40)}`, remoteAddress: ADDRESS })).statusCode

describe('PR-13: the local store’s downloads are not held to the budget of a request without a session', () => {
  it('its own limit is the address ceiling (the Owner’s 3000 a minute), above the budget of 300', () => {
    expect(LOCAL_DOWNLOAD_RATE).toEqual({ max: DEFAULT_REQUEST_LIMITS.perAddressMax, timeWindow: DEFAULT_REQUEST_LIMITS.timeWindowMs })
    expect(LOCAL_DOWNLOAD_RATE.max).toBeGreaterThan(DEFAULT_REQUEST_LIMITS.anonymousMax)
  })

  it('a page of pictures viewed again and again from one address: past 300 in a minute none answers 429 (on main the 301st did)', async () => {
    const statuses: number[] = []
    for (let index = 0; index < DEFAULT_REQUEST_LIMITS.anonymousMax + 40; index++) statuses.push(await download())
    expect(statuses.filter((status) => status === 429)).toEqual([])
    expect(new Set(statuses)).toEqual(new Set([403]))
  }, 30_000)
})
