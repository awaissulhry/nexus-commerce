/**
 * Products › "Read from the shop" for ticked products.
 *
 * 🔴 WHAT THIS GUARDS. What stands at Amazon or eBay comes into Nexus only where a person ticked it, and nothing goes to a channel.
 * What somebody typed after the look stays. No stock is ever read in; a price is a line of its own, asks its own right, and is only
 * written down. An empty field there empties nothing here. Undo puts back what still stands, once. A failed read is never "the same".
 * PGlite behind the real routes; the real readers of a live listing over invented answers. Every name is invented.
 */
import Fastify from 'fastify'
import { readFileSync } from 'node:fs'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any, amazon: {} as Record<string, any>, ebay: null as string | null, down: null as string | null, asked: [] as string[], may: new Set<string>(), owner: true, refuse: null as string | null }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); fixture.database = await formulaDatabase(); return { default: fixture.database.client, prisma: fixture.database.client } })
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(async () => null), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, readinessQueue: null, redis: null }))
vi.mock('../live-read/index.js', async () => {
  const { readAmazonListing } = await import('../live-read/amazon.js'), { readEbayTradingListing } = await import('../live-read/ebay-trading.js')
  return { readLiveListing: async (productId: string, scope: { channel: string; marketplace: string; accountId: string }) => {
    fixture.asked.push(`${productId} ${scope.channel}:${scope.marketplace}@${scope.accountId}`)
    if (fixture.down) throw new Error(fixture.down)
    const where = { productId, channel: scope.channel as never, marketplace: scope.marketplace, accountId: scope.accountId, aliasKey: '' }
    const read = scope.channel === 'EBAY' ? await readEbayTradingListing({ ...where, expectedSkus: [], itemId: '110000000001' }, { getItem: async () => ({ xml: fixture.ebay, ...(fixture.ebay ? {} : { error: 'eBay did not answer.' }) }) })
      : await readAmazonListing({ ...where, expectedSkus: ['SSR-A-M', 'SSR-A-L'], parentSku: 'SSR-A', marketplaceId: 'APJ6JRA9NG5V4', languageTags: ['it_IT'] }, { listing: async (sku) => (fixture.amazon[sku] === 'error' ? { status: 'error', reason: 'HTTP 503' } : fixture.amazon[sku] ? { status: 'found', raw: { attributes: fixture.amazon[sku] } } : { status: 'absent' }), schemaProperties: async () => null })
    return { ...read, cached: false }
  } }
})
vi.mock('./save-edits.js', async (original) => { const real = await original<typeof import('./save-edits.js')>(); return { saveEdits: async (...args: Parameters<typeof real.saveEdits>) => { const no = args[0].changes.filter((c) => c.field === fixture.refuse); return no.length ? { errors: no.map((c) => ({ id: c.id, field: c.field, error: 'The sheet does not want it.' })) } : real.saveEdits(...args) } } })
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import productsReadLiveRoutes from '../../routes/products-read-live.routes.js'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { getStudioSheet } from '../pim/studio-sheet.service.js'
import { saveEdits } from './save-edits.js'
import type { LiveLook, LiveTake } from './read-live.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })
aroundEach((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))
const app = Fastify()
app.addHook('onRequest', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'person-1', displayName: 'Test person' }, __rbacResolved: { isOwner: fixture.owner, permissions: fixture.may } }); done() })
const post = async (path: string, payload: object) => { const r = await app.inject({ method: 'POST', url: `/api/products-tabs/read-live/${path}`, payload }); return { status: r.statusCode, body: r.json() } }

