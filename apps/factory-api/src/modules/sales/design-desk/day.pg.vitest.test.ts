import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { useServerClock } from '../../../core/time'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { addUser, Browser, enrolTotp, startHarness, type Answer, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { inLanguage } from '@nexus/factory-domain/threads/two-languages'
import { storeGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { adminOf, everywhere, fileOf, idOf, officeAs, OWNER, planted, portalAs, postedByPortal, s3World, written, type S3World } from '../../../platform/threads/chat/testing/s3-world'

/**
 * The designer's day on the Design desk, through the real app, the real roles and row-level security (./desk.ts, ./cards.ts): the card holds what the
 * office passed on and nothing else of the customer; a design with a word goes to the office, comes back or goes out; the customer's yes; a file to the
 * floor. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/design-desk/day`.
 */
type Json = Record<string, any>
const NS = 'deskday'
const HELD = 'CUSTOMERWORDS our budget is small'
const PASSED = 'Made-up: the lion big on the back'
const WORD = 'OFFICEWORD the lion is 28 cm'

let h: Harness
let world: S3World
let designer: Browser
let designerId = ''
let sales: Browser
let buyer: Browser
const R = { order: '', request: '', held: '', passed: '', photo: '', design: '' }
let serial = 0

const admin = <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => adminOf(h)<T>(sql, values)
const key = () => ({ headers: { 'idempotency-key': `${NS}-${++serial}-${newId()}` } })
const text = (value: unknown): string => JSON.stringify(value)
const ok = async (work: Promise<Answer>, status = 200): Promise<Json> => {
  const answer = await work
  expect(answer.status, text(answer.body)).toBe(status)
  return answer.body as Json
}
const desk = async (who: Browser = designer): Promise<Json> => ok(who.get('/design-desk'))
const card = async (): Promise<Json> => (await desk()).asked.find((row: Json) => row.id === R.order)
const pictureOf = async (): Promise<string | null> => (await admin<{ pictureFileId: string | null }>('SELECT "pictureFileId" FROM "SalesOrder" WHERE id = $1', [R.order]))[0]!.pictureFileId
const ask = (fileId: string, more: Json = {}) => ({ kind: 'ARTWORK', recordType: 'SalesOrder', recordId: R.order, question: 'Made-up: is this design right?', dueAt: new Date(h.clock.now().getTime() + 7 * 86_400_000).toISOString(), fileIds: [fileId], send: false, language: 'en', ...more })
const customerReads = async (): Promise<string> => text(await ok(buyer.get(`/portal/threads/SalesOrder/${R.order}?limit=200`)))

/** A real file of the store on this order: an ask to the customer copies it. */
const stored = async (name: string) => (await storeGeneratedFile(processFiles(), officeAs(h, world, world.office.owner, everywhere(OWNER)), { companyId: world.companyA, recordType: 'SalesOrder', recordId: R.order, kind: 'PHOTO', originalName: name, contentType: 'image/jpeg', body: Buffer.from(`made-up ${name}`) })).id

beforeAll(async () => {
  h = await startHarness('design_desk_day')
  h.clock.set(new Date())
  useServerClock(h.clock)
  freshGuard(h)
  world = await s3World(h, NS)
  buyer = await portalAs(h, world, world.people.buyer)
  R.order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
  const tenant = { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }
  const made = await addUser(h, tenant, { email: `dora.designer.${NS}@seed-a.example.com`, role: 'designer' })
  designerId = made.id
  designer = new Browser(h.app)
  expect((await designer.signIn(NS, made.email, made.password)).status).toBe(200)
  const seller = await addUser(h, tenant, { email: `sam.sales.${NS}@seed-a.example.com`, role: 'sales' })
  sales = new Browser(h.app)
  expect((await sales.signIn(NS, seller.email, seller.password)).status).toBe(200)
  await enrolTotp(h, sales)
  // Sales gives them the order.
  await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED', $5)`, values: [newId(), world.tenantId, R.order, designerId, seller.id] }])
  const reply = await written(h, world, { type: 'SalesOrder', id: R.order }, { bodyText: 'Made-up: what shall we draw?', direction: 'OUTBOUND', channel: 'PORTAL' })
  R.held = await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, HELD)
  R.passed = await postedByPortal(h, world, reply.threadId, world.p1, world.people.buyer, PASSED)
  // Real files of the store: an ask to the customer and a file for the floor copy them.
  R.photo = await stored('Made-up photo.jpg')
  R.design = await stored('Made-up lion 2.jpg')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the designer’s day on the desk', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the card: who gave it, the files, the ONE word the office passed on; never another word of the customer, a priced file or a measurement sheet', async () => {
    const priced = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up offer.jpg' })
    const sheet = await fileOf(h, world, { type: 'SalesOrder', id: R.order }, { kind: 'PHOTO', name: 'Made-up sizes.jpg' })
    await planted(h, [
      { sql: 'UPDATE "StoredFile" SET priced = true WHERE id = $1', values: [priced] },
      { sql: `UPDATE "StoredFile" SET category = 'MEASUREMENTS' WHERE id = $1`, values: [sheet] },
    ])
    const before = await card()
    expect(before).toMatchObject({ why: 'GIVEN', givenBy: expect.stringMatching(/./), passed: null, sentBack: null, approvedAt: null, toOffice: true, companyId: world.companyA })
    await ok(sales.post(`/threads/SalesOrder/${R.order}/designer-passes/show`, { userId: designerId, messageId: R.passed }, key()), 201)
    const after = await card()
    expect(after.passed).toMatchObject({ words: PASSED, by: expect.stringMatching(/./) })
    const names = after.files.map((file: Json) => file.name)
    expect(names).toEqual(expect.arrayContaining(['Made-up photo.jpg', 'Made-up lion 2.jpg']))
    expect(names).not.toContain('Made-up offer.jpg')
    expect(names).not.toContain('Made-up sizes.jpg')
    expect(after.fileCount).toBe(names.length)
    // The files of its lines too: the logo belongs to the product; the sheet of who wears it never comes.
    const [line] = await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [R.order])
    await fileOf(h, world, { type: 'SalesOrderLine', id: line!.id }, { kind: 'PHOTO', name: 'Made-up logo of the line.png' })
    const lineSheet = await fileOf(h, world, { type: 'SalesOrderLine', id: line!.id }, { kind: 'PHOTO', name: 'Made-up sheet of the line.jpg' })
    await planted(h, [{ sql: `UPDATE "StoredFile" SET category = 'MEASUREMENTS' WHERE id = $1`, values: [lineSheet] }])
    const withLine = await card()
    expect(withLine.files.map((file: Json) => file.name)).toEqual(expect.arrayContaining([...names, 'Made-up logo of the line.png']))
    expect(withLine.fileCount).toBe(names.length + 1)
    expect(text(await desk())).not.toContain('CUSTOMERWORDS')
    // Taken back: the word leaves the card.
    const pass = (await ok(designer.get(`/threads/SalesOrder/${R.order}/designer-passes`))).passes.find((one: Json) => one.kind === 'SHOWN')
    await ok(sales.post(`/designer-passes/${pass.id}/undo`, { version: pass.version }, key()))
    expect((await card()).passed).toBeNull()
  })

  it('a designer may add their file to an order and to a sent order they are on, for the office alone', async () => {
    const announce = (record: { type: string; id: string }, visibility: string[]) => designer.post('/files', { companyId: world.companyA, recordType: record.type, recordId: record.id, kind: 'ATTACHMENT', originalName: 'Made-up lion 3.pdf', contentType: 'application/pdf', sizeBytes: 1200, sha256: 'a'.repeat(64), visibility }, key())
    expect((await announce({ type: 'SalesOrder', id: R.order }, ['OFFICE'])).status).toBe(201)
    expect((await announce({ type: 'SalesOrder', id: R.order }, ['OFFICE', 'PARTNER'])).status).toBeGreaterThanOrEqual(400)
  })

  it('the design with a word goes to the office: it waits there, the customer reads nothing of it, the order’s picture stays; not sent: it comes back with why', async () => {
    const pictureBefore = await pictureOf()
    const { withOffice, request } = await ok(designer.post('/approvals-out', ask(R.design, { officeNote: WORD }), key()), 201)
    expect(request).toBeNull()
    expect(withOffice).toMatchObject({ passId: expect.any(String), version: 1 })
    expect((await card()).waits).toMatchObject({ passId: withOffice.passId, version: 1, since: expect.any(String) })
    expect(await pictureOf()).toBe(pictureBefore)
    // What the office looks at and sends next is this drawing, not the order's picture; the designer's own read has no such word.
    const next = async (who: Browser): Promise<Json> => ok(who.get(`/approvals-out?recordType=SalesOrder&recordId=${R.order}`))
    expect((await next(sales)).handedOver).toEqual({ fileIds: [R.design], language: expect.stringMatching(/^(it|en)$/) })
    expect(await next(designer)).not.toHaveProperty('handedOver')
    // The office reads the word beside the design.
    const waiting = (await ok(sales.get(`/threads/SalesOrder/${R.order}/designer-passes`))).passes.find((one: Json) => one.id === withOffice.passId)
    expect(waiting).toMatchObject({ kind: 'DESIGN', state: 'WAITS', words: WORD, design: { fileId: R.design } })
    expect(text(await ok(sales.get(`/threads/SalesOrder/${R.order}?limit=200`)))).toContain('OFFICEWORD')
    // Who reads English and who reads Italian: both read the designer's own word before the app's sentence.
    const [note] = await admin<{ bodyText: string }>(`SELECT m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."bodyText" LIKE '%OFFICEWORD%' ORDER BY m."createdAt" DESC LIMIT 1`, [R.order])
    expect(inLanguage(note!.bodyText, 'en')).toBe(`${WORD}\n\nThe design is ready. Look at it and send it to the customer.`)
    expect(inLanguage(note!.bodyText, 'it')).toBe(`${WORD}\n\nLa grafica è pronta. Guardala e mandala al cliente.`)
    expect(await customerReads()).not.toContain('OFFICEWORD')
    expect(await customerReads()).not.toContain('Made-up lion 2')
    await ok(sales.post(`/designer-passes/${withOffice.passId}/decline`, { version: 1, words: 'Made-up: the logo is cut.' }, key()))
    expect(await next(sales)).not.toHaveProperty('handedOver')
    const back = await card()
    expect(back.waits).toBeNull()
    expect(back.sentBack).toMatchObject({ words: 'Made-up: the logo is cut.', by: expect.stringMatching(/./) })
  })

  it('taken back by the designer; sent again and sent on by the office: the customer looks, and the design is the order’s picture from then on', async () => {
    const first = (await ok(designer.post('/approvals-out', ask(R.design), key()), 201)).withOffice
    await ok(designer.post(`/designer-passes/${first.passId}/take-back`, { version: 1 }, key()))
    expect((await card()).waits).toBeNull()
    await ok(designer.post('/approvals-out', ask(R.design), key()), 201)
    expect((await card()).sentBack).toBeNull()
    const { request } = await ok(sales.post('/approvals-out', ask(R.design), key()), 201)
    const now = await desk()
    expect(now.approvals.find((row: Json) => row.orderId === R.order)).toMatchObject({ approvalId: request.id, state: 'OPEN' })
    expect((await card()).waits).toBeNull()
    expect(await pictureOf()).toBe(R.design)
    // The customer says yes.
    await planted(h, [{ sql: `UPDATE "ApprovalRequest" SET status = 'APPROVED', "answeredAt" = $2, "typedName" = 'Seed Buyer' WHERE id = $1`, values: [request.id, h.clock.now()] }])
  })

  it('the customer’s yes stands for a week with its scan codes; then the desk is calm', async () => {
    const now = await desk()
    expect(now.done).toMatchObject([{ record: 'ORDER', orderId: R.order, at: expect.any(String) }])
    expect((await card()).approvedAt).toEqual(expect.any(String))
    await planted(h, [{ sql: `UPDATE "ApprovalRequest" SET "answeredAt" = "answeredAt" - interval '8 days' WHERE id = $1`, values: [now.done[0].approvalId] }])
    expect((await desk()).done).toEqual([])
  })

  it('a file for the worker: the designer’s note lands on the basket with the work order’s own copy; the order’s file stays the office’s', async () => {
    const workOrder = (await admin<{ id: string }>(`SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 AND number = 'SEED-WO-0001'`, [world.tenantId]))[0]!.id
    const basket = (await admin<{ id: string }>(`SELECT id FROM "Bundle" WHERE "tenantId" = $1 AND "workOrderId" = $2 AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [world.tenantId, workOrder]))[0]!.id
    const answer = await ok(designer.post(`/chat/threads/SalesOrder/${R.order}/floor-notes`, { body: 'Made-up: here is the logo.', workOrderId: workOrder, basketId: basket, attachments: [R.photo] }, key()), 201)
    const copy = (await admin<{ id: string; recordId: string; visibility: string[] }>(`SELECT id, "recordId", visibility::text[] AS visibility FROM "StoredFile" WHERE "sourceFileId" = $1`, [R.photo]))[0]!
    expect(copy).toMatchObject({ recordId: workOrder, visibility: expect.arrayContaining(['FLOOR']) })
    expect((await admin<{ attachmentFileIds: string[] }>('SELECT "attachmentFileIds" FROM "Message" WHERE id = $1', [answer.message.id]))[0]!.attachmentFileIds).toEqual([copy.id])
    expect((await admin<{ visibility: string[] }>('SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [R.photo]))[0]!.visibility).not.toContain('FLOOR')
  })
})

describe('one press sends what was looked at, and only that', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let second: Browser
  const next = async (who: Browser = sales): Promise<string[] | null> => (await ok(who.get(`/approvals-out?recordType=SalesOrder&recordId=${R.order}`))).handedOver?.fileIds ?? null
  const handsOver = (who: Browser, files: readonly string[]) => ok(who.post('/approvals-out', ask(files[0]!, { fileIds: files }), key()), 201)
  const sends = async (files: readonly string[]): Promise<string> => {
    const body = ask(files[0]!, { fileIds: files })
    const first = await sales.post('/approvals-out', body, key())
    if (first.status === 201) return (first.body as Json).request.id
    // The last one still waits for its answer: this one takes its place.
    expect(text(first.body)).toContain('REPLACES_WAITING')
    return (await ok(sales.post('/approvals-out', { ...body, override: { reason: 'Made-up: the new one', codes: ['REPLACES_WAITING'] } }, key()), 201)).request.id
  }
  const says = (id: string, status: 'REFUSED' | 'APPROVED') => planted(h, [{ sql: `UPDATE "ApprovalRequest" SET status = $3::"ApprovalStatus", answer = 'Made-up: orange, please.', "answeredAt" = $2, "typedName" = 'Seed Buyer' WHERE id = $1`, values: [id, h.clock.now(), status] }])
  const stateOf = async (fileId: string) => (await admin<{ state: string }>(`SELECT state::text AS state FROM "DesignerPass" WHERE "recordId" = $1 AND kind = 'DESIGN' AND $2 = ANY("attachmentFileIds") ORDER BY "createdAt" DESC, id DESC LIMIT 1`, [R.order, fileId]))[0]?.state

  beforeAll(async () => {
    const tenant = { id: world.tenantId, slug: NS, companies: [{ id: world.companyA, code: world.companyCode }] }
    const made = await addUser(h, tenant, { email: `dan.designer.${NS}@seed-a.example.com`, role: 'designer' })
    second = new Browser(h.app)
    expect((await second.signIn(NS, made.email, made.password)).status).toBe(200)
    await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdById") VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED', $5)`, values: [newId(), world.tenantId, R.order, made.id, designerId] }])
  })

  it('two designers: what one of them handed over goes, the other one’s goes on waiting and is looked at next', async () => {
    const [jacket, trousers] = [await stored('Made-up jacket.jpg'), await stored('Made-up trousers.jpg')]
    await handsOver(designer, [jacket])
    h.clock.advance(1_000)
    await handsOver(second, [trousers])
    expect(await next()).toEqual([trousers])
    await sends([trousers])
    expect([await stateOf(trousers), await stateOf(jacket)]).toEqual(['SENT', 'WAITS'])
    expect(await next()).toEqual([jacket])
    expect((await card()).waits).not.toBeNull()
  })

  it('handed over between the look and the press: the new one waits; "in its place" closes what it takes the place of', async () => {
    const [two, three] = [await stored('Made-up two.jpg'), await stored('Made-up three.jpg')]
    await handsOver(designer, [two])
    expect(await next()).toEqual([two]) // the office looks
    h.clock.advance(1_000)
    await handsOver(designer, [three])
    await sends([two]) // and presses: the customer gets what was seen
    expect(await stateOf(three)).toBe('WAITS')
    expect(await next()).toEqual([three])
    await sends([three])
    expect(await stateOf(three)).toBe('SENT')
    expect(await next(), 'no old one comes back').toBeNull()
  })

  it('handed over, and then a newer version of the file: the office looks at that one and sends it, and nothing waits any more; the newer one deleted: the first goes', async () => {
    const [first, newer] = [await stored('Made-up suit.jpg'), await stored('Made-up suit v2.jpg')]
    await handsOver(designer, [first])
    const replaced = (at: string | null) => planted(h, [{ sql: `UPDATE "StoredFile" SET "supersededAt" = $2 WHERE id = $1`, values: [first, at] }, { sql: `UPDATE "StoredFile" SET "seriesId" = $2, "versionNo" = 2 WHERE id = $1`, values: [newer, first] }])
    await replaced(h.clock.now().toISOString())
    expect(await next()).toEqual([newer])
    const [waiting] = (await ok(sales.get(`/threads/SalesOrder/${R.order}/designer-passes`))).passes.filter((one: Json) => one.state === 'WAITS')
    expect(waiting.design.fileId).toBe(newer)
    expect((await ok(sales.get('/design-desk'))).asked.find((row: Json) => row.id === R.order)?.send ?? { pictureFileId: newer }).toMatchObject({ pictureFileId: newer })
    await sends([newer])
    expect([await stateOf(first), await next()]).toEqual(['SENT', null])
    expect(await pictureOf()).toBe(newer)
    // The newer one is gone: the version before is the one there is, and it can go to the customer.
    await planted(h, [{ sql: `UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = $2 WHERE id = $1`, values: [newer, h.clock.now()] }])
    await sends([first])
  })

  it('the customer says no and the designer hands over the next one: every page of the office sends the new one, never the refused one', async () => {
    const refused = await stored('Made-up refused.jpg')
    await handsOver(designer, [refused])
    const asked = await sends([refused])
    await says(asked, 'REFUSED')
    expect(await next()).toBeNull()
    expect(await pictureOf()).toBe(refused)
    const better = await stored('Made-up better.jpg')
    await handsOver(designer, [better])
    expect(await next()).toEqual([better])
    const rows = await ok(sales.get('/design-desk'))
    const mine = [...rows.asked.filter((row: Json) => row.id === R.order), ...rows.approvals.filter((row: Json) => row.orderId === R.order)]
    expect(mine.length, text(rows)).toBeGreaterThan(0)
    for (const row of mine) expect(row.send).toMatchObject({ pictureFileId: better })
    await says(await sends([better]), 'APPROVED')
  })

  it('a design on each line: all of them are handed over and looked at; a sheet of measures and another order’s file never', async () => {
    const [line] = await admin<{ id: string }>('SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1', [R.order])
    const front = await stored('Made-up front.jpg')
    const ofLine = await fileOf(h, world, { type: 'SalesOrderLine', id: line!.id }, { kind: 'PHOTO', name: 'Made-up design of the line.jpg' })
    const sheet = await fileOf(h, world, { type: 'SalesOrderLine', id: line!.id }, { kind: 'PHOTO', name: 'Made-up measures.jpg' })
    await planted(h, [{ sql: `UPDATE "StoredFile" SET category = 'MEASUREMENTS' WHERE id = $1`, values: [sheet] }])
    const other = await fileOf(h, world, { type: 'SalesOrder', id: await idOf(h, world, 'SalesOrder', 'SEED-SO-0001') }, { kind: 'PHOTO', name: 'Made-up of another order.jpg' })
    await handsOver(designer, [front, ofLine, sheet, other])
    expect(await next()).toEqual([front, ofLine])
  })
})
