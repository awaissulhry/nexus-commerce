import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../packages/factory-db/seed/numbering'
import { seed as seedOrderPage } from '../../../../../packages/factory-db/seed/order-page'
import { seed as seedReturns } from '../../../../../packages/factory-db/seed/returns'
import { seed as seedSamples } from '../../../../../packages/factory-db/seed/samples'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../auth/roles/system-roles'
import { startHarness, type Browser, type Harness } from '../auth/sessions/testing/harness'
import { LINE_QUIET_KEYS, quietLineWordsOf } from '../threads/threads'
import { unwritten } from './product-name'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'

/**
 * One name of a product on every page of a customer (./product-name.ts), through the app's real routes on a throwaway PostgreSQL 17 database.
 * Every product gets a name of the factory's own that is written nowhere else, a name in Italian and one in English; one product also has an
 * Italian text, which is the name its catalogue card says. Two people of one customer, one who reads Italian and one who reads English, then
 * open every page: none says the factory's name, each says its reader's. Only what the papers of a delivery say keeps it, and says so
 * (`paperName`). Every name and number is made up.
 */

type Json = Record<string, any>
const NS = 'portal-product-name'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')
const PEOPLE = { it: 'ada.italiana@names.example.com', en: 'eva.english@names.example.com' } as const
type Locale = keyof typeof PEOPLE

const KEPT = 'ZZ factory'
const NAMES: Readonly<Record<Locale, string>> = { it: 'ZZ italiano', en: 'ZZ english' }
const TEXT = 'ZZ italiano testo'
/** What the products were called when the seeds' lines were made: copied into words that nobody typed, and never to be read. */
let before: string[] = []

let h: Harness
const browsers = {} as Record<Locale, Browser>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

/** Every text of an answer with the way to it; what is kept for the papers, and the catalogue's own two names, are not a page's words. */
function textsOf(value: unknown, path = ''): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }]
  if (Array.isArray(value)) return value.flatMap((item) => textsOf(item, `${path}[]`))
  if (!value || typeof value !== 'object') return []
  const row = value as Json
  const own = 'nameI18n' in row ? { ...row, name: null, nameI18n: null } : row
  return Object.entries(own).flatMap(([key, item]) => (key === 'paperName' ? [] : textsOf(item, `${path}.${key}`)))
}

async function read(locale: Locale, url: string): Promise<{ readonly url: string; readonly texts: { path: string; text: string }[] }> {
  freshGuard(h)
  const answer = await browsers[locale].get(url)
  // An order that is not made yet has no production page.
  if (answer.status === 404 && url.startsWith('/portal/production/')) return { url, texts: [] }
  return { url, texts: answer.status === 200 ? textsOf(answer.body) : [{ path: String(answer.status), text: `${KEPT}: not read ${JSON.stringify(answer.body).slice(0, 300)}` }] }
}

beforeAll(async () => {
  h = await startHarness('portal_product_name')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedOrderPage({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedNumbering({ db: h.database, namespace: NS })
  await seedSamples({ db: h.database, namespace: NS })
  await seedReturns({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-names', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.packageRule.create({ data: { id: newId(), companyId: companyA, portalOn: true }, select: { id: true } })
    const settings = await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true, version: true } })
    if (settings) await client.portalSettings.update({ where: { id: P1 }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
    else await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
    for (const locale of ['it', 'en'] as const) {
      const id = newId()
      await client.user.create({ data: { id, email: PEOPLE[locale], displayName: `Made-up ${locale}`, locale, status: 'ACTIVE', audience: 'PARTNER', partyId: P1, partnerKind: 'CUSTOMER' }, select: { id: true } })
      for (const key of ['customer-admin', 'partner-approve']) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [P1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    }
  })
  before = (await admin<{ name: string }>('SELECT DISTINCT name FROM "Style" WHERE "tenantId" = $1', [T])).map((row) => row.name)
  // Past the guards of a product in use: the names alone, in one go; first the words that a line gets when nobody types any.
  await admin(`BEGIN; SET LOCAL session_replication_role = replica;
    UPDATE "SalesOrderLine" l SET description = s.code || ' ' || s.name || ' - ' || c.name FROM "Style" s, "Colourway" c WHERE s.id = l."styleId" AND c.id = l."colourwayId";
    UPDATE "ReturnLine" r SET description = l.description FROM "SalesOrderLine" l WHERE l.id = r."salesOrderLineId";
    UPDATE "InvoiceLine" i SET description = l.description FROM "SalesOrderLine" l WHERE l.id = i."salesOrderLineId";
    UPDATE "Style" SET name = '${KEPT} ' || code, "nameI18n" = jsonb_build_object('it', '${NAMES.it} ' || code, 'en', '${NAMES.en} ' || code);
    UPDATE "OptionValue" SET name = '${KEPT} ' || name, "nameI18n" = jsonb_build_object('it', '${NAMES.it} ' || name, 'en', '${NAMES.en} ' || name);
    INSERT INTO "StyleText" (id, "tenantId", "styleId", language, name, "createdAt", "updatedAt")
      SELECT gen_random_uuid(), "tenantId", id, 'it', '${TEXT}', now(), now() FROM "Style" WHERE code = 'SEED-JKT-02' ON CONFLICT ("tenantId", "styleId", language) DO UPDATE SET name = EXCLUDED.name; COMMIT;`)
  await portalWorld(h, { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] })
  for (const locale of ['it', 'en'] as const) {
    freshGuard(h)
    const browser = await portalBrowser(h)
    h.clock.advance(61_000)
    expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email: PEOPLE[locale] })).status).toBe(200)
    await h.auth.settled()
    expect((await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email: PEOPLE[locale], code: mailedCode(h, PEOPLE[locale])!.code })).status).toBe(200)
    const terms = await browser.get(`/portal/terms?locale=${locale}`)
    expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
    browsers[locale] = browser
  }
}, 300_000)