const MP = 'APJ6JRA9NG5V4', text = (value: string, language_tag = 'it_IT') => ({ value, language_tag, marketplace_id: MP }), fact = (value: unknown) => ({ value, marketplace_id: MP })
const offer = (value: number, more = {}) => [{ marketplace_id: MP, currency: 'EUR', audience: 'ALL', our_price: [{ schedule: [{ value_with_tax: value }] }], ...more }]
const amazon = (more: object = {}) => ({ item_name: [text('Giacca Bosco impermeabile'), text('Forest jacket', 'en_GB')], bullet_point: [text('Calda'), text('Leggera')], brand: [fact('RootsBrand')], country_of_origin: [fact('AR')], material: [text('Cotone'), text('Lana')], closure: [{ marketplace_id: MP, type: [text('Bottone')] }], fulfillment_availability: [{ fulfillment_channel_code: 'DEFAULT', quantity: 99 }], item_weight: [{ value: 1.2, unit: 'kilograms', marketplace_id: MP }], color: [text('Nero')], ...more })
const item = (more = '') => `<?xml version="1.0"?><GetItemResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Item><ItemID>110000000001</ItemID><Title>Giacca Bosco nuova</Title><Description><![CDATA[<p>Una giacca &egrave; calda.</p>]]></Description><ItemSpecifics><NameValueList><Name>Marca</Name><Value>RootsBrand</Value></NameValueList><NameValueList><Name>Chiusura</Name><Value>Zip</Value></NameValueList><NameValueList><Name>Colore</Name><Value>Nero</Value></NameValueList></ItemSpecifics>${more}<Variations><VariationSpecificsSet><NameValueList><Name>Taglia</Name><Value>M</Value><Value>L</Value></NameValueList></VariationSpecificsSet><Variation><SKU>SSR-A-M</SKU><StartPrice currencyID="EUR">45.0</StartPrice><Quantity>40</Quantity></Variation><Variation><SKU>SSR-A-L</SKU><StartPrice currencyID="EUR">49.9</StartPrice><Quantity>40</Quantity></Variation></Variations></Item></GetItemResponse>`

const sheet = async (channel: 'AMAZON' | 'EBAY') => { const s = await getStudioSheet({ productId: SSR.a.root, scope: 'channel' as never, channel, market: 'IT', accountId: SSR.account[channel], locale: 'it' }); return (id: string, key: string) => s.rows.find((r) => r.id === id && !(r as { aliasId?: string | null }).aliasId)!.values[key] as { value: unknown; pinned: boolean; contentAcknowledgement?: any; writeField: string } }
const look = async (spot = 'AMAZON:IT') => (await post('look', { id: SSR.a.root, spot })).body as LiveLook
const takeOf = (l: LiveLook, fact: string, product?: string): LiveTake => { const line = l.lines.find((x) => x.fact === fact && (!product || x.productIds.includes(product)))!; return { fact, productIds: line.productIds, was: line.was, value: line.value! } }
const take = (l: LiveLook, list: LiveTake[]) => post('take', { id: l.id, spot: l.spot, readAt: l.readAt, take: list })
const listing = (id: string, channel = 'AMAZON') => prisma.channelListing.findFirstOrThrow({ where: { productId: id, channel, aliasKey: '' }, select: { price: true, priceOverride: true, followMasterPrice: true, quantity: true, syncStatus: true } })

beforeAll(async () => { await app.register(productsReadLiveRoutes, { prefix: '/api' }); await app.ready() }, 90_000)
afterAll(async () => { await app.close(); await fixture.database?.close() }, 60_000)
beforeEach(async () => {
  Object.assign(fixture, { down: null, refuse: null, asked: [], owner: true, may: new Set(), ebay: item(), amazon: { 'SSR-A': amazon(), 'SSR-A-M': amazon({ purchasable_offer: offer(45) }), 'SSR-A-L': amazon({ purchasable_offer: offer(40) }) } })
  for (const table of ['priceSaleLine', 'priceSale', 'outboundSyncQueue', 'priceChangeEvent', 'channelListingOverride', 'bulkOperation', 'productReadCache', 'readinessIndex', 'channelListing', 'productListingAlias', 'fieldLinkGroup', 'cellFormula', 'stockLevel', 'stockLocation', 'productImage', 'productTranslation'] as const) await (prisma as any)[table].deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.categorySchema.deleteMany(); await prisma.marketplace.deleteMany(); await prisma.channelConnection.deleteMany()
  await seedStudioFamilies(prisma)
  await prisma.marketplace.updateMany({ data: { isParticipating: true } })
  await prisma.fieldLinkGroup.deleteMany()
  const schema = (name: string) => JSON.parse(readFileSync(new URL(`../pim/channel-specs/__tests__/fixtures/${name}`, import.meta.url), 'utf8'))
  await prisma.categorySchema.updateMany({ where: { channel: 'AMAZON' }, data: { schemaDefinition: schema('amazon-it-outerwear.trimmed.json') } })
  await prisma.categorySchema.create({ data: { channel: 'EBAY', marketplace: 'IT', productType: '177104', schemaVersion: 'f', schemaDefinition: schema('ebay-it-177104.json'), fetchedAt: new Date(), expiresAt: new Date('2099-01-01') } as never })
  await prisma.channelListing.updateMany({ where: { channel: 'EBAY' }, data: { platformAttributes: { categoryId: '177104' } } as never })
})

