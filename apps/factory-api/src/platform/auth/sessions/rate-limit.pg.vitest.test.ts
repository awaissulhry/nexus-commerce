import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../../core/app'
import { LIMIT_WORDS } from '../../../core/rate-limit'
import { LOCAL_COOKIE_SECRET, LOCAL_PIN_PEPPER } from '../../../env'
import { CSRF_HEADER, SESSION_COOKIE } from './cookies'
import { AUTH_RATE_LIMITS, createOfficeAuth, SIGN_IN_PEOPLE_OF_A_NETWORK } from './office-auth'
import { addTenant, addUser, Browser, START, startHarness, WEB_ORIGIN, type Answer, type Harness, type TestTenant, type TestUser } from './testing/harness'

/**
 * B-W2b-GF6 (the Owner's decision of 11-15 on B-W2b-F57) on the local stack, through the real app, the real office sign-in
 * and the web's proxy in front, the counters in Redis as on Railway: two people signed in behind ONE address (an office
 * behind a NAT) each get their own budget and their own ceiling; the address stops at its own; a caller without a session keeps the address's
 * budget, and a forged session cookie opens no budget of its own nor spends a real person's; the sign-in's own limits
 * count one e-mail from one network, and the network. Small numbers (5 a person, 18 an address); made-up people and documentation-range addresses.
 */

const WEB = '10.0.0.5'
const NAT = '198.51.100.40'
const CAFE = '203.0.113.40'
const FORGER = '192.0.2.40'
const GUESSER = '192.0.2.41'
const BUDGET = 5
const CEILING = 18

let h: Harness
let tenant: TestTenant
let planner: TestUser
let warehouse: TestUser
let manager: TestUser
let app: FastifyInstance
let ns: string

/** A browser behind the web's proxy: the web sends this X-Forwarded-For (the browser's address). */
class Behind extends Browser {
  constructor(
    app: FastifyInstance,
    readonly address: string,
  ) {
    super(app)
  }

  override async send(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, options: { csrf?: boolean; headers?: Record<string, string> } = {}): Promise<Answer> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.address, ...options.headers }
    if (this.cookies.size > 0) headers.cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    if (method !== 'GET' && options.csrf !== false && this.csrfToken) headers[CSRF_HEADER] = this.csrfToken
    const response = await this.app.inject({ method, url, headers, remoteAddress: WEB, ...(body === undefined ? {} : { payload: body as object }) })
    for (const cookie of response.cookies as { name: string; value: string; maxAge?: number }[]) {
      if (cookie.maxAge === 0 || cookie.value === '') this.cookies.delete(cookie.name)
      else this.cookies.set(cookie.name, cookie.value)
    }
    let parsed: unknown
    try {
      parsed = response.json()
    } catch {
      parsed = response.body
    }
    return { status: response.statusCode, body: parsed, response }
  }
}

const count = async (key: string) => Number((await h.redis.get(`${ns}${key}`)) ?? 0)
async function statuses(browser: Browser, url: string, times: number): Promise<number[]> {
  const out: number[] = []
  for (let index = 0; index < times; index++) out.push((await browser.get(url)).status)
  return out
}
async function signedIn(who: TestUser, address: string): Promise<Behind> {
  const browser = new Behind(app, address)
  const answer = await browser.signIn(tenant.slug, who.email, who.password)
  expect(answer.body.status, JSON.stringify(answer.body)).toBe('signed_in')
  return browser
}

