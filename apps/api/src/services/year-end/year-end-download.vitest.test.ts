/**
 * The end of a year for the accountant: what Nexus keeps by itself, and the one ZIP made of it on a later day.
 * Real SQL (PGlite with the production schema and its policies), two businesses, invented goods; Amazon is never called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
/** How often the read of the moment fails from now on. */
const broken = vi.hoisted(() => ({ times: 0 }))
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => {
    const value = Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key)
    if (key !== '$transaction') return value
    return (work: unknown, options?: { isolationLevel?: string }) => {
      if (options?.isolationLevel === 'RepeatableRead' && broken.times > 0) { broken.times--; return Promise.reject(new Error('statement timeout')) }
      return (value as (w: unknown, o: unknown) => unknown)(work, options)
    }
  } }) }
})
const asked = vi.hoisted(() => ({ markets: [] as string[], on: true, fail: '' as string }))
vi.mock('../marketplaces/amazon.service.js', () => ({ AmazonService: class {
  async isConfigured() { return asked.on }
  async fetchFBAInventory({ marketplaceId }: { marketplaceId: string }) {
    asked.markets.push(marketplaceId)
    if (asked.fail === marketplaceId) throw new Error('QuotaExceeded: You exceeded your quota')
    const row = { asin: 'B0YEARTEST', fnsku: 'X00YEAR', inboundQuantity: 5, inboundWorkingQuantity: 0, inboundShippedQuantity: 3, inboundReceivingQuantity: 2, reservedQuantity: 4, unfulfillableQuantity: 1, lastUpdatedTime: null }
    return [{ ...row, sku: 'YE-HELMET', fulfillableQuantity: 7, totalQuantity: 17 }, { ...row, sku: 'YE-GONE', inboundQuantity: 0, inboundShippedQuantity: 0, inboundReceivingQuantity: 0, reservedQuantity: 0, unfulfillableQuantity: 0, fulfillableQuantity: 0, totalQuantity: 0 }]
  }
} }))

import { catchUpYearEnd } from '../../jobs/year-end-snapshot.job.js'
import { readYearEndSnapshot, snapshotYearEndValuation, yearEndBeside, yearEndKept, YearKeptError } from '../year-end-snapshot.service.js'
import { yearEndDownload } from './year-end-download.js'

const OTHER = 'year-end-other-business'
const as = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
type Scope = <T>(work: () => Promise<T>) => Promise<T>
const inside: Scope = as(LEGACY_WORKSPACE_ID), other: Scope = as(OTHER)
const db = () => database.client as any

/** The year that ended last, seen from the clock of the database: the test shop keeps it long after its end. */
const LAST = new Date().getUTCFullYear() - 1
const ENDED = `${LAST}-12-31T23:00:00Z`
const row = (year = LAST) => inside(async () => (await db().$queryRaw`SELECT * FROM "YearEndSnapshot" WHERE "year" = ${year}` as any[])[0])
const setRow = (data: Record<string, unknown>, year = LAST) => inside(() => db().yearEndSnapshot.updateMany({ where: { year }, data }))
const forget = (scope = inside) => scope(() => db().yearEndSnapshot.deleteMany())
const look = (at: string) => inside(() => catchUpYearEnd(new Date(at)))
/** The look that keeps the year, and the one after it, which asks Amazon. */
const keep = async () => { const kept = await look(`${LAST + 1}-01-01T00:05:00Z`); await look(`${LAST + 1}-01-01T00:10:00Z`); return kept }

/** A CSV as a person sees it: a head and its values. */
function table(csv: string): Array<Record<string, string>> {
  const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? '').replace(/""/g, '"')))
  const [head, ...rows] = lines
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}
async function open(year = LAST, scope = inside, now?: Date) {
  const pack = await scope(() => yearEndDownload(year, now))
  const zip = await JSZip.loadAsync(pack.content)
  const list = async (no: number) => { const name = Object.keys(zip.files).find((f) => f.startsWith(`${no}-`)); return name ? table(await zip.file(name)!.async('string')) : null }
  return { pack, list, words: (await zip.file('READ-ME-FIRST.txt')!.async('string')).replace(/^\uFEFF/, ''), names: Object.keys(zip.files), zip }
}