describe('Where to read', () => {
  it('names the families of the ticked products and the places where they are listed; asks no channel', async () => {
    const a = (await post('places', { ids: [SSR.a.m, SSR.a.root, SSR.b.root, 'gone'] })).body
    expect(a.products.map((p: any) => [p.sku, p.sizes])).toEqual([['SSR-A', 2], ['SSR-B', 1]])
    expect(a.places.map((p: any) => [p.spot, p.ids])).toEqual([['AMAZON:IT', [SSR.a.root]], ['EBAY:IT', [SSR.a.root, SSR.b.root]]])
    expect([a.gone, fixture.asked]).toEqual([1, []])
    await prisma.product.update({ where: { id: SSR.b.root }, data: { deletedAt: new Date() } })
    expect((await post('places', { ids: [SSR.a.root, SSR.b.m] })).body).toMatchObject({ gone: 1, products: [{ sku: 'SSR-A' }] })
  })
})

const lineOf = (l: LiveLook) => l.lines.map((x) => [x.label, x.skus.length, x.was, x.there, x.stop])

describe('What stands at Amazon', () => {
  it('🔴 shows each difference old → new, one line for the sizes that say the same; never stock, colour, or the text in another language', async () => {
    const l = await look()
    expect([l.stop, l.notes, fixture.asked]).toEqual([null, [], [`${SSR.a.root} AMAZON:IT@${SSR.account.AMAZON}`]])
    expect(lineOf(l)).toEqual([
      ['Title', 1, 'Roots jacket A', 'Giacca Bosco impermeabile', null], ['Title', 1, 'Roots jacket A L', 'Giacca Bosco impermeabile', null], ['Title', 1, 'Roots jacket A M', 'Giacca Bosco impermeabile', null],
      ['Bullet points', 3, '', 'Calda\nLeggera', null],
      ['Material', 3, '', 'Cotone, Lana', null], ['Closure', 3, '', 'Bottone', null], ['Item weight', 3, '', '1.2 kilograms', null], ['Country of origin', 3, '', 'Argentina', null],
      ['Price', 1, '40.00', '45.00', null],
    ])
    // Brand on three rows, and the price of size L.
    expect(l.same).toBe(4)
    expect(JSON.stringify(l)).not.toMatch(/99|DEFAULT|Nero|Forest/)
  })
  it('🔴 a field that is empty there is no difference to take: it is named, and Nexus keeps its own', async () => {
    await saveEdits({ changes: [{ id: SSR.a.root, field: 'attr_material[1]', value: 'Lana', target: 'channel' }], marketplaceContexts: [{ channel: 'AMAZON', marketplace: 'IT', accountId: SSR.account.AMAZON }] } as never, { formulaCascade: false, logger: console })
    fixture.amazon['SSR-A'] = amazon({ material: [] })
    const l = await look()
    expect([l.empty, l.lines.find((x) => x.label === 'Material')?.productIds]).toEqual([['Material'], [SSR.a.l, SSR.a.m]])
  })
  it('🔴 a read that failed is said, and never looks like "no difference"', async () => {
    fixture.amazon['SSR-A-L'] = 'error'; delete fixture.amazon['SSR-A-M']
    const l = await look()
    expect(l.notes).toEqual(['Could not read SSR-A-L: HTTP 503', 'Not on AMAZON IT: SSR-A-M'])
    fixture.amazon = { 'SSR-A': 'error', 'SSR-A-L': 'error', 'SSR-A-M': 'error' }
    expect(await look()).toMatchObject({ stop: 'HTTP 503', lines: [], same: 0, down: true })
    fixture.down = 'socket hang up'
    expect(await look()).toMatchObject({ stop: 'AMAZON IT did not answer. Nothing was changed.', lines: [], down: true })
    fixture.down = null; fixture.amazon = {}
    expect(await look()).toMatchObject({ stop: expect.any(String), lines: [], down: false })
  })
  it('a word that is not in the list of Nexus cannot come in, and says so', async () => {
    fixture.amazon['SSR-A'] = amazon({ country_of_origin: [fact('XX')] })
    expect((await look()).lines.find((l) => l.fact === 'country_of_origin' && l.whole)).toMatchObject({ there: 'XX', value: null, stop: '“XX” is not in the list of Nexus' })
  })
})

