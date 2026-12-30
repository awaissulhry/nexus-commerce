import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { callerFor } from '../../core/command'
import { HOLD_MS } from '@nexus/factory-domain/approvals-out/hold'
import { partnerCallers } from '../../platform/outbox/dispatch'
import { systemContext } from '../../platform/outbox/system'
import { giveYes } from './held-yes'
import { newId } from '@nexus/factory-domain/core/ids'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../packages/factory-db/seed/pricing'
import { seed as seedAgreedPrices, type AgreedPricesSeed } from '../../../../../packages/factory-db/seed/agreed-prices'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { useAbuseGuard } from '../../platform/abuse/guard'
import { usePortalOptions } from '../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../platform/auth/roles/system-roles'
import { Browser, startHarness, type Answer, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { readableText } from '../../testing/readable'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { defaultStepId } from './sheet'

/**
 * owr-s4-2 step 2.2 on the local stack, through the real app, the real portal sign-in and the agreed prices seed (P1 = SEED-C1 of
 * company A "SCA", NEXT year: steps 1 · 51 · 101; SEED-JKT-01 in Cowhide 420 / 400 AGREED and 380 an OFFER; SEED-JKT-02 in Cowhide
 * 360 / 345 AGREED, its 101+ cell asked at 330). P1's portal people: a Buyer (Yes and Ask: portal.salesOrders.ask + the price grain,
 * lead 68 answer 1), a Finance person (reads only) and a Designer (no price grain). Customer B = the portal world's other customer
 * (its own Buyer).
 *
 *   the read: the customer's OWN sheet and `may` per person; the Designer 403 in words; customer B reads its own, never A's ·
 *   Yes on an offer: OFFER → AGREED with the person and time, audited (a price agreement), one event · Yes on a cell that is no offer
 *   refused (409 in words), a changed one too · Finance reads only (403) · customer B cannot answer A's cells (404) · Ask with a wish
 *   or none, an open ask not asked twice, a refused wish in words · "Ask the factory for a price": an ask on each step; on a year the
 *   factory never started ONE ask for every quantity · a duplicate row 409 · "Quantity step" (owr-s4-9, walk 17): the step after the
 *   last and an OPEN ask with no wish on every row at it, in one command, audited, no price, no office person in the answer; a second
 *   press 409 in words; a year never started stores its first steps; customer B's press stays B's · the customer never sets a price
 *   (no route; a price key refused).
 *   N33 F1 + F5 (next round PR-7): the filter bar (`?f=`, PORTAL_AGREED_FILTERS: product, leather incl. "No material", asked; the year stays
 *   the page's own) keeps the rows, the counts and the new row's choices, read before any act (the seed's sheet) · customer B finds none
 *   of A's · the Designer is refused the term and the choices (403) · `party` never taken (400) · at the end: the choices are the
 *   products and leathers of the customer's own sheet of the page's year.
 *
 * Every name and price is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/pricing/agreed-portal`. Written, not run
 * (Owner rule: checks at the end).
 */

let h: Harness
let world: PortalWorld
let seeded: AgreedPricesSeed
let Y: number
const NS = 'owr-s4-2-portal'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const TENANT: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
type Method = 'GET' | 'PUT' | 'POST'
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]

const EMAILS = {
  buyer: 'bea.buyer@owr-s4-2-alpha.example',
  finance: 'fio.finance@owr-s4-2-alpha.example',
  designer: 'dee.designer@owr-s4-2-alpha.example',
  beta: 'bob.buyer@owr-s4-2-beta.example',
} as const
type Portal = keyof typeof EMAILS
const portal = {} as Record<Portal, Browser>
const userIds = {} as Record<Portal, string>

