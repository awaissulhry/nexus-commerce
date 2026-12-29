import { businessDate } from '@nexus/factory-domain/core/time'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { ALL_INVENTORY, startInventoryFixture, type InventoryFixture } from '../ledger/testing/fixture'

/**
 * A pallet between our plants on the warehouse's phone, on real PostgreSQL through the app's real routes: plant A1 sends, plant C1 (another
 * company of the same tenant) receives, and plant A2 has nothing to do with it. Who reads which side; a paper made before; "It left" and "It
 * came", each back again; two presses at once; a part that did not come; the database's own refusals. Everything is made up.
 */

type Json = Record<string, any>
let f: InventoryFixture
let ids: InventoryFixture['ids']
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot = ''
let serial = 0
const idem = () => `pallet-${Date.now()}-${++serial}`
const YEAR = businessDate(new Date()).slice(0, 4)
const extra = { transit: newId(), user: newId(), door: newId(), ana: newId(), luca: newId(), eva: newId(), phoneA: newId(), phoneA2: newId(), phoneC: newId(), phoneC2: newId() }

const grant = (permissions: readonly Permission[], companies: Grant['companies'] = 'all', sites: Grant['sites'] = 'all'): Grant => ({ permissions, companies, sites, parties: 'all' })
const HAND: Permission[] = ['floor.work', 'inventory.receive', 'inventory.transfer', 'inventory.transfers.hand']

function sessions(): Record<string, SessionContext> {
  const floor = (actorId: string, siteId: string, companyId: string, deviceId: string, permissions = HAND, parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'floor', tenantId: ids.tenantA, actorId, siteId, deviceId, grants: [{ ...grant(permissions, [companyId], [siteId]), parties }] })
  return {
    manager: { audience: 'office', tenantId: ids.tenantA, actorId: extra.user, grants: [grant([...ALL_INVENTORY, 'inventory.transfers.manage', 'files.read', 'money.cost'])] },
    /** Two people of the plant that sends, two phones of the plant that receives, one of a third plant. */
    ana: floor(extra.ana, ids.siteA1, ids.companyA, extra.phoneA),
    ben: floor(extra.eva, ids.siteA1, ids.companyA, extra.phoneA2),
    luca: floor(extra.luca, ids.siteC1, ids.companyA2, extra.phoneC),
    eva: floor(extra.eva, ids.siteC1, ids.companyA2, extra.phoneC2),
    third: floor(extra.eva, ids.siteA2, ids.companyA, newId()),
    /** Without the right; and with it for one customer alone (a pallet carries every customer's goods). */
    sewer: floor(newId(), ids.siteC1, ids.companyA2, extra.phoneC2, ['floor.work', 'inventory.receive', 'inventory.transfer']),
    oneCustomer: floor(newId(), ids.siteC1, ids.companyA2, extra.phoneC2, HAND, [newId()]),
  }
}