describe('Taking over', () => {
  it('🔴 the ticked ones come into this listing only; nothing is queued for a channel; the shared texts stay', async () => {
    const l = await look(), r = await take(l, [takeOf(l, 'name', SSR.a.root), takeOf(l, 'bulletPoints'), takeOf(l, 'material'), takeOf(l, 'item_weight'), takeOf(l, 'country_of_origin')])
    expect(r.body).toMatchObject({ saved: 5, already: 0, problems: [] })
    const amazonSheet = await sheet('AMAZON'), ebaySheet = await sheet('EBAY')
    expect([amazonSheet(SSR.a.root, 'name').value, amazonSheet(SSR.a.m, 'name').value, amazonSheet(SSR.a.m, 'bulletPoints_2').value, amazonSheet(SSR.a.l, 'material_2').value, amazonSheet(SSR.a.l, 'item_weight').value, amazonSheet(SSR.a.root, 'country_of_origin').value]).toEqual(['Giacca Bosco impermeabile', 'Roots jacket A M', 'Leggera', 'Lana', { value: 1.2, unit: 'kilograms' }, 'AR'])
    expect([ebaySheet(SSR.a.root, 'name').value, (await prisma.product.findUniqueOrThrow({ where: { id: SSR.a.root } })).name]).toEqual(['Roots jacket A', 'Roots jacket A'])
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    // A second look finds them the same.
    expect((await look()).lines.map((x) => [x.label, x.skus.length])).toEqual([['Title', 1], ['Title', 1], ['Closure', 3], ['Price', 1]])
  })
  it('🔴 what somebody typed after the look stays, and is said; the others are saved', async () => {
    const l = await look(), cell = (await sheet('AMAZON'))(SSR.a.root, 'name')
    await saveEdits({ changes: [{ id: SSR.a.root, field: cell.writeField, value: 'Typed by a person', target: 'channel', contentAddress: cell.contentAcknowledgement.pin.address, contentAcknowledged: true }], marketplaceContexts: [{ channel: 'AMAZON', marketplace: 'IT', accountId: SSR.account.AMAZON }] } as never, { formulaCascade: false, logger: console })
    const r = await take(l, [takeOf(l, 'name', SSR.a.root), takeOf(l, 'country_of_origin')])
    expect(r.body).toMatchObject({ saved: 1, problems: [{ label: 'Title, SSR-A', words: 'It changed in Nexus while you looked. It stays.' }] })
    expect([(await sheet('AMAZON'))(SSR.a.root, 'name').value, (await sheet('AMAZON'))(SSR.a.root, 'country_of_origin').value]).toEqual(['Typed by a person', 'AR'])
  })
  it('🔴 one field that the sheet refuses does not stop the others: it is named, the rest is saved', async () => {
    fixture.refuse = 'attr_closure[1]'
    const l = await look(), r = await take(l, [{ ...takeOf(l, 'item_weight'), value: '1.2 stones' }, takeOf(l, 'closure'), takeOf(l, 'country_of_origin')])
    expect(r.body).toMatchObject({ saved: 1, problems: [{ label: 'Closure, SSR-A', words: 'The sheet does not want it.' }, { label: 'Closure, SSR-A-L' }, { label: 'Closure, SSR-A-M' }, { label: 'Item weight', words: 'Nexus does not know “1.2 stones”: another unit.' }] })
    expect([(await sheet('AMAZON'))(SSR.a.m, 'country_of_origin').value, (await sheet('AMAZON'))(SSR.a.m, 'item_weight').value]).toEqual(['AR', null])
  })
  it('pressed a second time it is there already: nothing is written, and there is nothing to take back', async () => {
    const l = await look(), list = [takeOf(l, 'country_of_origin')], written = () => prisma.auditLog.count({ where: { metadata: { path: ['reason'], equals: 'read-live' } } })
    await take(l, list)
    const first = await written()
    expect((await take(l, list)).body).toEqual({ saved: 0, already: 1, undo: null, problems: [] })
    expect(await written()).toBe(first)
  })
  it('🔴 a look of more than an hour ago is refused; a field that is no line, stock or a new listing never gets in', async () => {
    const l = await look()
    expect(await take({ ...l, readAt: new Date(Date.now() - 61 * 60_000).toISOString() }, [takeOf(l, 'country_of_origin')])).toMatchObject({ status: 409, body: { error: expect.stringContaining('more than an hour ago') } })
    for (const fact of ['stock_qty', 'fulfillment_availability__quantity', 'color', 'sku', 'purchasable_offer__our_price', 'recommended_browse_nodes', 'imageUrls']) expect([fact, (await take(l, [{ fact, productIds: [SSR.a.m], was: '', value: '7' }])).status]).toEqual([fact, 400])
    expect((await take(l, [{ fact: 'country_of_origin', productIds: [SSR.b.root], was: '', value: 'AR' }])).body).toMatchObject({ saved: 0, problems: [{ words: 'This size has no listing there any more.' }] })
    expect(await prisma.channelListing.count({ where: { productId: SSR.b.root, channel: 'AMAZON' } })).toBe(0)
  })
  it('who may look only with the right of the file pages cannot take over without the right to change products', async () => {
    const l = await look(); fixture.owner = false; fixture.may = new Set(['listings.flatfile.edit'])
    const r = await take(l, [takeOf(l, 'country_of_origin')])
    expect([r.status, (await sheet('AMAZON'))(SSR.a.root, 'country_of_origin').value]).toEqual([403, null])
  })
})

