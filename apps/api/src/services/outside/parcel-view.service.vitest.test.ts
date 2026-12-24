/**
 * Who sees what of a parcel, on real SQL (PGlite, production schema and policies, two businesses). Invented names and numbers.
 * 🔴 The goods are only for the link our own mail made. A typed number, a changed one or another business's proof shows none.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
import { parcelIsProven, parcelPageUrl, parcelProof } from './parcel-link.js'
import { readParcel } from './parcel-view.service.js'

const SECOND = 'second_business_parcel'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second business', createdByUserId: 'test', creationKey: 'second-parcel' } })
  await inside(async () => {
    const family = await db().product.create({ data: { sku: 'FAM', name: 'Giacca Prova', basePrice: '10.00' } as never })
    const size = await db().product.create({ data: { sku: 'FAM-M', name: 'Giacca Prova M', basePrice: '10.00', parentId: family.id, variantAttributes: { Size: 'M' } } as never })
    await db().productTranslation.create({ data: { productId: family.id, language: 'de', name: 'Testjacke' } })
    const house = await db().warehouse.create({ data: { code: 'T-MAIN', name: 'House', city: 'Vicenza', country: 'IT' } })
    const order = await db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: 'SECRET-ORDER-9', status: 'SHIPPED', totalPrice: '149.00', customerName: 'Jonas Probe', customerEmail: 'jonas@buyer.example.test', shippingAddress: { address1: 'Musterweg 4', city: 'Leipzig', country_code: 'DE' }, items: { create: [{ sku: 'FAM-M', quantity: 2, price: '74.50', productId: size.id }] } } as never })
    await db().shipment.create({ data: { orderId: order.id, warehouseId: house.id, carrierCode: 'MANUAL', trackingCarrier: 'BRT', trackingNumber: 'PARCEL-0001', status: 'IN_TRANSIT', shippedAt: new Date(), trackingEvents: { create: [{ occurredAt: new Date(), code: 'IN_TRANSIT', description: 'x', location: 'Bologna', source: 'SENDCLOUD', carrierRawPayload: { expected_delivery_date: '2099-01-11', name: 'Jonas Probe', address: 'Musterweg 4' } }] } } as never })
  })
}, 240_000)
afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 30_000)
beforeEach(() => { vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', 'test-only'); vi.stubEnv('NEXUS_BRANDED_TRACKING_BASE_URL', 'https://web.example.test/') })

it('🔴 a typed number shows towns and times, never the goods, a name, a street, a price or an order number', async () => {
  const parcel = await inside(() => readParcel('PARCEL-0001', undefined))
  expect(parcel).toMatchObject({ proven: false, body: { page: { goods: null, language: 'de', timeZone: 'Europe/Berlin', newDay: '2099-01-11', nowPlace: 'Bologna', places: { from: 'Vicenza', to: 'Leipzig' }, carrier: { name: 'BRT', url: expect.stringContaining('PARCEL-0001') } } } })
  expect(JSON.stringify(parcel)).not.toMatch(/Jonas|Musterweg|SECRET-ORDER|149|74\.5|FAM|Giacca|Testjacke/)
})
it('the link of our mail shows the goods in the buyer\'s language', async () => {
  const link = new URL((await inside(async () => parcelPageUrl('PARCEL-0001', 'de')))!)
  expect(link.origin + link.pathname).toBe('https://web.example.test/track/PARCEL-0001')
  expect(link.searchParams.get('lang')).toBe('de')
  const parcel = await inside(() => readParcel('PARCEL-0001', link.searchParams.get('k')))
  expect(parcel?.body.page.goods).toEqual([{ name: 'Testjacke', size: 'M', quantity: 2, image: null }])
  expect(JSON.stringify(parcel)).not.toMatch(/Jonas|Musterweg|SECRET-ORDER|149|74\.5|FAM-M/)
})
it('🔴 a proof fits one number of one business, and without a key of the server nothing is a proof', async () => {
  const proof = await inside(async () => parcelProof('PARCEL-0001'))
  expect(await inside(async () => parcelIsProven('PARCEL-0002', proof))).toBe(false)
  expect(await inside(async () => parcelIsProven('PARCEL-0001', proof), SECOND)).toBe(false)
  for (const wrong of [undefined, null, '', 'x', ['a'], `${proof}x`]) expect(await inside(async () => parcelIsProven('PARCEL-0001', wrong))).toBe(false)
  // The key of the unsubscribe links is no key here: mails of the first kind of those links carried the start of it.
  vi.stubEnv('NEXUS_PUBLIC_LINK_SECRET', ''); vi.stubEnv('NEXUS_UNSUBSCRIBE_SECRET', 'test-only')
  expect(await inside(async () => [parcelProof('PARCEL-0001'), parcelIsProven('PARCEL-0001', proof)])).toEqual([null, false])
  expect(new URL((await inside(async () => parcelPageUrl('PARCEL-0001', 'it')))!).searchParams.has('k')).toBe(false)
})
it('a second business\'s link carries its business, and never finds the first one\'s parcel', async () => {
  expect(new URL((await inside(async () => parcelPageUrl('PARCEL-0001', 'fr'), SECOND))!).pathname).toBe(`/track/w.${SECOND}.PARCEL-0001`)
  expect(await inside(() => readParcel('PARCEL-0001', undefined), SECOND)).toBeNull()
})
