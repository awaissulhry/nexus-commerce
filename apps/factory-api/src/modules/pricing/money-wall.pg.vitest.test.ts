import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { addUser, Browser, startHarness, type Answer, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { manifest } from './manifest'

/**
 * owr-s4-2 step 2.5 — THE MONEY WALLS of every new route (the agreed prices of both doors, the two Prices reads, the ONE red count, the
 * Prices sheet's writes), on the local stack through the real app and the real sign-ins:
 *
 *   office   Sales (pricelists.view WITHOUT the price grain) and the Factory designer (no price at all): every office route 403, and no
 *            price key in any answer.
 *   floor    no new route admits a floor (or link) session: every manifest entry is office-only or partner-only.
 *   portal   the customer's Designer, Quality, Production and Viewer (no price grain): every portal route 403, no price key.
 *   brand    customer B (a Buyer WITH prices) never reads customer A's: its agreed sheet and Prices read name none of A's ids, prices
 *            or products; A's cell is unknown to it (404); its red count is its own (0).
 *   marks    every money field of the new contracts is marked money.price (check-money-grains clean by design; the grain filter
 *            drops a marked key for a person without the grain — the routes answer 403 first anyway).
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/money-wall`. Written, not run
 * (Owner rule: checks at the end).
 */

let h: Harness
let world: PortalWorld
let seeded: AgreedPricesSeed
const NS = 'owr-s4-2-wall'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
type Method = 'GET' | 'PUT' | 'POST' | 'DELETE'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

/** The money-looking keys of these answers: none reaches a person without the price grain. */
const PRICE_KEYS = ['price', 'wish', 'total', 'diff', 'agreed', 'ownTotal', 'officialTotal', 'unitPrice', 'own', 'factory']
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([name, item]) => [name, ...keysOf(item)]) : [])
const priceKeysIn = (value: unknown): string[] => [...new Set(keysOf(value).filter((key) => PRICE_KEYS.includes(key)))]

const OFFICE = { sales: 'sam.sales@owr-s4-2-wall.example', designer: 'dina.designer@owr-s4-2-wall.example' } as const
const PORTAL = {
  designer: ['dee.designer@owr-s4-2-wall-alpha.example', 'customer-designer'],
  quality: ['quinn.quality@owr-s4-2-wall-alpha.example', 'customer-quality'],
  production: ['pat.production@owr-s4-2-wall-alpha.example', 'customer-production'],
  viewer: ['vic.viewer@owr-s4-2-wall-alpha.example', 'customer-viewer'],
} as const
const office = {} as Record<keyof typeof OFFICE, Browser>
const portal = {} as Record<keyof typeof PORTAL, Browser>
let alphaBuyer: Browser
let betaBuyer: Browser

const send = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' || method === 'DELETE' ? undefined : (body ?? {}))

async function partnerPerson(email: string, partyId: string, roleKey: string): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

/** Every new office route with a body that would pass its contract. */
const officeRoutes = (): [Method, string, unknown?][] => {
  const ref = { styleId: seeded.styles.jkt01, materialValueId: seeded.leather.cow }
  return [
    ['GET', `/pricing/agreed?year=${seeded.year}&partyId=${P1}`],
    ['GET', '/pricing/agreed'],
    ['GET', `/pricing/agreed/asks?partyId=${P1}`],
    ['PUT', '/pricing/agreed/cells', { partyId: P1, year: seeded.year, ref, stepId: seeded.steps.from1, price: '1', version: 1 }],
    ['POST', '/pricing/agreed/steps', { partyId: P1, year: seeded.year }],
    ['PUT', `/pricing/agreed/steps/${seeded.steps.from1}`, { upTo: 40, version: 1 }],
    ['DELETE', `/pricing/agreed/steps/${seeded.steps.from51}?version=1`],
    ['POST', '/pricing/agreed/rows', { partyId: P1, year: seeded.year, ref: { ...ref, materialValueId: seeded.leather.kangaroo } }],
    ['POST', '/pricing/agreed/percent', { partyId: P1, year: seeded.year, refs: [ref], pct: '5' }],
    ['POST', '/pricing/agreed/asks/accept', { partyId: P1, askIds: [seeded.askId] }],
    ['GET', '/pricing/prices'],
    ['GET', `/pricing/prices?partyId=${P1}`],
    ['GET', '/pricing/prices/not-equal'],
    ['PUT', `/pricing/prices/lines/${newId()}`, { orderId: newId(), price: '1', version: 1 }],
    ['POST', `/pricing/prices/lines/${newId()}/back`, { orderId: newId(), version: 1 }],
  ]
}

/** Every new portal route with a body that would pass its contract. */
const portalRoutes = (): [Method, string, unknown?][] => {
  const ref = { styleId: seeded.styles.jkt01, materialValueId: seeded.leather.cow }
  return [
    ['GET', `/portal/pricing/agreed?year=${seeded.year}`],
    ['POST', '/portal/pricing/agreed/yes', { year: seeded.year, cells: [{ ref, stepId: seeded.steps.from101, version: 1 }] }],
    ['POST', '/portal/pricing/agreed/asks', { year: seeded.year, cells: [{ ref, stepId: seeded.steps.from1 }], wish: null }],
    ['POST', '/portal/pricing/agreed/rows', { year: seeded.year, ref: { ...ref, materialValueId: seeded.leather.kangaroo } }],
    ['POST', '/portal/pricing/agreed/steps', { year: seeded.year }],
    ['GET', '/portal/pricing/prices'],
    ['GET', '/portal/pricing/prices/not-equal'],
    ['POST', '/portal/pricing/prices/take-factory', { lines: [{ kind: 'DRAFT', orderId: newId(), lineId: newId(), version: 1 }] }],
    ['PUT', '/portal/pricing/prices/own', { requestId: newId(), lineId: newId(), price: '1', version: 1 }],
  ]
}