describe('A price', () => {
  it('🔴 is only written down: the listing keeps its own price, nothing goes out, stock is untouched', async () => {
    const l = await look(), line = l.lines.find((x) => x.kind === 'price')!
    expect(line).toMatchObject({ skus: ['SSR-A-M'], was: '40.00', there: '45.00', note: 'It follows the price of the product now. After this it keeps its own' })
    expect((await take(l, [takeOf(l, '__price')])).body).toMatchObject({ saved: 1, problems: [] })
    expect(await listing(SSR.a.m)).toMatchObject({ price: expect.objectContaining({}), followMasterPrice: false, quantity: 5 })
    expect([Number((await listing(SSR.a.m)).priceOverride), Number((await listing(SSR.a.m, 'EBAY')).price), await prisma.outboundSyncQueue.count()]).toEqual([45, 49.9, 0])
    expect((await prisma.priceChangeEvent.findMany()).map((e) => [e.source, e.reason])).toEqual([['MANUAL_OVERRIDE', expect.stringContaining('Read from AMAZON IT')]])
  })
  it('🔴 asks its own right: without it the line is shown and held, and a take is refused whole', async () => {
    const asOwner = await look(); fixture.owner = false; fixture.may = new Set(['products.edit', 'listings.flatfile.edit'])
    const l = await look()
    expect(l.lines.find((x) => x.kind === 'price')).toMatchObject({ value: null, stop: 'You may not change prices' })
    expect((await take(l, [takeOf(asOwner, '__price'), takeOf(l, 'country_of_origin')])).status).toBe(403)
    expect([(await listing(SSR.a.m)).followMasterPrice, (await sheet('AMAZON'))(SSR.a.root, 'country_of_origin').value]).toEqual([true, null])
  })
  it('🔴 a price changed after the look stays; one that waits to go out stays; one outside the limits of the product is held', async () => {
    const l = await look()
    await prisma.product.update({ where: { id: SSR.a.m }, data: { basePrice: 42 } })
    expect((await take(l, [takeOf(l, '__price')])).body).toMatchObject({ saved: 0, undo: null, problems: [{ label: 'Price, SSR-A-M', words: 'The price changed in Nexus while you looked. It stays.' }] })
    await prisma.product.update({ where: { id: SSR.a.m }, data: { basePrice: 40 } })
    const { id } = await prisma.channelListing.findFirstOrThrow({ where: { productId: SSR.a.m, channel: 'AMAZON' } })
    await prisma.outboundSyncQueue.create({ data: { productId: SSR.a.m, channelListingId: id, targetChannel: 'AMAZON', syncType: 'PRICE_UPDATE', syncStatus: 'PENDING', payload: {} } as never })
    expect((await take(l, [takeOf(l, '__price')])).body.problems).toEqual([{ label: 'Price, SSR-A-M', words: 'A new price waits to go out for this listing. It stays.' }])
    await prisma.product.update({ where: { id: SSR.a.m }, data: { minPrice: 46 } })
    expect((await look()).lines.find((x) => x.kind === 'price')?.stop).toMatch(/lowest and the highest price/)
  })
  it('a sale at Amazon stands beside the price and does not change it; another currency is never compared', async () => {
    fixture.amazon['SSR-A-M'] = amazon({ purchasable_offer: offer(45, { discounted_price: [{ schedule: [{ value_with_tax: 30 }] }] }) }); fixture.amazon['SSR-A-L'] = amazon({ purchasable_offer: offer(38, { currency: 'GBP' }) })
    expect((await look()).lines.filter((x) => x.kind === 'price').map((x) => [x.there, x.stop])).toEqual([['38.00', 'It is in GBP there, and this market sells in EUR'], ['45.00', null]])
  })
})

