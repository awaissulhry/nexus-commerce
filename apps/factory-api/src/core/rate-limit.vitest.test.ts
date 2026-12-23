import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { withProof } from '@nexus/factory-domain/auth/token-proof'
import { LOCAL_COOKIE_SECRET } from '../env'
import { SESSION_COOKIE } from '../platform/auth/sessions/cookies'
import { buildApp, type AppConfig } from './app'
import { testAuthenticator, type RequestContext, type SessionContext } from './context'
import { defineManifest, defineRoutes, PUBLIC, SIGNED_IN } from './manifest'
import { budgetKey, CEILING_IN_BUDGETS, DEFAULT_REQUEST_LIMITS, HOUSE_FULL, LIMIT_WORDS, PERSON_A_MINUTE, requestLimitsOf } from './rate-limit'

/**
 * B-W2b-GF6 (the Owner's decision on B-W2b-F57): the request limits through the real app — a budget per signed-in person
 * whatever address they come from, the same per address for a request without a session, a ceiling per address over every
 * request, and a route's own limit kept. Small numbers (3 a person, 7 an address); made-up people and documentation-range
 * addresses.
 */

const TENANT = '0190f5c2-0000-7000-8000-000000000001'
const PERSON = (n: number) => `0190f5c2-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`
const SITE = '0190f5c2-0000-7000-8000-000000000101'
const PARTY = '0190f5c2-0000-7000-8000-000000000201'
const NAT = '198.51.100.7'
const ELSEWHERE = '203.0.113.50'
const CAFE = '192.0.2.9'
const LIMITS = { max: 3, perAddressMax: 7, timeWindowMs: 60_000 }

const grant: Grant = { permissions: ['quotes.view'], companies: 'all', sites: 'all', parties: 'all' }
const office = (n: number): SessionContext => ({ audience: 'office', tenantId: TENANT, actorId: PERSON(n), grants: [grant] })
const SESSIONS: Record<string, SessionContext> = {
  planner: office(1),
  warehouse: office(2),
  buyer: office(3),
  sales: office(4),
  floor: { audience: 'floor', tenantId: TENANT, actorId: PERSON(5), siteId: SITE, deviceId: PERSON(50), grants: [grant] },
}
const sessions = testAuthenticator((request) => {
  const name = request.headers['x-test-session']
  if (typeof name !== 'string') return null
  const guest = /^house-(\d+)$/.exec(name)
  return guest ? office(100 + Number(guest[1])) : (SESSIONS[name] ?? null)
})

const probe = defineRoutes(
  'probe',
  defineManifest({
    'GET /me': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'tenant' },
    'GET /office-only': { audiences: ['office'], permission: SIGNED_IN, scope: 'tenant' },
    'POST /try-code': { audiences: ['office'], permission: SIGNED_IN, scope: 'tenant' },
    'GET /open': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  }),
  async (app) => {
    app.get('/me', async () => ({ ok: true }))
    app.get('/office-only', async () => ({ ok: true }))
    // A route with its own limit (as sign-in, codes and links): per address, 2 a minute.
    app.post('/try-code', { config: { rateLimit: { max: 2, timeWindow: 60_000 } } }, async () => ({ ok: true }))
    app.get('/open', async () => ({ ok: true }))
  },
)

const apps: FastifyInstance[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close()
})
async function boot(config: Partial<AppConfig> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: LIMITS, ...config }, { routes: [probe], authenticate: sessions })
  apps.push(app)
  return app
}

async function call(app: FastifyInstance, from: string, url: string, who?: string, method: 'GET' | 'POST' = 'GET') {
  const response = await app.inject({ method, url, remoteAddress: from, headers: who ? { 'x-test-session': who } : {} })
  return { status: response.statusCode, message: response.statusCode === 429 ? (response.json() as { error: { message: string } }).error.message : null, response }
}
async function statuses(app: FastifyInstance, from: string, url: string, who: string | undefined, times: number): Promise<number[]> {
  const out: number[] = []
  for (let index = 0; index < times; index++) out.push((await call(app, from, url, who)).status)
  return out
}

