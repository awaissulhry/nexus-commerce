import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { localFileStore } from '../../../adapters/local-files/local'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { freshGuard } from '../../../platform/auth/portal/testing/portal'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { askOf, packagesWorld, type Json, type World } from './testing/world'

/**
 * What the customer reads of each piece of a package, and of who pays: its own design on its own line, for whom a piece made to measure is, and
 * nothing about the payer while nobody chose one. World: ./testing/world.ts. Run with `node scripts/factory/run-pg-tests.mjs packages/made-for`.
 *
 *   picture   the newest design of that very line the customer may open; never one with prices, one of the office alone, or another customer's
 *   person    as the customer typed it on the row the line was made from; no size of ours beside it; the packing table reads no name
 *   payer     open until the office answers, or a rule is set for this customer
 */

const NS = 'packages-made'
let world: World
let redis: TestRedis
let localRoot = ''
let store = ''

const portal = async (method: 'get' | 'post', url: string, body?: unknown, status = 200): Promise<Json> => {
  const answer = method === 'get' ? await world.people.buyer.get(url) : await world.people.buyer.post(url, body)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body as Json
}
const office = async (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<Json> => {
  const answer = await world.office('answerer', method, url, body)
  expect(answer.status, answer.text).toBe(200)
  return answer.body
}
/** A made-up picture on a record, in the state a finished upload leaves it; its place in the store. */
async function fileOn(recordType: 'SalesOrder' | 'SalesOrderLine', recordId: string, minutesAgo: number, more: { readonly partyId?: string; readonly priced?: boolean; readonly shared?: boolean } = {}): Promise<{ id: string; key: string }> {
  const id = newId()
  const key = `t/${world.tenantId}/c/${world.companyId}/2026/${newId()}`
  await world.force(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", priced, "availableAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, 'PHOTO', 'ARTWORK', 'Made-up suit.png', 'image/png', 4000, $6, $7, $8, 'AVAILABLE', $9::"FileAudience"[], $10, $11, $12, $12, $12)`,
    [id, world.tenantId, world.companyId, recordType, recordId, createHash('sha256').update(id).digest('hex'), store, key, more.shared === false ? '{OFFICE}' : '{OFFICE,PARTNER}', more.partyId ?? world.alpha, more.priced ?? false, new Date(Date.now() - minutesAgo * 60_000)],
  )
  return { id, key }
}
/** Which stored file an address opens. */
const keyOf = (url: string): string => JSON.parse(Buffer.from(new URL(url, 'http://seed.example').searchParams.get('token')!.split('.')[0]!, 'base64url').toString()).k as string
const pieces = async (): Promise<Json[]> => (await portal('get', '/portal/packages/pieces')).rows as Json[]
const pieceOf = async (lineId: string, size: string): Promise<Json> => (await pieces()).find((row) => row.salesOrderLineId === lineId && row.sizeKey === size)!.piece as Json

beforeAll(async () => {
  world = await packagesWorld(NS)
  await world.release(world.lines.so2.BLK, '52', 1)
  await world.release(world.lines.alpha2.BLK, '52', 1)
  await world.release(world.lines.alpha2.RED, '52', 1)
  if ((await world.admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [world.tenantId])).length === 0) {
    await world.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), world.tenantId])
  }
  store = (await world.admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-packages-made-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  await office('PUT', '/shipping/package-rules', { companyId: world.companyId, portalOn: true, couriers: ['Seed Express'] })
  await world.force(`UPDATE "ShippingSettings" SET "freightRule" = 'NONE', "freightAmount" = NULL, "freightFreeFrom" = NULL WHERE "tenantId" = $1`, [world.tenantId])
}, 300_000)

beforeEach(() => {
  freshGuard(world.h)
})

afterAll(async () => {
  useFiles(undefined)
  useAbuseGuard(undefined)
  await redis?.cleanup()
  await world?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
})

describe('what the customer reads of a piece and of the transport', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('each piece shows the design of its own line; two suits of one product stay two', async () => {
    const { BLK, RED } = world.lines.alpha2
    const black = await fileOn('SalesOrderLine', BLK, 60)
    const red = await fileOn('SalesOrderLine', RED, 60)
    // Newer, but never the customer's to see here: one with prices, one of the office alone, one of another customer.
    await fileOn('SalesOrderLine', BLK, 30, { priced: true })
    await fileOn('SalesOrderLine', BLK, 20, { shared: false })
    await fileOn('SalesOrderLine', BLK, 10, { partyId: world.beta })
    expect(keyOf((await pieceOf(BLK, '52')).picture.url)).toBe(black.key)
    expect(keyOf((await pieceOf(RED, '52')).picture.url)).toBe(red.key)
    // A line without a design: the picture of its order, when it may be opened.
    const order = await fileOn('SalesOrder', world.orders.so2, 5)
    await world.force('UPDATE "SalesOrder" SET "pictureFileId" = $2 WHERE id = $1', [world.orders.so2, order.id])
    expect(keyOf((await pieceOf(world.lines.so2.BLK, '52')).picture.url)).toBe(order.key)
    // With a second product in that order, its one picture can show the other one: no piece shows it.
    const other = world.lines.so2.RED
    const [own] = await world.admin<{ styleId: string; colourwayId: string }>(`SELECT "styleId"::text AS "styleId", "colourwayId"::text AS "colourwayId" FROM "SalesOrderLine" WHERE id = $1`, [other])
    const [second] = await world.admin<{ styleId: string; colourwayId: string }>(
      `SELECT s.id::text AS "styleId", c.id::text AS "colourwayId" FROM "Style" s JOIN "Colourway" c ON c."styleId" = s.id WHERE s."tenantId" = $1 AND s.id <> $2 ORDER BY (s."companyId" IS NOT DISTINCT FROM (SELECT "companyId" FROM "Style" WHERE id = $2)) DESC, s.id, c.id LIMIT 1`,
      [world.tenantId, own!.styleId],
    )
    const makes = (product: { styleId: string; colourwayId: string }) => world.force(`UPDATE "SalesOrderLine" SET "styleId" = $2, "colourwayId" = $3 WHERE id = $1`, [other, product.styleId, product.colourwayId])
    await makes(second!)
    const mixed = (await pieceOf(world.lines.so2.BLK, '52')).picture
    expect(mixed === null || keyOf(mixed.url) !== order.key).toBe(true)
    await makes(own!)
    expect(keyOf((await pieceOf(world.lines.so2.BLK, '52')).picture.url)).toBe(order.key)
    await world.force(`UPDATE "StoredFile" SET visibility = '{OFFICE}' WHERE id = $1`, [order.id])
    const picture = (await pieceOf(world.lines.so2.BLK, '52')).picture
    expect(picture === null || keyOf(picture.url) !== order.key).toBe(true)
  })

  it('a suit made to measure names its person as the customer wrote it, and no size it never ordered', async () => {
    const { BLK, RED } = world.lines.alpha2
    expect(await pieceOf(BLK, '52')).toMatchObject({ size: '52', person: null })
    const request = newId()
    const rows = { one: newId(), two: newId() }
    await world.force(`INSERT INTO "PortalOrderRequest" (id, "tenantId", "companyId", "partyId", status, "salesOrderId", number, "customerSeq", "sentAt", "decidedAt", "updatedAt") VALUES ($1, $2, $3, $4, 'ACCEPTED', $5, 'SEED-REQ-MADE', 900, now(), now(), now())`, [request, world.tenantId, world.companyId, world.alpha, world.orders.alpha2])
    for (const [seq, id] of [rows.one, rows.two].entries()) {
      await world.force(`INSERT INTO "PortalOrderRequestLine" (id, "tenantId", "partyId", "requestId", seq, kind, sizing, "byPerson", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'MADE_TO_MEASURE', 'MADE_TO_MEASURE', true, now())`, [id, world.tenantId, world.alpha, request, seq + 1])
    }
    const person = (lineId: string, seq: number, name: string) => world.force(`INSERT INTO "PortalOrderRequestPerson" (id, "tenantId", "partyId", "requestId", "lineId", seq, name, "measureBy", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'LATER', now())`, [newId(), world.tenantId, world.alpha, request, lineId, seq, name])
    await person(rows.one, 1, 'Ada Seed')
    await person(rows.two, 1, 'Bo Seed')
    await person(rows.two, 2, 'Cleo Seed')
    await world.force(`INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, now(), 'OFFICE', $5, 'portalOrdering.accept', 'PortalOrderRequest', $6, $7::jsonb, $8)`, [
      newId(), world.tenantId, world.companyId, world.alpha, newId(), request, JSON.stringify({ lineMap: [{ requestLineId: rows.one, into: [BLK] }, { requestLineId: rows.two, into: [RED] }] }), newId(),
    ])
    expect(await pieceOf(BLK, '52')).toMatchObject({ size: null, person: 'Ada Seed' })
    // One line for two people: both are named, nobody is guessed. Once it was divided on Lines, nobody can say whose this one is.
    const [{ quantity }] = (await world.admin<{ quantity: number }>(`SELECT quantity::int AS quantity FROM "SalesOrderLine" WHERE id = $1`, [RED])) as [{ quantity: number }]
    const pieces = (count: number) => world.force(`UPDATE "SalesOrderLine" SET quantity = $2 WHERE id = $1`, [RED, count])
    await pieces(2)
    expect(await pieceOf(RED, '52')).toMatchObject({ size: null, person: 'Bo Seed, Cleo Seed' })
    await pieces(1)
    expect(await pieceOf(RED, '52')).toMatchObject({ size: null, person: null })
    await pieces(quantity)
    // The Confirm kept whom each line is for: by the id of the person, whatever the order they were typed in.
    const [bo, cleo] = (await world.admin<{ id: string }>(`SELECT id FROM "PortalOrderRequestPerson" WHERE "lineId" = $1 ORDER BY seq`, [rows.two])).map((row) => row.id)
    const keptFor = (person: string) => world.force(`UPDATE "AuditLog" SET after = jsonb_set(after::jsonb, '{madeFor}', $2::jsonb) WHERE "recordId" = $1`, [request, JSON.stringify({ [RED]: [person] })])
    await keptFor(cleo!)
    expect(await pieceOf(RED, '52')).toMatchObject({ person: 'Cleo Seed' })
    await keptFor(bo!)
    expect(await pieceOf(RED, '52')).toMatchObject({ person: 'Bo Seed' })
    // Ordered in a size, with a measurement sheet beside it: made to measure too, as the floor reads it. Nobody typed a person there.
    const sheet = await fileOn('SalesOrderLine', world.lines.so2.BLK, 1)
    await world.force(`UPDATE "StoredFile" SET category = 'MEASUREMENTS' WHERE id = $1`, [sheet.id])
    expect(await pieceOf(world.lines.so2.BLK, '52')).toMatchObject({ size: null, person: null })
    await world.force(`UPDATE "StoredFile" SET status = 'DELETED' WHERE id = $1`, [sheet.id])
    // Another order of the same customer keeps its sizes; the other customer never reads a name.
    expect(await pieceOf(world.lines.so2.BLK, '52')).toMatchObject({ size: '52', person: null })
    const other = await world.people.other.get('/portal/packages/pieces')
    expect([other.status, /Ada Seed|Bo Seed|Cleo Seed/.test(JSON.stringify(other.body))]).toEqual([200, false])
  })

  it('nobody chose who pays the transport: the customer is not told that the factory pays, until the factory answers', async () => {
    const asked = { salesOrderLineId: world.lines.alpha2.BLK, size: '52', quantity: 1 }
    const price = () => portal('post', '/portal/packages/price', { lines: [asked.salesOrderLineId], courier: 'FACTORY_PICKS' })
    expect((await price()).decided).toBe(false)
    // A start value for this one customer is a choice.
    await office('PUT', '/shipping/package-rules', { companyId: world.companyId, partyId: world.alpha, payer: 'FACTORY' })
    expect(await price()).toMatchObject({ payer: 'FACTORY', decided: true })
    const rule = ((await office('GET', `/shipping/package-rules?companyId=${world.companyId}&partyId=${world.alpha}`)) as Json)
    await office('PUT', '/shipping/package-rules', { companyId: world.companyId, partyId: world.alpha, payer: null, ...(rule.customer?.version ? { version: rule.customer.version } : {}) })
    const { package: sent } = await portal('post', '/portal/packages', askOf([asked]), 201)
    expect(sent.transport.decided).toBe(false)
    // The person's name is for the customer's page alone: the bench reads the piece, never whose it is.
    expect(sent.lines[0].piece.person).toBe('Ada Seed')
    // The office is asked with its yes, the first time without a choice made for it; its yes says it.
    const asks = async (id: string) => (await office('GET', `/shipping/packages/${id}`)).package as Json
    expect(await asks(sent.id)).toMatchObject({ transport: { decided: false }, payerAsk: { last: null } })
    await office('POST', `/shipping/packages/${sent.id}/yes`, { payer: 'FACTORY' })
    expect(await asks(sent.id)).toMatchObject({ transport: { payer: 'FACTORY', decided: true }, payerAsk: null })
    const bench = await world.office('answerer', 'GET', `/shipping/packages/${sent.id}`)
    expect(bench.text).not.toContain('Ada Seed')
    expect((await portal('get', `/portal/packages/${sent.id}`)).package).toMatchObject({ state: 'CONFIRMED', transport: { payer: 'FACTORY', decided: true } })
    // Undo: it is asked again, and an answer that was taken back is no choice for the next time.
    const { stepId } = { stepId: ((await asks(sent.id)).steps as Json[]).at(-1)!.id as string }
    await office('POST', `/shipping/packages/${sent.id}/undo`, { stepId })
    expect(await asks(sent.id)).toMatchObject({ transport: { decided: false }, payerAsk: { last: null } })
    // The customer pays: it was told that we say it, so our yes is enough, and it reads who pays after it.
    await office('POST', `/shipping/packages/${sent.id}/yes`, { payer: 'CUSTOMER' })
    expect((await portal('get', `/portal/packages/${sent.id}`)).package).toMatchObject({ state: 'CONFIRMED', transport: { payer: 'CUSTOMER', decided: true, price: null } })
    // The next package of this customer: the last choice stands there; another customer's does not know of it.
    const { package: next } = await portal('post', '/portal/packages', askOf([{ salesOrderLineId: world.lines.alpha2.RED, size: '52', quantity: 1 }]), 201)
    expect(await asks(next.id)).toMatchObject({ transport: { decided: false }, payerAsk: { last: 'CUSTOMER' } })
    expect(next.transport.decided).toBe(false)
    // A yes without a word of who pays leaves it open: nobody is told that the factory pays.
    await office('POST', `/shipping/packages/${next.id}/yes`, {})
    expect((await portal('get', `/portal/packages/${next.id}`)).package).toMatchObject({ state: 'CONFIRMED', transport: { decided: false } })
  })
})