beforeAll(async () => {
  h = await startHarness('owr_s4_2_wall')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  seeded = await seedAgreedPrices({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-owr-s4-2-wall', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    // F1 (end run 1): the portal is switched ON whether or not a row is there already — with a row left off, every portal call of this
    // file answered 403 access/PORTAL_OFF in the setup and no case ran.
    await client.portalSettings.upsert({ where: { id: P1 }, create: { id: P1, partyId: P1, portalOn: true }, update: { portalOn: true }, select: { id: true } })
  })
  world = await portalWorld(h, TENANT)
  freshGuard(h)
  for (const [key, role] of [['sales', 'sales'], ['designer', 'designer']] as const) {
    const user = await addUser(h, TENANT, { email: OFFICE[key], role })
    office[key] = new Browser(h.app)
    expect((await office[key].signIn(NS, user.email, user.password)).status).toBe(200)
  }
  for (const key of Object.keys(PORTAL) as (keyof typeof PORTAL)[]) await partnerPerson(PORTAL[key][0], P1, PORTAL[key][1])
  await partnerPerson('bea.buyer@owr-s4-2-wall-alpha.example', P1, 'customer-buyer')
  await partnerPerson('bob.buyer@owr-s4-2-wall-beta.example', world.partyId, 'customer-buyer')
  for (const key of Object.keys(PORTAL) as (keyof typeof PORTAL)[]) portal[key] = await signedIn(PORTAL[key][0])
  alphaBuyer = await signedIn('bea.buyer@owr-s4-2-wall-alpha.example')
  betaBuyer = await signedIn('bob.buyer@owr-s4-2-wall-beta.example')
  h.clock.set(new Date(Date.now() - 2_000))
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
}, 60_000)

describe('the money walls of owr-s4-2\'s routes (step 2.5)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the office: Sales (no price grain) and the Factory designer get 403 on every route, and never a price key', async () => {
    for (const key of Object.keys(OFFICE) as (keyof typeof OFFICE)[]) {
      for (const [method, url, body] of officeRoutes()) {
        const answer = await send(office[key], method, url, body)
        expect(answer.status, `${key} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(403)
        expect(priceKeysIn(answer.body), `${key} ${method} ${url}`).toEqual([])
      }
    }
    // Nothing was written by any of them.
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action LIKE 'pricing.%'`, [T]))[0]!.n).toBe(0)
  })

  it('the floor (and a link): no new route admits it — every entry is office-only or partner-only', () => {
    for (const [route, entry] of Object.entries(manifest)) {
      expect(entry.audiences, route).toHaveLength(1)
      expect(['office', 'partner'], route).toContain((entry.audiences as readonly string[])[0])
      expect(route.startsWith('GET /portal/') || route.startsWith('POST /portal/') || route.startsWith('PUT /portal/') ? 'partner' : 'office', route).toBe((entry.audiences as readonly string[])[0])
    }
  })

  it('the portal: the customer\'s Designer, Quality, Production and Viewer (no price grain) get 403 on every route, never a price key', async () => {
    for (const key of Object.keys(PORTAL) as (keyof typeof PORTAL)[]) {
      for (const [method, url, body] of portalRoutes()) {
        const answer = await send(portal[key], method, url, body)
        expect(answer.status, `${key} ${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(403)
        expect(priceKeysIn(answer.body), `${key} ${method} ${url}`).toEqual([])
      }
    }
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "tenantId" = $1 AND action LIKE 'portalPricing.%'`, [T]))[0]!.n).toBe(0)
  })

  it('the brand wall: customer B (with prices) never reads customer A\'s; A\'s cell is unknown to it; its count is its own', async () => {
    const sheet = await send(betaBuyer, 'GET', `/portal/pricing/agreed?year=${seeded.year}`)
    const prices = await send(betaBuyer, 'GET', '/portal/pricing/prices')
    expect([sheet.status, prices.status]).toEqual([200, 200])
    for (const body of [JSON.stringify(sheet.body), JSON.stringify(prices.body)]) {
      for (const marker of [P1, seeded.styles.jkt01, seeded.styles.jkt02, seeded.askId, seeded.prices.jkt01From1, '"420"', '"380"']) expect(body, marker).not.toContain(marker)
    }
    const yes = await send(betaBuyer, 'POST', '/portal/pricing/agreed/yes', { year: seeded.year, cells: [{ ref: { styleId: seeded.styles.jkt01, materialValueId: seeded.leather.cow }, stepId: seeded.steps.from101, version: 1 }] })
    expect(yes.status).toBe(404)
    expect((await send(betaBuyer, 'GET', '/portal/pricing/prices/not-equal')).body).toEqual({ notEqual: 0, offers: null })
    // Customer A's Buyer reads its own (the control).
    const own = await send(alphaBuyer, 'GET', `/portal/pricing/agreed?year=${seeded.year}`)
    expect(own.status).toBe(200)
    expect(JSON.stringify(own.body)).toContain(seeded.styles.jkt01)
  })
})