describe('whose budget a request spends (the key rule)', () => {
  const context = (session: SessionContext): RequestContext => ({ ...session, requestId: 'r' }) as RequestContext

  it("is the session's person for every audience, whatever the address", () => {
    expect(budgetKey(context(office(1)), NAT)).toBe(`person:office:${PERSON(1)}`)
    expect(budgetKey(context(office(1)), ELSEWHERE)).toBe(`person:office:${PERSON(1)}`)
    expect(budgetKey(context(SESSIONS.floor!), NAT)).toBe(`person:floor:${PERSON(5)}`)
    expect(budgetKey(context({ audience: 'partner', tenantId: TENANT, actorId: PERSON(6), partyId: PARTY, grants: [] }), NAT)).toBe(`person:partner:${PERSON(6)}`)
    expect(budgetKey(context({ audience: 'link', tenantId: TENANT, linkId: PERSON(7), partyId: PARTY, record: { type: 'Quote', id: PERSON(8) }, grants: [] }), NAT)).toBe(`person:link:${PERSON(7)}`)
    expect(budgetKey(context({ audience: 'platform', actorId: PERSON(9), grants: [] }), NAT)).toBe(`person:platform:${PERSON(9)}`)
  })

  it('is the client address without a session', () => {
    expect(budgetKey(null, NAT)).toBe(`anonymous:${NAT}`)
    expect(budgetKey(null, '2001:db8::7')).toBe('anonymous:2001:db8::7')
  })

  it("keeps the Owner's numbers, and a test's budget gets ten budgets as its ceiling unless it names one", () => {
    expect(PERSON_A_MINUTE).toBe(1500)
    expect(requestLimitsOf()).toEqual({ max: PERSON_A_MINUTE, anonymousMax: 300, perAddressMax: 3000, houseMax: 30_000, timeWindowMs: 60_000 })
    expect(DEFAULT_REQUEST_LIMITS.perAddressMax).toBe(DEFAULT_REQUEST_LIMITS.anonymousMax * CEILING_IN_BUDGETS)
    expect(requestLimitsOf({ max: 5, timeWindowMs: 1_000 })).toEqual({ max: 5, anonymousMax: 5, perAddressMax: 50, houseMax: 500, timeWindowMs: 1_000 })
    expect(requestLimitsOf({ max: 5, timeWindowMs: 1_000, perAddressMax: 8 })).toEqual({ max: 5, anonymousMax: 5, perAddressMax: 8, houseMax: 80, timeWindowMs: 1_000 })
  })
})