afterAll(async () => {
  usePortalOptions({})
  await h?.close()
})

describe('a customer reads one name of a product, in their language, on every page', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it.each(['it', 'en'] as const)('%s: no page says the name the factory keeps it by', async (locale) => {
    const other = locale === 'it' ? NAMES.en : NAMES.it
    const orders = await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "companyId" = $2 AND "partyId" = $3 ORDER BY number`, [T, companyA, P1])
    expect(orders.length).toBeGreaterThan(1)
    const ids = async (table: string, where = ''): Promise<string[]> => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND "partyId" = $2 ${where}`, [T, P1])).map((row) => row.id)
    // A draft made from an order of before: the page that opens it, and the same after it was sent.
    freshGuard(h)
    const made = await browsers[locale].send('POST', '/portal/order-requests', {}, { headers: { 'idempotency-key': `names-${newId()}` } })
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300)
    const { id: draft, version } = ((made.body as Json).request ?? made.body) as Json
    const filled = await browsers[locale].send('POST', `/portal/order-requests/${draft}/reorder`, { version, orderId: orders[0]!.id }, { headers: { 'idempotency-key': `names-${newId()}` } })
    expect(filled.status, JSON.stringify(filled.body)).toBeLessThan(300)
    const pages = [
      `/portal/order-requests/${draft}`,
      '/portal/repairs',
      '/portal/home',
      '/portal/sales-orders/sheet?chip=ALL',
      '/portal/sales-orders',
      '/portal/production/board',
      '/portal/production',
      '/portal/approvals',
      '/portal/samples',
      '/portal/packages',
      '/portal/packages/pieces',
      '/portal/pricing/prices',
      '/portal/pricing/agreed',
      '/portal/returns/grid',
      '/portal/returns/returnable',
      '/portal/customer-documents',
      '/portal/customer-documents/conformity',
      '/portal/inquiries',
      '/portal/drafts',
      '/portal/catalogue',
      '/portal/search?q=SEED-JKT',
      ...(await ids('ReturnAuthorisation')).map((id) => `/portal/returns/${id}`),
      ...(await ids('ApprovalRequest', `AND "answeredAt" IS NULL`)).map((id) => `/portal/approvals/${id}`),
      ...orders.flatMap(({ id }) => [`/portal/reorder/orders/${id}`, `/portal/threads/SalesOrder/${id}`]),
      ...orders.flatMap(({ id }) => [...['', '/change-requests', '/change-requests/rules', '/shipments', '/price-check', '/line-asks', '/log'].map((part) => `/portal/sales-orders/${id}${part}`), `/portal/production/${id}`]),
    ]
    const said: string[] = []
    const wrong: string[] = []
    for (const url of pages) {
      const page = await read(locale, url)
      for (const { path, text } of page.texts) {
        if (text.includes(KEPT) || text.includes(other) || before.some((name) => text.includes(name))) wrong.push(`${url} ${path}: ${text}`)
        if (text.includes(NAMES[locale])) said.push(url)
      }
    }
    expect(wrong).toEqual([])
    // The catalogue's card and the order sheet say the same: the product's own text in the reader's language comes first.
    if (locale === 'it') {
      const sheet = await read(locale, '/portal/sales-orders/sheet?chip=ALL')
      expect(sheet.texts.some(({ text }) => text.includes(TEXT))).toBe(true)
      expect(sheet.texts.some(({ text }) => text.includes(`${NAMES.it} SEED-JKT-02`))).toBe(false)
    }
    // The names are there, so the pages above were not empty.
    for (const url of ['/portal/sales-orders/sheet?chip=ALL', '/portal/pricing/prices', '/portal/packages/pieces', `/portal/sales-orders/${orders[0]!.id}`, `/portal/order-requests/${draft}`, `/portal/reorder/orders/${orders[0]!.id}`]) expect(said, url).toContain(url)
  })

  it.each(['it', 'en'] as const)('%s: a product is found by any name it has: the reader\'s, the other language\'s, and the factory\'s on the papers', async (locale) => {
    const lists = ['/portal/production', '/portal/pricing/prices', '/portal/customer-documents/conformity', '/portal/sales-orders/sheet?chip=ALL', '/portal/returns/grid']
    const full: string[] = []
    for (const url of lists) {
      const holds = async (q: string): Promise<boolean> => (await read(locale, `${url}${url.includes('?') ? '&' : '?'}q=${encodeURIComponent(q)}`)).texts.some(({ text }) => text.includes('SEED-JKT-01'))
      if (!(await read(locale, url)).texts.some(({ text }) => text.includes('SEED-JKT-01'))) continue
      full.push(url)
      for (const name of [KEPT, NAMES.it, NAMES.en]) expect(await holds(`${name} SEED-JKT-01`), `${url} ${name}`).toBe(true)
      expect(await holds('nobody calls it so'), url).toBe(false)
    }
    expect(full.length, full.join(' ')).toBeGreaterThan(2)
  })

  it('a line added in the chat of an order: words nobody typed say the reader\'s name, words somebody typed stay', async () => {
    const [line] = await admin<{ id: string; orderId: string; code: string }>(`SELECT l.id, l."orderId", s.code FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" WHERE l."tenantId" = $1 AND l."partyId" = $2 AND s.code = 'SEED-JKT-01' LIMIT 1`, [T, P1])
    const said = (locale?: Locale) =>
      h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => [...(await quietLineWordsOf(client, { recordType: 'SalesOrder', recordId: line!.orderId }, [{ eventKey: [...LINE_QUIET_KEYS][0]!, eventArgs: { lineId: line!.id } }], locale)).values()][0]!.words)
    expect(await said('it')).toContain(`${NAMES.it} ${line!.code}`)
    expect(await said('en')).toContain(`${NAMES.en} ${line!.code}`)
    expect(before.some((name) => name !== '')).toBe(true)
    await admin(`UPDATE "SalesOrderLine" SET description = 'The jackets of the made-up team' WHERE id = $1`, [line!.id])
    expect(await said('it')).toBe('The jackets of the made-up team')
  })
})

