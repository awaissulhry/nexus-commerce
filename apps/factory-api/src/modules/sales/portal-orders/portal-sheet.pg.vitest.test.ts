import ExcelJS from 'exceljs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedSecondBrand, type SecondBrand } from '../../../../../../packages/factory-db/src/testing/second-brand'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { addOption, createField, createPicklist, writeValues } from '../../../platform/fields/fields'
import { forgetProgress } from './progress'

/**
 * The customer's own sheet in its portal (B-TH-061; threads plan TH-4, SHEET-G10, Owner decision 13; wall W10, W17, W39 / T39) on
 * the local stack, through the real app and the real portal sign-in by code: the factory-db seeds up to shipping (the brand SEED-C1's
 * orders SEED-SO-0001/0002/0003) and the second brand's fixture (Seed Brand Two, SEED-C2B, its order SEED-SO-B001), both portals on;
 * a buyer and a viewer (no price) of the first, a buyer of the second. Custom fields of orders made through platform/fields: one for
 * every customer shown in the portal, one kept in the office, a list, a price, and Seed Brand Two's own. Every name is made up.
 *
 *   - GET /portal/sales-orders/sheet: the customer's own rows only, with the columns the office ticked for the portal — every
 *     customer's and its own, never another customer's field, a list's values only as its rows use them, a price only with the
 *     price grain — and its OWN order numbers (plan §0.5: no office number);
 *   - GET /portal/sales-orders/sheet/download: EVERY row, written by the server in the partner scope (never the export job), as
 *     CSV and as Excel: the same rows and columns, nothing of the other customer (T39), no office number.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-orders/portal-sheet`.
 */

let h: Harness
let tenant: TestTenant
let second: SecondBrand
const NS = 'th4-portal-sheet'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const P1 = seedUuid(NS, 'party:P1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const orderId = (number: string) => one<{ id: string }>('SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = $2', [T, number]).then((row) => row.id)
/** owr-s2-21: the customer's share level (B-PR-40: the level alone; a new PortalSettings row starts at STATUS), set past the API. */
const setLevel = (partyId: string, level: 'STATUS' | 'PROGRESS' | 'GATES' | 'QUALITY') => admin(`UPDATE "PortalSettings" SET "productionLevel" = $2::"ProductionShareLevel", version = version + 1 WHERE "partyId" = $1`, [partyId, level])

// Next round 2026-12-18 (B3): + a designer of the customer without the approve right, and one with it (partner-approve).
const people = { buyer: 'bianca.buyer@th4-sheet.example.com', viewer: 'vito.viewer@th4-sheet.example.com', beta: 'bruna.buyer@th4-sheet-two.example.net', designer: 'dina.designer@th4-sheet.example.com', approver: 'aldo.approver@th4-sheet.example.com' }
const browsers = {} as Record<keyof typeof people, Browser>
let keySerial = 0
const key = () => `th4-sheet-${++keySerial}-${Date.now()}`
const office = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: ['fields.view', 'fields.manage', 'orders.view', 'orders.manage', 'parties.view', 'money.price'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    const id = newId()
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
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

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

/** Every text cell of the workbook's first sheet, row by row. */
async function workbookRows(bytes: Buffer): Promise<string[][]> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes as unknown as ArrayBuffer)
  const sheet = book.worksheets[0]!
  const rows: string[][] = []
  sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((value) => (value === null || value === undefined ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value)))))
  return rows
}

/** What of the other customer must never be in the first customer's sheet or file, and the office's numbers. */
const BRAND_TWO = ['SEED-C2B', 'Seed Brand Two', 'SEED-SO-B001', 'SEED-B-PO-1', 'Made-up BL-2', 'beta_lining', 'Brand Two lining', 'BRAND_TWO_SPECIAL']
const OFFICE_NUMBERS = ['SEED-SO-0001', 'SEED-SO-0002', 'SEED-SO-0003']