const send = (browser: Browser, method: Method, url: string, body?: unknown): Promise<Answer> => browser.send(method, url, method === 'GET' ? undefined : (body ?? {}))
async function ok(browser: Browser, method: Method, url: string, body?: unknown): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}
async function no(browser: Browser, method: Method, url: string, body: unknown, status: number): Promise<Json> {
  const answer = await send(browser, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return (answer.body as Json).error ?? {}
}

async function partnerPerson(key: Portal, partyId: string, roleKeys: readonly string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    userIds[key] = id
    await client.user.create({ data: { id, email: EMAILS[key], displayName: EMAILS[key].split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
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

const cow = (styleId: string) => ({ styleId, materialValueId: seeded.leather.cow })
const kangaroo = (styleId: string) => ({ styleId, materialValueId: seeded.leather.kangaroo })
const rowOf = (sheet: Json, ref: { styleId: string; materialValueId: string | null }): Json | undefined => sheet.rows.find((row: Json) => row.styleId === ref.styleId && row.materialValueId === ref.materialValueId)
const eventCount = () => admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'agreed_price.changed'`, [T]).then((rows) => rows[0]!.n)
const priceOf = (id: string) => admin<Json>(`SELECT "unitPrice"::text AS "unitPrice", state::text AS state, "agreedById", version FROM "AgreedPrice" WHERE id = $1`, [id]).then((rows) => rows[0]!)

beforeAll(async () => {
  h = await startHarness('owr_s4_2_portal')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedPricing({ db: h.database, namespace: NS })
  seeded = await seedAgreedPrices({ db: h.database, namespace: NS })
  Y = seeded.year
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-owr-s4-2', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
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
  await partnerPerson('buyer', P1, ['customer-buyer'])
  await partnerPerson('finance', P1, ['customer-finance'])
  await partnerPerson('designer', P1, ['customer-designer'])
  await partnerPerson('beta', world.partyId, ['customer-buyer'])
  for (const key of Object.keys(EMAILS) as Portal[]) portal[key] = await signedIn(EMAILS[key])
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

// N33 F1 + F5: read only, on the seed's sheet (before any act below changes it).
const barRead = (browser: Browser, f: string, year: number = Y) => ok(browser, 'GET', `/portal/pricing/agreed?year=${year}&f=${encodeURIComponent(f)}`)
const keysOf = (rows: readonly Json[]): string[] => rows.map((row) => `${row.styleId}:${row.materialValueId}`).sort()
const countsOf = (rows: readonly Json[]) => {
  const cells = rows.flatMap((row) => row.cells as Json[])
  return { agreed: cells.filter((cell) => cell.state === 'AGREED').length, offers: cells.filter((cell) => cell.state === 'OFFER').length, asks: cells.filter((cell) => cell.ask !== null).length }
}
const agreedChoices = async (browser: Browser, field: string, query = ''): Promise<Json[]> => (await ok(browser, 'GET', `/portal/list-filters/portal.agreed/${field}${query}`)).choices as Json[]

describe('N33 F1 — the bar of Agreed prices: product, leather, asked (the year stays the page’s own)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('each field keeps the rows it asks; the counts and the new row’s choices follow them', async () => {
    const whole = (await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)).sheet
    expect(keysOf(whole.rows)).toEqual(keysOf([cow(seeded.styles.jkt01), cow(seeded.styles.jkt02)]))
    const asked = (row: Json) => (row.cells as Json[]).some((cell) => cell.ask !== null)
    const cases: ReadonlyArray<readonly [string, (row: Json) => boolean]> = [
      [`product:${seeded.styles.jkt01}`, (row) => row.styleId === seeded.styles.jkt01],
      [`material:${seeded.leather.cow}`, (row) => row.materialValueId === seeded.leather.cow],
      [`material:${seeded.leather.kangaroo}`, (row) => row.materialValueId === seeded.leather.kangaroo],
      ['material:NONE', (row) => row.materialValueId === null],
      ['asked:yes', asked],
      ['asked:no', (row) => !asked(row)],
      [`product:${seeded.styles.jkt02};asked:yes`, (row) => row.styleId === seeded.styles.jkt02 && asked(row)],
    ]
    for (const [f, keeps] of cases) {
      const read = await barRead(portal.buyer, f)
      expect(read.year, f).toBe(Y)
      const rows = whole.rows.filter(keeps)
      expect(keysOf(read.sheet.rows), f).toEqual(keysOf(rows))
      expect(read.sheet.counts, f).toEqual(countsOf(rows))
      expect(read.sheet.steps, f).toEqual(whole.steps)
    }
    // The seed: JKT-02's 101+ cell is asked, JKT-01's are not.
    expect(keysOf((await barRead(portal.buyer, 'asked:yes')).sheet.rows)).toEqual([`${seeded.styles.jkt02}:${seeded.leather.cow}`])
    expect((await barRead(portal.buyer, 'asked:yes')).sheet.counts).toEqual({ agreed: 2, offers: 0, asks: 1 })
    // The new row's choices: only the asked product's; none under "asked: no" (a row the customer adds asks for every price).
    const jkt01 = await barRead(portal.buyer, `product:${seeded.styles.jkt01}`)
    expect(jkt01.sheet.choices.every((choice: Json) => choice.styleId === seeded.styles.jkt01)).toBe(true)
    expect((await barRead(portal.buyer, 'asked:no')).sheet.choices).toEqual([])
    expect((await barRead(portal.buyer, 'asked:yes')).sheet.choices).toEqual(whole.choices)
  })

  it('a term the list does not take is refused 400 in words; `party` is never taken', async () => {
    for (const f of [`customer:${P1}`, `year:${Y}`, 'asked:maybe', 'product:not-an-id']) expect((await no(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}&f=${encodeURIComponent(f)}`, undefined, 400)).message, f).toEqual(expect.any(String))
    expect((await send(portal.buyer, 'GET', `/portal/list-filters/portal.agreed/product?party=${P1}`)).status).toBe(400)
    expect((await send(portal.buyer, 'GET', '/portal/list-filters/portal.agreed/asked')).status).toBe(404)
  })

  it('customer B: A’s product and leather find nothing of A’s; B’s choices hold none of A’s', async () => {
    for (const f of [`product:${seeded.styles.jkt01}`, `material:${seeded.leather.cow}`, 'asked:yes', 'asked:no']) {
      const read = await barRead(portal.beta, f)
      expect(read.sheet.party.id, f).toBe(world.partyId)
      expect(read.sheet.rows, f).toEqual([])
      for (const marker of [P1, seeded.styles.jkt02, '"420"', '"380"', seeded.askId]) expect(JSON.stringify(read), `${f} ${marker}`).not.toContain(marker)
    }
    for (const field of ['product', 'material']) {
      const body = JSON.stringify(await agreedChoices(portal.beta, field, `?picked=${[seeded.styles.jkt01, seeded.styles.jkt02, seeded.leather.cow].join(',')}`))
      for (const marker of [seeded.styles.jkt01, seeded.styles.jkt02, P1]) expect(body, `${field} ${marker}`).not.toContain(marker)
    }
  })

  it('N33 F5 — the Designer (no price grain) is refused the term and every choice (403); Finance (the grain, reads only) filters', async () => {
    expect((await no(portal.designer, 'GET', `/portal/pricing/agreed?year=${Y}&f=${encodeURIComponent('asked:yes')}`, undefined, 403)).message).toEqual(expect.any(String))
    for (const field of ['product', 'material']) {
      expect((await send(portal.designer, 'GET', `/portal/list-filters/portal.agreed/${field}`)).status, field).toBe(403)
      expect((await send(portal.designer, 'GET', `/portal/list-filters/portal.agreed/${field}?q=j&picked=${seeded.styles.jkt01}`)).status, field).toBe(403)
    }
    expect(keysOf((await barRead(portal.finance, 'asked:yes')).sheet.rows)).toEqual([`${seeded.styles.jkt02}:${seeded.leather.cow}`])
  })
})