describe('words of a line that nobody typed', () => {
  const line = { code: 'SEED-JKT-01', names: ['Jacket of the factory', 'Giacca vecchia'], colour: 'Black' }
  it('say the name of today in the reader\'s language, made to measure too; anything else a person typed', () => {
    expect(unwritten('SEED-JKT-01 Old name - Black', line, 'Giacca', 'it')).toBe('SEED-JKT-01 Giacca - Black')
    expect(unwritten('SEED-JKT-01 Old name - Black, made to measure', line, 'Giacca', 'it')).toBe('SEED-JKT-01 Giacca - Black, su misura')
    expect(unwritten('SEED-JKT-01 Old name - Black, size 50', line, 'Giacca', 'it')).toBe('SEED-JKT-01 Giacca - Black, taglia 50')
    expect(unwritten('Jacket of the factory, Black, size 50', line, 'Jacket', 'en')).toBe('Jacket, Black, size 50')
    // The colour nobody named: said in the reader's language.
    const asked = { ...line, colour: 'As asked' }
    expect(unwritten('SEED-JKT-01 Old name - As asked', asked, 'Giacca', 'it')).toBe('SEED-JKT-01 Giacca - Come richiesto')
    expect(unwritten('SEED-JKT-01 Old name - As asked', asked, 'Jacket', 'en')).toBe('SEED-JKT-01 Jacket - As asked')
    // A line made for a return: our own beginning too, in the reader's language; a person's words behind it stay.
    expect(unwritten('Replacement for return #4 line 10: SEED-JKT-01 Old name - Black', line, 'Giacca', 'it')).toBe('Sostituzione per il reso #4, riga 10: SEED-JKT-01 Giacca - Black')
    expect(unwritten('Size exchange for return #4 line 10: size 52 instead of 50, SEED-JKT-01 Old name - Black', line, 'Giacca', 'it')).toBe('Cambio di taglia per il reso #4, riga 10: taglia 52 invece di 50, SEED-JKT-01 Giacca - Black')
    expect(unwritten('Remake for return #4 line 10: For Anna', line, 'Jacket', 'en')).toBe('Remake for return #4 line 10: For Anna')
    // What the office put behind the name stays.
    expect(unwritten('SEED-JKT-01 Jacket of the factory, red zip - Black', line, 'Giacca', 'it')).toBe('SEED-JKT-01 Giacca, red zip - Black')
    for (const typed of ['Jackets for the team', 'SEED-JKT-01', 'SEED-JKT-01 - Black', 'SEED-JKT-01 Old name - Red', 'SEED-JKT-01 Old name - Blackish', 'Jacket of the factory, Blackish', '']) expect(unwritten(typed, line, 'Giacca', 'it')).toBeNull()
  })
})