describe('What stands at eBay', () => {
  it('🔴 the texts and facts belong to the item, each size has its price; the same words in other code are the same', async () => {
    const l = await look('EBAY:IT')
    expect(lineOf(l)).toEqual([['Title', 1, 'Roots jacket A', 'Giacca Bosco nuova', null], ['Description', 1, '', '<p>Una giacca &egrave; calda.</p>', null], ['Closure / Fastening', 1, '', 'Zip', null], ['Price', 1, '40.00', '49.90', null], ['Price', 1, '40.00', '45.00', null]])
    expect((await take(l, [takeOf(l, 'name'), takeOf(l, 'description'), takeOf(l, 'closure_fastening')])).body).toMatchObject({ saved: 3, problems: [] })
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    fixture.ebay = item().replace('<p>Una giacca &egrave; calda.</p>', '<div>Una  giacca &#232; <b>calda</b>.</div>')
    expect((await look('EBAY:IT')).lines.filter((x) => x.kind !== 'price')).toEqual([])
  })
  it('🔴 a text inside a page theme cannot be read in: Publish would put the theme around it twice', async () => {
    fixture.ebay = item().replace('<p>Una giacca &egrave; calda.</p>', '<style>.x{color:red}</style><p>Una giacca &egrave; calda.</p>')
    expect((await look('EBAY:IT')).lines.find((x) => x.fact === 'description')).toMatchObject({ value: null, stop: expect.stringContaining('inside your page theme') })
  })
  it('🔴 a sale that runs there hides the price of every day: then no price comes in', async () => {
    fixture.ebay = item('<SellingStatus><PromotionalSaleDetails><OriginalPrice currencyID="EUR">60.0</OriginalPrice></PromotionalSaleDetails></SellingStatus>')
    expect((await look('EBAY:IT')).lines.filter((x) => x.kind === 'price').map((x) => [x.value, x.stop])).toEqual([[null, expect.stringContaining('A sale runs there now')], [null, expect.stringContaining('A sale runs there now')]])
  })
  it('🔴 a discount that Nexus sent to this item holds the prices of all its sizes too, also when it began after the look', async () => {
    const l = await look('EBAY:IT'), one = await prisma.channelListing.findFirstOrThrow({ where: { productId: SSR.a.l, channel: 'EBAY', aliasKey: '' } }), day = (n: number) => new Date(Date.now() + n * 86_400_000)
    await prisma.channelListing.updateMany({ where: { channel: 'EBAY', aliasKey: '', productId: { in: [SSR.a.root, SSR.a.m, SSR.a.l] } }, data: { externalListingId: '110000000001' } })
    await prisma.priceSale.create({ data: { name: 'Winter', how: 'PERCENT', value: 10, firstDay: day(-3), lastDay: day(3), lines: { create: { channelListingId: one.id, sku: 'SSR-A-L', channel: 'EBAY', marketplace: 'IT', currency: 'EUR', way: 'EBAY', wasPrice: 49.9, salePrice: 45, state: 'SENT' } } } })
    expect((await take(l, [takeOf(l, '__price', SSR.a.m)])).body).toMatchObject({ saved: 0, problems: [{ label: 'Price, SSR-A-M', words: expect.stringContaining('A sale runs there now') }] })
    expect((await look('EBAY:IT')).lines.filter((x) => x.kind === 'price').map((x) => x.value)).toEqual([null, null])
  })
  it('eBay that does not answer is said in its own words', async () => {
    fixture.ebay = null
    expect(await look('EBAY:IT')).toMatchObject({ stop: 'eBay did not answer.', lines: [], down: true })
  })
})

