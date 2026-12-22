import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../core/app'
import { testAuthenticator } from '../../core/context'
import { DEFAULT_REQUEST_LIMITS } from '../../core/rate-limit'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { AUTH_RATE_LIMITS } from '../auth/sessions/office-auth'
import brandingRoutes, { PUBLIC_BRANDING_RATE } from './routes'

/**
 * PR-15 (the video copy's api.log, 2026-12-20: `GET /branding/public/:companyId` answered 429 — the customer portal read it 31 times
 * in one minute from one address, over linkUse's 30): the public branding read keeps a limit of its own, the budget of a request
 * without a session (300 a minute per address), still under the address ceiling. The real branding routes, the Owner's numbers, a
 * documentation-range address; the company here is no id (400 before any database read), so nothing is read.
 */

const ADDRESS = '198.51.100.41'
let app: FastifyInstance

beforeAll(async () => {
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: DEFAULT_REQUEST_LIMITS },
    { routes: [brandingRoutes], authenticate: testAuthenticator(() => null) },
  )
})

afterAll(async () => {
  await app?.close()
})

const read = async () => (await app.inject({ method: 'GET', url: '/branding/public/not-a-company', remoteAddress: ADDRESS })).statusCode

describe('PR-15: the public branding read is not held to linkUse’s 30 a minute', () => {
  it('its own limit is the budget of a request without a session (300 a minute), above linkUse and under the address ceiling', () => {
    expect(PUBLIC_BRANDING_RATE).toEqual({ max: DEFAULT_REQUEST_LIMITS.anonymousMax, timeWindow: DEFAULT_REQUEST_LIMITS.timeWindowMs })
    expect(PUBLIC_BRANDING_RATE.max).toBeGreaterThan(AUTH_RATE_LIMITS.linkUse.max)
    expect(PUBLIC_BRANDING_RATE.max).toBeLessThan(DEFAULT_REQUEST_LIMITS.perAddressMax)
  })

  it('from one address the 31st read in a minute is answered (on main it was 429); past 300 it is refused', async () => {
    const statuses: number[] = []
    for (let index = 0; index < DEFAULT_REQUEST_LIMITS.anonymousMax; index++) statuses.push(await read())
    expect(statuses.filter((status) => status === 429)).toEqual([])
    expect(new Set(statuses)).toEqual(new Set([400]))
    expect(await read()).toBe(429)
  }, 30_000)
})