beforeAll(async () => {
  h = await startHarness('auth_rate_limit')
  h.clock.set(START)
  tenant = await addTenant(h, 'gf6rate')
  planner = await addUser(h, tenant, { email: 'gf6.planner@example.com', role: 'planner' })
  warehouse = await addUser(h, tenant, { email: 'gf6.warehouse@example.com', role: 'warehouse' })
  manager = await addUser(h, tenant, { email: 'gf6.manager@example.com', role: 'production_manager' })
  // The sign-in's own limits as the API runs them (AUTH_RATE_LIMITS: 10 sign-ins a minute per address).
  const auth = createOfficeAuth({ database: h.database, environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, pinPepper: LOCAL_PIN_PEPPER, webOrigin: WEB_ORIGIN, clock: h.clock, mailer: { deliver: async () => {} } })
  ns = `${h.redisPrefix}:test:rate-limit:`
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: WEB_ORIGIN, trustedProxies: WEB, rateLimit: { max: BUDGET, perAddressMax: CEILING, timeWindowMs: 60_000 }, queuePrefix: h.redisPrefix },
    { database: h.database, officeAuth: auth, clock: h.clock, redis: h.redis, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)) },
  )
}, 120_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
})

describe('the request limits behind one address (an office behind a NAT)', () => {
  it('gives two signed-in people their own budget each, counted on the person in Redis', async () => {
    const a = await signedIn(planner, NAT)
    const b = await signedIn(warehouse, NAT)
    expect(await statuses(a, '/auth/office/me', BUDGET)).toEqual(Array<number>(BUDGET).fill(200))
    const spent = await a.get('/auth/office/me')
    expect(spent.status).toBe(429)
    expect(spent.body.error).toMatchObject({ code: 'rate_limited', message: LIMIT_WORDS.person })
    expect(Number(spent.response.headers['retry-after'])).toBeGreaterThan(0)
    // The second person behind the same address still has all of theirs (before B-W2b-GF6: one shared count).
    expect(await statuses(b, '/auth/office/me', BUDGET)).toEqual(Array<number>(BUDGET).fill(200))
    expect(await count(`person:office:${planner.id}`)).toBe(BUDGET + 1)
    expect(await count(`person:office:${warehouse.id}`)).toBe(BUDGET)
    // The sign-in pages' CSRF reads are urgent (every write asks for it first): in nobody's budget. Nothing is ever counted on the web's address.
    expect(await count(`anonymous:address:${NAT}`)).toBe(0)
    expect(await count(`urgent:address:${NAT}`)).toBe(2)
    expect(await h.redis.keys(`${ns}*${WEB}*`)).toEqual([])
  })

  it("counts who brings the server's proof for themselves, and everybody else at the address together, up to its ceiling", async () => {
    const c = await signedIn(manager, NAT)
    // Three sign-ins; the reads of the two before counted for their own cookies.
    expect(await count(`address:${NAT}`)).toBe(3)
    expect((await c.get('/auth/office/me')).status).toBe(200)
    const stranger = new Behind(app, NAT)
    const answers: Answer[] = []
    for (let index = 0; index < CEILING - 3 + 1; index++) answers.push(await stranger.get('/health'))
    // 5 without a session; then the budget refuses, and past 18 the ceiling, before any session is read.
    expect(answers.map(({ status }) => status)).toEqual([...Array<number>(BUDGET).fill(200), ...Array<number>(CEILING - 3 + 1 - BUDGET).fill(429)])
    expect(answers.slice(-2).map(({ body }) => body.error.message)).toEqual([LIMIT_WORDS.house, LIMIT_WORDS.house])
    expect(answers.at(-1)!.response.headers['x-ratelimit-limit']).toBe(String(CEILING))
    // Whoever is signed in there goes on.
    expect((await c.get('/auth/office/me')).status).toBe(200)
    expect(await count(`person:office:${manager.id}`)).toBe(2)
  })

  it('keeps the address budget for a caller without a session, and a forged cookie opens no budget nor spends a person', async () => {
    const stranger = new Behind(app, CAFE)
    expect(await statuses(stranger, '/health', BUDGET)).toEqual(Array<number>(BUDGET).fill(200))
    const refused = await stranger.get('/health')
    expect(refused.status).toBe(429)
    expect(refused.body.error).toMatchObject({ code: 'rate_limited', message: LIMIT_WORDS.house })
    // A made-up session cookie is a request without a session: the same spent budget, not a new one.
    const forged = await stranger.get('/auth/office/me', { headers: { cookie: `${SESSION_COOKIE}=${tenant.id}.${planner.id}.not-a-real-token` } })
    expect(forged.status).toBe(429)
    // A forged cookie naming a real person, from elsewhere, is refused (401) and spends that address, never the person.
    const forger = new Behind(app, FORGER)
    const before = await count(`person:office:${warehouse.id}`)
    for (let index = 0; index < 3; index++) {
      expect((await forger.get('/auth/office/me', { headers: { cookie: `${SESSION_COOKIE}=${tenant.id}.${warehouse.id}.forged-${index}` } })).status).toBe(401)
    }
    expect(await count(`person:office:${warehouse.id}`)).toBe(before)
    expect(await count(`anonymous:address:${FORGER}`)).toBe(3)
  })

  it('a session that has ended counts for its network; a live one there counts for itself', async () => {
    const [HOME, HOUSE] = ['198.51.100.70', '198.51.100.71']
    const ended: string[] = []
    for (let n = 0; n < 3; n++) {
      const browser = await signedIn(planner, `${HOME.slice(0, -1)}${5 + n}`)
      ended.push(browser.cookies.get(SESSION_COOKIE)!)
      expect((await browser.post('/auth/office/sign-out')).status).toBe(200)
    }
    const live = await signedIn(await addUser(h, tenant, { email: 'gf6.live@example.com', role: 'warehouse' }), HOME)
    const ask = async (cookie: string) => (await new Behind(app, HOUSE).get('/auth/office/me', { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })).status
    // The first look finds each of them ended; from then on they are the network's, and its five without a session are soon used up.
    expect([await ask(ended[0]!), await ask(ended[1]!), await ask(ended[2]!)]).toEqual([401, 401, 401])
    expect(await count(`address:${HOUSE}`)).toBe(0)
    expect([await ask(ended[0]!), await ask(ended[1]!), await ask(ended[2]!), await ask(ended[0]!)]).toEqual([401, 401, 429, 429])
    expect(await count(`address:${HOUSE}`)).toBe(4)
    expect(await count(`house:${HOUSE}`)).toBe(7)
    expect(await ask(live.cookies.get(SESSION_COOKIE)!)).toBe(200)
    expect(await count(`address:${HOUSE}`)).toBe(4)
  })

  it("keeps the sign-in's own limit, apart from the budget: 10 a minute for one e-mail from one network, 120 for the network", async () => {
    expect([AUTH_RATE_LIMITS.signIn.max, AUTH_RATE_LIMITS.signIn.max * SIGN_IN_PEOPLE_OF_A_NETWORK]).toEqual([10, 120])
    const guesser = new Behind(app, GUESSER)
    await guesser.get('/auth/csrf')
    const attempt = async (email: string) => (await guesser.post('/auth/office/sign-in', { tenant: tenant.slug, email, password: 'not-the-password-at-all' })).status
    const tries: number[] = []
    for (let index = 0; index < 11; index++) tries.push(await attempt('nobody@example.com'))
    expect(tries).toEqual([...Array<number>(10).fill(401), 429])
    expect(await attempt('somebody.else@example.com')).toBe(401)
    // Counted by the route's own limits, and all 12 at the ceiling; nothing of it in the budget.
    expect(await count(`POST/auth/office/sign-in-${GUESSER}`)).toBe(12)
    expect(await count(`anonymous:address:${GUESSER}`)).toBe(0)
    expect(await count(`address:${GUESSER}`)).toBe(12)
    const ofOne = (await h.redis.keys(`${ns}*`)).filter((key) => key.includes('sign-in-of-one:'))
    expect(ofOne.length).toBeGreaterThanOrEqual(2)
    expect(ofOne.join()).not.toMatch(/@|nobody|somebody|example/)
  })
})