beforeAll(async () => {
  h = await startHarness('th4_portal_sheet')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedShipping({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  second = await seedSecondBrand({ db: h.database, namespace: NS })
  tenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    for (const partyId of [P1, second.partyId]) {
      const settings = await client.portalSettings.findUnique({ where: { id: partyId }, select: { id: true, version: true } })
      if (settings) await client.portalSettings.update({ where: { id: partyId }, data: { portalOn: true, version: settings.version + 1 }, select: { id: true } })
      else await client.portalSettings.create({ data: { id: partyId, partyId, portalOn: true }, select: { id: true } })
    }
  })
  await portalWorld(h, tenant)
  freshGuard(h)
  await partnerPerson(people.buyer, P1, ['customer-buyer'])
  await partnerPerson(people.viewer, P1, ['customer-viewer'])
  await partnerPerson(people.beta, second.partyId, ['customer-buyer'])
  await partnerPerson(people.designer, P1, ['customer-designer'])
  await partnerPerson(people.approver, P1, ['customer-designer', 'partner-approve'])
  for (const person of Object.keys(people) as (keyof typeof people)[]) browsers[person] = await signedIn(people[person])

  // The custom fields of orders and their values (the office, through platform/fields).
  const list = await createPicklist(office(), { code: 'sheet_finish', labelIt: 'Finitura', labelEn: 'Finish' }, key())
  await addOption(office(), list.id, { code: 'STANDARD', labelIt: 'Standard', labelEn: 'Standard' }, key())
  await addOption(office(), list.id, { code: 'BRAND_TWO_SPECIAL', labelIt: 'Speciale (inventata)', labelEn: 'Special (made up)' }, key())
  const field = (body: Json) => createField(office(), { recordType: 'ORDER', labelIt: 'Campo inventato', ...body } as never, key())
  await field({ code: 'ship_week', type: 'TEXT', labelEn: 'Ship week (made up)', shownInPortal: true })
  await field({ code: 'office_code', type: 'TEXT', labelEn: 'Office code (made up)', shownInPortal: false })
  await field({ code: 'finish', type: 'SELECT', labelEn: 'Finish (made up)', picklistId: list.id, shownInPortal: true })
  await field({ code: 'target_price', type: 'MONEY', grain: 'price', labelEn: 'Target price (made up)', shownInPortal: true })
  await field({ code: 'beta_lining', type: 'TEXT', partyId: second.partyId, labelEn: 'Brand Two lining (made up)', shownInPortal: true })
  const values = (id: string, entries: [string, unknown][]) => writeValues(office(), 'ORDER', id, { values: entries.map(([code, value]) => ({ code, value, version: null })) } as never, key())
  await values(await orderId('SEED-SO-0001'), [['ship_week', 'Made-up W49'], ['office_code', 'Made-up INT-1'], ['finish', 'STANDARD'], ['target_price', { amount: 12_000, currency: 'EUR' }]])
  await values(second.salesOrderId, [['ship_week', 'Made-up W50'], ['finish', 'BRAND_TWO_SPECIAL'], ['beta_lining', 'Made-up BL-2']])
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  forgetProgress()
  await h?.close()
})