describe('Orders › Agreed prices in the portal (owr-s4-2 step 2.2)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the Buyer reads its own sheet and may say Yes and ask; Finance reads only; the Designer is refused in words', async () => {
    const read = await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)
    expect(read.year).toBe(Y)
    expect(read.may).toEqual({ yes: true, ask: true })
    expect(read.sheet.party.id).toBe(P1)
    expect(rowOf(read.sheet, cow(seeded.styles.jkt01))!.cells.map((cell: Json) => [cell.price, cell.state])).toEqual([['420', 'AGREED'], ['400', 'AGREED'], ['380', 'OFFER']])
    expect(read.sheet.counts).toEqual({ agreed: 4, offers: 1, asks: 1 })
    expect((await ok(portal.finance, 'GET', `/portal/pricing/agreed?year=${Y}`)).may).toEqual({ yes: false, ask: false })
    // Home asks a yes only of who may say it: Finance reads the new price on the page.
    expect((await ok(portal.buyer, 'GET', '/portal/pricing/prices/not-equal')).offers).toMatchObject({ count: 1 })
    expect((await ok(portal.finance, 'GET', '/portal/pricing/prices/not-equal')).offers).toBeNull()
    expect((await no(portal.designer, 'GET', `/portal/pricing/agreed?year=${Y}`, undefined, 403)).message).toBe(AGREED_WORDS.forbiddenPortal.en)
  })

  it('customer B reads its own sheet (no row), never customer A\'s prices, products or ids', async () => {
    const read = await ok(portal.beta, 'GET', `/portal/pricing/agreed?year=${Y}`)
    expect(read.sheet.party.id).toBe(world.partyId)
    expect(read.sheet.rows).toEqual([])
    expect(read.sheet.steps.map((step: Json) => [step.id, step.version])).toEqual([1, 51, 101].map((from) => [defaultStepId(world.partyId, Y, from), 0]))
    const body = JSON.stringify(read)
    for (const marker of [P1, seeded.styles.jkt01, seeded.styles.jkt02, '"420"', '"380"', seeded.askId]) expect(body, marker).not.toContain(marker)
  })

  const system = () => callerFor(h.database, systemContext(T, `yes-${newId()}`))
  /** What the worker does with the newest yes that waits. */
  const work = async (): Promise<number> => {
    const [event] = await admin<Json>(`SELECT payload, "companyId" FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = 'agreed_price.yes_held' ORDER BY "occurredAt" DESC, id DESC LIMIT 1`, [T])
    const { finalAt: _finalAt, ...yes } = event!.payload
    return giveYes({ system: system(), asPartner: partnerCallers(h.database, { tenantId: T, correlationId: `yes-${newId()}` }) }, { ...yes, companyId: event!.companyId }, h.clock)
  }

  it('Yes on an offer waits some seconds: the office hears nothing; Undo takes it back, and nothing is left of it', async () => {
    const events = await eventCount()
    const cell = { ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from101 }
    const { agreed, undoSeconds, sheet } = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ...cell, version: 1 }] })
    expect(agreed).toBe(1)
    expect(undoSeconds).toBeGreaterThan(7)
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[2]).toMatchObject({ price: '380', state: 'OFFER', yesWaits: true })
    expect(await priceOf(seeded.prices.jkt01From101)).toMatchObject({ state: 'OFFER', agreedById: null })
    // A colleague's second yes is refused; the other customer finds nothing.
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ...cell, version: 2 }] }, 409)).message).toBe(AGREED_WORDS.yesWaits.en)
    await no(portal.beta, 'POST', '/portal/pricing/agreed/yes/undo', { year: Y, cells: [cell] }, 404)
    expect(await work()).toBe(0) // too early
    const back = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/yes/undo', { year: Y, cells: [cell] })
    expect(rowOf(back.sheet, cow(seeded.styles.jkt01))!.cells[2].yesWaits).toBeUndefined()
    await ok(portal.buyer, 'POST', '/portal/pricing/agreed/yes/undo', { year: Y, cells: [cell] }) // pressed twice, the same
    h.clock.advance(HOLD_MS + 100)
    expect(await work()).toBe(0)
    expect(await priceOf(seeded.prices.jkt01From101)).toMatchObject({ unitPrice: '380.000000', state: 'OFFER', agreedById: null })
    expect(await eventCount()).toBe(events)
    const rows = await admin<Json>(`SELECT audience::text AS audience, after FROM "AuditLog" WHERE "tenantId" = $1 AND action IN ('portalPricing.holdYes', 'portalPricing.undoYes')`, [T])
    expect(rows.every((row) => row.audience === 'PARTNER')).toBe(true)
    expect(readableText(rows)).not.toContain('380')
  })

  it('the same yes pressed again after a lost answer is the same yes; the page opened again offers its Undo, to that person alone', async () => {
    const cell = { ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from101 }
    const { version } = await priceOf(seeded.prices.jkt01From101)
    const press = () => portal.buyer.post('/portal/pricing/agreed/yes', { year: Y, cells: [{ ...cell, version }] }, { headers: { 'idempotency-key': `same-yes-${NS}` } })
    expect((await press()).status).toBe(200)
    h.clock.advance(3_000)
    const again = await press()
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body).toMatchObject({ agreed: 1 })
    expect(again.body.undoSeconds).toBeLessThanOrEqual(7) // the seconds that are left of the first press
    const { waiting } = await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)
    expect(waiting).toEqual([{ cells: [cell], undoSeconds: again.body.undoSeconds }])
    for (const other of [portal.finance, portal.beta]) expect((await ok(other, 'GET', `/portal/pricing/agreed?year=${Y}`)).waiting).toEqual([])
    await ok(portal.buyer, 'POST', '/portal/pricing/agreed/yes/undo', { year: Y, cells: waiting[0].cells })
    expect((await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)).waiting).toEqual([])
  })

  it('left alone it becomes the yes: AGREED with the person and the time of the press; the price that stood before is cleared with it', async () => {
    const events = await eventCount()
    // The price both agreed before, which counts until the yes to the new one (the office's new offer writes it; here by hand).
    const { version } = await priceOf(seeded.prices.jkt01From101)
    await h.db.admin.query(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "AgreedPrice" SET "standingPrice" = 370, "standingAgreedAt" = now() - interval '1 year', "standingAgreedById" = '${userIds.buyer}' WHERE id = '${seeded.prices.jkt01From101}'; COMMIT`)
    const read = await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)
    expect(rowOf(read.sheet, cow(seeded.styles.jkt01))!.cells[2]).toMatchObject({ price: '380', standing: '370', state: 'OFFER' })
    const pressed = h.clock.now().getTime()
    await ok(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from101, version }] })
    h.clock.advance(3 * 60_000) // the worker comes late
    expect(await work()).toBe(1)
    expect(await work()).toBe(0)
    expect(await priceOf(seeded.prices.jkt01From101)).toMatchObject({ unitPrice: '380.000000', state: 'AGREED', agreedById: userIds.buyer })
    const [row] = await admin<Json>(`SELECT "agreedAt", "standingPrice", "standingAgreedAt", "standingAgreedById", "yesHeldUntil" FROM "AgreedPrice" WHERE id = $1`, [seeded.prices.jkt01From101])
    expect(row).toMatchObject({ standingPrice: null, standingAgreedAt: null, standingAgreedById: null, yesHeldUntil: null })
    expect(Math.abs(row!.agreedAt.getTime() - pressed)).toBeLessThan(5_000)
    const [audit] = await admin<Json>(`SELECT "recordType", "recordId", audience::text AS audience, before, after FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'portalPricing.yes' ORDER BY at DESC LIMIT 1`, [T])
    expect(audit).toMatchObject({ recordType: 'AgreedPrice', recordId: seeded.prices.jkt01From101, audience: 'PARTNER' })
    expect(JSON.stringify(audit!.after)).toContain('AGREED')
    expect(JSON.stringify(audit!.after)).toContain('380')
    expect(await eventCount()).toBe(events + 1)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/yes/undo', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from101 }] }, 409)).message).toBe(AGREED_WORDS.yesFinal.en)
  })

  it('the database: an agreed price keeps no price that stood before; one that stood is the agreed one, with its yes', async () => {
    const price = seeded.prices.jkt01From101
    await expect(admin(`UPDATE "AgreedPrice" SET "standingPrice" = 5, "standingAgreedAt" = now(), "standingAgreedById" = $2 WHERE id = $1`, [price, userIds.buyer])).rejects.toThrow(/AgreedPrice_standing_check|stood before/)
    await expect(admin(`UPDATE "AgreedPrice" SET "unitPrice" = 390, state = 'OFFER', "offeredAt" = now() + interval '1 hour', "agreedAt" = NULL, "agreedById" = NULL, "standingPrice" = 1, "standingAgreedAt" = "agreedAt", "standingAgreedById" = "agreedById", version = version + 1 WHERE id = $1`, [price])).rejects.toThrow(/AgreedPrice_standing_check|the one that was agreed/)
  })

  it('Yes on a cell that is no offer is refused (409 in words), a changed one too; nothing is written', async () => {
    const before = await priceOf(seeded.prices.jkt01From1)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, version: before.version }] }, 409)).message).toBe(AGREED_WORDS.notAnOffer.en)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, version: before.version + 3 }] }, 409)).message).toBe(AGREED_WORDS.stale.en)
    expect(await priceOf(seeded.prices.jkt01From1)).toEqual(before)
  })

  it('Finance reads only (403 in words); customer B cannot answer customer A\'s cells (404: unknown in its scope)', async () => {
    const cell = { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51, version: 1 }] }
    expect((await no(portal.finance, 'POST', '/portal/pricing/agreed/yes', cell, 403)).message).toBe(AGREED_WORDS.readsOnlyPortal.en)
    expect((await no(portal.finance, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }], wish: null }, 403)).message).toBe(AGREED_WORDS.readsOnlyPortal.en)
    await no(portal.beta, 'POST', '/portal/pricing/agreed/yes', cell, 404)
    // B asking about A's private label is refused before anything is written (not a product it may ask a price for).
    await no(portal.beta, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }], wish: '1' }, 400)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceAsk" WHERE "partyId" = $1`, [world.partyId]))[0]!.n).toBe(0)
  })

  it('Ask on a cell with a wish (no price changes), an open ask is not asked twice, a refused wish says the rule', async () => {
    const before = await priceOf(seeded.prices.jkt01From51)
    const { asked, sheet } = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }], wish: '390' })
    expect(asked).toBe(1)
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[1]).toMatchObject({ price: '400', state: 'AGREED', ask: { wish: '390' } })
    expect(await priceOf(seeded.prices.jkt01From51)).toEqual(before)
    const [ask] = await admin<Json>(`SELECT state::text AS state, wish::text AS wish, "askedById" FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND "stepId" = $2 AND "styleId" = $3 ORDER BY "askedAt" DESC LIMIT 1`, [P1, seeded.steps.from51, seeded.styles.jkt01])
    expect(ask).toEqual({ state: 'OPEN', wish: '390.000000', askedById: userIds.buyer })
    expect((await ok(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }], wish: null })).asked).toBe(0)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1 }], wish: '0' }, 400)).message).toBe(AGREED_WORDS.wish.en)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: { styleId: seeded.styles.jkt01, materialValueId: null }, stepId: seeded.steps.from1 }], wish: null }, 400)).message).toBe(AGREED_WORDS.material.en)
    // A step of a year the factory never started cannot be named: ask for the product instead.
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y + 1, cells: [{ ref: cow(seeded.styles.jkt01), stepId: defaultStepId(P1, Y + 1, 1) }], wish: null }, 409)).message).toBe(AGREED_WORDS.portalNoSteps.en)
  })

  it('an ask nobody answered is taken back; pressed twice the same; the other customer finds nothing; an answered one stays', async () => {
    const [ask] = await admin<Json>(`SELECT id::text AS id FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND "stepId" = $2 AND "styleId" = $3 AND state = 'OPEN' LIMIT 1`, [P1, seeded.steps.from51, seeded.styles.jkt01])
    await no(portal.beta, 'POST', '/portal/pricing/agreed/asks/take-back', { year: Y, askIds: [ask!.id] }, 404)
    await no(portal.finance, 'POST', '/portal/pricing/agreed/asks/take-back', { year: Y, askIds: [ask!.id] }, 403)
    const { sheet } = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/asks/take-back', { year: Y, askIds: [ask!.id] })
    expect(rowOf(sheet, cow(seeded.styles.jkt01))!.cells[1]).toMatchObject({ price: '400', state: 'AGREED', ask: null })
    await ok(portal.buyer, 'POST', '/portal/pricing/agreed/asks/take-back', { year: Y, askIds: [ask!.id] })
    // Asked again it is a new ask.
    expect((await ok(portal.buyer, 'POST', '/portal/pricing/agreed/asks', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from51 }], wish: '390' })).asked).toBe(1)
  })

  it('"Ask the factory for a price": an ask on each step; a duplicate 409; a year never started: ONE ask for every quantity', async () => {
    const { sheet } = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/rows', { year: Y, ref: kangaroo(seeded.styles.jkt02) })
    expect(rowOf(sheet, kangaroo(seeded.styles.jkt02))!.cells.map((cell: Json) => [cell.price, cell.ask === null ? 'no ask' : cell.ask.wish])).toEqual([[null, null], [null, null], [null, null]])
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND year = $2 AND "styleId" = $3 AND "materialValueId" = $4 AND state = 'OPEN'`, [P1, Y, seeded.styles.jkt02, seeded.leather.kangaroo]))[0]!.n).toBe(3)
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/rows', { year: Y, ref: cow(seeded.styles.jkt01) }, 409)).message).toBe(AGREED_WORDS.duplicate.en)
    const later = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/rows', { year: Y + 1, ref: kangaroo(seeded.styles.jkt01) })
    const row = rowOf(later.sheet, kangaroo(seeded.styles.jkt01))!
    expect(new Set(row.cells.map((cell: Json) => cell.ask?.id)).size).toBe(1)
    expect(row.cells.every((cell: Json) => cell.ask !== null)).toBe(true)
    const [ask] = await admin<Json>(`SELECT "stepId" FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND year = $2`, [P1, Y + 1])
    expect(ask!.stepId).toBeNull()
  })

  it('owr-s4-9 walk 17 — "Quantity step": the step after the last (201) AND one OPEN ask with no wish per row at it, in one command; audited; no price', async () => {
    const stepCount = async (partyId: string, year: number) => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceStep" WHERE "partyId" = $1 AND year = $2`, [partyId, year]))[0]!.n
    const priceCount = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPrice" WHERE "partyId" = $1`, [P1]))[0]!.n
    const prices = await priceCount()
    const events = await eventCount()
    const before = await ok(portal.buyer, 'GET', `/portal/pricing/agreed?year=${Y}`)
    // Finance reads only: refused in words before anything is written.
    expect((await no(portal.finance, 'POST', '/portal/pricing/agreed/steps', { year: Y, fromQty: 201 }, 403)).message).toBe(AGREED_WORDS.readsOnlyPortal.en)
    expect(await stepCount(P1, Y)).toBe(3)

    const answer = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/steps', { year: Y, fromQty: 201 })
    expect(answer.sheet.steps.map((step: Json) => [step.from, step.upTo])).toEqual([[1, 50], [51, 100], [101, 200], [201, null]])
    const stepId = answer.sheet.steps[3].id as string
    // Every row of the year (each product + leather) has the new cell, "asked" with no wish, and no price.
    expect(answer.sheet.rows).toHaveLength(before.sheet.rows.length)
    for (const row of answer.sheet.rows) expect(row.cells[3]).toMatchObject({ stepId, priceId: null, price: null, state: null, ask: { wish: null } })
    const asks = await admin<Json>(`SELECT state::text AS state, wish, "askedById", "styleId", "materialValueId" FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND "stepId" = $2 ORDER BY "styleId", "materialValueId"`, [P1, stepId])
    expect(asks).toHaveLength(before.sheet.rows.length)
    for (const ask of asks) expect(ask).toMatchObject({ state: 'OPEN', wish: null, askedById: userIds.buyer })
    expect(await priceCount()).toBe(prices)
    // The step names no person (the portal writes none); the audit rows name who: the step and each ask, as every customer price act.
    expect((await admin<Json>(`SELECT "fromQty", version, "createdById" FROM "AgreedPriceStep" WHERE id = $1`, [stepId]))[0]).toEqual({ fromQty: 201, version: 1, createdById: null })
    const audits = await admin<Json>(`SELECT action, "recordType", "recordId", after FROM "AuditLog" WHERE "tenantId" = $1 AND action IN ('portalPricing.stepAdd', 'portalPricing.ask') AND ("recordId"::text = $2::text OR after->>'stepId' = $2::text)`, [T, stepId])
    expect(audits.filter((audit) => audit.action === 'portalPricing.stepAdd')).toEqual([expect.objectContaining({ recordType: 'AgreedPriceStep', recordId: stepId })])
    expect(audits.filter((audit) => audit.action === 'portalPricing.ask')).toHaveLength(before.sheet.rows.length)
    expect(await eventCount()).toBe(events + 1)
    // The office person who typed the steps and prices is never in the portal's answer.
    const office = await admin<{ id: string }>(`SELECT DISTINCT "offeredById"::text AS id FROM "AgreedPrice" WHERE "partyId" = $1 UNION SELECT DISTINCT "createdById"::text FROM "AgreedPriceStep" WHERE "partyId" = $1 AND "createdById" IS NOT NULL`, [P1])
    expect(office.length).toBeGreaterThan(0)
    for (const person of office) expect(JSON.stringify(answer), person.id).not.toContain(person.id)

    // A second press on the same screen (the same step) is refused in words; nothing more is written.
    expect((await no(portal.buyer, 'POST', '/portal/pricing/agreed/steps', { year: Y, fromQty: 201 }, 409)).message).toBe(AGREED_WORDS.stepTaken.en)
    expect(await stepCount(P1, Y)).toBe(4)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceAsk" WHERE "partyId" = $1 AND "stepId" = $2`, [P1, stepId]))[0]!.n).toBe(before.sheet.rows.length)

    // A year the factory never started: its three first steps are stored first (no person), then the new one; the row asked for every
    // quantity (the earlier test's "Ask the factory for a price" on Y + 1) gets its ask at the new step too.
    const later = await ok(portal.buyer, 'POST', '/portal/pricing/agreed/steps', { year: Y + 1 })
    expect(later.sheet.steps.map((step: Json) => step.from)).toEqual([1, 51, 101, 201])
    expect(later.sheet.steps.slice(0, 3).map((step: Json) => step.id)).toEqual([1, 51, 101].map((from) => defaultStepId(P1, Y + 1, from)))
    expect(rowOf(later.sheet, kangaroo(seeded.styles.jkt01))!.cells.every((cell: Json) => cell.ask !== null && cell.price === null)).toBe(true)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AgreedPriceStep" WHERE "partyId" = $1 AND year = $2 AND "createdById" IS NULL`, [P1, Y + 1]))[0]!.n).toBe(4)

    // Customer B's press makes B's own step, never touches customer A's, and answers none of A's rows or ids.
    const beta = await ok(portal.beta, 'POST', '/portal/pricing/agreed/steps', { year: Y })
    expect(beta.sheet.party.id).toBe(world.partyId)
    expect(beta.sheet.rows).toEqual([])
    expect(await stepCount(world.partyId, Y)).toBe(4)
    expect(await stepCount(P1, Y)).toBe(4)
    for (const marker of [P1, seeded.styles.jkt01, seeded.styles.jkt02, stepId]) expect(JSON.stringify(beta), marker).not.toContain(marker)
  })

  it('the customer never sets a price: no portal route writes one, and a price in a Yes or an Ask is refused', async () => {
    const answer = await send(portal.buyer, 'PUT', '/portal/pricing/agreed/cells', { year: Y, ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, price: '1', version: 1 })
    expect(answer.status).toBe(404)
    await no(portal.buyer, 'POST', '/portal/pricing/agreed/yes', { year: Y, cells: [{ ref: cow(seeded.styles.jkt01), stepId: seeded.steps.from1, version: 1, price: '1' }] }, 400)
    expect((await priceOf(seeded.prices.jkt01From1)).unitPrice).toBe('420.000000')
  })
})