describe('Undo', () => {
  const undo = (id: string | null) => post('undo', { undo: id })
  it('🔴 puts everything back as it was: the shared texts show again, a list, a price that followed the product; and it works once', async () => {
    const before = JSON.stringify((await look()).lines), l = await look(), r = await take(l, l.lines.map((x) => ({ fact: x.fact, productIds: x.productIds, was: x.was, value: x.value! })))
    expect([r.body.problems, (await look()).lines]).toEqual([[], []])
    expect(await undo(r.body.undo)).toEqual({ status: 200, body: { back: 19, kept: 0 } })
    expect(JSON.stringify((await look()).lines)).toBe(before)
    const s = await sheet('AMAZON')
    expect([s(SSR.a.root, 'name').pinned, s(SSR.a.root, 'bulletPoints_1').pinned, s(SSR.a.m, 'material_1').pinned, (await listing(SSR.a.m)).followMasterPrice]).toEqual([false, false, false, true])
    expect(await undo(r.body.undo)).toMatchObject({ status: 410, body: { error: 'This was taken back already.' } })
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
  })
  it('🔴 what the listing held itself before comes back word for word, also a list with an empty place', async () => {
    const cell = (await sheet('AMAZON'))(SSR.a.root, 'bulletPoints_1'), own = (field: string, value: string) => ({ id: SSR.a.root, field, value, target: 'channel', contentAddress: cell.contentAcknowledgement.pin.address, contentAcknowledged: true })
    await saveEdits({ changes: [own('bulletPoints[1]', 'Uno'), own('bulletPoints[3]', 'Tre')], marketplaceContexts: [{ channel: 'AMAZON', marketplace: 'IT', accountId: SSR.account.AMAZON }] } as never, { formulaCascade: false, logger: console })
    const l = await look(), r = await take(l, [takeOf(l, 'bulletPoints', SSR.a.root)]), bullets = async () => { const s = await sheet('AMAZON'); return [1, 2, 3].map((n) => s(SSR.a.root, `bulletPoints_${n}`).value) }
    expect(await bullets()).toEqual(['Calda', 'Leggera', null])
    await undo(r.body.undo)
    expect(await bullets()).toEqual(['Uno', null, 'Tre'])
  })
  it('🔴 what somebody changed after the press stays, the rest goes back; a price asks its right here too', async () => {
    const l = await look(), r = await take(l, [takeOf(l, 'name', SSR.a.root), takeOf(l, 'country_of_origin'), takeOf(l, '__price')]), cell = (await sheet('AMAZON'))(SSR.a.root, 'name') as any
    await saveEdits({ changes: [{ id: SSR.a.root, field: cell.writeField, value: 'Typed later', target: 'channel', contentAddress: cell.contentAddress, contentAcknowledged: true }], marketplaceContexts: [{ channel: 'AMAZON', marketplace: 'IT', accountId: SSR.account.AMAZON }] } as never, { formulaCascade: false, logger: console })
    fixture.owner = false; fixture.may = new Set(['products.edit'])
    expect((await undo(r.body.undo)).status).toBe(403)
    fixture.owner = true
    expect((await undo(r.body.undo)).body).toEqual({ back: 4, kept: 1 })
    expect([(await sheet('AMAZON'))(SSR.a.root, 'name').value, (await sheet('AMAZON'))(SSR.a.root, 'country_of_origin').value, (await listing(SSR.a.m)).followMasterPrice]).toEqual(['Typed later', null, true])
  })
  it('an entry of the history that is no press of this window cannot be taken back here', async () => {
    const other = await prisma.auditLog.create({ data: { entityType: 'Product', entityId: SSR.a.root, action: 'update', before: {}, metadata: { reason: 'something else' } } })
    expect((await undo(other.id)).status).toBe(404)
  })
})