const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, key: string | null = method === 'GET' ? null : idem()): Promise<LightMyRequestResponse> =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) })
const ok = async (response: Promise<LightMyRequestResponse>, status = 200): Promise<Json> => {
  const answer = await response
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json() as Json
}
const refused = async (response: Promise<LightMyRequestResponse>, status: number): Promise<Json> => {
  const answer = await response
  expect(answer.statusCode, answer.body).toBe(status)
  return answer.json().error as Json
}
const refusal = (error: Json): string | null => ((error.issues ?? []) as Json[]).map((issue) => String(issue.path)).find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? null
const events = async (subject: string) => (await f.admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'inventory.transfer_changed' AND subject = $1 ORDER BY "occurredAt", id`, [subject])).map((row) => row.payload)
const balance = async (locationId: string, itemId: string) => Number((await f.admin<{ q: string | null }>(`SELECT (coalesce(sum(CASE WHEN "toLocationId" = $1 THEN "baseQuantity" END), 0) - coalesce(sum(CASE WHEN "fromLocationId" = $1 THEN "baseQuantity" END), 0))::text AS q FROM "StockMove" WHERE "itemId" = $2 AND ($1 IN ("toLocationId", "fromLocationId"))`, [locationId, itemId]))[0]!.q ?? 0)
const adjustIn = (body: Json) => ok(call('manager', 'POST', '/inventory/adjustments', { direction: 'IN', note: 'Opening count for the transfers test.', ...body }), 201)

beforeAll(async () => {
  f = await startInventoryFixture('transfers_phone')
  ids = f.ids
  const address = JSON.stringify({ line1: 'Via Inventata 1', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' })
  for (const companyId of [ids.companyA, ids.companyA2]) {
    await f.admin(`UPDATE "Company" SET address = $2::jsonb, "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyId, address])
    await f.admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'LOT', 'MAIN', 'ALL', 'NEVER', $4, false)`, [newId(), ids.tenantA, companyId, `TL${companyId.slice(-3).toUpperCase()}-{N:5}`])
  }
  await f.admin(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [ids.siteC1, JSON.stringify({ line1: 'Via Seconda 2', postalCode: '35100', city: 'Padova', country: 'IT' })])
  await f.admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'TRANSFER', 'MAIN', $4, 'YEARLY', 'TRF-{YYYY}-{N:4}', false)`, [newId(), ids.tenantA, ids.companyA, YEAR])
  await f.admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'DDT', 'MAIN', $4, 'YEARLY', '{N}/{YYYY}', true)`, [newId(), ids.tenantA, ids.companyA, YEAR])
  await f.admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'A1-TRANSIT', 'In transit from A1', 'TRANSIT')`, [extra.transit, ids.tenantA, ids.companyA, ids.siteA1])
  await f.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), ids.tenantA])

  // The door of plant C1; a person at each phone.
  await f.admin(`INSERT INTO "Location" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, 'C1-DOOR', 'The door', 'RECEIVING')`, [extra.door, ids.tenantA, ids.companyA2, ids.siteC1])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-pallet-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  const SESSIONS = sessions()
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: f.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
  // Stock at A1: 30 m of the grey lining lot in BIN-01, hide 1 (53.2 ft²) in BIN-02, 10 protectors in BIN-01.
  await adjustIn({ siteId: ids.siteA1, itemId: ids.lining, lotId: ids.liningLot, locationId: ids.bin1, quantity: '300' })
  await adjustIn({ siteId: ids.siteA1, itemId: ids.leather, hideId: ids.hide1, locationId: ids.bin2, quantity: '53.2' })
  await adjustIn({ siteId: ids.siteA1, itemId: ids.protector, locationId: ids.bin1, quantity: '100' })
}, 180_000)

