/**
 * Stock › Amazon FBA: FBA vs Nexus, the centres and ages, and "Ask Amazon now", on a real PostgreSQL with every business policy
 * (PGlite), business profiles ON.
 *
 *   compare   what is short after Amazon closed, what it still counts, what is over, what its own book lost; without the book too
 *   read      a month is written again as a whole, an empty answer wipes nothing, a list that fails is told
 *   centres   the last day of the book; pieces that cannot be sold by Amazon's word; ages per market
 *   ask now   once in 15 minutes for a person, one at a time; two presses at once start one read
 *   stock     nothing here changes a stock number · two businesses never see each other's rows
 *
 * Values are made up (public repo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({ ...(await importOriginal<object>()), getAmazonRegion: vi.fn(async () => 'eu') }))
vi.mock('../amazon-inventory.service.js', () => ({ amazonInventoryService: { isConfigured: vi.fn(async () => amazon.connected), syncFBAInventory: vi.fn() } }))
type Asked = { reportType: string; marketplaceIds?: string[]; dataStartTime: Date; dataEndTime: Date; reportOptions?: Record<string, unknown> }
const amazon = vi.hoisted(() => ({ connected: true, ledger: '', aged: {} as Record<string, string>, fail: null as string | null, asked: [] as Asked[] }))
vi.mock('../sp-api-reports.service.js', () => ({
  fetchSpApiReport: vi.fn(async (a: Asked) => {
    amazon.asked.push(a)
    if (amazon.fail && a.reportType.includes(amazon.fail)) throw new Error('sp-api-reports: report 1 ended with terminal status FATAL')
    const payload = a.reportType.includes('LEDGER') ? amazon.ledger : amazon.aged[a.marketplaceIds![0]!] ?? ''
    if (!payload) throw new Error('sp-api-reports: report 1 ended with terminal status CANCELLED')
    return { payload }
  }),
}))

import { KEEP_MONTHS, ledgerWindow, readAmazonLedger } from './ingest.service.js'
import { compareQuery, readCompare } from './compare.service.js'
import { readCentres } from './centres.service.js'
import { askAmazonNow, readFbaReadNow } from '../fba-read-now.service.js'
import { amazonLedgerRead } from '../../jobs/amazon-ledger-read.job.js'

const A = 'lg_alpha', B = 'lg_bravo'
const inside = <T>(id: string, work: () => Promise<T>) => withWorkspace({ workspaceId: id, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const NOW = new Date('2026-12-28T05:40:00Z')
const ids: Record<string, string> = {}
const COLS = ['Date', 'FNSKU', 'ASIN', 'MSKU', 'Title', 'Disposition', 'Starting Warehouse Balance', 'In Transit Between Warehouses', 'Receipts', 'Customer Shipments', 'Found', 'Lost', 'Damaged', 'Disposed', 'Unknown Events', 'Ending Warehouse Balance', 'Location']
const line = (day: string, sku: string, cond: string, n: { found?: number; lost?: number; damaged?: number; unknown?: number; end?: number; transit?: number }, centre = 'MXP5') =>
  [day, `X${sku}`, '', sku, 't', cond, 0, n.transit ?? 0, 0, 0, n.found ?? 0, n.lost ?? 0, n.damaged ?? 0, 0, n.unknown ?? 0, n.end ?? 0, centre].map((c) => `"${c}"`).join('\t')
const ledger = (...rows: string[]) => [COLS.map((c) => `"${c}"`).join('\t'), ...rows].join('\r\n')
const aged = (...rows: string[]) => ['sku\tasin\tinv-age-0-to-90-days\tinv-age-91-to-180-days\tinv-age-181-to-270-days\tinv-age-271-to-365-days\tinv-age-365-plus-days', ...rows].join('\n')
const night = (o = { aged: false }, now = NOW, who = A) => inside(who, () => readAmazonLedger(now, o))
const compare = (q: Record<string, unknown> = {}, who = A) => inside(who, () => readCompare(compareQuery(q), NOW))

async function shipment(number: string, status: string, items: Array<[string, number, number]>, o: { read?: boolean; expected?: number; left?: boolean } = {}) {
  await db().fBAShipment.create({ data: {
    shipmentId: number, status: status as never, destinationFC: 'MXP5', createdAt: new Date('2026-11-10T00:00:00Z'), shippedAt: o.left === false ? null : new Date('2026-11-11T00:00:00Z'),
    receivedSyncedAt: o.read === false ? null : new Date('2026-12-01T00:00:00Z'), planRowId: `plan-${number}`, id: `row-${number}`,
    items: { create: items.map(([sku, sent, received]) => ({ productId: ids[sku]!, quantitySent: sent, quantityReceived: received, quantityShippedAmazon: o.expected ?? sent })) },
  } as never })
}

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  for (const id of [A, B]) {
    await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [id])
    await inside(id, async () => {
      await db().channelConnection.create({ data: { channelType: 'AMAZON', displayName: `Shop ${id}`, externalAccountId: `SELLER-${id}`, isActive: true } as never })
      for (const [code, marketplaceId] of [['DE', 'A1PA6795UKMFR9'], ['IT', 'APJ6JRA9NG5V4']]) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId, isActive: true, isParticipating: true } as never })
    })
  }
  await inside(A, async () => {
    const place = await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon FBA' } })
    for (const sku of ['S-SHORT', 'S-COUNT', 'S-MORE', 'S-GOOD', 'S-BOOK']) {
      ids[sku] = (await db().product.create({ data: { sku, name: `Name ${sku}`, basePrice: '10.00' } as never })).id
      await db().stockLevel.create({ data: { productId: ids[sku]!, locationId: place.id, quantity: 7, reserved: 0, available: 7 } })
    }
    await shipment('FBA15A', 'CLOSED', [['S-SHORT', 10, 7], ['S-GOOD', 5, 5]])
    await shipment('FBA15B', 'RECEIVING', [['S-COUNT', 8, 2], ['S-SHORT', 4, 4], ['S-MORE', 3, 4]])
    await shipment('FBA15C', 'IN_TRANSIT', [['S-GOOD', 9, 0]], { read: false })
    await shipment('FBA15D', 'WORKING', [['S-GOOD', 50, 0]], { read: false, left: false })
    await shipment('FBA15E', 'CANCELLED', [['S-GOOD', 50, 0]])
    await db().fbaInboundClaim.create({ data: { planId: 'plan-FBA15A', shipmentId: 'row-FBA15A', shipmentConfirmationId: 'FBA15A', status: 'READY', createdBy: 'test' } as never })
  })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)
beforeEach(async () => {
  Object.assign(amazon, { connected: true, ledger: '', aged: {}, fail: null, asked: [] })
  for (const flag of ['NEXUS_ENABLE_AMAZON_LEDGER_READ', 'NEXUS_ENABLE_AMAZON_PANEU_READ']) vi.stubEnv(flag, '')
  for (const id of [A, B]) await inside(id, async () => { await db().fbaLedgerMonth.deleteMany({}); await db().fbaAgedStock.deleteMany({}); await db().cronRun.deleteMany({}) })
})

describe('FBA vs Nexus', () => {
  it("without Amazon's book: what is short, still counted and over, from our own sends", async () => {
    const a = await compare()
    expect(a.sends).toEqual({ days: 365, skus: 4, shipments: 2, notRead: 1 })
    expect(a.counts).toEqual({ missing: 1, counting: 1, more: 1, book: 0 })
    expect(a.rows.map((r) => r.sku)).toEqual(['S-SHORT', 'S-COUNT', 'S-MORE'])
    expect(a.rows[0]).toMatchObject({
      name: 'Name S-SHORT', sent: 14, expected: 14, received: 11, missing: 3, counting: 0, more: 0, book: null,
      shipments: [{ number: 'FBA15A', planId: 'plan-FBA15A', centre: 'MXP5', sent: 10, received: 7, closed: true, claim: { status: 'READY', words: 'Ready to file' } }],
    })
    expect(a.book).toMatchObject({ lastReadAt: null, from: null, to: null })
  })

  it('filters and pages on the server', async () => {
    expect((await compare({ state: 'counting' })).rows.map((r) => r.sku)).toEqual(['S-COUNT'])
    expect((await compare({ q: 'fba15a' })).rows.map((r) => r.sku)).toEqual(['S-SHORT'])
    expect(await compare({ q: 'nothing' })).toMatchObject({ total: 0, counts: { missing: 0 } })
    expect(await compare({ pageSize: '25', page: '7' })).toMatchObject({ page: 1, total: 3 })
  })

  it("with Amazon's book: pieces it lost and did not find, or moved without a reason; damaged pieces alone are no difference", async () => {
    amazon.ledger = ledger(
      line('12/02/2026', 'S-BOOK', 'SELLABLE', { lost: -3, end: 4 }), line('12/20/2026', 'S-BOOK', 'SELLABLE', { found: 1, damaged: -1, end: 4 }), line('12/20/2026', 'S-BOOK', 'WAREHOUSE_DAMAGED', { damaged: 1, end: 1 }),
      line('12/20/2026', 'S-GOOD', 'SELLABLE', { lost: -2, found: 2, damaged: -1, end: 4 }), line('12/20/2026', 'NOT-OURS', 'SELLABLE', { unknown: -1, end: 1 }),
    )
    expect(await night()).toMatchObject({ accounts: 1, ledgerRows: 4, through: '2026-12-20', problems: [] })
    const a = await compare({ state: 'book' })
    expect(a.rows).toMatchObject([
      { sku: 'S-BOOK', sent: 0, book: { lost: 3, found: 1, damaged: 1, noReason: 0 } }, { sku: 'NOT-OURS', productId: null, name: null, book: { noReason: -1 } },
    ])
    expect(a.book).toMatchObject({ from: '2026-12-01', to: '2026-12-20' })
    expect((await compare({}, B)).rows).toEqual([])
  })
})

describe("the read of Amazon's book", () => {
  it('asks once per account, by centre and day, from the start of the month before; then from the month that is there', async () => {
    amazon.ledger = ledger(line('12/20/2026', 'S-GOOD', 'SELLABLE', { end: 4 }))
    await night()
    expect(amazon.asked).toHaveLength(1)
    expect(amazon.asked[0]).toMatchObject({ reportOptions: { aggregateByLocation: 'FC', aggregatedByTimePeriod: 'DAILY' }, marketplaceIds: ['A1PA6795UKMFR9', 'APJ6JRA9NG5V4'], dataStartTime: new Date('2026-11-01T00:00:00Z'), dataEndTime: new Date('2026-12-27T23:59:59.999Z') })
    expect(ledgerWindow(new Date('2026-12-26'), NOW).from.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    // In the first days of a month the month before is read once more; after a long stop at most three months.
    expect(ledgerWindow(new Date('2027-01-01'), new Date('2027-01-03T05:40:00Z')).from.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(ledgerWindow(new Date('2026-01-01'), NOW).from.toISOString()).toBe('2026-10-01T00:00:00.000Z')
  })

  it('writes a month again as a whole; an empty or failed answer wipes nothing; old months go', async () => {
    amazon.ledger = ledger(line('12/20/2026', 'S-GOOD', 'SELLABLE', { end: 4 }), line('12/20/2026', 'S-BOOK', 'SELLABLE', { lost: -1, end: 4 }))
    await night()
    await inside(A, async () => { const row = await db().fbaLedgerMonth.findFirstOrThrow(); await db().fbaLedgerMonth.create({ data: { connectionId: row.connectionId, month: '2025-11', sku: 'OLD', disposition: 'SELLABLE', throughDay: new Date('2025-11-30') } }) })
    amazon.ledger = ledger(line('12/21/2026', 'S-GOOD', 'SELLABLE', { end: 3 }))
    await night()
    expect(KEEP_MONTHS).toBe(13)
    expect(await inside(A, () => db().fbaLedgerMonth.findMany({ select: { sku: true, endBalance: true } }))).toEqual([{ sku: 'S-GOOD', endBalance: 3 }])
    amazon.ledger = ''
    expect(await night()).toMatchObject({ ledgerRows: 0, problems: [] })
    amazon.fail = 'LEDGER'
    expect((await night()).problems[0]).toMatch(/^Shop lg_alpha, Amazon's book: .*FATAL/)
    expect(await inside(A, () => db().fbaLedgerMonth.count())).toBe(1)
  })

  it('off asks nothing; each switch asks for its own; no stock number ever changes', async () => {
    amazon.ledger = ledger(line('12/20/2026', 'S-GOOD', 'SELLABLE', { end: 4 }))
    amazon.aged = { APJ6JRA9NG5V4: aged('S-GOOD\tB1\t1\t0\t2\t0\t0') }
    expect(await inside(A, () => amazonLedgerRead(NOW))).toMatchObject({ cronStatus: 'NOT_CONFIGURED' })
    expect(amazon.asked).toEqual([])
    vi.stubEnv('NEXUS_ENABLE_AMAZON_LEDGER_READ', '1')
    expect(await inside(A, () => amazonLedgerRead(NOW))).toMatchObject({ cronStatus: 'SUCCESS', summary: 'accounts=1 ledgerRows=1 through=2026-12-20 agedRows=0' })
    expect(amazon.asked).toHaveLength(1)
    vi.stubEnv('NEXUS_ENABLE_AMAZON_PANEU_READ', '1')
    expect(await inside(A, () => amazonLedgerRead(NOW))).toMatchObject({ summary: 'accounts=1 ledgerRows=1 through=2026-12-20 agedRows=1' })
    expect(await inside(A, () => db().stockLevel.findMany({ select: { quantity: true } }))).toEqual(Array.from({ length: 5 }, () => ({ quantity: 7 })))
    expect(await inside(A, () => db().fbaInventoryDetail.count())).toBe(0)
  })
})

describe('per centre, unfulfillable, aged', () => {
  it('the last day of the book, per centre; the pieces Amazon cannot sell with its word; ages per market', async () => {
    amazon.ledger = ledger(
      line('12/19/2026', 'S-GOOD', 'SELLABLE', { end: 9 }, 'OLD1'), line('12/20/2026', 'S-GOOD', 'SELLABLE', { end: 4, transit: 1 }), line('12/20/2026', 'S-BOOK', 'SELLABLE', { end: 6 }),
      line('12/20/2026', 'S-BOOK', 'CUSTOMER_DAMAGED', { end: 2 }), line('12/20/2026', 'S-BOOK', 'SELLABLE', { end: 0 }, 'FRA7'),
    )
    amazon.aged = { APJ6JRA9NG5V4: aged('S-GOOD\tB1\t1\t0\t2\t0\t3', 'S-BOOK\tB2\t9\t0\t0\t0\t0'), A1PA6795UKMFR9: aged('S-GOOD\tB1\t1\t0\t0\t1\t0') }
    await night({ aged: true })
    const c = await inside(A, () => readCentres(NOW))
    expect(c.day).toBe('2026-12-20')
    expect(c.centres).toEqual([{ centre: 'MXP5', skus: 2, sellable: 10, cannotSell: 2, inTransit: 1 }])
    expect(c.cannotSell).toMatchObject([{ sku: 'S-BOOK', name: 'Name S-BOOK', centre: 'MXP5', condition: 'Damaged by a buyer', pieces: 2 }])
    expect(c.aged).toMatchObject([{ sku: 'S-GOOD', marketplaceId: 'APJ6JRA9NG5V4', days181to270: 2, days365plus: 3 }, { sku: 'S-GOOD', marketplaceId: 'A1PA6795UKMFR9', days271to365: 1 }])
    expect(await inside(B, () => readCentres(NOW))).toMatchObject({ day: null, centres: [], aged: [], agedAt: null })
  })
})

describe('"Ask Amazon now"', () => {
  const ask = (now = NOW, run = vi.fn(async (_id: string) => undefined), who = A) => inside(who, () => askAmazonNow(now, run)).then((a) => ({ a, run }))
  const later = (min: number) => new Date(NOW.getTime() + min * 60_000)

  it('starts one read; two presses at once start one; again only after 15 minutes, and it says when', async () => {
    const run = vi.fn(async (id: string) => { await db().cronRun.update({ where: { id }, data: { status: 'SUCCESS', finishedAt: NOW, outputSummary: 'fetched=3 errors=0' } }) })
    const both = await Promise.all([ask(NOW, run as never), ask(NOW, run as never)])
    expect(both.map((x) => x.a.started).sort()).toEqual([false, true])
    expect(run).toHaveBeenCalledTimes(1)
    await vi.waitFor(async () => expect(await inside(A, () => readFbaReadNow(later(1)))).toMatchObject({ running: false, askedAt: NOW.toISOString(), askAgainAt: later(15).toISOString(), last: { byPerson: true, problem: null } }))
    expect((await ask(later(14))).a).toMatchObject({ started: false, code: 'too_soon' })
    expect((await ask(later(14), undefined, B)).a).toEqual({ started: true })
    expect((await ask(later(16))).a).toEqual({ started: true })
  })

  it('no account, or a read that runs: nothing is started; a read that breaks says so', async () => {
    amazon.connected = false
    expect((await ask()).a).toMatchObject({ code: 'not_connected' })
    amazon.connected = true
    await inside(A, () => db().cronRun.create({ data: { jobName: 'amazon-inventory-sync', status: 'RUNNING', startedAt: new Date(NOW.getTime() - 60_000) } }))
    expect((await ask()).a).toMatchObject({ code: 'running' })
    await inside(A, () => db().cronRun.deleteMany({}))
    await ask(NOW, vi.fn(async () => { throw new Error('Amazon said no') }) as never)
    await vi.waitFor(async () => expect(await inside(A, () => readFbaReadNow(NOW))).toMatchObject({ running: false, last: { problem: 'Amazon said no' } }))
  })
})
