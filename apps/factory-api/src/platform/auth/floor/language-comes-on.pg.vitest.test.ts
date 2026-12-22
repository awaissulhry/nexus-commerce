import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../sessions/testing/harness'

/**
 * The language of a worker on the floor, on a throwaway PostgreSQL 17 through the real app: it comes on for the site by itself, with the
 * worker when the letter to the workers in force has it, else with the letter. Nothing comes on without its letter. A shared screen speaks
 * the language most people of its site read. Made-up people only.
 */

let h: Harness
let alpha: TestTenant
let owner: Browser
let lead: Browser
let secret: string
let north: string
let south: string

const admin = async (sql: string, values: unknown[] = []) => (await h.db.admin.query(sql, values)).rows as Record<string, any>[]
const siteRow = async (id: string) => (await admin('SELECT "floorLocales", version FROM "Site" WHERE id = $1::uuid', [id]))[0]!
const trail = (id: string) => admin(`SELECT action, before, after FROM "AuditLog" WHERE "recordType" = 'Site' AND "recordId" = $1::uuid ORDER BY "at"`, [id])

async function addSite(code: string, name: string): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: alpha.id, actorId: newId() }, (client) => client.site.create({ data: { id, companyId: alpha.companies[0]!.id, code, name, kind: 'PLANT' }, select: { id: true } }))
  return id
}
async function signedIn(email: string, role: string): Promise<Browser> {
  const user = await addUser(h, alpha, { email, role })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(alpha.slug, user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in ${email}: ${JSON.stringify(answer.body)}`)
  return browser
}
/** What a screen without a person says of itself. */
async function screenOf(siteId: string): Promise<Record<string, any>> {
  const made = await owner.post('/auth/floor/devices', { siteId, name: `Screen ${newId().slice(-4)}` })
  expect(made.status, JSON.stringify(made.body)).toBe(200)
  const browser = new Browser(h.app)
  await browser.get('/auth/csrf')
  const enrolled = await browser.post('/floor/device/enrol', { code: made.body.enrolment.code })
  expect(enrolled.status, JSON.stringify(enrolled.body)).toBe(200)
  return enrolled.body
}
const addWorker = async (by: Browser, siteId: string, displayName: string, locale: string) => {
  const answer = await by.post('/auth/floor/workers', { siteId, displayName, locale })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body
}

beforeAll(async () => {
  h = await startHarness('floor_language')
  alpha = await addTenant(h, 'alpha')
  north = await addSite('N1', 'Seed plant north')
  south = await addSite('S1', 'Seed plant south')
  owner = await signedIn('owner@example.com', 'owner')
  secret = await enrolTotp(h, owner)
  // Adds workers, but holds no right over the site itself.
  lead = await signedIn('lead@example.com', 'floor_supervisor')
}, 180_000)

afterAll(async () => {
  await h?.close()
})

describe('a language comes on for the site by itself', () => {
  it('waits while no letter in it is in force, and says so', async () => {
    const made = await addWorker(owner, north, 'Seed Worker One', 'ur')
    expect(made.language).toEqual({ locale: 'ur', state: 'WAITS', site: 'Seed plant north' })
    expect(await siteRow(north)).toEqual({ floorLocales: ['it', 'en'], version: 1 })
    expect((await addWorker(owner, south, 'Seed Worker Two', 'en')).language).toEqual({ locale: 'en', state: 'THERE', site: 'Seed plant south' })
    // The screen cannot speak it yet: the business's language.
    expect(await screenOf(north)).toMatchObject({ defaultLocale: 'it', speech: { lang: 'it-IT' } })
  })

  it('comes on with the letter that has it, only where somebody reads it, and the history says so', async () => {
    const made = await owner.post('/privacy/notices', { companyId: alpha.companies[0]!.id, kind: 'WORKER_FLOOR', sample: true })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    await stepUp(h, owner, secret)
    const done = await owner.post(`/privacy/notices/${made.body.notice.id}/publish`, { version: made.body.notice.version, sample: 'ANYWAY' })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body.languagesOn).toEqual([{ site: 'Seed plant north', locales: ['ur'] }])
    expect(await siteRow(north)).toEqual({ floorLocales: ['it', 'en', 'ur'], version: 2 })
    expect((await siteRow(south)).floorLocales).toEqual(['it', 'en'])
    expect(await trail(north)).toEqual([{ action: 'org.setFloorLanguages', before: { floorLocales: ['it', 'en'] }, after: { floorLocales: ['it', 'en', 'ur'], added: ['ur'], removed: [] } }])
  })

  it('comes on with the worker once the letter has it, also when a person without a right over the site adds them', async () => {
    const made = await addWorker(lead, south, 'Seed Worker Three', 'ur')
    expect(made.language).toEqual({ locale: 'ur', state: 'ON', site: 'Seed plant south' })
    expect((await siteRow(south)).floorLocales).toEqual(['it', 'en', 'ur'])
    expect((await addWorker(lead, south, 'Seed Worker Four', 'ur')).language.state).toBe('THERE')
    expect(await trail(south)).toHaveLength(1)
  })

  it('comes on when a worker’s language is changed; another change says nothing of a language; one the screens do not speak stays off', async () => {
    const east = await addSite('E1', 'Seed plant east')
    const made = await addWorker(owner, east, 'Seed Worker Five', 'it')
    const renamed = await owner.send('PATCH' as never, `/auth/floor/workers/${made.id}`, { version: made.version, displayName: 'Seed Worker Fifth' })
    expect([renamed.status, renamed.body.language]).toEqual([200, null])
    const changed = await owner.send('PATCH' as never, `/auth/floor/workers/${made.id}`, { version: renamed.body.version, locale: 'ur' })
    expect(changed.body.language).toEqual({ locale: 'ur', state: 'ON', site: 'Seed plant east' })
    expect((await siteRow(east)).floorLocales).toEqual(['it', 'en', 'ur'])
    expect((await addWorker(owner, east, 'Seed Worker Six', 'ro')).language.state).toBe('NO_WORDS')
    expect((await siteRow(east)).floorLocales).toEqual(['it', 'en', 'ur'])
  })
})

describe('a shared screen', () => {
  it('speaks what most people of its site read', async () => {
    // North: one person, who reads Urdu. South: two read Urdu, one English.
    expect(await screenOf(north)).toMatchObject({ defaultLocale: 'ur', speech: { lang: 'ur-PK' } })
    expect(await screenOf(south)).toMatchObject({ defaultLocale: 'ur' })
    expect(await screenOf(await addSite('W1', 'Seed plant west'))).toMatchObject({ defaultLocale: 'it' })
  })
})