// N33 F1, last (it may write): the choices of the bar are the rows of the customer's OWN sheet of the year the page shows (the page reads
// no year: the one that holds today). The seed's prices are next year's, so a row is asked for this year first when it has none.
describe('N33 F1 — the choices of the Agreed prices bar (the page’s year)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('its products and leathers, "No material" first; customer B’s none of A’s', async () => {
    let page = await ok(portal.buyer, 'GET', '/portal/pricing/agreed')
    if (page.sheet.rows.length === 0) {
      await ok(portal.buyer, 'POST', '/portal/pricing/agreed/rows', { year: page.year, ref: cow(seeded.styles.jkt01) })
      page = await ok(portal.buyer, 'GET', '/portal/pricing/agreed')
    }
    expect(page.sheet.rows.length).toBeGreaterThan(0)
    const products = await agreedChoices(portal.buyer, 'product')
    expect(products.map((choice) => choice.value).sort()).toEqual([...new Set(page.sheet.rows.map((row: Json) => row.styleId as string))].sort())
    const materials = await agreedChoices(portal.buyer, 'material')
    expect(materials[0]).toMatchObject({ value: 'NONE', label: 'No material' })
    expect(materials.slice(1).map((choice) => choice.value).sort()).toEqual([...new Set(page.sheet.rows.flatMap((row: Json) => (row.materialValueId ? [row.materialValueId as string] : [])))].sort())
    const beta = JSON.stringify([await agreedChoices(portal.beta, 'product'), await agreedChoices(portal.beta, 'material')])
    for (const marker of [seeded.styles.jkt01, seeded.styles.jkt02, seeded.leather.cow, P1]) expect(beta, marker).not.toContain(marker)
  })
})
