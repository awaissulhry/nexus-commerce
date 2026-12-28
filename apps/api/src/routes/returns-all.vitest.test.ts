/**
 * Returns › All returns and its file: the list shows 90 days and says what it leaves out; a search, a product, days of one's own and
 * the ticked rows look everywhere. Real SQL (PGlite, production schema) and the real routes; no channel is reached.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { AllReturns } from '@nexus/shared/returns'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
const { exportReturns } = await import('../services/returns/desk/read.js')

vi.setConfig({ testTimeout: 30_000 })
let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
const ids = { new: '', open: '', old: '', older: '' }
const D = '/returns/desk'
const ago = (days: number) => new Date(Date.now() - days * 86_400_000)
const day = (at: Date) => at.toISOString().slice(0, 10)
const all = async (query = '') => { const r = await http.get(`${D}/all${query}`); expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200); const body = r.body as AllReturns; return { ...body, ids: body.rows.map((row) => row.id).sort() } }
const lines = (text: string) => text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  const paid = (days: number, over: object = {}) => ({ status: 'REFUNDED', refundStatus: 'REFUNDED', refundCents: 5000, requestedAt: ago(days), createdAt: ago(days), receivedAt: ago(days - 2), inspectedAt: ago(days - 3), refundedAt: ago(days - 4), restockedAt: ago(days - 5), closedAt: ago(days - 5), ...over })
  const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(() => shop.order()))
  ids.new = await shop.ret(a, paid(10))
  ids.open = await shop.ret(b, { status: 'REQUESTED', requestedAt: ago(200), createdAt: ago(200), receivedAt: null })
  ids.old = await shop.ret(c, paid(120, { rmaNumber: 'RMA-OLD-1', returnTrackingNumber: 'WAY-77', returnLabelCarrier: 'BRT', notes: 'The zip was open' }))
  ids.older = await shop.ret(d, paid(400, { rmaNumber: 'RMA-OLD-2' }))
  await inside(() => shop.db.returnNote.create({ data: { returnId: ids.old, body: '=Asked the factory' } }))
  http = await returnsApp({ desk: true })
  app = http.app
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('which days the list holds', () => {
  it('🔴 90 days and what is open, and it says how many are older; one press shows all of them', async () => {
    const usual = await all()
    expect([usual.ids, usual.days, usual.older, usual.cut]).toEqual([[ids.new, ids.open].sort(), 90, 2, false])
    const every = await all('?days=all')
    expect([every.ids, every.days, every.older]).toEqual([Object.values(ids).sort(), null, 0])
    // A filter counts what it leaves out itself.
    expect((await all('?channel=SHOPIFY')).older).toBe(0)
  })
  it('🔴 a search finds a return of any age: by its number, its tracking and its product', async () => {
    for (const search of ['RMA-OLD-1', 'WAY-77']) expect((await all(`?search=${search}`)).ids, search).toEqual([ids.old])
    expect((await all('?search=RMA-OLD')).ids).toEqual([ids.old, ids.older].sort())
    expect((await all('?search=test%20jacket')).ids).toEqual(Object.values(ids).sort())
  })
  it('🔴 days of one\'s own: whole days of the business, both counted', async () => {
    expect((await all(`?dateFrom=${day(ago(121))}&dateTo=${day(ago(119))}`)).ids).toEqual([ids.old])
    expect((await all(`?dateTo=${day(ago(300))}`)).ids).toEqual([ids.older])
    expect((await all('?dateFrom=nonsense')).days, 'nonsense is no filter').toBe(90)
  })
})

describe('the file', () => {
  it('🔴 has the rows of the screen of any age, the ticked ones too', async () => {
    const rows = async (query: string) => lines((await http.get(`${D}/all/export.csv${query}`)).text).slice(1).length
    expect([await rows(''), await rows('?days=all'), await rows(`?ids=${ids.older}`), await rows('?search=RMA-OLD-1')]).toEqual([2, 4, 1, 1])
  })
  it('🔴 the old columns stand at the end; without the right to export buyers the buyer stays out, and the file says why', async () => {
    const file = async (can: (right: string) => boolean) => lines((await inside(() => exportReturns({ can, seesMoney: true, userId: 'u' } as never, { ids: ids.old }))).body)
    const [head, row] = await file(() => true)
    expect(head.split(',').slice(-10)).toEqual(['Closed because', 'Costs us (EUR)', 'E-mail', 'Carrier', 'Notes', 'Refund status', 'Received', 'Checked', 'Paid back on', 'In stock on'])
    expect(row.split(',').slice(-8, -4)).toEqual(['buyer@example.test', 'BRT', 'The zip was open | =Asked the factory', 'REFUNDED'])
    for (const cell of row.split(',').slice(-4)) expect(cell).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const [less, hidden] = await file((right) => right !== 'customers.export')
    expect(less).toContain('Buyer (left out: it needs the right to export buyers)')
    expect(less.split(',').at(-8)).toBe('E-mail (left out: it needs the right to export buyers)')
    expect(hidden).not.toMatch(/buyer@example|Test Buyer/)
  })
})
