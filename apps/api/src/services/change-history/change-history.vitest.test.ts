/**
 * Channels › Activity, Change history with Undo, and the list of deleted things — over HTTP, on a real database engine.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - one list over the four logs: the number on a chip is the number of its rows, for every filter;
 *   - an Undo asks first when buyers see it or when something changed since, writes nothing before the yes, goes back only once,
 *     and needs the right of the thing itself, not only the right to read the history;
 *   - a value that a person may not see (cost, password) never leaves the server;
 *   - "Delete for good" needs the typed word, and what must stay (an order for 7 years) stays.
 *
 * PGlite with the production schema; the queue (Redis) is a fake; no channel is ever called. Every id and name is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, rights: new Set<string>() }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../../lib/auth/viewer.js', () => ({ viewerOf: async () => ({ can: (r: string) => state.rights.has(r), seesMoney: state.rights.has('financials.view'), userId: 'person-1' }) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const ALL = ['audit.view', 'settings.integrations.manage', 'pricing.edit', 'inventory.adjust', 'settings.workspace.edit', 'products.edit', 'products.view', 'orders.view', 'orders.edit', 'financials.view', 'admin.purge']
let app: FastifyInstance
let product = '', listing = '', warehouse = ''
const call = async (method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) => {
  const res = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) })
  return { status: res.statusCode, body: res.json() }
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

beforeAll(async () => {
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
    await prisma.userProfile.createMany({ data: [{ id: 'person-1', email: 'one@example.test', displayName: 'Alex' }, { id: 'person-2', email: 'two@example.test', displayName: 'Anna' }] as never })
    const account = await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'Main shop', externalAccountId: 's1', isActive: true, isPrimary: true, authStatus: 'connected' } })
    product = (await prisma.product.create({ data: { sku: 'CH-1', name: 'Test gloves', basePrice: 49, totalStock: 5 } })).id
    listing = (await prisma.channelListing.create({ data: { productId: product, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'E-1', price: 47, priceOverride: 47, followMasterPrice: false, channelConnectionId: account.id } as never })).id
    warehouse = (await prisma.stockLocation.create({ data: { code: 'T-MAIN', name: 'Main store', type: 'WAREHOUSE' } as never })).id
    await prisma.stockLevel.create({ data: { productId: product, locationId: warehouse, quantity: 5, available: 5 } as never })
    await prisma.outboundSyncQueue.createMany({ data: [
      { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', syncStatus: 'SUCCESS', payload: { price: 47, oldPrice: 49, actor: 'person-2' }, channelListingId: listing, channelConnectionId: account.id, createdAt: ago(20), syncedAt: ago(19) },
      { targetChannel: 'EBAY', syncType: 'QUANTITY_UPDATE', syncStatus: 'PENDING', payload: { quantity: 4, oldQuantity: 5 }, channelListingId: listing, channelConnectionId: account.id, createdAt: ago(3) },
      { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', isDead: true, payload: { price: 50 }, errorMessage: 'You have reached the amount you can list this month.', channelListingId: listing, channelConnectionId: account.id, createdAt: ago(10), updatedAt: ago(9) },
    ] as never })
    await prisma.outboundApiCallLog.createMany({ data: [
      { channel: 'EBAY', operation: 'getOrders', success: true, statusCode: 200, latencyMs: 400, connectionId: account.id, requestPayload: { a: 1 } },
      { channel: 'EBAY', operation: 'getOrders', success: false, statusCode: 429, latencyMs: 90, connectionId: account.id, errorMessage: 'slow' },
    ] as never })
    await prisma.webhookEvent.create({ data: { channel: 'EBAY', eventType: 'ITEM_SOLD', externalId: 'w-1', payload: { buyer: 'Somebody' }, status: 'done', isProcessed: true, connectionId: account.id } as never })
    await prisma.cronRun.create({ data: { jobName: 'read-orders', status: 'RUNNING', startedAt: ago(300) } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { ;(request as unknown as { authUser: { id: string } }).authUser = { id: 'person-1' }; withWorkspace(A, done) })
  await app.register((await import('../../routes/channel-desk.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/change-history.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/deleted.routes.js')).default, { prefix: '/api' })
}, 600_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(() => { state.rights = new Set(ALL) })

describe('words of a change', () => {
  it('a price that a sale set names the sale, never "Somebody"', async () => {
    const { namesOf, whoOf } = await import('../channel-desk/people.js')
    const sale = await scoped(() => prisma.priceSale.create({ data: { name: 'Winter days', how: 'PERCENT', value: 10, firstDay: new Date('2026-12-01') } as never }))
    const names = await scoped(() => namesOf([`sale:${sale.id}`, 'sale:gone']))
    expect([whoOf({ actor: `sale:${sale.id}` }, names, null), whoOf({ actor: 'sale:gone' }, names, null)]).toEqual([{ kind: 'rule', name: 'Sale “Winter days”' }, { kind: 'rule', name: 'A sale' }])
  })
  it('money that is kept in cents reads as money; an order that waits is one line', async () => {
    const { changesOf } = await import('./history-words.js')
    expect(changesOf({ action: 'update', before: { costCents: 980 }, after: { costCents: 1208 } }, true).changes).toEqual([{ label: 'Cost', from: '9.80', to: '12.08', currency: 'EUR' }])
    expect(changesOf({ action: 'update', before: { costCents: 980 }, after: { costCents: 1208 } }, false)).toEqual({ changes: [], hidden: 1 })
    expect(changesOf({ action: 'order.wait', before: null, after: { kind: 'HOLD', until: '2027-01-08T14:00:00.000Z', reason: 'size' } }, true).changes).toEqual([{ label: 'Waits until', from: null, to: '8 Jan 2027, 15:00', currency: null }])
  })
})

describe('Activity', () => {
  it('one list of four kinds; each chip counts its rows; a hanging job and a refused price say so', async () => {
    const { body } = await call('GET', '/channel-desk/activity')
    expect(body.counts).toEqual({ all: 7, push: 3, call: 2, incoming: 1, job: 1, errors: 2 })
    expect(body.rows.map((r: any) => [r.kind, r.word, r.act]).sort()).toEqual([
      ['call', 'OK', null], ['call', 'Slow down', null], ['incoming', 'Read', 'read'], ['job', 'Hangs', 'run'], ['push', 'Refused', null], ['push', 'Sent', null], ['push', 'Waiting', 'cancel'],
    ])
    const sent = body.rows.find((r: any) => r.word === 'Sent')
    expect(sent).toMatchObject({ title: 'Test gloves', detail: 'CH-1', place: 'eBay IT', what: { change: { kind: 'price', from: '49', to: '47', currency: 'EUR' } }, who: { name: 'Anna' } })
    for (const [query, total] of [['kind=errors', 2], ['kind=push&state=wait', 1], ['q=CH-1', 3], ['q=gloves&state=bad', 1], ['q=reached the amount', 1], ['channel=AMAZON', 0], ['q=100%25', 0]] as const) {
      const { body: page } = await call('GET', `/channel-desk/activity?${query}`)
      expect([query, page.total, page.rows.length]).toEqual([query, total, total])
    }
  })
  it('opens one row; the message itself only for the people who may read it', async () => {
    const { body } = await call('GET', '/channel-desk/activity?kind=errors&q=CH-1')
    const price = (await call('GET', `/channel-desk/activity/push/${body.rows[0].id}`)).body
    expect(price.means).toContain('Sending again does not help before eBay raises the limit')
    expect(price.says).toMatchObject({ who: 'eBay', text: 'You have reached the amount you can list this month.' })
    expect(price.steps.at(-1).words).toBe('eBay said no')
    expect(price.sameProduct).toBe(2)
    const [message] = (await call('GET', '/channel-desk/activity?kind=incoming')).body.rows
    const closed = (await call('GET', `/channel-desk/activity/incoming/${message.id}`)).body
    expect(closed.raw).toBeNull()
    expect(closed.rawHeld).toMatch(/owner or an admin/)
    state.rights.add('admin.view')
    expect((await call('GET', `/channel-desk/activity/incoming/${message.id}`)).body.raw.got).toEqual({ buyer: 'Somebody' })
  })
  it('the six facts and the account, true and with what is not known', async () => {
    const { body: desk } = await call('GET', '/channel-desk/accounts')
    expect(desk.accounts).toHaveLength(1)
    expect(desk.accounts[0]).toMatchObject({ channelName: 'eBay', name: 'Main shop', word: '1 problem', state: 'PROBLEMS', sub: '1 listing · Italy only' })
    const { body } = await call('GET', `/channel-desk/accounts/${desk.accounts[0].id}`)
    expect(body.facts.map((f: any) => [f.id, f.value, f.sub])).toEqual([
      ['signIn', 'Good', 'no end date'], ['sent', '', 'price, eBay IT'], ['waiting', '1', 'oldest 3 min'], ['order', 'Not known', 'no order yet'], ['different', '1', '1 price'], ['calls', '2', '1 failed'],
    ])
    expect(body.waiting).toMatchObject({ total: 1, stock: 1, words: 'The oldest waits 3 min. This is normal.' })
    expect((await call('GET', '/channel-desk/accounts/nobody')).status).toBe(404)
  })
})

describe('Change history and Undo', () => {
  const only = async (kind: string) => (await call('GET', `/change-history?kind=${kind}`)).body.rows
  it('a price: asks with the value and the place, puts it back through the price door, and only once', async () => {
    await scoped(() => prisma.priceChangeEvent.create({ data: { productId: product, sku: 'CH-1', channel: 'EBAY', marketplace: 'IT', oldPrice: 49, newPrice: 47, currency: 'EUR', source: 'MANUAL_OVERRIDE', reason: 'test', actor: 'person-2', changedAt: ago(30) } }))
    const [row] = await only('prices')
    expect(row).toMatchObject({ title: 'Test gloves', who: { name: 'Anna' }, changes: [{ label: 'Price', from: '49.00', to: '47.00', currency: 'EUR' }], undo: { can: true, asks: true } })
    const first = await call('POST', `/change-history/${row.id}/undo`, {})
    expect([first.status, first.body.question.title, first.body.question.yes]).toEqual([409, 'Put the old price back?', 'Put €49.00 back'])
    const price = () => scoped(async () => Number((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing } })).price))
    expect(await price()).toBe(47)
    const back = await call('POST', `/change-history/${row.id}/undo`, { yes: true })
    expect([back.status, back.body.error ?? null]).toEqual([200, null])
    expect(await price()).toBe(49)
    const again = (await only('prices')).find((r: any) => r.id === row.id)
    expect(again.undo).toMatchObject({ can: false, done: true })
    expect(again.undo.words).toMatch(/^Undone by you, /)
    expect((await call('POST', `/change-history/${row.id}/undo`, { yes: true })).status).toBe(409)
  })

  it('🔴 many prices at once stand as one row with one Undo: each listing gets back what it had, and what changed since stays and is named', async () => {
    const { savePrices } = await import('../pricing/prices/price-change.js')
    const { id: channelConnectionId } = await scoped(() => prisma.channelConnection.findFirstOrThrow({ select: { id: true } }))
    const make = async (sku: string, over: Record<string, unknown>) => {
      const p = await prisma.product.create({ data: { sku, name: `Many ${sku}`, basePrice: 100, totalStock: 1 } })
      return (await prisma.channelListing.create({ data: { productId: p.id, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: `E-${sku}`, channelConnectionId, price: 100, ...over } as never })).id
    }
    const at = (id: string) => scoped(async () => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return [Number(l.price), l.followMasterPrice] })
    const [follower, own, later] = await scoped(async () => [await make('CH-F', {}), await make('CH-O', { price: 90, priceOverride: 90, followMasterPrice: false }), await make('CH-L', {})])
    const change = (await scoped(() => savePrices([follower, own, later].map((listingId) => ({ listingId, priceCents: 9500 })), { by: 'person-2', what: 'Set price on Listings', changeId: 'many-1' })))
    expect(change.saved).toBe(3)
    // A change of one price needs no row of its own: the price log holds it.
    await scoped(() => savePrices([{ listingId: later, priceCents: 9900 }], { by: 'person-2' }))

    const row = (await only('prices')).find((r: any) => r.title === '3 prices at once')
    expect(row).toMatchObject({ kind: 'prices', detail: 'eBay Italy', who: { name: 'Anna' }, changes: [{ label: 'Price', from: '€90.00–€100.00', to: '95.00', currency: 'EUR' }], undo: { can: true, asks: true } })
    expect((await only('prices')).filter((r: any) => / at once$/.test(r.title))).toHaveLength(1)
    const all = (await call('GET', '/change-history')).body
    expect(all.counts.all).toBe(all.rows.length)

    state.rights.delete('pricing.edit')
    expect((await call('POST', `/change-history/${row.id}/undo`, { yes: true })).status).toBe(403)
    state.rights.add('pricing.edit')
    const { question } = (await call('GET', `/change-history/${row.id}/undo`)).body
    expect(question).toMatchObject({ title: 'Put 2 prices back?', yes: 'Put 2 prices back', changed: true })
    expect(question.notes[0]).toBe('1 price stays as it is. CH-L on eBay Italy: It is €99.00 now: somebody changed it after you.')
    expect((await call('POST', `/change-history/${row.id}/undo`, {})).status).toBe(409)
    const back = await call('POST', `/change-history/${row.id}/undo`, { yes: true })
    expect([back.status, back.body.words]).toEqual([200, '2 prices go back now. 1 price stays as it is. CH-L on eBay Italy: It is €99.00 now: somebody changed it after you.'])
    expect([await at(follower), await at(own), await at(later)]).toEqual([[100, true], [90, false], [99, false]])
    expect((await only('prices')).find((r: any) => r.id === row.id).undo).toMatchObject({ can: false, done: true, words: expect.stringMatching(/^Undone by you, /) })
    expect((await call('POST', `/change-history/${row.id}/undo`, { yes: true })).status).toBe(409)
  })

  it('🔴 a change that was taken back on its own page says so here; and the Undo of one price of it gives the master price back, not an own price', async () => {
    const { savePrices, undoPrices } = await import('../pricing/prices/price-change.js')
    const ids = await scoped(async () => (await prisma.channelListing.findMany({ where: { product: { sku: { in: ['CH-F', 'CH-O'] } } }, orderBy: { externalListingId: 'asc' }, select: { id: true } })).map((l) => l.id))
    await scoped(() => savePrices(ids.map((listingId) => ({ listingId, priceCents: 9700 })), { by: 'person-2', changeId: 'many-2' }))
    await scoped(() => undoPrices('many-2', 'person-2'))
    expect((await only('prices')).find((r: any) => r.title === '2 prices at once').undo).toMatchObject({ can: false, done: true, words: expect.stringMatching(/^Undone by Anna, /) })

    await scoped(() => savePrices([{ listingId: ids[0], priceCents: 9800 }], { by: 'person-2' }))
    const one = (await only('prices')).find((r: any) => r.changes[0].to === '98.00')
    expect((await call('GET', `/change-history/${one.id}/undo`)).body.question.notes).toContain('It follows the master price again.')
    expect((await call('POST', `/change-history/${one.id}/undo`, { yes: true })).status).toBe(200)
    expect(await scoped(async () => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id: ids[0] } }); return [Number(l.price), l.followMasterPrice] })).toEqual([100, true])
  })

  it('stock: a step of a person goes back alone, also when the stock moved since; an order does not; never without the right', async () => {
    const { applyStockMovement } = await import('../stock-movement.service.js')
    await scoped(async () => {
      await applyStockMovement({ productId: product, locationId: warehouse, change: 3, reason: 'MANUAL_ADJUSTMENT', actor: 'person-1' } as never)
      await applyStockMovement({ productId: product, locationId: warehouse, change: -1, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: 'x' } as never)
    })
    const rows = await only('stock')
    expect(rows.map((r: any) => [r.changes[0].from, r.changes[0].to, r.undo.can, r.undo.words])).toEqual([['8', '7', false, 'Stock follows the order'], ['5', '8', true, null]])
    const hand = rows[1]
    state.rights.delete('inventory.adjust')
    expect((await call('POST', `/change-history/${hand.id}/undo`, { yes: true })).status).toBe(403)
    state.rights.add('inventory.adjust')
    const look = (await call('GET', `/change-history/${hand.id}/undo`)).body
    expect(look.question).toMatchObject({ changed: true, line: { from: '7', to: '4' } })
    expect(look.question.notes[0]).toBe('The stock moved 1 more time since then. Only this step (+3) goes back, the others stay.')
    expect((await call('POST', `/change-history/${hand.id}/undo`, { yes: true })).body.words).toBe('The stock is 4 now.')
    expect(await scoped(async () => (await prisma.stockLevel.findFirstOrThrow({ where: { productId: product } })).quantity)).toBe(4)
    expect((await call('POST', `/change-history/${hand.id}/undo`, { yes: true })).status).toBe(409)
  })

  it('🔴 stock: two people take the same step back at one moment: it goes back once, and the second one reads why', async () => {
    const { applyStockMovement } = await import('../stock-movement.service.js')
    const pieces = () => scoped(async () => (await prisma.stockLevel.findFirstOrThrow({ where: { productId: product } })).quantity)
    const before = await pieces()
    const step = await scoped(() => applyStockMovement({ productId: product, locationId: warehouse, change: 3, reason: 'MANUAL_ADJUSTMENT', actor: 'person-1' } as never)) as { id: string }
    const answers = await Promise.all([1, 2, 3].map(() => call('POST', `/change-history/stock:${step.id}/undo`, { yes: true })))
    expect(await pieces()).toBe(before)
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409])
    expect(await scoped(() => prisma.auditLog.count({ where: { entityType: 'Undo', entityId: `stock:${step.id}` } }))).toBe(1)
  })

  it('a line of the stock without a piece says what was done and offers no Undo (it could only fail); its raw audit row is not a second line', async () => {
    const other = await scoped(async () => {
      const id = (await prisma.product.create({ data: { sku: 'CH-LAYERS', name: 'Test boots', basePrice: 9, totalStock: 10 } })).id
      await prisma.stockMovement.create({ data: { productId: id, locationId: warehouse, change: 0, balanceAfter: 10, quantityBefore: 10, reason: 'MANUAL_ADJUSTMENT', referenceType: 'CostLayers', notes: 'Cost layers put right: 110 → 10 pieces', actor: 'person-1' } as never })
      await prisma.auditLog.create({ data: { userId: 'person-1', entityType: 'CostLayers', entityId: id, action: 'match', after: { pieces: 10 } } })
      return id
    })
    const rows = (await call('GET', `/change-history?product=${other}`)).body.rows
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ changes: [{ label: 'Cost layers put right: 110 → 10 pieces', from: null, to: null }], undo: { can: false, words: 'No piece moved' } })
  })

  it('a setting: at once when nobody touched it, a question when somebody did; a password never', async () => {
    const change = (id: string, before: object, after: object, minutes: number) => scoped(() => prisma.auditLog.create({ data: { id, userId: 'person-2', entityType: 'Settings', entityId: 'company', action: 'update', before, after, createdAt: ago(minutes) } as never }))
    await scoped(() => prisma.brandSettings.create({ data: { companyName: 'New name', signatureBlockText: 'Later' } as never }))
    await change('set-1', { companyName: 'Old name' }, { companyName: 'New name' }, 9)
    await change('set-2', { signatureBlockText: 'First' }, { signatureBlockText: 'Second' }, 8)
    await scoped(() => prisma.auditLog.create({ data: { id: 'pw', userId: 'person-1', entityType: 'Settings', entityId: 'profile.password', action: 'update', before: {}, after: { passwordHash: 'x' } } as never }))
    const rows = await only('settings')
    expect(rows.find((r: any) => r.id === 'audit:pw')).toMatchObject({ title: 'Password', hidden: 1, undo: { can: false, words: 'A password has no Undo' } })
    expect(JSON.stringify(rows)).not.toContain('passwordHash')
    expect((await call('POST', '/change-history/audit:set-1/undo', {})).body.words).toBe('The old setting is back.')
    const asked = await call('POST', '/change-history/audit:set-2/undo', {})
    expect([asked.status, asked.body.question.changed]).toEqual([409, true])
    expect(await scoped(async () => (await prisma.brandSettings.findFirstOrThrow()).signatureBlockText)).toBe('Later')
    expect((await call('POST', '/change-history/audit:set-2/undo', { yes: true })).status).toBe(200)
    expect(await scoped(async () => prisma.brandSettings.findFirstOrThrow({ select: { companyName: true, signatureBlockText: true } }))).toEqual({ companyName: 'Old name', signatureBlockText: 'First' })
  })

  it('a cost is hidden from people without the right to see money', async () => {
    await scoped(() => prisma.auditLog.create({ data: { id: 'cost', userId: 'person-2', entityType: 'Product', entityId: product, action: 'update', before: { field: 'costPrice', value: 11 }, after: { field: 'costPrice', value: 12 }, metadata: { source: 'bulk-patch', layer: 'master' } } as never }))
    const read = async () => (await only('prices')).find((r: any) => r.id === 'audit:cost')
    expect((await read()).changes[0]).toMatchObject({ label: 'Cost', from: '11', to: '12' })
    state.rights.delete('financials.view')
    expect(await read()).toMatchObject({ hidden: 1, changes: [{ label: 'Changed', from: null, to: null }] })
  })

  // 13-3 — the sheet notes no value before for a channel cell, so it is the value of the change before: of the SAME shop account.
  it('🔴 a text of one shop: Undo never offers the text of another shop account, and says when another size changed after it', async () => {
    const ids = await scoped(async () => {
      const family = (await prisma.product.create({ data: { sku: 'CH-FAM', name: 'Test jacket', basePrice: 90, isParent: true } as never })).id
      const [m, l] = await Promise.all(['M', 'L'].map(async (size) => (await prisma.product.create({ data: { sku: `CH-FAM-${size}`, name: `Test jacket ${size}`, basePrice: 90, parentId: family } as never })).id))
      return { family, m, l }
    })
    const cell = (id: string, entityId: string, accountId: string | null, value: string, minutes: number) => scoped(() => prisma.auditLog.create({ data: { id, userId: 'person-2', entityType: 'Product', entityId, action: 'update', after: { field: 'attr_material', value }, metadata: { source: 'bulk-patch', layer: 'channel', channel: 'EBAY', marketplace: 'IT', aliasKey: '', language: 'it', accountId }, createdAt: ago(minutes) } as never }))
    await cell('sh-main-1', ids.m, 'main', 'Leather', 50)
    await cell('sh-out-1', ids.m, 'outlet', 'Cheap leather', 40)
    await cell('sh-main-2', ids.m, 'main', 'Kangaroo', 30)
    const look = async (id: string) => (await call('GET', `/change-history/audit:${id}/undo`)).body
    // Before: "Cheap leather", the text of the outlet shop.
    expect((await look('sh-main-2')).question).toMatchObject({ changed: false, line: { from: 'Kangaroo', to: 'Leather' }, notes: [expect.stringMatching(/Nobody changed it again in the product sheet after that\.$/)] })
    // The first text of the outlet: nothing stood there before that Nexus knows.
    const row = async (id: string) => (await call('GET', `/change-history?product=${ids.m}`)).body.rows.find((r: any) => r.id === `audit:${id}`).undo
    expect(await row('sh-out-1')).toMatchObject({ can: false, words: 'The value before was not kept' })
    // Size L of the same listing gets a new text: on eBay both sizes can show one stored value.
    await cell('sh-main-l', ids.l, 'main', 'Suede', 20)
    expect((await look('sh-main-2')).question).toMatchObject({ changed: true, notes: [expect.stringMatching(/Another size of this product got a new value here after that/)] })
    // A save for more places at once notes no account: it can be this one, so it is newer; before a change it hides what stood there.
    await cell('sh-many', ids.m, null, 'Nylon', 10)
    expect([await row('sh-main-2'), await row('sh-many')]).toMatchObject([{ can: false, words: 'A newer value is set' }, { can: false, words: 'It was saved for more places at once' }])
    await cell('sh-main-3', ids.m, 'main', 'Mesh', 5)
    expect(await row('sh-main-3')).toMatchObject({ can: false, words: 'The value before was not kept' })
  })

  it('an order that did not come in stands with its number and in words, in the group Orders', async () => {
    await scoped(() => prisma.auditLog.create({ data: { id: 'away', userId: 'person-2', entityType: 'OrderNotTaken', entityId: 'nt-1', action: 'done-by-hand', metadata: { channel: 'EBAY', channelOrderId: '12-345' } } as never }))
    expect((await only('orders')).find((r: any) => r.id === 'audit:away')).toMatchObject({ title: 'Order 12-345', detail: 'It did not come in', changes: [{ label: 'Done by hand', from: null, to: null }] })
  })

  it('every filter keeps list and number together', async () => {
    const all = (await call('GET', '/change-history')).body
    expect(all.counts.all).toBe(all.total)
    expect(all.rows).toHaveLength(all.total)
    for (const q of ['q=gloves', 'person=person-2', 'channel=EBAY', `since=${ago(10).toISOString()}`]) {
      const page = (await call('GET', `/change-history?${q}`)).body
      expect([q, page.rows.length]).toEqual([q, page.counts.all])
    }
    expect((await call('GET', '/change-history/people')).body.people.map((p: any) => p.name)).toEqual(['Alex', 'Anna'])
  })
})

describe('Deleted', () => {
  it('lists every kind a person may see; for good only with the word, and an order stays its 7 years', async () => {
    const [gone, order] = await scoped(async () => {
      const p = await prisma.product.create({ data: { sku: 'CH-2', name: 'Old boots', basePrice: 9, deletedAt: ago(60) } })
      await prisma.auditLog.create({ data: { userId: 'person-2', entityType: 'Product', entityId: p.id, action: 'soft-delete' } })
      const o = await prisma.order.create({ data: { channel: 'EBAY', channelOrderId: '27-1', marketplace: 'IT', status: 'PENDING', totalPrice: 5, currencyCode: 'EUR', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: ago(600), deletedAt: ago(50) } as never })
      return [p.id, o.id]
    })
    const { body } = await call('GET', '/deleted')
    expect(body.counts).toMatchObject({ all: 2, product: 1, order: 1 })
    expect(body.rows.map((r: any) => [r.title, r.who?.name ?? null, !!r.mustStayUntil])).toEqual([['Order 27-1', null, true], ['Old boots', 'Anna', false]])
    state.rights.delete('orders.view')
    expect((await call('GET', '/deleted')).body.counts).toMatchObject({ all: 1, order: 0 })
    const items = [{ kind: 'product', id: gone }, { kind: 'order', id: order }]
    const look = (await call('POST', '/deleted/for-good', { items, look: true })).body.plans
    expect(look.map((p: any) => [p.kind, p.goes.length, p.stays.length])).toEqual([['product', 1, 0], ['order', 0, 1]])
    expect((await call('POST', '/deleted/for-good', { items })).status).toBe(400)
    expect((await call('POST', '/deleted/for-good', { items, typed: 'yes' })).status).toBe(400)
    expect((await call('POST', '/deleted/for-good', { items, typed: 'DELETE' })).body.purged).toBe(1)
    expect(await scoped(() => Promise.all([prisma.product.count({ where: { id: gone } }), prisma.order.count({ where: { id: order } })]))).toEqual([0, 1])
  })

  it('a deleted family goes for good with its deleted sizes, and stays whole while one size is alive', async () => {
    const at = new Date()
    const make = (sku: string, over: Record<string, unknown>) => scoped(() => prisma.product.create({ data: { sku, name: `Suit ${sku}`, basePrice: 10, deletedAt: at, ...over } as never })).then((x: any) => x.id as string)
    const family = await make('FAM', { isParent: true }), small = await make('FAM-S', { parentId: family }), large = await make('FAM-L', { parentId: family, deletedAt: null })
    const items = [{ kind: 'product', id: family }]
    const look = async () => (await call('POST', '/deleted/for-good', { items, look: true })).body.plans[0]
    expect(await look()).toMatchObject({ goes: [], stays: [{ id: family }] })
    await scoped(() => prisma.product.update({ where: { id: large }, data: { deletedAt: at } }))
    const plan = await look()
    expect([plan.goes.map((g: any) => g.id).sort(), plan.stays]).toEqual([[family, small, large].sort(), []])
    expect((await call('POST', '/deleted/for-good', { items: plan.goes.map((g: any) => ({ kind: 'product', id: g.id })), typed: 'DELETE' })).body.purged).toBe(3)
  })
})