describe('the request limits through the app', () => {
  it('gives two people behind one address a budget each, and the address stops at its ceiling', async () => {
    const app = await boot()
    // Two signed-in people behind the NAT: 3 each (before B-W2b-GF6 they shared the address's 3).
    expect(await statuses(app, NAT, '/me', 'planner', 3)).toEqual([200, 200, 200])
    expect(await statuses(app, NAT, '/me', 'warehouse', 3)).toEqual([200, 200, 200])
    const spent = await call(app, NAT, '/me', 'planner')
    expect(spent.status).toBe(429)
    expect(spent.message).toBe(LIMIT_WORDS.person)
    expect(Number(spent.response.headers['retry-after'])).toBeGreaterThan(0)
    // The address has counted 7 (its ceiling): a third person behind it is refused with the ceiling's words.
    const ceiling = await call(app, NAT, '/me', 'buyer')
    expect(ceiling.status).toBe(429)
    expect(ceiling.message).toBe(LIMIT_WORDS.house)
    expect(ceiling.response.headers['x-ratelimit-limit']).toBe('7')
    // The person's budget follows the person, not the address: the planner from elsewhere is still out; the buyer is not.
    expect((await call(app, ELSEWHERE, '/me', 'planner')).message).toBe(LIMIT_WORDS.person)
    expect(await statuses(app, ELSEWHERE, '/me', 'buyer', 3)).toEqual([200, 200, 200])
  })

  it('with the real numbers: sixty people of one house open their pages in the same minute, and the address without the proof stops at 3,000', async () => {
    const app = await boot({ rateLimit: undefined })
    const cookieOf = (n: number) => `${SESSION_COOKIE}=${withProof('office-session', `${TENANT}.${PERSON(n % 100)}.house-${n}-${'x'.repeat(30)}`)}`
    const open = (n: number) => app.inject({ method: 'GET', url: '/me', remoteAddress: NAT, headers: { 'x-test-session': `house-${n}`, cookie: cookieOf(n) } })
    // Home, the orders and one order: what these pages ask for as they open.
    const PAGES = 27 + 15 + 54
    const answers = new Map<number, number>()
    for (let n = 0; n < 60; n++) for (const { statusCode } of await Promise.all(Array.from({ length: PAGES }, () => open(n)))) answers.set(statusCode, (answers.get(statusCode) ?? 0) + 1)
    expect([...answers]).toEqual([[200, 60 * PAGES]])
    const strangers: (string | null)[] = []
    for (let n = 0; n <= DEFAULT_REQUEST_LIMITS.perAddressMax; n++) strangers.push((await call(app, NAT, '/open')).message)
    expect(strangers.filter((message) => message === null)).toHaveLength(DEFAULT_REQUEST_LIMITS.anonymousMax)
    expect(strangers.slice(-2)).toEqual([LIMIT_WORDS.house, LIMIT_WORDS.house])
    expect((await open(0)).statusCode).toBe(200)
  }, 60_000)

  it('one number more for each network, over everything: beyond it everybody there hears that many people are here, elsewhere nobody does', async () => {
    const app = await boot({ rateLimit: { ...LIMITS, houseMax: 10 } })
    const read = (from: string, n: number) =>
      app.inject({ method: 'GET', url: '/me', remoteAddress: from, headers: { 'x-test-session': `house-${n}`, cookie: `${SESSION_COOKIE}=${withProof('office-session', `${TENANT}.${PERSON(n)}.${'y'.repeat(43)}`)}` } })
    const answers = []
    for (let n = 0; n < 12; n++) answers.push(await read(NAT, n % 4))
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([...Array<number>(10).fill(200), 429, 429])
    expect(answers.at(-1)!.json().error).toMatchObject({ code: 'rate_limited', message: LIMIT_WORDS.house, issues: [{ path: HOUSE_FULL, message: LIMIT_WORDS.house }] })
    expect(Number(answers.at(-1)!.headers['retry-after'])).toBeGreaterThan(0)
    expect((await read(ELSEWHERE, 50)).statusCode).toBe(200)
  })

  it('keeps the per-address budget for a caller without a session, apart from the people at that address', async () => {
    // A ceiling well above the 8 requests here (this case is about the budgets).
    const app = await boot({ rateLimit: { ...LIMITS, perAddressMax: 20 } })
    expect(await statuses(app, CAFE, '/open', undefined, 3)).toEqual([200, 200, 200])
    const refused = await call(app, CAFE, '/open')
    expect(refused.status).toBe(429)
    expect(refused.message).toBe(LIMIT_WORDS.house)
    // A session that opens nothing is a request without one: it spends the same address budget (no new count).
    expect((await call(app, CAFE, '/me', 'nobody-at-all')).status).toBe(429)
    // A signed-in person at the same address still has their own budget.
    expect(await statuses(app, CAFE, '/me', 'sales', 3)).toEqual([200, 200, 200])
  })

  it('counts an address by its network, in all three: the ceiling, the budget without a session and a route\'s own limit', async () => {
    const line = (n: number) => `2001:db8:0:7::${n.toString(16)}`
    const other = '2001:db8:0:8::1'
    const budget = await boot({ rateLimit: { ...LIMITS, perAddressMax: 20 } })
    const open: number[] = []
    for (let n = 1; n <= 4; n++) open.push((await call(budget, line(n), '/open')).status)
    expect(open).toEqual([200, 200, 200, 429])
    expect((await call(budget, other, '/open')).status).toBe(200)
    const own = [await call(budget, line(5), '/try-code', 'planner', 'POST'), await call(budget, line(6), '/try-code', 'buyer', 'POST'), await call(budget, line(7), '/try-code', 'sales', 'POST')]
    expect(own.map(({ status }) => status)).toEqual([200, 200, 429])
    const ceiling = await boot()
    const people = ['planner', 'warehouse', 'buyer', 'sales']
    const all: (string | null)[] = []
    for (let n = 0; n < 8; n++) all.push((await call(ceiling, line(20 + n), '/me', people[n % 4])).message)
    expect(all).toEqual([null, null, null, null, null, null, null, LIMIT_WORDS.house])
    expect((await call(ceiling, other, '/me', 'planner')).status).toBe(200)
  })

  it("counts a person's refused requests on that person (a session read, another audience)", async () => {
    const app = await boot({ rateLimit: { ...LIMITS, perAddressMax: 20 } })
    expect(await statuses(app, NAT, '/office-only', 'floor', 3)).toEqual([403, 403, 403])
    expect((await call(app, NAT, '/office-only', 'floor')).message).toBe(LIMIT_WORDS.person)
    // The address's own budget is untouched: a caller without a session there still has 3.
    expect(await statuses(app, NAT, '/open', undefined, 3)).toEqual([200, 200, 200])
  })

  it("keeps a route's own limit by address instead of the budget, and the ceiling counts it", async () => {
    const app = await boot()
    const code = (who: string) => call(app, NAT, '/try-code', who, 'POST')
    expect([(await code('planner')).status, (await code('warehouse')).status, (await code('buyer')).status]).toEqual([200, 200, 429])
    // The route's own limit spent nothing of the people's budgets.
    expect(await statuses(app, NAT, '/me', 'planner', 3)).toEqual([200, 200, 200])
    // 3 code tries + 3 reads = 6 on the address: one more passes, then the ceiling.
    expect(await statuses(app, NAT, '/me', 'warehouse', 2)).toEqual([200, 429])
  })

  it('tells the budget in the answer headers, and refuses a route that does not exist on the address budget too', async () => {
    const app = await boot()
    const first = await call(app, NAT, '/me', 'planner')
    expect(first.response.headers['x-ratelimit-limit']).toBe('3')
    expect(first.response.headers['x-ratelimit-remaining']).toBe('2')
    expect(await statuses(app, ELSEWHERE, '/no-such-route', undefined, 4)).toEqual([404, 404, 404, 429])
  })

  it('with the real numbers: one person reads twenty orders in a minute, and a caller without a session has 300', async () => {
    const app = await boot({ rateLimit: undefined })
    const first = await call(app, NAT, '/me', 'planner')
    expect(first.response.headers['x-ratelimit-limit']).toBe(String(PERSON_A_MINUTE))
    expect((await call(app, NAT, '/open')).response.headers['x-ratelimit-limit']).toBe('300')
    const ORDER_PAGE = 66
    const answers = new Map<number, number>()
    for (let order = 0; order < 20; order++) {
      for (const { status } of await Promise.all(Array.from({ length: ORDER_PAGE }, () => call(app, NAT, '/me', 'planner')))) answers.set(status, (answers.get(status) ?? 0) + 1)
    }
    expect([...answers]).toEqual([[200, 20 * ORDER_PAGE]])
    const open = await statuses(app, CAFE, '/open', undefined, 301)
    expect([open.filter((status) => status === 200).length, open.at(-1)]).toEqual([300, 429])
  }, 30_000)
})