async function shop(scope: typeof inside, mark: string) {
  await scope(async () => {
    const place = async (type: string, code: string, name: string) => (await db().stockLocation.create({ data: { type, code, name } })).id as string
    const main = await place('WAREHOUSE', 'MAIN', 'Main house'), second = await place('WAREHOUSE', 'SECOND', 'Second house'), fba = await place('AMAZON_FBA', 'AMAZON-EU-FBA', 'Amazon')
    const make = async (sku: string, data: Record<string, unknown> = {}) => (await db().product.create({ data: { sku, name: `${mark} ${sku}`, basePrice: '1.00', ...data } })).id as string
    const lie = (productId: string, locationId: string, quantity: number) => db().stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } })
    const move = (productId: string, locationId: string, change: number, createdAt: string, reason = 'MANUAL_ADJUSTMENT') => db().stockMovement.create({ data: { productId, locationId, change, balanceAfter: 0, reason, createdAt: new Date(createdAt) } })
    const layer = (productId: string, unitCost: number, units: number, more: Record<string, unknown> = {}) => db().stockCostLayer.create({ data: { productId, locationId: main, unitCost, unitsReceived: Math.max(units, 1), unitsRemaining: units, receivedAt: new Date(`${LAST}-05-04T10:00:00Z`), ...more } })

    // Two deliveries at two prices; the typed cost is another number. The name starts like a formula and holds a comma and a quote.
    const jacket = await make('YE-JACKET', { name: '=Jacket, "Storm"', brand: 'Testbrand', costPrice: '40.00' })
    await lie(jacket, main, 10); await move(jacket, main, 10, `${LAST}-05-04T10:00:00Z`)
    await layer(jacket, 38.5, 6, { freightCents: 150, vatRate: 0.22 }); await layer(jacket, 41.25, 4, { vatRate: 0.22 })
    // Counted in by hand: on the shelf, in no layer, and nobody knows a cost. The ledger does not explain them.
    await lie(await make('YE-GLOVE'), main, 3)
    // At Amazon, and more of them on the way there: 5 sent, 2 received.
    const helmet = await make('YE-HELMET')
    await lie(helmet, fba, 7); await move(helmet, fba, 7, `${LAST}-06-01T10:00:00Z`); await layer(helmet, 30, 0)
    await db().fBAShipment.create({ data: { shipmentId: `FBA-${mark}`, status: 'RECEIVING', destinationFC: 'TST1', shippedAt: new Date(`${LAST}-12-28T09:00:00Z`), items: { create: [{ productId: helmet, quantitySent: 5, quantityReceived: 2 }] } } })
    await db().fBAShipment.create({ data: { shipmentId: `FBA-${mark}-DRAFT`, status: 'WORKING', destinationFC: 'TST1', items: { create: [{ productId: helmet, quantitySent: 50 }] } } })
    // Between two of our own houses.
    const boot = await make('YE-BOOT', { costPrice: '8.00' })
    await lie(boot, main, 2); await move(boot, main, 2, `${LAST}-07-01T10:00:00Z`); await layer(boot, 8, 6)
    await db().stockTransfer.create({ data: { number: `T-${mark}`, sourceLocationId: main, destinationLocationId: second, status: 'IN_TRANSIT', shippedAt: new Date(`${LAST}-12-30T09:00:00Z`), lines: { create: [{ productId: boot, quantity: 4, quantityShipped: 4 }] } } })
    // A returned piece that nobody knew a cost of: it stands in the value with 0.
    const strap = await make('YE-STRAP')
    await lie(strap, main, 2); await move(strap, main, 2, `${LAST}-08-01T10:00:00Z`); await layer(strap, 0, 2, { costUnsure: 'NO_COST' })
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await database.client.$executeRawUnsafe(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "createdAt", "updatedAt") VALUES ('${OTHER}', 'Zweite Töchter GmbH', 'active', 'test', 'ye-other', '2020-01-01', now())`)
  await db().workspace.update({ where: { id: LEGACY_WORKSPACE_ID }, data: { name: 'Test Jackets S.r.l.', createdAt: new Date('2020-05-01T00:00:00Z') } })
  await inside(() => db().marketplace.createMany({ data: [
    { channel: 'AMAZON', code: 'IT', name: 'Italy', marketplaceId: 'APJ6JRA9NG5V4', region: 'EU', currency: 'EUR', language: 'it', isParticipating: true },
    { channel: 'AMAZON', code: 'DE', name: 'Germany', marketplaceId: 'A1PA6795UKMFR9', region: 'EU', currency: 'EUR', language: 'de', isParticipating: true },
    { channel: 'AMAZON', code: 'SE', name: 'Sweden', marketplaceId: 'A2NODRKZP88ZB9', region: 'EU', currency: 'SEK', language: 'sv' },
  ] }))
  await shop(inside, 'Uno')
  await other(async () => {
    const house = await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'BERLIN', name: 'Haus' } })
    const p = await db().product.create({ data: { sku: 'ZWEI-1', name: 'Schal', basePrice: '1.00', costPrice: '3.00' } })
    await db().stockLevel.create({ data: { productId: p.id, locationId: house.id, quantity: 9, reserved: 0, available: 9 } })
    await db().stockCostLayer.create({ data: { productId: p.id, locationId: house.id, unitCost: 3, unitsReceived: 9, unitsRemaining: 9 } })
  })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })
beforeEach(async () => {
  Object.assign(asked, { markets: [], on: true, fail: '' }); broken.times = 0
  vi.stubEnv('NEXUS_ENABLE_AMAZON_INVENTORY_CRON', '1'); vi.stubEnv('NEXUS_ENABLE_YEAR_END_AMAZON_READ', ''); vi.stubEnv('AMAZON_MARKETPLACE_ID', '')
  delete process.env.AMAZON_MARKETPLACE_ID
  await forget(); await forget(other)
})

describe('the ZIP of a year', () => {
  it('🔴 holds eight lists, one Excel file and the words, all from what was kept', async () => {
    expect(await keep()).toBe(true)
    // Weeks later goods are sold and a cost is typed: the ZIP does not move.
    const before = await open()
    await inside(async () => { await db().product.updateMany({ where: { sku: 'YE-JACKET' }, data: { costPrice: '99.00', name: 'Another name' } }); await db().stockCostLayer.updateMany({ where: { unitCost: 38.5 }, data: { unitsRemaining: 0 } }) })
    const z = await open()
    await inside(async () => { await db().product.updateMany({ where: { sku: 'YE-JACKET' }, data: { costPrice: '40.00', name: '=Jacket, "Storm"' } }); await db().stockCostLayer.updateMany({ where: { unitCost: 38.5 }, data: { unitsRemaining: 6 } }) })
    expect(z.words).toBe(before.words)
    expect(await z.list(6)).toEqual(await before.list(6))

    expect(z.pack.name).toBe(`year-end_${LAST}_Test-Jackets-S-r-l.zip`)
    expect(z.names).toEqual([
      'READ-ME-FIRST.txt', ...['1-what-each-product-costs', '2-goods-at-amazon', '3-amazons-own-numbers', '4-value-of-the-year', '5-pieces-per-place', '6-cost-layers', '7-layers-against-shelves', '8-goods-on-the-way'].map((n) => `${n}_${LAST}_Test-Jackets-S-r-l.csv`),
      `all-lists_${LAST}_Test-Jackets-S-r-l.xlsx`,
    ])
    const costs = (await z.list(1))!
    expect(costs.map((r) => r.SKU)).toEqual(['YE-BOOT', 'YE-GLOVE', 'YE-HELMET', 'YE-JACKET', 'YE-STRAP'])
    // A name that starts like a formula cannot run in a spreadsheet.
    expect(costs[3]).toMatchObject({ Product: '\'=Jacket, "Storm"', Brand: 'Testbrand', 'Cost of one piece (EUR)': '40.00', 'Where the cost comes from': 'typed by a person', 'Pieces in our warehouses': '10', 'Value at this cost (EUR)': '400.00' })
    // 🔴 Not known is empty, never 0.
    expect(costs[1]).toMatchObject({ 'Cost of one piece (EUR)': '', 'Where the cost comes from': 'nobody knows it', 'Pieces in our warehouses': '3', 'Value at this cost (EUR)': '' })

    // Nothing typed and none left here: what the last delivery cost.
    expect(costs[2]).toMatchObject({ 'Cost of one piece (EUR)': '30.00', 'Where the cost comes from': 'what the last delivery cost', 'Pieces in our warehouses': '0' })
    expect(await z.list(2)).toEqual([expect.objectContaining({ SKU: 'YE-HELMET', 'Pieces Amazon can sell': '7', 'Cost of one piece (EUR)': '30.00', 'Value (EUR)': '210.00', 'Pieces on their way to Amazon': '3', 'Value on the way (EUR)': '90.00' })])
    const value = (await z.list(4))!
    const cents = 6 * 3850 + 4 * 4125 + 6 * 800
    expect(value.find((r) => r.What === 'Total')).toMatchObject({ Pieces: '18', 'Value at cost (EUR)': (cents / 100).toFixed(2) })
    // The two pieces of no cost are named, and stand with an empty value.
    expect(value.find((r) => r.What === 'Inside the total, without a cost')).toMatchObject({ Pieces: '2', 'Value at cost (EUR)': '' })
    expect(value.filter((r) => r.What === 'Not in the value').map((r) => [r.Where, r['Value at cost (EUR)']])).toEqual([['Transport, customs, insurance, broker', '9.00'], ['Goods at Amazon', '210.00']])

    const places = (await z.list(5))!
    expect(places.map((r) => [r.SKU, r.Place, r.Whose, r['Pieces at the end of the year'], r['The movements add up'], r['Value (EUR)']])).toEqual([
      ['YE-BOOT', 'MAIN', 'our warehouse', '2', 'yes', '16.00'], ['YE-GLOVE', 'MAIN', 'our warehouse', '3', 'no', ''], ['YE-HELMET', 'AMAZON-EU-FBA', 'at Amazon', '7', 'yes', '210.00'],
      ['YE-JACKET', 'MAIN', 'our warehouse', '10', 'yes', '400.00'], ['YE-STRAP', 'MAIN', 'our warehouse', '2', 'yes', ''],
    ])
    const layers = (await z.list(6))!.map((r) => [r.SKU, r['Received on'], r['Pieces left'], r['Price of one piece (EUR)'], r['Value (EUR)'], r['VAT %'], r['VAT in the price'], r['Is the cost sure']])
    expect(layers).toHaveLength(4)
    expect(layers).toEqual(expect.arrayContaining([
      ['YE-JACKET', `${LAST}-05-04`, '6', '38.5000', '231.00', '22', 'no', 'yes'], ['YE-JACKET', `${LAST}-05-04`, '4', '41.2500', '165.00', '22', 'no', 'yes'],
      ['YE-BOOT', `${LAST}-05-04`, '6', '8.0000', '48.00', '', 'not noted', 'yes'], ['YE-STRAP', `${LAST}-05-04`, '2', '', '', '', 'not noted', 'nobody knows what these pieces cost'],
    ]))
    const against = (await z.list(7))!
    expect(against[0]).toMatchObject({ SKU: 'YE-GLOVE', 'On our shelves': '3', 'In the cost layers': '0', Difference: '-3', 'Value of the difference (EUR)': '', Words: 'missing in the layers, and nobody knows a cost' })
    expect(against.slice(1).map((r) => [r.SKU, r.Difference])).toEqual([['YE-BOOT', '0'], ['YE-JACKET', '0'], ['YE-STRAP', '0']])
    expect((await z.list(8))!.map((r) => [r.Kind, r.Shipment, r.From, r.To, r['Left on'], r.SKU, r['Pieces on the way'], r['Value (EUR)']])).toEqual([
      ['Between our warehouses', 'T-Uno', 'MAIN', 'SECOND', `${LAST}-12-30`, 'YE-BOOT', '4', '32.00'], ['To Amazon', 'FBA-Uno', '', 'Amazon TST1', `${LAST}-12-28`, 'YE-HELMET', '3', '90.00'],
    ])
  })

  it('the words say what is empty, what is not sure and what is in no list', async () => {
    await keep()
    const { words } = await open()
    expect(words).toContain(`rimanenze finali al 31 dicembre ${LAST}). Test Jackets S.r.l.`)
    expect(words).toContain('The value is not sure. The cost layers miss 3 pieces (nobody knows what they cost). List 7 names each product.')
    expect(words).toContain('2 pieces in the value have no cost. Nobody knows it, so they count as 0 and the value is too low by what they cost.')
    expect(words).toContain('2 products have no cost')
    expect(words).toContain('For 1 line of list 5 the movements do not add up')
    expect(words).toContain('An empty field means: nobody knows it, or nobody kept it. It never means 0.')
    // Simple English on every line, and no hole in a sentence.
    expect(words).not.toMatch(/undefined|null|NaN|\[object/)
  })

  it('the Excel file holds the same lists, with numbers as numbers', async () => {
    await keep()
    const z = await open()
    const { default: ExcelJS } = await import('exceljs')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await z.zip.file(z.names.at(-1)!)!.async('nodebuffer') as never)
    expect(book.worksheets.map((s) => s.name)).toEqual(['Read me', '1 what each product costs', '2 goods at amazon', '3 amazons own numbers', '4 value of the year', '5 pieces per place', '6 cost layers', '7 layers against shelves', '8 goods on the way'])
    const sheet = book.getWorksheet('1 what each product costs')!
    const jacket = sheet.getRow(5).values as unknown[]
    expect([jacket[1], jacket[2], jacket[5], jacket[8]]).toEqual(['YE-JACKET', '=Jacket, "Storm"', 40, 400])
    expect((sheet.getRow(3).values as unknown[])[5]).toBeUndefined()
  })

  it('🔴 two businesses: each one keeps and gets its own goods', async () => {
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    await other(() => catchUpYearEnd(new Date(`${LAST + 1}-01-01T00:05:00Z`)))
    const [one, two] = [await open(), await open(LAST, other)]
    expect(two.pack.name).toBe(`year-end_${LAST}_Zweite-Tochter-GmbH.zip`)
    expect((await two.list(1))!.map((r) => [r.SKU, r['Pieces in our warehouses']])).toEqual([['ZWEI-1', '9']])
    expect((await two.list(5))!.map((r) => r.Place)).toEqual(['BERLIN'])
    for (const no of [1, 2, 3, 5, 6, 7, 8]) expect(JSON.stringify(await one.list(no))).not.toContain('ZWEI')
    await forget()
    await expect(open()).rejects.toThrow(`Nothing was kept for ${LAST}`)
    await expect(open(LAST, other)).resolves.toBeTruthy()
  })
})

describe('kept late, or not whole', () => {
  it('🔴 kept late: the pieces per place are counted back to midnight, and the words say how many movements came in between', async () => {
    // Sold at 00:30 in Rome on 1 January; one more sale at 23:30 on 31 December belongs to the old year.
    const jacket: any = await inside(() => db().product.findFirstOrThrow({ where: { sku: 'YE-JACKET' } })), main: any = await inside(() => db().stockLocation.findFirstOrThrow({ where: { code: 'MAIN' } }))
    const sale = (at: string): Promise<any> => inside(() => db().stockMovement.create({ data: { productId: jacket.id, locationId: main.id, change: -1, balanceAfter: 0, reason: 'ORDER_PLACED', createdAt: new Date(at) } }))
    const sales = [await sale(`${LAST}-12-31T22:30:00Z`), await sale(`${LAST}-12-31T23:30:00Z`)]
    await inside(() => db().stockLevel.updateMany({ where: { productId: jacket.id }, data: { quantity: 8, available: 8 } }))
    try {
      expect(await look(`${LAST + 1}-01-01T09:20:00Z`)).toBe(true)
      const z = await open()
      const line = (await z.list(5))!.find((r) => r.SKU === 'YE-JACKET')!
      expect([line['Pieces at the end of the year'], line['Booked after the end, before it was kept'], line['The movements add up']]).toEqual(['9', '-1', 'yes'])
      expect((await z.list(1))!.find((r) => r.SKU === 'YE-JACKET')!['Pieces in our warehouses']).toBe('9')
      expect(z.words).toMatch(/after the end of the year\. 1 movement of our own stock was booked in between\. The pieces in lists 1 and 5 are counted back/)
    } finally {
      await inside(async () => { await db().stockMovement.deleteMany({ where: { id: { in: sales.map((s) => s.id) } } }); await db().stockLevel.updateMany({ where: { productId: jacket.id }, data: { quantity: 10, available: 10 } }) })
    }
  })

  it('kept late and nothing moved: it is still the stock of 31 December, and the words say so', async () => {
    await look(`${LAST + 1}-01-01T09:20:00Z`)
    expect((await open()).words).toContain(`No movement of our own stock was booked in between: it is the stock of 31 December ${LAST}.`)
  })

  it('kept in time, and kept by a person before the end: two other sentences', async () => {
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    await setRow({ snapshotAt: new Date(ENDED), files: { ...(await row()).files, keptAt: ENDED, movedSince: 0 } })
    expect((await open()).words).toContain(`Kept when the year ended: 1 January ${LAST + 1}, 00:00.`)
    await setRow({ snapshotAt: new Date(`${LAST}-12-20T10:00:00Z`) })
    expect((await open()).words).toContain(`Saved on 20 December ${LAST}, 11:00, before the year was over. It is not the stock of 31 December ${LAST}.`)
  })

  it('🔴 the read fails twice at midnight: the third try keeps the year whole', async () => {
    broken.times = 2
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    expect((await row()).files.products).toHaveLength(5)
  })

  it('🔴 the read fails at midnight: the sum is kept, the next look adds the rest and leaves the sum alone', async () => {
    broken.times = 3
    await look(`${LAST + 1}-01-01T00:00:00Z`)
    const first = await row()
    expect([first.totalUnits, first.files, first.layerCheck]).toEqual([18, null, null])
    await setRow({ snapshotAt: new Date(ENDED), totalUnits: 77 })
    expect(await look(`${LAST + 1}-01-01T00:05:00Z`)).toBe(false)
    const second = await row()
    expect([second.totalUnits, second.files.products.length, second.layerCheck.missing.units]).toEqual([77, 5, 3])
    expect((await open()).words).toMatch(new RegExp(`The value \\(list 4\\) is of 1 January ${LAST + 1}, 00:00\\. The other lists were added on `))
  })

  it('🔴 a year from before the files: the ZIP gives what there is and names what there is not', async () => {
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    await inside(() => db().$executeRaw`UPDATE "YearEndSnapshot" SET "files" = NULL WHERE "year" = ${LAST}`)
    const z = await open()
    expect(z.names.filter((n) => /^\d/.test(n)).map((n) => n[0])).toEqual(['1', '2', '4', '7'])
    for (const [no, title] of [[3, 'Amazon’s own numbers'], [5, 'Pieces per place'], [6, 'The cost layers behind the value'], [8, 'Goods on the way']] as const) expect(z.words).toContain(`List ${no}, ${title}: Not kept with this year`)
    // The names of the goods, and what is on the way to Amazon, nobody kept: empty, not 0.
    expect((await z.list(1))!.find((r) => r.SKU === 'YE-JACKET')).toMatchObject({ Product: '', 'Cost of one piece (EUR)': '40.00' })
    expect((await z.list(2))![0]).toMatchObject({ 'Pieces Amazon can sell': '7', 'Pieces on their way to Amazon': '', 'Value on the way (EUR)': '' })
    // And older still: only the sum.
    await inside(() => db().$executeRaw`UPDATE "YearEndSnapshot" SET "layerCheck" = NULL, "amazonFba" = NULL WHERE "year" = ${LAST}`)
    const old = await open()
    expect(old.names.filter((n) => /^\d/.test(n)).map((n) => n[0])).toEqual(['4'])
    const amazon = (await old.list(4))!.find((r) => r.Where === 'Goods at Amazon')!
    expect([amazon.Pieces, amazon['Value at cost (EUR)'], amazon.Words]).toEqual(['', '', 'Not kept with this year'])
  })

  it('the year that runs gives a try, named so; a year that nobody kept, and one that did not begin, say it', async () => {
    const z = await open(LAST + 1)
    expect(z.pack.name).toMatch(/^year-end_TRY-of-\d{4}-\d\d-\d\d_Test-Jackets-S-r-l\.zip$/)
    expect(z.words).toMatch(/^A TRY, NOT THE END OF THE YEAR/)
    expect(z.words).toContain('List 3, Amazon’s own numbers: A try does not ask Amazon.')
    expect(await row(LAST + 1)).toBeUndefined()
    await expect(open(LAST - 5)).rejects.toMatchObject({ statusCode: 404 })
    await expect(open(LAST + 2)).rejects.toMatchObject({ statusCode: 400 })
    // Two minutes after midnight, before Nexus kept it.
    await expect(open(LAST, inside, new Date(Date.parse(ENDED) + 120_000))).rejects.toThrow('in these minutes')
  })
})

describe('never the stock of January over the stock of December', () => {
  it('🔴 "Save a snapshot now" on a year that was kept at its end is refused, also twice at once', async () => {
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    const kept = await row()
    await expect(inside(() => snapshotYearEndValuation(LAST, { by: 'person', once: true }))).rejects.toThrow(YearKeptError)
    expect(await row()).toEqual(kept)
    expect(await inside(() => db().auditLog.count({ where: { entityType: 'YearEndSnapshot', entityId: kept.id } }))).toBe(0)
  })

  it('a year a person saved in December is made again at midnight, and their words for the accountant stay', async () => {
    await inside(() => snapshotYearEndValuation(LAST, { by: 'person', notes: 'The goods of the fair come back in March.', once: true }))
    await setRow({ snapshotAt: new Date(`${LAST}-12-20T10:00:00Z`), totalUnits: 3 })
    expect(await look(`${LAST + 1}-01-01T00:05:00Z`)).toBe(true)
    expect(await row()).toMatchObject({ totalUnits: 18, savedBy: 'system', notes: 'The goods of the fair come back in March.' })
    expect((await open()).words).toContain('Note: The goods of the fair come back in March.')
  })
})

describe('Amazon’s own numbers of that night', () => {
  it('🔴 are asked at the next look, so that no business waits for its midnight, for each country we sell in; they stand in list 3 and on the page', async () => {
    await look(`${LAST + 1}-01-01T00:05:00Z`)
    expect(asked.markets).toEqual([])
    await look(`${LAST + 1}-01-01T00:10:00Z`)
    expect(asked.markets).toEqual(['APJ6JRA9NG5V4', 'A1PA6795UKMFR9'])
    const z = await open()
    expect((await z.list(3))!.map((r) => [r.Country, r['SKU at Amazon'], r['Can be sold'], r['Kept back by Amazon'], r['Damaged or not sellable'], r['On their way'], r['Arrived, being counted'], r['Amazon’s total']])).toEqual([
      ['IT', 'YE-HELMET', '7', '4', '1', '3', '2', '17'], ['DE', 'YE-HELMET', '7', '4', '1', '3', '2', '17'],
    ])
    const beside = await inside(async () => yearEndBeside((await readYearEndSnapshot(LAST))!))
    expect(beside.amazonFba!.otherConditions).toEqual([{ condition: 'RESERVED', units: 4 }, { condition: 'UNFULFILLABLE', units: 1 }, { condition: 'INBOUND', units: 5 }])
    expect(beside.files).toMatchObject({ movedSince: 0, amazonAsked: expect.any(String), withoutCost: 2 })
    // The next look does not ask again.
    await look(`${LAST + 1}-01-01T00:15:00Z`)
    expect(asked.markets).toHaveLength(2)
  })

  it('Amazon says "too often": nothing more is asked, and the year is kept all the same', async () => {
    asked.fail = 'APJ6JRA9NG5V4'
    await keep()
    expect(asked.markets).toEqual(['APJ6JRA9NG5V4'])
    expect(await inside(() => yearEndKept(LAST))).toMatchObject({ files: true, amazonOwn: false })
    expect((await open()).words).toContain('List 3, Amazon’s own numbers: Nexus did not get them from Amazon on that night.')
    // Five minutes later it answers.
    asked.fail = ''
    await look(`${LAST + 1}-01-01T00:15:00Z`)
    expect(await inside(() => yearEndKept(LAST))).toMatchObject({ amazonOwn: true })
  })

  it('is not asked where the read of the FBA stock is off, where a line stops it, or without an account', async () => {
    vi.stubEnv('NEXUS_ENABLE_AMAZON_INVENTORY_CRON', '0')
    await keep()
    vi.stubEnv('NEXUS_ENABLE_AMAZON_INVENTORY_CRON', '1'); vi.stubEnv('NEXUS_ENABLE_YEAR_END_AMAZON_READ', '0')
    await look(`${LAST + 1}-01-01T00:10:00Z`)
    vi.stubEnv('NEXUS_ENABLE_YEAR_END_AMAZON_READ', ''); asked.on = false
    await look(`${LAST + 1}-01-01T00:15:00Z`)
    expect(asked.markets).toEqual([])
    expect((await row()).files.amazonOwn).toBeUndefined()
  })
})
