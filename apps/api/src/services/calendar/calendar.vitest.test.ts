/**
 * The Calendar shows the dates of the areas that own them, never an empty day that is only not read, and moves a date through its
 * owner after one question. Real SQL (PGlite, production schema and policies). Invented rows only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, broken: false }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../buying/order-list.js', async (importOriginal) => { const real = await importOriginal<any>(); return { ...real, allOrders: async (...args: any[]) => { if (state.broken) throw new Error('down'); return real.allOrders(...args) } } })

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../pim/sale-window.js'
import { planPrices } from '../pricing/sales/planned-prices.js'
import { forgetPrices } from '../pricing/prices/prices-read.js'
import { makeSale } from '../pricing/sales/sale-write.js'
import { addOwn, changeOwn, move, putBackOwn, removeOwn } from './calendar-write.js'
import { calendar, everyDay, needsOf } from './calendar.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date()
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(NOW.getTime() + n * 86_400_000))
const date = (n: number) => new Date(`${day(n)}T00:00:00Z`)
const owner = { can: () => true, seesMoney: true, userId: 'u' }
const only = (...rights: string[]) => ({ can: (right: string) => rights.includes(right), seesMoney: false, userId: 'u' })
const read = async (viewer = owner as Parameters<typeof calendar>[0]) => { forgetPrices(); return calendar(viewer, { from: day(-20), until: day(40) }) }
const find = async (text: string) => (await read()).entries.find((e) => e.text.includes(text))
let sale = ''

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', vatRate: 22, region: 'EU', language: 'it', languages: ['it'] } })
    const account = await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'a', isActive: true, isPrimary: true } })
    for (const id of ['jacket', 'gloves']) {
      await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 30, status: 'ACTIVE' } as never })
      await prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: account.id, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${id}`, price: 100, followMasterPrice: true } as never })
    }
    sale = (await makeSale({ name: 'Gloves week', how: 'PERCENT', value: 10, firstDay: day(5), lastDay: day(9), productIds: ['gloves'], where: ['AMAZON:IT'] }, { by: 'u' })).saleId!
    await planPrices({ day: day(7), lines: [{ productId: 'jacket', priceCents: 11000 }] }, 'u')
    const supplier = await prisma.supplier.create({ data: { name: 'Prova Tessuti', country: 'CN' } })
    const po = (poNumber: string, due: number, status: string) => prisma.purchaseOrder.create({ data: { poNumber, supplierId: supplier.id, status, submittedAt: date(-30), expectedDeliveryDate: date(due), items: { create: [{ sku: 'GLOVES', productId: 'gloves', quantityOrdered: 40, unitCostCents: 100 }] } } as never })
    await po('PO-LATE', -6, 'SUBMITTED'); await po('PO-NEXT', 12, 'SUBMITTED')
    await prisma.supplierFollowUp.create({ data: { supplierId: supplier.id, title: 'Ask for the price list', dueDate: date(3) } })
    await prisma.retailEvent.create({ data: { id: 'fair', name: 'The fair', startDate: date(6), endDate: date(8), expectedLift: 1.5, source: 'CUSTOM' } })
    await prisma.calendarEntry.create({ data: { kind: 'DEAL', title: 'An old deal', startsAt: date(2) } })
  })
}, 240_000)
afterAll(async () => { await state.db?.close() }, 60_000)

describe('what stands on the days', () => {
  it('🔴 every real date comes from its owner: sale, price, delivery, event, reminder, public day; an old "deal" is a note', () => scoped(async () => {
    const { entries, today, failed } = await read()
    expect([today, failed]).toEqual([day(0), []])
    const one = (text: string) => entries.find((e) => e.text.includes(text))
    expect(one('Gloves week')).toMatchObject({ kind: 'sale', from: day(5), until: day(9), text: 'Gloves week −10 %, Amazon IT', lock: null, owner: { href: `/pricing/sales?sale=${sale}` } })
    expect(one('jacket')).toMatchObject({ kind: 'price', from: day(7), title: 'jacket: €100.00 → €110.00', lock: null })
    expect(one('Late: PO-LATE')).toMatchObject({ kind: 'arrive', tone: 'late', from: day(-6), detail: expect.stringContaining('6 days late'), lock: expect.stringContaining('supplier') })
    expect(one('PO-NEXT')).toMatchObject({ from: day(12), tone: null })
    // The buttons open the thing itself: the window of the order and of the supplier.
    const [next, supplier] = [(await prisma.purchaseOrder.findFirstOrThrow({ where: { poNumber: 'PO-NEXT' } })).id, (await prisma.supplier.findFirstOrThrow()).id]
    expect(one('PO-NEXT')!.owner!.href).toBe(`/fulfillment/replenishment/purchase-orders?view=all&po=${next}`)
    expect(one('Ask for the price list')!.owner!.href).toBe(`/fulfillment/replenishment/suppliers?view=all&id=${supplier}`)
    expect(one('The fair')).toMatchObject({ kind: 'event', from: day(6), until: day(8), lock: null })
    expect(one('Ask for the price list')).toMatchObject({ kind: 'reminder', facts: [['Supplier', 'Prova Tessuti']] })
    expect(one('An old deal')).toMatchObject({ kind: 'note', facts: [['Was', 'Deal']] })
    expect(entries.some((e) => e.kind === 'tax')).toBe(true)
  }))
  it('🔴 a part that breaks is named; the other dates are there', () => scoped(async () => {
    state.broken = true
    try {
      const view = await read()
      expect(view.failed).toEqual([{ words: 'Goods that arrive', kinds: ['arrive'] }])
      expect(view.entries.some((e) => e.kind === 'sale')).toBe(true)
    } finally { state.broken = false }
  }))
  it('🔴 "You have no sale" is said only when the sales were read', () => {
    const season = { id: 'public:sales-IT-winter-2027', kind: 'event', from: '2027-01-05', until: null, text: 'Sales start: Italy', title: 'Winter sales start in Italy', detail: '', facts: [], owner: null, lock: 'x', tone: null, source: null } as never
    const ask = { today: '2026-12-25', viewer: owner as never }
    expect(needsOf([season], ask).map((n) => n.id)).toEqual(['season-IT'])
    expect(needsOf([season], ask, ['sale', 'price'])).toEqual([])
  })
  it('🔴 no right for prices = no sale and no price date; the kind is not offered', () => scoped(async () => {
    const view = await read(only('pages.marketing', 'po.view'))
    expect(view.entries.filter((e) => e.kind === 'sale' || e.kind === 'price' || e.kind === 'tax')).toEqual([])
    expect(view.kinds).toEqual(['arrive', 'carrier', 'event', 'reminder', 'note'])
  }))
  it('"Needs you": red first, each with its button', () => scoped(async () => {
    const { needs } = await read()
    expect(needs[0]).toMatchObject({ id: 'late', when: 'PO-LATE is late', what: '40 pieces, the worst 6 days', tone: 'danger' })
    expect((await everyDay(owner, day(0))).failed).toEqual([])
  }))
})

describe('moving a date', () => {
  it('🔴 a sale: one question that says what happens, then the owner moves it, and Undo puts it back', () => scoped(async () => {
    const id = `sale:${sale}`
    const asked = await move(owner, { id, from: day(12) }, 'u')
    expect(asked).toMatchObject({ moved: false, question: { title: 'Move “Gloves week”?', words: [expect.stringContaining('From '), 'The prices stay as they are.', '1 market gets the new days: Amazon IT.', expect.stringContaining('Stock is enough: ')] } })
    expect((await find('Gloves week'))!.from).toBe(day(5))
    const done = await move(owner, { id, from: day(12), yes: true }, 'u')
    expect(done).toMatchObject({ moved: true, undo: { id, from: day(5), until: day(9) } })
    expect(await find('Gloves week')).toMatchObject({ from: day(12), until: day(16) })
    await move(owner, { ...done.undo!, yes: true }, 'u')
    expect(await find('Gloves week')).toMatchObject({ from: day(5), until: day(9) })
    await expect(move(owner, { id, from: day(-3), yes: true }, 'u')).rejects.toThrow('cannot begin before today')
    await expect(move(only('pages.marketing'), { id, from: day(12) }, 'u')).rejects.toThrow('do not have the right')
  }))
  it('a price change and an own event move the same way; a delivery and a public day do not', () => scoped(async () => {
    const price = (await find('jacket'))!
    const moved = await move(owner, { id: price.id, from: day(10), yes: true }, 'u')
    expect([(await find('jacket'))!.from, moved.undo]).toEqual([day(10), { id: price.id, from: day(7), until: null }])
    const event = (await find('The fair'))!
    await move(owner, { id: event.id, from: day(9), yes: true }, 'u')
    expect(await find('The fair')).toMatchObject({ from: day(9), until: day(11) })
    await expect(move(owner, { id: (await find('PO-NEXT'))!.id, from: day(9), yes: true }, 'u')).rejects.toThrow('cannot be moved here')
  }))
  it('🔴 notes: write, change, move, take away and put back; nothing without words', () => scoped(async () => {
    await expect(addOwn({ kind: 'NOTE', title: ' ', from: day(1) }, 'u')).rejects.toThrow('Write what it is')
    const { id } = await addOwn({ kind: 'NOTE', title: 'One packer on holiday', from: day(20), until: day(22), words: 'Forty parcels a day' }, 'u')
    expect(await find('One packer')).toMatchObject({ kind: 'note', from: day(20), until: day(22), detail: 'Forty parcels a day' })
    expect(await move(owner, { id, from: day(24) }, 'u')).toMatchObject({ moved: true, undo: { from: day(20), until: day(22) } })
    await changeOwn(id, { title: 'Two packers', done: true })
    expect(await find('Two packers')).toMatchObject({ from: day(24), until: day(26), own: { done: true } })
    await removeOwn(id)
    expect(await find('Two packers')).toBeUndefined()
    await putBackOwn(id)
    expect(await find('Two packers')).toMatchObject({ own: { done: true } })
    await expect(removeOwn('own:nobody')).rejects.toThrow('not there any more')
  }))
})