afterAll(async () => {
  useFiles(undefined)
  await app?.close()
  await redis?.cleanup()
  await f?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)



const at = (id: string, step = '') => `/inventory/warehouse-phone/transfers/${id}${step}`
const inOffice = (id: string, step = '') => `/inventory/transfer-orders/${id}${step}`
const PAPER = { transportBy: 'SENDER', packages: 1, grossWeightKg: '12' }
const words = (answer: LightMyRequestResponse) => refusal(answer.json().error as Json)
const palletsOf = async (who: string) => (await ok(call(who, 'GET', '/inventory/warehouse-phone'))).transfers as Json
const paperOf = async (id: string) => (await f.admin<Json>(`SELECT status::text AS status, "ddtNumber", "preparedAt" IS NOT NULL AS paper, "shippedById", "receivedById", version FROM "TransferOrder" WHERE id = $1`, [id]))[0]!

/** A transfer A1 → C1 of the office with its lines; the lining 5 m, the protectors 4, hide 1 when asked. */
async function written(lines: readonly ('lining' | 'protector' | 'hide')[] = ['lining', 'protector']): Promise<Json> {
  let transfer = (await ok(call('manager', 'POST', '/inventory/transfer-orders', { fromSiteId: ids.siteA1, toSiteId: ids.siteC1 }), 201)).transfer as Json
  for (const what of lines) {
    const line = what === 'lining' ? { itemId: ids.lining, lotId: ids.liningLot, fromLocationId: ids.bin1, quantity: '5' } : what === 'protector' ? { itemId: ids.protector, fromLocationId: ids.bin1, quantity: '4' } : { itemId: ids.leather, hideId: ids.hide1, fromLocationId: ids.bin2 }
    transfer = (await ok(call('manager', 'POST', inOffice(transfer.id, '/lines'), { version: transfer.version, ...line }), 201)).transfer
  }
  return transfer
}
const withPaper = async (lines?: Parameters<typeof written>[0]): Promise<Json> => {
  const draft = await written(lines)
  return (await ok(call('manager', 'POST', inOffice(draft.id, '/prepare'), { version: draft.version, ...PAPER }))).transfer
}
const left = async (id: string, who = 'ana') => ok(call(who, 'POST', at(id, '/left'), { version: (await ok(call(who, 'GET', at(id)))).transfer.version }))
const onItsWay = async (lines?: Parameters<typeof written>[0]): Promise<string> => {
  const { id } = await withPaper(lines)
  await left(id)
  return id
}

describe('a pallet between our plants, on the phone', { timeout: 120_000 }, () => {
  it('a transfer without its paper is no news on any phone; its paper is made by the office alone, once, and then nothing on it changes', async () => {
    const draft = await written()
    expect((await palletsOf('ana')).goes.rows).toEqual([])
    expect((await call('ana', 'GET', at(draft.id))).statusCode).toBe(404)
    expect((await call('ana', 'POST', at(draft.id, '/left'), { version: draft.version })).statusCode).toBe(404)
    // The office's own ways are shut to a phone.
    for (const step of ['/prepare', '/leave', '/ship']) expect((await call('ana', 'POST', inOffice(draft.id, step), { version: draft.version, ...PAPER })).statusCode).toBe(403)
    expect(refusal(await refused(call('manager', 'POST', inOffice(draft.id, '/leave'), { version: draft.version }), 409))).toBe('NO_PAPER')

    const answer = await ok(call('manager', 'POST', inOffice(draft.id, '/prepare'), { version: draft.version, ...PAPER }))
    const paper = answer.transfer as Json
    expect([paper.status, paper.prepared, paper.shippedAt, answer.fileId !== null, paper.ddt.number]).toEqual(['DRAFT', true, null, true, expect.stringContaining(YEAR)])
    // Nothing left: the goods lie where they lay.
    expect((await f.admin(`SELECT m.id FROM "StockMove" m JOIN "TransferLine" l ON l.id = m."transferLineId" WHERE l."transferId" = $1`, [draft.id])).length).toBe(0)
    const line = paper.lines[0] as Json
    for (const press of [
      call('manager', 'PATCH', inOffice(draft.id, `/lines/${line.id}`), { version: line.version, quantity: '6' }),
      call('manager', 'POST', inOffice(draft.id, `/lines/${line.id}/remove`), { version: paper.version }),
      call('manager', 'POST', inOffice(draft.id, '/prepare'), { version: paper.version, ...PAPER }),
      call('manager', 'POST', inOffice(draft.id, '/ship'), { version: paper.version, ...PAPER }),
    ])
      expect(refusal(await refused(press, 409))).toBe('PAPER_MADE')
    // The database says it too, whoever asks.
    await expect(f.admin(`UPDATE "TransferOrder" SET packages = 9 WHERE id = $1`, [draft.id])).rejects.toThrow(/never changes/)
    await expect(f.admin(`UPDATE "TransferLine" SET quantity = 9, "baseQuantity" = 9 WHERE id = $1`, [line.id])).rejects.toThrow(/paper that is made/)
    await expect(f.admin(`DELETE FROM "TransferLine" WHERE id = $1`, [line.id])).rejects.toThrow(/kept/)

    // A wrong paper goes with its transfer; the number stays on it and is given to nobody else.
    const cancelled = (await ok(call('manager', 'POST', inOffice(draft.id, '/cancel'), { version: paper.version, reason: 'Made-up: the wrong plant.' }))).transfer as Json
    expect([cancelled.status, cancelled.ddt.number]).toEqual(['CANCELLED', paper.ddt.number])
    expect((await palletsOf('ana')).goes.rows).toEqual([])
    const next = await withPaper()
    expect(next.ddt.number).not.toBe(paper.ddt.number)
    await ok(call('manager', 'POST', inOffice(next.id, '/cancel'), { version: next.version, reason: 'Made-up: tidy.' }))
  })

  it('it left: said once by two phones at once, with no new number; each plant reads its own side alone, and the way back is its own', async () => {
    const paper = await withPaper()
    const goes = (await palletsOf('ana')).goes.rows as Json[]
    expect(goes.map((row) => [row.id, row.plant, row.things])).toEqual([[paper.id, expect.any(String), 2]])
    const page = await ok(call('ana', 'GET', at(paper.id)))
    expect([page.transfer.side, page.transfer.paper, (page.lines as Json[]).map((line) => line.shelf)]).toEqual(['GOES', paper.ddt.number, ['A1-BIN-01', 'A1-BIN-01']])
    // Not on its way yet: the other plant, a third plant and who lacks the right read nothing.
    for (const who of ['luca', 'third', 'oneCustomer']) expect((await call(who, 'GET', at(paper.id))).statusCode).toBe(404)
    expect((await call('sewer', 'GET', at(paper.id))).statusCode).toBe(403)
    expect(await palletsOf('sewer')).toBeNull()

    const both = await Promise.all(['ana', 'ben'].map((who, index) => call(who, 'POST', at(paper.id, '/left'), { version: page.transfer.version }, `two-left-${index}`)))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([200, 409])
    const first = both[0]!.statusCode === 200 ? 'ana' : 'ben'
    expect(await paperOf(paper.id)).toMatchObject({ status: 'SHIPPED', ddtNumber: paper.ddt.number, shippedById: first === 'ana' ? extra.ana : extra.eva })
    // The same press again: the same answer, nothing twice.
    expect((await call(first, 'POST', at(paper.id, '/left'), { version: page.transfer.version }, `two-left-${both[0]!.statusCode === 200 ? 0 : 1}`)).statusCode).toBe(200)
    expect((await f.admin(`SELECT m.id FROM "StockMove" m JOIN "TransferLine" l ON l.id = m."transferLineId" WHERE l."transferId" = $1`, [paper.id])).length).toBe(2)

    // Now it is the other plant's news, without the sender's shelves; a third plant still reads nothing.
    expect((await palletsOf('luca')).comes.rows.map((row: Json) => row.id)).toEqual([paper.id])
    const there = await ok(call('luca', 'GET', at(paper.id)))
    expect([there.transfer.side, (there.lines as Json[]).map((line) => line.shelf)]).toEqual(['COMES', [null, null]])
    expect(JSON.stringify(there)).not.toContain('BIN-01')
    expect((await palletsOf('third'))).toEqual({ comes: { rows: [], more: 0 }, goes: { rows: [], more: 0 } })
    expect((await call('third', 'POST', at(paper.id, '/came'), { version: there.transfer.version, less: [] })).statusCode).toBe(404)

    // Only who said it takes it back; then the goods are on their shelf, the paper is as it was, and it leaves again.
    const other = first === 'ana' ? 'ben' : 'ana'
    expect(words(await call(other, 'POST', at(paper.id, '/left/back'), {}))).toBe('NOT_YOURS')
    const before = await balance(ids.bin1, ids.protector)
    expect((await call(first, 'POST', at(paper.id, '/left/back'), {}, 'left-back')).statusCode).toBe(200)
    expect((await call(first, 'POST', at(paper.id, '/left/back'), {}, 'left-back')).statusCode).toBe(200)
    expect(await balance(ids.bin1, ids.protector)).toBe(before + 4)
    expect(await balance(extra.transit, ids.protector)).toBe(0)
    expect(await paperOf(paper.id)).toMatchObject({ status: 'DRAFT', paper: true, ddtNumber: paper.ddt.number, shippedById: null })
    expect((await palletsOf('luca')).comes.rows).toEqual([])
    await left(paper.id, first)
    expect(await paperOf(paper.id)).toMatchObject({ status: 'SHIPPED', ddtNumber: paper.ddt.number })
    expect((await events(paper.id)).map((event) => event.change)).toEqual(['CREATED', 'LINES', 'LINES', 'PREPARED', 'PRINTED', 'SHIPPED', 'SHIPPED_BACK', 'SHIPPED'])
    await ok(call('luca', 'POST', at(paper.id, '/came'), { version: (await ok(call('luca', 'GET', at(paper.id)))).transfer.version, less: [] }))
    // Here already: the sender's way back is over.
    expect(words(await call(first, 'POST', at(paper.id, '/left/back'), {}))).toBe('CHANGED')
  })

  it('it came: once by two phones at once, with this plant\'s own numbers; back again, and when it comes after all it is the same thing', async () => {
    const id = await onItsWay(['lining', 'protector', 'hide'])
    const page = await ok(call('luca', 'GET', at(id)))
    expect(page.lines).toHaveLength(3)
    const lay = await balance(extra.door, ids.lining)
    const both = await Promise.all(['luca', 'eva'].map((who, index) => call(who, 'POST', at(id, '/came'), { version: page.transfer.version, less: [] }, `two-came-${index}`)))
    expect(both.map((answer) => answer.statusCode).sort(), both.map((answer) => answer.body).join('\n')).toEqual([200, 409])
    const [who, index] = both[0]!.statusCode === 200 ? ['luca', 0] : ['eva', 1]
    const came = both[index]!.json() as Json
    expect([came.things, came.missing, came.labels, (came.toMark as Json[]).length, came.placed]).toEqual([3, [], null, 2, [expect.objectContaining({ place: 'C1-DOOR', quantity: '4.0000' })]])
    const hide = (came.toMark as Json[]).find((entry) => entry.old === page.lines.find((line: Json) => line.hide).code)!
    expect(hide.code).not.toBe(hide.old)
    expect(await balance(extra.door, ids.lining)).toBe(lay + 5)
    expect(await paperOf(id)).toMatchObject({ status: 'RECEIVED', receivedById: who === 'luca' ? extra.luca : extra.eva })
    // No money and no customer on a phone.
    expect(JSON.stringify([page, came])).not.toMatch(/cost|price|owner|party/i)

    expect(words(await call(who === 'luca' ? 'eva' : 'luca', 'POST', at(id, '/came/back'), {}))).toBe('NOT_YOURS')
    expect((await call(who as string, 'POST', at(id, '/came/back'), {}, 'came-back')).statusCode).toBe(200)
    expect((await call(who as string, 'POST', at(id, '/came/back'), {}, 'came-back')).statusCode).toBe(200)
    expect([await balance(extra.door, ids.lining), await balance(extra.transit, ids.lining), await balance(extra.transit, ids.leather)]).toEqual([lay, 5, 53.2])
    expect(await paperOf(id)).toMatchObject({ status: 'SHIPPED', receivedById: null })
    expect((await palletsOf('luca')).comes.rows.map((row: Json) => row.id)).toEqual([id])
    const again = await ok(call('luca', 'POST', at(id, '/came'), { version: (await ok(call('luca', 'GET', at(id)))).transfer.version, less: [] }))
    expect((again.toMark as Json[]).map((entry) => entry.code).sort()).toEqual((came.toMark as Json[]).map((entry) => entry.code).sort())

    // A part of it was moved since: nothing goes back.
    const lot = (await f.admin<{ id: string }>(`SELECT "toLotId" AS id FROM "TransferLine" WHERE "transferId" = $1 AND "itemId" = $2`, [id, ids.lining]))[0]!.id
    await ok(call('manager', 'POST', '/inventory/transfers', { siteId: ids.siteC1, itemId: ids.lining, lotId: lot, fromLocationId: extra.door, toLocationId: ids.storeC1, quantity: '1' }), 201)
    expect(words(await call('luca', 'POST', at(id, '/came/back'), {}))).toBe('USED')
    expect(await paperOf(id)).toMatchObject({ status: 'RECEIVED' })
    expect(await balance(extra.door, ids.lining)).toBe(lay + 4)
  })

  it('less came: the rest stays on its way; the next box is another press, and each press goes back alone; the office\'s word ends it', async () => {
    const id = await onItsWay()
    const page = await ok(call('luca', 'GET', at(id)))
    const lining = page.lines.find((line: Json) => line.uom === 'M') as Json
    const { version } = page.transfer
    expect(words(await call('luca', 'POST', at(id, '/came'), { version, less: [{ id: lining.id, came: '6' }] }))).toBe('MORE')
    expect(words(await call('luca', 'POST', at(id, '/came'), { version, less: page.lines.map((line: Json) => ({ id: line.id, came: '0' })) }))).toBe('NOT_THERE')
    const part = await ok(call('luca', 'POST', at(id, '/came'), { version, less: [{ id: lining.id, came: '2' }] }))
    expect(part.missing).toEqual([expect.objectContaining({ quantity: '3.0000', uom: 'M' })])
    expect(await paperOf(id)).toMatchObject({ status: 'PARTLY_RECEIVED' })
    const rest = await ok(call('eva', 'GET', at(id)))
    expect((rest.lines as Json[]).map((line) => line.quantity)).toEqual(['3.0000'])
    await ok(call('eva', 'POST', at(id, '/came'), { version: rest.transfer.version, less: [] }))
    expect(await paperOf(id)).toMatchObject({ status: 'RECEIVED' })
    // The first press goes back alone: what the second brought stays.
    expect((await call('luca', 'POST', at(id, '/came/back'), {})).statusCode).toBe(200)
    expect(await paperOf(id)).toMatchObject({ status: 'PARTLY_RECEIVED' })
    expect((await f.admin<Json>(`SELECT "receivedQuantity"::float AS q FROM "TransferLine" WHERE "transferId" = $1 ORDER BY seq`, [id])).map((line) => line.q)).toEqual([3, 0])
    // The office said why the rest is not here: no press goes back any more.
    const now = (await ok(call('manager', 'GET', inOffice(id)))).transfer as Json
    const short = now.lines.find((line: Json) => line.item.id === ids.lining) as Json
    await ok(call('manager', 'POST', inOffice(id, '/receive'), { version: now.version, lines: [{ lineId: short.id, quantity: '0', differenceReasonCode: 'SHORT' }] }))
    expect(words(await call('eva', 'POST', at(id, '/came/back'), {}))).toBe('CHANGED')
  })

  it('its paper is of yesterday, and so is the day it was expected: it leaves all the same, from the phone and from the office', async () => {
    for (const who of ['phone', 'office']) {
      const paper = await withPaper(['lining'])
      await f.admin(`UPDATE "TransferOrder" SET "expectedOn" = CURRENT_DATE - 1 WHERE id = $1`, [paper.id])
      const answer = who === 'phone' ? await call('ana', 'POST', at(paper.id, '/left'), { version: paper.version }) : await call('manager', 'POST', inOffice(paper.id, '/leave'), { version: paper.version })
      expect(answer.statusCode, answer.body).toBe(200)
      expect((await f.admin<Json>(`SELECT "expectedOn" = "shipOn" AS today, status::text AS status FROM "TransferOrder" WHERE id = $1`, [paper.id]))[0]).toEqual({ today: true, status: 'SHIPPED' })
    }
  })

  it('the office takes its own "It left" back, nobody else\'s', async () => {
    const paper = await withPaper(['lining'])
    const gone = (await ok(call('manager', 'POST', inOffice(paper.id, '/leave'), { version: paper.version }))).transfer as Json
    expect(gone.leftUndoSeconds).toBeGreaterThan(290)
    const back = (await ok(call('manager', 'POST', inOffice(paper.id, '/leave/back'), { version: gone.version }))).transfer as Json
    expect([back.status, back.prepared, back.ddt.number, back.leftUndoSeconds]).toEqual(['DRAFT', true, paper.ddt.number, null])
    await left(paper.id)
    const now = (await ok(call('manager', 'GET', inOffice(paper.id)))).transfer as Json
    expect(now.leftUndoSeconds).toBeNull()
    expect(refusal(await refused(call('manager', 'POST', inOffice(paper.id, '/leave/back'), { version: now.version }), 409))).toBe('UNDO_OVER')
    // The diary names the worker and the phone.
    expect((await f.admin<Json>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'inventory.transfers.leave' ORDER BY at DESC LIMIT 1`, [paper.id]))[0]!.after).toMatchObject({ from: 'FLOOR', by: extra.ana, deviceId: extra.phoneA })
  })

  it('too late, too little on the shelf, and what the database itself keeps', async () => {
    const id = await onItsWay()
    // The clock of the press, six minutes ago: set up with the rules off.
    const early = async (sql: string) => {
      await f.admin('BEGIN')
      await f.admin("SET LOCAL session_replication_role = 'replica'")
      await f.admin(sql, [id])
      await f.admin('COMMIT')
    }
    await early(`UPDATE "TransferOrder" SET "shippedAt" = "shippedAt" - interval '6 minutes', "preparedAt" = "preparedAt" - interval '7 minutes' WHERE id = $1`)
    expect(words(await call('ana', 'POST', at(id, '/left/back'), {}))).toBe('TOO_LATE')
    // Nothing goes back in the database while its moves stand, nor a line below what its moves say.
    await expect(f.admin(`UPDATE "TransferOrder" SET status = 'DRAFT', "shippedAt" = NULL, "shippedById" = NULL WHERE id = $1`, [id])).rejects.toThrow(/every move of it is reversed/)
    await ok(call('luca', 'POST', at(id, '/came'), { version: (await ok(call('luca', 'GET', at(id)))).transfer.version, less: [] }))
    await expect(f.admin(`UPDATE "TransferOrder" SET status = 'SHIPPED', "receivedAt" = NULL, "receivedById" = NULL WHERE id = $1`, [id])).rejects.toThrow(/on its way again/)
    await expect(f.admin(`UPDATE "TransferOrder" SET status = 'PARTLY_RECEIVED', "receivedAt" = NULL, "receivedById" = NULL WHERE id = $1`, [id])).rejects.toThrow(/reversed moves took out/)
    // The goods went elsewhere after the paper was made: it does not leave, and stock never goes below zero.
    const paper = await withPaper(['protector'])
    const lies = await balance(ids.bin1, ids.protector)
    await ok(call('manager', 'POST', '/inventory/transfers', { siteId: ids.siteA1, itemId: ids.protector, fromLocationId: ids.bin1, toLocationId: ids.bin2, quantity: String(lies - 1) }), 201)
    expect(words(await call('ana', 'POST', at(paper.id, '/left'), { version: paper.version }))).toBe('NOT_ENOUGH_STOCK')
    expect(await paperOf(paper.id)).toMatchObject({ status: 'DRAFT', paper: true })
  })
})
