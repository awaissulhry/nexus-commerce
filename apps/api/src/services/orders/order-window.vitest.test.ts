/**
 * The order window: one read with the reason, the steps, the buttons with why they are grey, the buyer, the parcels, the sizes,
 * the papers and the history. Real SQL (PGlite, production schema and policies). Invented people and orders only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, aroundEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import type { OrderWindowData } from '@nexus/shared/orders'
import { setManualReviewState } from '../customers/customer-update.service.js'
import { saveOrderTaxData } from '../customers/tax-data.js'
import { releaseOrders, snoozeOrders } from '../fulfillment/ship-queue-actions.service.js'
import { orderHistory } from './order-history.js'
import { orderWindow } from './order-window.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
aroundEach((run) => withWorkspace(business, run))
const db = () => database.client as any
const HOUR = 3_600_000
const at = (h: number) => new Date(Date.now() + h * HOUR)
const owner = { can: () => true, seesMoney: true, userId: 'user-1' }
const open = async (id: string, viewer = owner as { can: (right: string) => boolean; seesMoney: boolean; userId: string }): Promise<OrderWindowData> => (await inside(() => orderWindow(id, viewer)))!

async function order(id: string, over: Record<string, unknown> = {}) {
  await db().order.create({
    data: {
      id, channel: 'SHOPIFY', channelOrderId: id, marketplace: 'IT', status: 'PROCESSING', totalPrice: '122', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: 'marco@example.test', purchaseDate: at(-30), shipByDate: at(50),
      shippingAddress: { name: 'Marco Prova', address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT', phone: '+39000' }, items: { create: [{ sku: 'boots-42', productId: 'boots-42', quantity: 1, price: '122' }] }, ...over,
    },
  })
  return id
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: 'user-1', displayName: 'Prova Titolare', email: 'titolare@example.test' } })
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true } })
    for (const [id, type] of [['here', 'WAREHOUSE'], ['fba', 'AMAZON_FBA']]) await db().stockLocation.create({ data: { id, code: id.toUpperCase(), name: id, type, isActive: true } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const [size, here, amazon] of [['42', 9, 0], ['43', 2, 6]] as const) {
      await db().product.create({ data: { id: `boots-${size}`, sku: `boots-${size}`, name: `Stivale ${size}`, basePrice: '1', costPrice: '40', parentId: 'boots', variantAttributes: { Taglia: size } } })
      await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId: 'here', quantity: here, available: here } })
      await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId: 'fba', quantity: amazon, available: amazon } })
    }
    await db().product.create({ data: { id: 'jacket', sku: 'jacket', name: 'Giacca Prova', basePrice: '1', isParent: true } })
    for (const [colour, here] of [['Nero', 3], ['Giallo', 7]] as const) {
      const id = `jacket-${colour}-M`
      await db().product.create({ data: { id, sku: id, name: `Giacca ${colour} M`, basePrice: '1', parentId: 'jacket', variantAttributes: { Taglia: 'M', Colore: colour } } })
      await db().stockLevel.create({ data: { productId: id, locationId: 'here', quantity: here, available: here } })
    }
    await order('w-colours', { items: { create: ['Nero', 'Giallo'].map((colour) => ({ sku: `jacket-${colour}-M`, productId: `jacket-${colour}-M`, quantity: 1, price: '61' })) } })
    await db().customer.create({ data: { id: 'c1', email: 'marco@example.test', name: 'Marco Prova' } })
    await order('w-open', { customerId: 'c1' })
    await db().orderNote.create({ data: { orderId: 'w-open', body: 'Pack it as a gift', pinned: true, authorUserId: 'user-1' } })
    await db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: 'order:w-open', orderId: 'w-open', state: 'TO_ANSWER', topic: 'SIZE', answerSince: at(-2), answerBy: at(20), clockKind: 'GOAL', lastInAt: at(-2), sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' }, messages: { create: [{ orderId: 'w-open', direction: 'IN', channel: 'SHOPIFY', route: 'EMAIL', language: 'it', body: 'Vorrei la 43, segreto', status: 'RECEIVED', via: 'mail', channelAt: at(-2) }] } } })
    await order('w-gone', { customerId: 'c1', status: 'DELIVERED', shippedAt: at(-20), deliveredAt: at(-3) })
    await db().shipment.create({ data: { orderId: 'w-gone', warehouseId: 'wh', carrierCode: 'SENDCLOUD', trackingCarrier: 'BRT', status: 'DELIVERED', trackingNumber: 'TRACK-1', labelPrintedAt: at(-22), labelUrl: 'https://example.test/1.pdf', shippedAt: at(-20), deliveredAt: at(-3), costCents: 610 } })
    await db().return.create({ data: { id: 'ret', orderId: 'w-gone', channel: 'SHOPIFY', status: 'REFUNDED', rmaNumber: 'RMA-9', refundStatus: 'REFUNDED', currencyCode: 'EUR', refunds: { create: [{ amountCents: 12200, currencyCode: 'EUR', channelStatus: 'POSTED', channelPostedAt: at(-1), channel: 'SHOPIFY' }] } } })
    await order('w-amazon', { channel: 'AMAZON', fulfillmentMethod: 'FBA', customerEmail: 'abc@marketplace.amazon.it', customerId: 'c1' })
    await order('w-company', { fiscalKind: 'B2B' })
    await order('w-off', { status: 'CANCELLED', cancelledAt: at(-1) })
    await order('w-off-paid', { status: 'CANCELLED', cancelledAt: at(-1), customerName: 'Altra Prova', customerEmail: 'altra@example.test' })
    await db().shipment.create({ data: { orderId: 'w-off-paid', warehouseId: 'wh', carrierCode: 'SENDCLOUD', status: 'CANCELLED', cancelledAt: at(-1), labelUrl: 'https://example.test/2.pdf', labelPrintedAt: at(-2), costCents: 590, currencyCode: 'EUR', heldReason: 'Cancelled, the label is still paid: the carrier did not take it back.' } })
    await order('w-trash', { deletedAt: at(-1) })
    await order('w-parts', { totalPrice: '117', shopifyMetadata: { shipping_lines: [{ price: '15.00' }], line_items: [] } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the order window', () => {
  it('🔴 one read holds it all: the reason with its button, the lines, all sizes, the buyer, the note, the chat', async () => {
    const w = await open('w-open')
    expect(w.needs.map((n) => n.kind)).toEqual(['WANTS_SIZE'])
    expect(w.needs[0].verbs).toMatchObject([{ id: 'change_size', about: '43', held: expect.stringContaining('switched off on this server') }, { id: 'reply' }, { id: 'keep_size', about: '42' }])
    expect(w.lines).toMatchObject([{ name: 'Stivale Prova', size: '42', quantity: 1 }])
    expect(w.sizes).toMatchObject([{ cells: [{ size: '42', here: 9, ordered: true }, { size: '43', here: 2, amazon: 6, wanted: true }] }])
    expect(w.buyer).toMatchObject({ id: 'c1', name: 'Marco Prova', email: 'marco@example.test', country: 'IT', language: 'Italian', otherOrders: 1, otherReturns: 1, decision: null, address: ['Via Prova 1', '10100 Torino'] })
    expect(w.notes).toMatchObject([{ text: 'Pack it as a gift', pinned: true, by: 'Prova Titolare' }])
    expect(w.chats).toMatchObject([{ words: 'To answer' }])
    expect(w.steps.map((s) => [s.id, s.state])).toEqual([['placed', 'done'], ['label', 'current'], ['shipped', 'todo'], ['delivered', 'todo']])
    expect(w.row.money).toMatchObject({ paid: 12200, vat: 2200 })
    expect(w.notRead).toEqual([])
  })
  it('🔴 a person who may not read the chats is told that the buyer wants another size, and never that nothing stops the order', async () => {
    const packer = { can: (right: string) => !right.startsWith('messages.'), seesMoney: false, userId: 'user-1' }
    const w = await open('w-open', packer)
    expect(w.needs).toMatchObject([{ kind: 'WANTS_SIZE', tone: 'warning', title: 'The buyer wants size 43, not 42', short: expect.stringContaining('Do not ship it yet'), verbs: [] }])
    expect(w.chats, 'the words of the buyer stay closed').toBeNull()
    expect((await open('w-colours', packer)).needs, 'an order that can go says nothing').toEqual([])
    expect((await open('w-gone', packer)).needs, 'and an order that left').toEqual([])
    // Somebody put the chat aside for some hours: the parcel would leave meanwhile, so the window says it to everybody.
    await inside(() => db().buyerThread.updateMany({ where: { orderId: 'w-open' }, data: { snoozedUntil: at(5) } }))
    expect((await open('w-open')).needs).toMatchObject([{ title: 'The buyer wants size 43, not 42', short: expect.stringContaining('put aside') }])
    await inside(() => db().buyerThread.updateMany({ where: { orderId: 'w-open' }, data: { snoozedUntil: null } }))
  })
  it('🔴 two colours of one jacket: a table for each, with its own colour and its own pieces', async () => {
    const { sizes } = await open('w-colours')
    expect(sizes.map((table) => [table.name, table.colour, table.cells.map((cell) => [cell.size, cell.here])])).toEqual([['Giacca Prova', 'Nero', [['M', 3]]], ['Giacca Prova', 'Giallo', [['M', 7]]]])
  })
  it('🔴 a grey button says why: before it left, after it left, and when Amazon ships it', async () => {
    const [before, after, amazon] = [await open('w-open'), await open('w-gone'), await open('w-amazon')]
    expect(before.actions).toMatchObject({ hold: { held: null }, cancel: { held: null }, change_size: { held: expect.stringContaining('switched off') }, refund: { held: 'When the parcel has left.' }, ship_anyway: { held: 'Nobody blocked this buyer.' } })
    expect(after.actions).toMatchObject({ hold: { held: 'The parcel has left.' }, cancel: { held: 'The parcel has left.' }, refund: { held: null }, return: { held: null } })
    expect(amazon.actions).toMatchObject({ cancel: { held: 'Amazon ships this order. Only the buyer can cancel it.' }, change_size: { held: expect.stringContaining('Amazon ships') } })
    const back = 'Amazon ships this order, takes it back and pays its buyer itself.'
    expect(amazon.actions, 'a return made here could never be checked or paid').toMatchObject({ refund: { held: back }, return: { held: back } })
    expect(amazon.row.shipBy, "Amazon's clock is not ours").toBeNull()
    expect(amazon.buyer, 'Amazon hides who the buyer is: no other order can be called theirs').toMatchObject({ id: null, email: null, otherOrders: null, otherReturns: null })
  })
  it('🔴 an order in the trash says so, and nothing can be done with it before it is put back', async () => {
    const view = await open('w-trash')
    expect([view.inTrash, view.needs, (await open('w-open')).inTrash]).toEqual([true, [], false])
    expect([...new Set(Object.values(view.actions).map((one) => one.held))]).toEqual(['This order is in the trash. Put it back first.'])
  })
  it('what stands between the lines and the total: the discount and the shipping', async () => {
    expect((await open('w-parts')).between).toEqual({ discount: 2_000, shipping: 1_500, other: 0 })
    expect((await open('w-open')).between).toEqual({ discount: 0, shipping: 0, other: 0 })
  })
  it('🔴 a blocked buyer: who and when, "Ship anyway" and nothing else ships; after it the window is free', async () => {
    await inside(() => setManualReviewState('c1', 'REJECTED', 'user-1'))
    const w = await open('w-open')
    expect(w.needs[0]).toMatchObject({ kind: 'BLOCKED_BUYER', title: expect.stringContaining('blocked by Prova Titolare') })
    expect(w.buyer.decision).toMatchObject({ id: 'BLOCKED', words: expect.stringContaining('blocked by Prova Titolare') })
    expect([w.actions.ship_anyway.held, w.actions.release.held]).toEqual([null, expect.stringContaining('Ship anyway')])
    await inside(() => releaseOrders({ orderIds: ['w-open'], shipAnyway: true }, 'user-1'))
    const free = await open('w-open')
    expect([free.needs[0].kind, free.buyer.decision?.id]).toEqual(['WANTS_SIZE', 'BLOCKED'])
    await inside(() => setManualReviewState('c1', null, 'user-1'))
  })
  it('the parcel, the return and what was paid back; a label cost and the profit only for a person who may see money', async () => {
    const w = await open('w-gone')
    expect(w.parcels).toMatchObject([{ words: 'Delivered', carrier: 'BRT', tracking: 'TRACK-1', warehouse: 'IT-PROVA', costCents: 610 }])
    expect(w.returns).toMatchObject([{ number: 'RMA-9', words: 'Paid back', paidBackCents: 12200 }])
    expect(w.steps.every((s) => s.state === 'done')).toBe(true)
    const helper = await open('w-gone', { can: (right) => !['messages.view', 'orders.refund', 'financials.view'].includes(right), seesMoney: false, userId: 'u2' })
    expect([helper.row.money, helper.parcels[0].costCents, helper.chats]).toEqual([undefined, undefined, null])
    expect(helper.actions.refund.held).toContain('right')
  })
  it('a company without its tax code: what is missing, and why no invoice can be made', async () => {
    const w = await open('w-company')
    expect(w.buyer).toMatchObject({ company: true, tax: { missing: ['partitaIva', 'invoiceAddress'] } })
    expect(w.papers.invoiceHeld).toContain('no tax code')
    expect((await open('w-off')).steps.map((s) => s.id)).toEqual(['placed', 'cancelled'])
    // 🔴 Its label stays paid: the money card says the sum. A person who may not see money gets no word of it.
    expect((await open('w-off')).paidLabel).toBeNull()
    expect((await open('w-off-paid')).paidLabel).toEqual({ labels: 1, cents: 590, open: 0 })
    expect(await open('w-off-paid', { ...owner, seesMoney: false })).not.toHaveProperty('paidLabel')
    expect(await open('w-open')).not.toHaveProperty('paidLabel')
  })
  it('🔴 an eBay order: at home the VAT is known; to another country the window says why no invoice can be made, and lets a person set the VAT', async () => {
    const [home, abroad] = [await order('w-ebay', { channel: 'EBAY', marketplace: 'EBAY-GLOBAL' }), await order('w-ebay-de', { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', shippingAddress: { fullName: 'Marco Prova', countryCode: 'DE' } })]
    await inside(() => db().brandSettings.create({ data: { companyName: 'Prova', addressLines: ['Via Prova 1', '10100 Torino'], piva: 'IT11111111111' } }))
    expect((await open(home)).papers).toMatchObject({ invoiceHeld: null, lineVat: { usual: 22 } })
    expect((await open(abroad)).papers).toMatchObject({ invoiceHeld: expect.stringContaining('goes to Germany'), lineVat: { usual: null } })
    await inside(() => db().orderItem.updateMany({ where: { orderId: abroad }, data: { itVatRatePct: 22 } }))
    expect((await open(abroad)).papers.invoiceHeld).toBeNull()
    expect((await open('w-open')).papers.lineVat).toEqual({ usual: 22 })
  })
  it('🔴 a marked company in another country, on a foreign Amazon market: the window asks for the VAT and takes the answer; with an invoice from before it says the 22 % of the paper', async () => {
    const id = await order('w-amazon-de', { channel: 'AMAZON', marketplace: 'DE', fiscalKind: 'B2B', partitaIva: 'DE123456789', shippingAddress: { fullName: 'Prova GmbH', addressLine1: 'Prüfweg 4', postalCode: '10115', city: 'Berlin', countryCode: 'DE' } })
    expect((await open(id)).papers).toMatchObject({ invoiceHeld: expect.stringContaining('goes to Germany'), lineVat: { usual: null } })
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 950, invoiceNumber: '00950/2026', issuedAt: new Date('2026-12-20T10:00:00Z') } }))
    expect((await open(id)).papers).toMatchObject({ invoice: { number: '00950/2026' }, invoiceHeld: null, lineVat: { usual: 22 } })
  })
  it('🔴 nobody knows the name: the window says why and what is known, a person types it, and the invoice is free', async () => {
    const id = await order('w-nameless', { channel: 'AMAZON', customerName: 'Amazon customer', customerEmail: '', shippingAddress: { City: 'Torino', PostalCode: '10100', CountryCode: 'IT' } })
    const { papers, actions } = await open(id)
    expect(papers.invoiceHeld).toContain('Press “Add buyer”')
    expect(actions.invoice.held).toBe(papers.invoiceHeld)
    expect(papers.buyer).toEqual({ start: { name: '', street: '', postalCode: '10100', city: 'Torino', country: 'IT' }, typed: false, missing: true, hint: 'Amazon does not give Nexus the name of the buyer. Ask the buyer.' })
    expect((await open(id, { ...owner, can: (right) => right !== 'customers.view' })).papers.buyer, 'only who may see the buyers').toBeNull()
    const typed = { name: 'Prova Due', street: 'Via Scritta 2', postalCode: '40000', city: 'Bologna', country: 'IT' }
    await inside(() => saveOrderTaxData(id, { buyer: typed }, 'user-1'))
    expect((await open(id)).papers).toMatchObject({ invoiceHeld: null, buyer: { start: typed, typed: true, missing: false, hint: null } })
    const history = JSON.stringify(await inside(() => orderHistory(id, { chats: true })))
    expect(history).toContain('The buyer on the invoice was typed')
    expect(history).not.toMatch(/Prova Due|Via Scritta/)
  })
  it('🔴 "Change size": per line what is sent, the ways of this channel, and the Undo; the need goes when the size is right', async () => {
    process.env.NEXUS_ENABLE_CHANGE_SIZE = 'true'
    const { changeSize, undoChange } = await import('./change-size/change-size.service.js')
    const before = await open('w-open')
    const lineId = before.lines[0].id
    expect(before.actions.change_size.held).toBeNull()
    expect(before.needs[0].verbs[0]).toEqual({ id: 'change_size', label: 'Change size', about: '43' })
    expect(before.sizeChange).toMatchObject({ held: null, picked: false, open: null, ways: [{ id: 'SHOP' }, { id: 'HERE' }], lines: [{ lineId, size: '42', ordered: null, held: null, undo: null }] })
    const helper = await open('w-open', { can: (right) => right !== 'orders.edit', seesMoney: false, userId: 'u2' })
    expect([helper.actions.change_size.held, helper.needs[0].verbs[0].held]).toEqual([expect.stringContaining('right for this'), expect.stringContaining('right for this')])
    const done = await inside(() => changeSize({ orderId: 'w-open', lineId, toProductId: 'boots-43', way: 'HERE' }, 'user-1')) as { changeId: string }
    const after = await open('w-open')
    expect(after.lines).toMatchObject([{ size: '43', sku: 'boots-43', orderedSku: 'boots-42' }])
    expect(after.sizeChange.lines).toMatchObject([{ size: '43', ordered: { sku: 'boots-42', size: '42' }, undo: { id: done.changeId, words: 'Send 42 again' } }])
    expect(after.needs.map((n) => n.kind), 'they still wait for an answer, not for another size').toEqual(['BUYER_WROTE'])
    await inside(() => undoChange({ orderId: 'w-open', changeId: done.changeId }, 'user-1'))
    delete process.env.NEXUS_ENABLE_CHANGE_SIZE
  })
  it('an order that is not here is no order', async () => { expect(await inside(() => orderWindow('nobody', owner))).toBeNull() })
})

describe('the history', () => {
  it('🔴 newest first, who did it, and never the words of a chat', async () => {
    await inside(() => snoozeOrders({ orderIds: ['w-open'], hold: true, reason: 'Boss looks at it' }, 'user-1'))
    await inside(() => db().channelCancel.create({ data: { orderId: 'w-open', channel: 'SHOPIFY', state: 'REFUSED', reason: 'The buyer asked to cancel', channelWords: 'Already fulfilled', askedBy: 'user-1', askedAt: at(-1), settledAt: at(-0.9) } }))
    const events = (await inside(() => orderHistory('w-open', { chats: true })))!
    expect(events.map((e) => e.at)).toEqual([...events.map((e) => e.at)].sort().reverse())
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ words: 'The parcel waits', detail: 'Boss looks at it', who: 'Prova Titolare' }), expect.objectContaining({ words: 'Stopped: the buyer is blocked', who: 'Prova Titolare', tone: 'danger' }), expect.objectContaining({ words: 'The buyer wrote' }),
      expect.objectContaining({ words: 'Shopify was asked to cancel the order', detail: 'Reason: The buyer asked to cancel' }), expect.objectContaining({ words: 'Shopify did not cancel it.', detail: 'Already fulfilled', tone: 'danger' }), expect.objectContaining({ words: 'Ordered on Shopify' }), expect.objectContaining({ words: 'Note written', who: 'Prova Titolare' }),
    ]))
    expect(JSON.stringify(events)).not.toMatch(/segreto|Vorrei|Pack it as a gift/)
    // The names of acts are for the machine: "Ship to edit" stood here on 27 December 2026.
    await inside(() => db().auditLog.createMany({ data: ['ship-to-edit', 'ship-to-revert'].map((action) => ({ entityType: 'Order', entityId: 'w-parts', action })) }))
    expect((await inside(() => orderHistory('w-parts', { chats: true })))!.map((e) => e.words)).toEqual(expect.arrayContaining(['The address was changed', 'The address is again the one of the channel']))
    expect(JSON.stringify(await inside(() => orderHistory('w-open', { chats: false })))).not.toContain('The buyer wrote')
    expect((await inside(() => orderHistory('w-gone', { chats: true })))!.map((e) => e.words)).toEqual(expect.arrayContaining(['Delivered', 'The parcel left', 'Return asked', '€122.00 paid back']))
  })
  it('the routes answer; an unknown order is 404', async () => {
    const { default: routes } = await import('../../routes/orders-desk.routes.js')
    const app: FastifyInstance = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
    await app.register(routes, { prefix: '/api' })
    expect((await app.inject('/api/orders/w-open/window')).json().row.number).toBe('w-open')
    expect((await app.inject('/api/orders/w-open/history')).json().events.length).toBeGreaterThan(3)
    expect([(await app.inject('/api/orders/x/window')).statusCode, (await app.inject('/api/orders/x/history')).statusCode]).toEqual([404, 404])
    await app.close()
  })
})