describe('T39 the customer’s own sheet in its portal (B-TH-061)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('its own rows with the columns ticked for the portal, its own numbers; never the other customer’s rows, fields or list values', async () => {
    const sheet = await ok(browsers.buyer, '/portal/sales-orders/sheet?chip=ALL')
    const own = await Promise.all(OFFICE_NUMBERS.map(orderId))
    expect(sheet.items.map((row: Json) => row.id).sort()).toEqual([...own].sort())
    expect(sheet.columns.map((column: Json) => column.code)).toEqual(['ship_week', 'finish', 'target_price'])
    expect(sheet.columns.find((column: Json) => column.code === 'finish').options).toEqual([{ code: 'STANDARD', labelIt: 'Standard', labelEn: 'Standard' }])
    const so1 = sheet.items.find((row: Json) => row.id === own[0])
    expect(so1.values['cf:ship_week']).toMatchObject({ value: 'Made-up W49' })
    expect(so1.values['cf:finish']).toMatchObject({ value: 'STANDARD', wordsEn: 'Standard' })
    expect(so1.values['cf:price:target_price'].value).toEqual({ amount: 12_000, currency: 'EUR' })
    // Its own numbers: no office number on an order, "Your order N" instead.
    for (const row of sheet.items as Json[]) {
      expect(row.number).toBeNull()
      expect(row.yourNumber.words.en).toMatch(/^Your order \d+$/)
    }
    const text = JSON.stringify(sheet)
    for (const word of [...BRAND_TWO, ...OFFICE_NUMBERS, 'office_code', 'Made-up INT-1']) expect(text, word).not.toContain(word)
  })

  it('a viewer without the price grain: no price column; the other customer reads its own rows and field, nothing of the first', async () => {
    const viewer = await ok(browsers.viewer, '/portal/sales-orders/sheet?chip=ALL')
    expect(viewer.columns.map((column: Json) => column.code)).toEqual(['ship_week', 'finish'])
    expect(JSON.stringify(viewer)).not.toContain('target_price')
    const beta = await ok(browsers.beta, '/portal/sales-orders/sheet?chip=ALL')
    expect(beta.items.map((row: Json) => row.id)).toEqual([second.salesOrderId])
    expect(beta.columns.map((column: Json) => column.code)).toEqual(['ship_week', 'finish', 'target_price', 'beta_lining'])
    expect(beta.columns.find((column: Json) => column.code === 'finish').options.map((option: Json) => option.code)).toEqual(['BRAND_TWO_SPECIAL'])
    expect(beta.items[0].values['cf:beta_lining']).toMatchObject({ value: 'Made-up BL-2' })
    const text = JSON.stringify(beta)
    for (const word of ['Made-up W49', 'Made-up INT-1', 'SEED-PO-77', ...OFFICE_NUMBERS, 'SEED-SO-B001']) expect(text, word).not.toContain(word)
  })

  it('owb-po-lms3: an order in work with no basket yet shows its lines’ route — the first department NOW (its work order is released), numbers only', async () => {
    await setLevel(P1, 'PROGRESS') // owr-s2-21 (pin moved): the departments are read from PROGRESS on (at STATUS: none, below)
    const order = await one<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0003'`, [T])
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "Bundle" b JOIN "WorkOrderSize" ws ON ws.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = ws."salesOrderLineId" WHERE l."orderId" = $1`, [order.id])).n).toBe(0)
    const sheet = await ok(browsers.buyer, '/portal/sales-orders/sheet?chip=ALL')
    const row = (sheet.items as Json[]).find((item) => item.id === order.id)
    expect(row?.departments).toEqual([{ no: expect.any(Number), state: 'NOW' }])
    // Never a worker, a team, a work order or a basket: the department's number and its state only.
    expect(JSON.stringify(row!.departments)).not.toMatch(/WO-|SEED-|worker|team|basket/i)
  })

  it('owb-po-lms1 (item 12): each ORDER row carries its department bar — numbers and states only, never a worker, team or basket', async () => {
    for (const partyId of [P1, second.partyId]) await setLevel(partyId, 'PROGRESS') // owr-s2-21 (pin moved): from PROGRESS on
    for (const browser of [browsers.buyer, browsers.beta]) {
      const sheet = await ok(browser, '/portal/sales-orders/sheet?chip=ALL')
      for (const row of (sheet.items as Json[]).filter((item) => item.kind === 'ORDER')) {
        expect(row).toHaveProperty('departments')
        if (row.departments === null) continue
        for (const step of row.departments as Json[]) {
          expect(Object.keys(step).sort()).toEqual(['no', 'state'])
          expect(Number.isInteger(step.no)).toBe(true)
          expect(['DONE', 'NOW', 'TO_COME']).toContain(step.state)
        }
      }
    }
  })

  // owr-s2-21 (owr-s2-15's ask; prototype ui.js deptBar / lifeChip0, round 36 W2-23): a customer at share level "Status" reads no department.
  it('owr-s2-21 WALL: at share level "Status" no row carries a department — no bar, no "now" department (orders, drafts and sent orders); the rows are the same', async () => {
    await setLevel(P1, 'PROGRESS')
    const shared = await ok(browsers.buyer, '/portal/sales-orders/sheet?chip=ALL&drafts=true')
    expect((shared.items as Json[]).some((row) => Array.isArray(row.departments) && row.departments.length > 0)).toBe(true)
    // The department bar says it already: no second word.
    for (const row of shared.items as Json[]) expect(row.stage, row.id).toBeNull()
    await setLevel(P1, 'STATUS')
    try {
      const status = await ok(browsers.buyer, '/portal/sales-orders/sheet?chip=ALL&drafts=true')
      expect((status.items as Json[]).map((row) => row.id)).toEqual((shared.items as Json[]).map((row) => row.id))
      for (const row of status.items as Json[]) expect(row.departments, row.id).toBeNull()
      expect(JSON.stringify(status.items.map((row: Json) => row.departments))).not.toMatch(/NOW|DONE|TO_COME/)
      // The same customer's viewer reads the same; the life word stays on every row (the web's chip falls back to it).
      const viewer = await ok(browsers.viewer, '/portal/sales-orders/sheet?chip=ALL')
      for (const row of viewer.items as Json[]) {
        expect(row.departments, row.id).toBeNull()
        expect(typeof row.life).toBe('string')
      }
      // The stage of an order in the work is the board's own word, for who may open the board; nobody else reads it, and no other row has one.
      const board = new Map(((await ok(browsers.buyer, '/portal/production/board')).items as Json[]).map((row) => [row.id, row.stage?.words ?? null]))
      const working = (status.items as Json[]).filter((row) => row.status === 'CONFIRMED' || row.status === 'IN_PRODUCTION')
      expect(working.length).toBeGreaterThan(0)
      for (const row of working) expect(row.stage, row.id).toEqual(board.get(row.id))
      for (const row of (status.items as Json[]).filter((entry) => !working.includes(entry))) expect(row.stage, row.id).toBeNull()
      const designer = await ok(browsers.designer, '/portal/sales-orders/sheet?chip=ALL')
      expect((await browsers.designer.get('/portal/production/board')).status).toBe(403)
      for (const row of designer.items as Json[]) expect(row.stage, row.id).toBeNull()
    } finally {
      await setLevel(P1, 'PROGRESS')
    }
  })

  it('Download all: every row as CSV and as Excel, written by the server, the customer’s own rows and columns only', async () => {
    const csv = await browsers.buyer.get('/portal/sales-orders/sheet/download?chip=ALL&format=CSV&locale=en')
    expect(csv.status).toBe(200)
    expect(String(csv.response.headers['content-type'])).toContain('text/csv')
    expect(String(csv.response.headers['content-disposition'])).toMatch(/^attachment; filename="Your orders \d{4}-\d{2}-\d{2}\.csv"/)
    const content = csv.response.body
    expect(content).toContain('Ship week (made up)')
    expect(content).toContain('Made-up W49')
    expect(content).toContain('SEED-PO-77')
    for (const word of [...BRAND_TWO, ...OFFICE_NUMBERS, 'Office code', 'Made-up INT-1']) expect(content, word).not.toContain(word)
    // The file speaks as the page does: "Sent", "Shipped · 2 of 7"; and a day we did not promise yet is not in it.
    const inState = async (number: string, status: string): Promise<{ row: string; day: string; sent: Json }> => {
      const id = await orderId(number)
      const kept = await one<{ status: string; ref: string; day: string }>(`SELECT status::text AS status, "customerRef" AS ref, to_char("promiseDate", 'YYYY-MM-DD') AS day FROM "SalesOrder" WHERE id = $1`, [id])
      const set = (value: string) => admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "SalesOrder" SET status = '${value}' WHERE id = '${id}'; COMMIT;`)
      await set(status)
      const file = (await browsers.buyer.get('/portal/sales-orders/sheet/download?chip=ALL&format=CSV&locale=en')).response.body as string
      const page = (await browsers.buyer.get(`/portal/sales-orders/${id}`)).body as Json
      const list = (await browsers.buyer.get('/portal/sales-orders/sheet?chip=ALL')).body as Json
      await set(kept.status)
      const sent = { page: page.order.promiseDate, moved: page.order.promiseMoved, lines: [...new Set((page.lines as Json[]).map((line) => line.promiseDate))], list: (list.items as Json[]).find((item) => item.id === id)!.promiseDate }
      return { sent, row: file.split(/\r?\n/).find((line) => line.includes(kept.ref))!, day: kept.day }
    }
    const shipped = await inState('SEED-SO-0002', 'PARTLY_SHIPPED')
    expect(shipped.row).toContain('Shipped · 2 of 7')
    expect(shipped.row).toContain(shipped.day)
    const asked = await inState('SEED-SO-0001', 'PENDING_APPROVAL')
    expect(asked.row).toContain(',Sent,')
    expect(asked.row).not.toContain(asked.day)
    // Nor in what the server sends to the page or the list.
    expect(asked.sent).toEqual({ page: null, moved: false, lines: [null], list: null })
    expect(shipped.sent).toMatchObject({ page: shipped.day, list: shipped.day })
    // The header and one line per order, never the export job (no job row is made).
    expect(content.trim().split(/\r?\n/).filter((line: string) => /SEED-PO-/.test(line))).toHaveLength(OFFICE_NUMBERS.length)
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "ExportJob" WHERE "tenantId" = $1`, [T])).n).toBe(0)

    const xlsx = await browsers.buyer.get('/portal/sales-orders/sheet/download?chip=ALL&format=XLSX&locale=it')
    expect(xlsx.status).toBe(200)
    expect(String(xlsx.response.headers['content-type'])).toContain('spreadsheetml')
    const rows = await workbookRows(xlsx.response.rawPayload)
    const cells = rows.flat().join('\n')
    expect(rows.some((row) => row.includes('Il vostro ordine n.'))).toBe(true)
    expect(rows.filter((row) => row.some((cell) => /SEED-PO-/.test(cell)))).toHaveLength(OFFICE_NUMBERS.length)
    for (const word of [...BRAND_TWO, ...OFFICE_NUMBERS, 'Made-up INT-1']) expect(cells, word).not.toContain(word)

    // The other customer's file holds its own order only.
    const beta = await browsers.beta.get('/portal/sales-orders/sheet/download?chip=ALL&format=CSV&locale=en')
    expect(beta.status).toBe(200)
    expect(beta.response.body).toContain('SEED-B-PO-1')
    for (const word of ['Made-up W49', 'SEED-PO-77', 'SEED-PO-78', 'SEED-PO-91', 'SEED-SO-B001', ...OFFICE_NUMBERS]) expect(beta.response.body, word).not.toContain(word)
  })

  // Next round 2026-12-18 (B3): "Design: your yes?" is the order page's DESIGN row — only for a person who may answer it (portal.approvals.view
  // AND portal.approve, the waits' gate): a designer who only sees approvals, or a buyer without the approve right, is never told it waits.
  it('B3: an open artwork shows "Design: your yes?" to a person who may approve it, never to a designer or buyer without the approve right', async () => {
    const order = await orderId('SEED-SO-0001')
    const artwork = newId()
    await admin(
      `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is the logo right?', now() + interval '5 days', now(), now())`,
      [artwork, T, companyA, order, P1],
    )
    const designWait = async (browser: Browser): Promise<Json | undefined> => {
      const sheet = await ok(browser, '/portal/sales-orders/sheet?chip=ALL')
      return ((sheet.items as Json[]).find((item) => item.id === order)!.waits as Json[]).find((wait) => wait.kind === 'DESIGN_APPROVAL')
    }
    expect(await designWait(browsers.approver)).toEqual({ kind: 'DESIGN_APPROVAL', count: 1 })
    expect(await designWait(browsers.designer), 'portal.approvals.view without portal.approve').toBeUndefined()
    expect(await designWait(browsers.buyer), 'a buyer without the approve right').toBeUndefined()
    // The same as the order page's own rows for each of them (the one read of what waits).
    for (const [browser, count] of [[browsers.approver, 1], [browsers.designer, 0]] as const) {
      const page = await ok(browser, `/portal/sales-orders/${order}`)
      const rows = [...((page.waits?.forYou as Json[] | undefined) ?? []), ...((page.waits?.onOther as Json[] | undefined) ?? [])]
      expect(rows.filter((row) => row.kind === 'DESIGN').length).toBe(count)
      // Who may only look reads whose yes it waits for, by name; who may say yes reads that it is theirs.
      expect(page.order).toMatchObject({ design: 'WAITING_YOU', designWaitsFor: count === 1 ? null : [people.approver.split('@')[0]] })
    }
    // Brand B's buyer never reads A's design wait.
    expect(JSON.stringify(await ok(browsers.beta, '/portal/sales-orders/sheet?chip=ALL'))).not.toContain(order)
    // Taken back as a withdrawal is written (the database's rule: WITHDRAWN exactly with its time), so the next case starts clean.
    await admin(`UPDATE "ApprovalRequest" SET status = 'WITHDRAWN', "withdrawnAt" = now(), "withdrawReason" = 'Made-up: asked by phone instead.', version = version + 1, "updatedAt" = now() WHERE id = $1`, [artwork])
  })

  it('a viewer’s file has no value column and says why', async () => {
    const csv = await browsers.viewer.get('/portal/sales-orders/sheet/download?chip=ALL&format=CSV&locale=en')
    expect(csv.status).toBe(200)
    expect(csv.response.body).toContain('Prices are not part of your access')
    expect(csv.response.body).not.toContain('Net value')
    expect(csv.response.body).not.toContain('Target price')
  })
})
