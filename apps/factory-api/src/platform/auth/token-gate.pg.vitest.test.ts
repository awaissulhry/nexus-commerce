import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { getHeapStatistics, setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashPin } from '@nexus/factory-domain/auth/floor/pin'
import { mintPortalToken } from '@nexus/factory-domain/auth/portal/token'
import { carriesProof, readProof, setTokenProofKey, type TokenKind } from '@nexus/factory-domain/auth/token-proof'
import { newId } from '@nexus/factory-domain/core/ids'
import { buildApp } from '../../core/app'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { useAbuseGuard } from '../abuse/guard'
import { LINK_HEADER } from '../links/authenticator'
import { DEVICE_COOKIE, FLOOR_COOKIE } from './floor/cookies'
import { PORTAL_COOKIE } from './portal/cookies'
import { usePortalOptions } from './portal/service'
import { addPartner, askCode, freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from './portal/testing/portal'
import { SESSION_COOKIE } from './sessions/cookies'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from './sessions/testing/harness'
import { TOKEN_GATE } from './token-gate'

/**
 * A session is checked before its scope is opened (token-gate.ts), through the real app and the real database: unknown
 * tokens cost a bounded number of looks and no memory, the people who are signed in are answered beside them as before, a session and a device from before the proof stay signed in and get it, and so does everybody after the
 * server's secret was changed. A proof alone opens nothing.
 */
let h: Harness
let tenant: TestTenant
let world: PortalWorld
let site: { readonly id: string; readonly stationId: string }
let lead: Browser
let totp: string

const PIN = '482913'
const asBefore = async <T>(work: () => Promise<T>): Promise<T> => {
  setTokenProofKey(null)
  try {
    return await work()
  } finally {
    setTokenProofKey(LOCAL_COOKIE_SECRET)
  }
}
const admin = async (sql: string, values: unknown[] = []) => (await h.db.admin.query(sql, values)).rows as Record<string, string>[]

async function officePerson(email: string): Promise<Browser> {
  const user = await addUser(h, tenant, { email, role: 'floor_supervisor' })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(tenant.slug, user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in ${email}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return browser
}

async function portalPerson(email: string): Promise<Browser> {
  await addPartner(h, world, email)
  const browser = await portalBrowser(h)
  if ((await askCode(h, browser, tenant.slug, email)) !== 200) throw new Error(`no code for ${email}`)
  const answer = await browser.post('/portal/signin/code', { tenant: tenant.slug, email, code: mailedCode(h, email)!.code })
  if (answer.status !== 200) throw new Error(`portal sign-in ${email}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return browser
}

/** An enrolled tablet with a worker signed in. */
async function tablet(name: string): Promise<Browser> {
  const made = await lead.post('/auth/floor/devices', { siteId: site.id, stationId: site.stationId, name: `Tablet ${name}` })
  const browser = new Browser(h.app)
  await browser.get('/auth/csrf')
  const enrolled = await browser.post('/floor/device/enrol', { code: made.body.enrolment.code, appVersion: '1.0.0' })
  if (enrolled.status !== 200) throw new Error(`enrol: ${enrolled.status} ${JSON.stringify(enrolled.body)}`)
  const [role] = await admin('SELECT id::text FROM "Role" WHERE "tenantId" = $1::uuid AND key = $2', [tenant.id, 'operator'])
  await stepUp(h, lead, totp)
  const worker = await lead.post('/auth/floor/workers', { siteId: site.id, displayName: `Worker ${name}`, locale: 'it', roleIds: [role!.id] })
  const badge = await lead.post(`/auth/floor/workers/${worker.body.id}/badges`)
  await admin('UPDATE "Worker" SET "pinHash" = $2 WHERE id = $1::uuid', [worker.body.id, await hashPin(PIN, h.auth.pins, { logN: 12, r: 8, p: 1 })])
  const signedIn = await browser.post('/floor/sign-in', { badgeCode: badge.body.code, pin: PIN })
  if (signedIn.status !== 200) throw new Error(`floor sign-in: ${signedIn.status} ${JSON.stringify(signedIn.body)}`)
  return browser
}

const HOME = { office: '/auth/office/me', portal: '/portal/me', floor: '/floor/me' } as const
type Kind = keyof typeof HOME
const COOKIE: Readonly<Record<Kind, string>> = { office: SESSION_COOKIE, portal: PORTAL_COOKIE, floor: DEVICE_COOKIE }
const PROOF: Readonly<Record<Kind, TokenKind>> = { office: 'office-session', portal: 'portal', floor: 'device' }

/** A request of a browser from an address of its own, on any app over the harness's database. */
const from = async (browser: Browser, remoteAddress: string, method: 'GET' | 'POST', url: string, payload?: object, app = h.app) =>
  app.inject({ method, url, remoteAddress, headers: { cookie: [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; '), ...(method === 'POST' ? { 'x-csrf-token': browser.csrfToken! } : {}) }, ...(payload ? { payload } : {}) })

const secret = (): string => randomBytes(32).toString('base64url')
/** A request with a token nobody was ever given, from an address. */
const unknown: Readonly<Record<Kind | 'link', () => { url: string; headers: Record<string, string> }>> = {
  office: () => ({ url: HOME.office, headers: { cookie: `${SESSION_COOKIE}=${newId()}.${newId()}.${secret()}` } }),
  portal: () => ({ url: HOME.portal, headers: { cookie: `${PORTAL_COOKIE}=ps1.${newId()}.${newId()}.${newId()}.${secret()}` } }),
  floor: () => ({ url: HOME.floor, headers: { cookie: `${DEVICE_COOKIE}=${newId()}.${newId()}.${newId()}.${secret()}; ${FLOOR_COOKIE}=${secret()}` } }),
  link: () => ({ url: '/link/draft', headers: { [LINK_HEADER]: `${newId()}.${newId()}.${newId()}.${secret()}` } }),
}
const ask = async (kind: Kind | 'link', remoteAddress: string) => (await h.app.inject({ method: 'GET', remoteAddress, ...unknown[kind]() })).statusCode

setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc') as () => void
const heapMb = (): number => {
  gc()
  gc()
  return getHeapStatistics().used_heap_size / 1048576
}

/** A new minute for the gate, whatever the tests before used up. */
let gateTime = Date.now()
/** As after a restart: nobody is remembered, and a new minute begins. */
const restarted = (): void => {
  ;(h.app.tokenGate as unknown as { right: Map<string, true> }).right.clear()
  gateTime += 2 * TOKEN_GATE.windowMs
}
beforeEach(() => {
  gateTime += 2 * TOKEN_GATE.windowMs
  vi.spyOn(h.app.tokenGate as unknown as { now: () => number }, 'now').mockImplementation(() => gateTime)
  freshGuard(h)
})
afterEach(() => {
  vi.restoreAllMocks()
  setTokenProofKey(LOCAL_COOKIE_SECRET)
})

beforeAll(async () => {
  h = await startHarness('token_gate')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  freshGuard(h)
  tenant = await addTenant(h, 'gate')
  world = await portalWorld(h, tenant)
  const companyId = tenant.companies[0]!.id
  site = { id: newId(), stationId: newId() }
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => {
    const centreId = newId()
    await client.site.create({ data: { id: site.id, companyId, code: 'P1', name: 'Test plant P1', kind: 'PLANT' } })
    await client.workCentre.create({ data: { id: centreId, companyId, siteId: site.id, code: 'CUT', name: 'Cutting', kind: 'CUTTING' } })
    await client.station.create({ data: { id: site.stationId, companyId, siteId: site.id, workCentreId: centreId, code: 'CUT-01', name: 'Cutting table 1' } })
  })
  lead = await officePerson('lead@example.com')
  totp = await enrolTotp(h, lead)
}, 180_000)

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

const signIn: Readonly<Record<Kind, (name: string) => Promise<Browser>>> = { office: (name) => officePerson(`${name}@example.com`), portal: (name) => portalPerson(`${name}@brand.example`), floor: tablet }
const KINDS: readonly Kind[] = ['office', 'portal', 'floor']

describe('unknown tokens', () => {
  it('at once and in turn: a bounded number of looks, no memory, and everybody signed in is answered as before', async () => {
    const people: Readonly<Record<Kind, Browser>> = { office: await signIn.office('calm-office'), portal: await signIn.portal('calm-portal'), floor: await signIn.floor('calm-floor') }
    const oldTablet = await asBefore(() => tablet('from-before'))
    const oldPerson = await asBefore(() => officePerson('from-before@example.com'))
    // Warm: every path walked once, the scopes of the first unknown ones made and dropped.
    for (const kind of KINDS) expect((await people[kind].get(HOME[kind])).status).toBe(200)
    for (let i = 0; i < 100; i++) await ask((['office', 'portal', 'link', 'floor'] as const)[i % 4]!, '192.0.2.250')
    gateTime += 2 * TOKEN_GATE.windowMs

    const opened = vi.spyOn(h.database, 'withScope')
    const honest: number[] = []
    const calm = async (): Promise<void> => {
      for (const kind of KINDS) {
        const at = performance.now()
        expect((await people[kind].get(HOME[kind])).status).toBe(200)
        honest.push(performance.now() - at)
      }
    }
    for (let i = 0; i < 5; i++) await calm()
    const before = Math.max(...honest.splice(0))
    const own = opened.mock.calls.length / 5
    opened.mockClear()

    const heap = heapMb()
    const answers = new Map<number, number>()
    const count = (status: number): void => void answers.set(status, (answers.get(status) ?? 0) + 1)
    const kinds = ['office', 'portal', 'link'] as const
    // 1,700 sessions and links from twenty addresses, 300 devices from one: half of them all at once, half in turn.
    const address = (i: number): string => `198.51.100.${i % 20}`
    ;(await Promise.all(Array.from({ length: 850 }, (_, i) => ask(kinds[i % 3]!, address(i))))).forEach(count)
    ;(await Promise.all(Array.from({ length: 150 }, () => ask('floor', '203.0.113.9')))).forEach(count)
    let rounds = 0
    for (let i = 0; i < 850; i++) {
      count(await ask(kinds[i % 3]!, address(i)))
      if (i % 6 === 0) count(await ask('floor', '203.0.113.9'))
      if (i % 100 === 0) {
        await calm()
        rounds++
      }
    }

    // Looks: one scope for each token that was let through, and none for the others. A device is always let through.
    const devices = 150 + 142
    const letThrough = TOKEN_GATE.all + devices
    expect(answers.get(429)).toBe(1_700 - TOKEN_GATE.all)
    expect([...answers.keys()].sort()).toEqual([401, 404, 429])
    expect(opened.mock.calls.length - rounds * own).toBeLessThanOrEqual(letThrough)
    expect(heapMb() - heap).toBeLessThan(40)
    // As before: within the same few milliseconds, with room for a slow machine.
    expect(honest.sort((x, y) => x - y)[Math.floor(honest.length / 2)]!).toBeLessThan(before * 3 + 50)

    // The number for everybody is used up. A tablet from before works, also behind the busiest address. A person from before waits there,
    // and is not signed out; behind a quiet one they do not wait.
    expect((await from(oldTablet, '203.0.113.9', 'GET', HOME.floor)).statusCode).toBe(200)
    const waits = await from(oldPerson, '198.51.100.1', 'GET', HOME.office)
    expect(waits.statusCode).toBe(429)
    expect(Number(waits.headers['retry-after'])).toBeGreaterThan(0)
    expect(waits.headers['set-cookie']).toBeUndefined()
    expect((await from(oldPerson, '192.0.2.77', 'GET', HOME.office)).statusCode).toBe(200)
  }, 180_000)

  it('a proof alone opens nothing: a token this server made, but never gave to anybody, is no session', async () => {
    const token = mintPortalToken('session', { tenantId: tenant.id, scopeId: world.partyId, userId: newId() })
    expect(carriesProof('portal', token.value)).toBe(true)
    const answer = await h.app.inject({ method: 'GET', url: HOME.portal, headers: { cookie: `${PORTAL_COOKIE}=${token.value}` } })
    expect(answer.statusCode).toBe(401)
  })
})

describe.each(KINDS)('%s: a cookie from before the proof', (kind) => {
  it('stays signed in, also when a page asks many times at once, and gets the proof; its token stays the same', async () => {
    const person = await asBefore(() => signIn[kind](`before-${kind}`))
    const old = person.cookies.get(COOKIE[kind])!
    expect(readProof(PROOF[kind], old)).toEqual({ token: old, proven: false })
    const page = await Promise.all(Array.from({ length: 6 }, () => person.get(HOME[kind])))
    expect(page.map((answer) => answer.status)).toEqual(Array(6).fill(200))
    const now = person.cookies.get(COOKIE[kind])!
    expect(readProof(PROOF[kind], now)).toEqual({ token: old, proven: true })
    // From now on it needs no look: no place in any limit, whatever happens.
    const look = vi.spyOn(h.app.tokenGate, 'look')
    expect((await person.get(HOME[kind])).status).toBe(200)
    expect(look).not.toHaveBeenCalled()
    // An answer that got lost: the browser still holds the old cookie, and it still works.
    person.cookies.set(COOKIE[kind], old)
    expect((await person.get(HOME[kind])).status).toBe(200)
  }, 60_000)

  it('after the server secret was changed nobody is thrown out: a new cookie passes the careful way once and gets a new proof', async () => {
    const person = await signIn[kind](`changed-${kind}`)
    const token = person.cookies.get(COOKIE[kind])!
    expect(carriesProof(PROOF[kind], token)).toBe(true)
    setTokenProofKey('another-server-secret-for-this-test-0123456789')
    expect((await person.get(HOME[kind])).status).toBe(200)
    expect(readProof(PROOF[kind], person.cookies.get(COOKIE[kind])!)).toEqual({ token, proven: true })
    const look = vi.spyOn(h.app.tokenGate, 'look')
    expect((await person.get(HOME[kind])).status).toBe(200)
    expect(look).not.toHaveBeenCalled()
  }, 60_000)
})

// ---- what must never stop
const REPORT = { floor: '/safety/floor/incidents', office: '/safety/incidents', call: '/production/calls/station' } as const

describe('a tablet and a call for help', () => {
  it('a tablet from before works while its own address uses up what an address has, and its reports arrive', async () => {
    const old = await asBefore(() => tablet('busy-address'))
    restarted()
    const address = '203.0.113.20'
    for (let i = 0; i < 2 * TOKEN_GATE.perNetwork; i++) await ask(i % 2 ? 'floor' : 'office', address)
    expect(await ask('office', address)).toBe(429)
    expect((await from(old, address, 'GET', HOME.floor)).statusCode).toBe(200)
    // An empty report: it reached its route, which asks for its words.
    for (const url of [REPORT.floor, REPORT.call]) expect((await from(old, address, 'POST', url, {})).statusCode, url).toBe(400)
  }, 60_000)

  it('one line with many addresses is one network: everybody else from before goes on', async () => {
    const old = await asBefore(() => officePerson('other-line@example.com'))
    restarted()
    for (let i = 0; i < TOKEN_GATE.all + 50; i++) await ask('office', `2001:db8:1:2::${(i % 12).toString(16)}`)
    expect(await ask('office', '2001:db8:1:2::1')).toBe(429)
    expect((await from(old, '192.0.2.40', 'POST', REPORT.office, {})).statusCode).toBe(400)
    expect((await from(old, '192.0.2.40', 'GET', HOME.office)).statusCode).toBe(200)
  }, 60_000)

  it('what an address may ask in all, used up by others behind it, stops no call for help, no injury report, no reload of the screen that has the button, and no signing out', async () => {
    const [floor, office, old] = [await tablet('ceiling'), await officePerson('ceiling@example.com'), await asBefore(() => tablet('ceiling-before'))]
    const app = await buildApp(
      { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: 'http://localhost:3200', rateLimit: { max: 10, perAddressMax: 20, timeWindowMs: 60_000 } },
      { database: h.database, officeAuth: h.auth, clock: h.clock, routesRoot: fileURLToPath(new URL('../..', import.meta.url)) },
    )
    try {
      const address = '203.0.113.30'
      for (let i = 0; i < 40; i++) await app.inject({ method: 'GET', url: '/health', remoteAddress: address })
      expect((await app.inject({ method: 'GET', url: '/health', remoteAddress: address })).statusCode).toBe(429)
      // Who brings the proof counts for their own cookie: the page opens. The tablet from before does so for urgent things only.
      expect((await from(office, address, 'GET', HOME.office, undefined, app)).statusCode).toBe(200)
      expect((await from(old, address, 'GET', '/floor/me/profile', undefined, app)).statusCode).toBe(429)
      for (const [browser, url] of [[floor, HOME.floor], [floor, '/floor/device'], [office, '/production/calls'], [office, '/production/calls/counts'], [office, '/production/calls/board']] as const) {
        expect((await from(browser, address, 'GET', url, undefined, app)).statusCode, url).toBeLessThan(429)
      }
      for (const [browser, url] of [[floor, REPORT.floor], [floor, REPORT.call], [office, REPORT.office], [old, REPORT.floor], [old, REPORT.call]] as const) {
        expect((await from(browser, address, 'POST', url, {}, app)).statusCode, url).toBe(400)
      }
      // Each has a number of its own: a machine gone wrong stops at it, and stops nobody else.
      let last = 0
      for (let i = 0; i < 25; i++) last = (await from(floor, address, 'POST', REPORT.call, {}, app)).statusCode
      expect(last).toBe(429)
      expect((await from(office, address, 'POST', REPORT.office, {}, app)).statusCode).toBe(400)
      for (const [browser, url] of [[office, '/auth/office/sign-out'], [old, '/floor/sign-out']] as const) expect((await from(browser, address, 'POST', url, {}, app)).statusCode, url).toBe(200)
    } finally {
      await app.close()
    }
  }, 120_000)

  it('when the number of a whole house is used up, the reports of a tablet still arrive, with every step on their way', async () => {
    const [floor, first, second] = [await tablet('house-full'), await officePerson('house-one@example.com'), await officePerson('house-two@example.com')]
    const app = await buildApp(
      { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: 'http://localhost:3200', rateLimit: { max: 100, perAddressMax: 20, houseMax: 30, timeWindowMs: 60_000 } },
      { database: h.database, officeAuth: h.auth, clock: h.clock, routesRoot: fileURLToPath(new URL('../..', import.meta.url)) },
    )
    try {
      const address = '203.0.113.31'
      // Who brings nothing stops at the number of the address, and what stops there does not count for the house.
      for (let i = 0; i < 60; i++) await app.inject({ method: 'GET', url: '/health', remoteAddress: address })
      expect((await from(first, address, 'GET', HOME.office, undefined, app)).statusCode).toBe(200)
      for (const browser of [first, second]) for (let i = 0; i < 10; i++) await from(browser, address, 'GET', HOME.office, undefined, app)
      expect((await from(second, address, 'GET', HOME.office, undefined, app)).statusCode).toBe(429)
      // What the tablet does for each of them: the page, the token of every write, its queue, and the report itself.
      const syncs = { events: [] }
      for (const [method, url, body] of [['GET', HOME.floor], ['GET', '/floor/device'], ['GET', '/auth/csrf'], ['POST', '/floor/sync', syncs], ['POST', REPORT.call, {}], ['POST', REPORT.floor, {}]] as const) {
        expect((await from(floor, address, method, url, body, app)).statusCode, url).toBeLessThan(429)
      }
      expect((await from(first, address, 'GET', '/auth/csrf', undefined, app)).statusCode).toBe(200)
      expect((await from(first, address, 'POST', REPORT.office, {}, app)).statusCode).toBe(400)
    } finally {
      await app.close()
    }
  }, 120_000)

  it('the cookie of who signed out gets no number of its own: ten old ones are one house, and who is signed in there goes on', async () => {
    const live = await officePerson('stays@example.com')
    const left: (readonly [Browser, string])[] = []
    for (const [name, sign] of [['one', officePerson], ['two', officePerson], ['three', portalPerson]] as const) {
      const browser = await sign(`left-${name}@${sign === portalPerson ? 'brand.example' : 'example.com'}`)
      const cookies = new Map(browser.cookies)
      const [home, out] = sign === portalPerson ? [HOME.portal, '/portal/sign-out'] : [HOME.office, '/auth/office/sign-out']
      expect((await browser.post(out, {})).status, out).toBe(200)
      // Kept by whoever wants many numbers: the browser itself forgets it.
      for (const [key, value] of cookies) browser.cookies.set(key, value)
      left.push([browser, home])
    }
    const app = await buildApp(
      { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, webOrigin: 'http://localhost:3200', rateLimit: { max: 100, perAddressMax: 12, timeWindowMs: 60_000 } },
      { database: h.database, officeAuth: h.auth, clock: h.clock, routesRoot: fileURLToPath(new URL('../..', import.meta.url)) },
    )
    try {
      const address = '203.0.113.32'
      const answers: number[] = []
      // The first look finds each session ended; from then on they all count for the address, whose number is twelve.
      for (let round = 0; round < 6; round++) for (const [browser, home] of left) answers.push((await from(browser, address, 'GET', home, undefined, app)).statusCode)
      expect(answers).toEqual([...Array(15).fill(401), ...Array(3).fill(429)])
      expect((await app.inject({ method: 'GET', url: '/health', remoteAddress: address })).statusCode).toBe(429)
      expect((await from(live, address, 'GET', HOME.office, undefined, app)).statusCode).toBe(200)
    } finally {
      await app.close()
    }
  }, 120_000)

  it('a screen where nobody signs in gets the proof too', async () => {
    const tv = await asBefore(() => tablet('line-tv'))
    tv.cookies.delete(FLOOR_COOKIE)
    const old = tv.cookies.get(DEVICE_COOKIE)!
    expect((await tv.get('/floor/device')).status).toBe(200)
    expect(readProof('device', tv.cookies.get(DEVICE_COOKIE)!)).toEqual({ token: old, proven: true })
  }, 60_000)
})

describe('at the limit', () => {
  it('signing out still works and clears the cookie; a page without a session says how long to wait', async () => {
    const [office, portal] = [await asBefore(() => officePerson('leaves@example.com')), await asBefore(() => portalPerson('leaves@brand.example'))]
    restarted()
    const address = '203.0.113.41'
    for (let i = 0; i < TOKEN_GATE.perNetwork; i++) await ask('office', address)
    expect((await from(office, address, 'GET', HOME.office)).statusCode).toBe(429)
    for (const [browser, url, cookie] of [[office, '/auth/office/sign-out', SESSION_COOKIE], [portal, '/portal/sign-out', PORTAL_COOKIE]] as const) {
      const answer = await from(browser, address, 'POST', url, {})
      expect(answer.statusCode, url).toBe(200)
      expect(answer.cookies.find((one) => one.name === cookie)?.value, url).toBe('')
      expect((await browser.get(url.startsWith('/portal') ? HOME.portal : HOME.office)).status, 'the session itself has ended').toBe(401)
    }
    const invitation = await from(office, address, 'POST', '/auth/invitations/preview', { token: `${newId()}.${newId()}.${secret()}` })
    expect(invitation.statusCode).toBe(429)
    expect(Number(invitation.headers['retry-after'])).toBeGreaterThan(0)
  }, 60_000)
})
