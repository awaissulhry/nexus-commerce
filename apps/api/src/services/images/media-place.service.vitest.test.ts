import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/** Images server — the places with their state words, and the photos on sale, read from stand-in channels: what was not
 *  read is never "Same", a failed read keeps the last good one, one colour is never taken for another. */
const f = vi.hoisted(() => ({ db: null as any, files: new Map<string, Buffer>(), observed: 0, fail: null as null | Error, broken: null as null | string, catalog: {} as Record<string, Array<{ slot: string; url: string; width: number; height: number }>>, ebay: '' }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  f.db = await formulaDatabase()
  return { default: f.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../amazon-publish-gate.service.js', async original => ({ ...await original<object>(), getAmazonPublishMode: () => 'live' }))
vi.mock('./amazon-media-client.js', async original => ({ ...await original<object>(), amazonMediaClient: async () => ({ marketplaceId: 'MP', sellerId: 'S', patch: vi.fn(), observe: async (item: any) => {
  f.observed++
  if (f.fail) throw f.fail
  if (f.broken === item.sku) throw new Error('Amazon 404: NOT_FOUND: SKU not found')
  return { asin: item.asin, productType: 'COAT', slots: {}, supported: [], catalog: f.catalog[item.sku] ?? [], catalogError: null }
} }) }))
vi.mock('../pim/studio-publication-ebay.js', () => ({ requestLiveItem: async () => ({ ack: 'Success', raw: f.ebay }) }))
vi.mock('../cloudinary.service.js', async original => ({ ...await original<object>(), isCloudinaryConfigured: () => true, uploadBufferToCloudinary: async () => ({ url: `https://cdn.example/stored-${++f.observed}.jpg`, publicId: `stored-${f.observed}`, width: 1600, height: 1600, bytes: 300_000 }) }))
vi.mock('../shopify/media-library.service.js', async original => ({ ...await original<object>(), defaultShopifyMediaAccount: async () => null }))
vi.mock('./photo-derive.service.js', () => ({ derivePhoto: vi.fn(), readPhotoBytes: async (url: string) => { const b = f.files.get(url); if (!b) throw new Error('404'); return b } }))

import prisma from '../../db.js'
import './amazon-media-client.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, type MediaFamilyIds } from '../../test-support/media-family.js'
import { askLiveRead, refreshLivePlace } from './media-live.service.js'
import { bringInLivePhotos } from './media-bring-in.service.js'
import { mediaPlace, mediaPlaces, photosIn } from './media-place.service.js'
import { applyMediaPlanOps } from './media-plan.service.js'

const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const scoped = <T>(work: () => Promise<T>) => as(LEGACY_WORKSPACE_ID, work)
let ids: MediaFamilyIds
const p: Record<string, string> = {}
const key = () => `LISTING:AMAZON:GLOBAL:${ids.amazon}:`, ebayKey = () => `LISTING:EBAY:IT:${ids.ebay}:`
const jacket = (colour: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600"><rect width="1600" height="1600" fill="#f4f4f4"/><path d="M500 300 L1100 300 L1400 700 L1250 850 L1150 700 L1150 1400 L450 1400 L450 700 L350 850 L200 700 Z" fill="${colour}"/></svg>`)).jpeg({ quality: 92 }).toBuffer()
const words = async (name: string) => (await scoped(() => mediaPlaces(ids.root))).places.find(x => x.name === name)!.photos

beforeAll(async () => {
  await scoped(async () => {
    const family = await makeMediaFamily(prisma); ids = family.ids
    for (const [name, colour] of [['black', '#222222'], ['brown', '#4a2f22'], ['yellow', '#d8c020']] as const) {
      const buffer = await jacket(colour); f.files.set(`https://cdn.example/${name}.jpg`, buffer)
      f.files.set(`https://m.media-amazon.example/${name}.jpg`, await sharp(buffer).resize(500).jpeg({ quality: 70 }).toBuffer())
      p[name] = await family.photo(name)
    }
    await applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [p.brown] }, { op: 'insert', set: 'value:color:black', assetIds: [p.black] }, { op: 'insert', set: 'value:color:yellow', assetIds: [p.yellow] }] }, null)
  })
}, 120_000)
afterAll(async () => { await f.db?.close() })
const on = (name: string, slot = 'MAIN') => ({ slot, url: `https://m.media-amazon.example/${name}.jpg`, width: 500, height: 500 })
const readNow = async (k: string, market = 'IT') => { await scoped(async () => { await prisma.mediaLiveRead.deleteMany({ where: { placeKey: k, market } }); await prisma.mediaLiveRead.create({ data: { productId: ids.root, placeKey: k, market, state: 'READING', askedAt: new Date() } }) }); return scoped(() => refreshLivePlace(ids.root, k, market)) }

describe('places and photos on sale', () => {
  it('a place that was never read says so: no "same", no number', async () => {
    expect(await words('Amazon · all markets')).toEqual({ tone: 'unknown', words: 'Not read yet', changed: 0 })
    const place = await scoped(() => mediaPlace(ids.root, { key: key() }))
    expect(place.live).toMatchObject({ state: 'NEVER', readAt: null, different: 0, rows: [] })
    expect(place.rows.find(r => r.sku === 'TEST-STORM-YL-M')!.slots).toEqual([{ slot: 'MAIN', assetId: p.yellow }, { slot: 'PT01', assetId: p.brown }])
    expect((await scoped(() => mediaPlaces(ids.root))).canPublish).toBe(0)
  })
  it('every photo is there: Live; another colour on sale is "changed", with the photo it is', async () => {
    f.catalog = { 'TEST-STORM': [on('brown')], 'TEST-STORM-BK-M': [on('black'), on('brown', 'PT01')], 'TEST-STORM-BK-L': [on('black'), on('brown', 'PT01')], 'TEST-STORM-YL-M': [on('yellow'), on('brown', 'PT01')] }
    await readNow(key())
    const market = (await scoped(() => mediaPlaces(ids.root))).places.find(x => x.name === 'Amazon · IT')!
    expect(market.photos).toEqual({ tone: 'live', words: 'Live', changed: 0 })
    f.catalog['TEST-STORM-BK-L'] = [on('brown'), on('brown', 'PT01')]
    await readNow(key())
    const place = await scoped(() => mediaPlace(ids.root, { key: key(), market: 'IT' }))
    expect(place.photos).toEqual({ tone: 'changed', words: '1 changed', changed: 1 })
    expect(place.live.rows.find(r => r.sku === 'TEST-STORM-BK-L')!.slots[0]).toMatchObject({ slot: 'MAIN', match: 'DIFFERENT', words: 'Old photo: brown' })
    // Amazon DE was not read: it knows nothing, although it is the same account.
    expect(await words('Amazon · DE')).toMatchObject({ tone: 'unknown', words: 'Not read yet' })
  })
  it('one SKU that Amazon could not answer is "not known", with Amazon\'s words; the others are compared', async () => {
    f.broken = 'TEST-STORM-YL-M'
    const read = await readNow(key()); f.broken = null
    expect(read.error).toContain('1 of 4 SKUs could not be read')
    const row = (await scoped(() => mediaPlace(ids.root, { key: key(), market: 'IT' }))).live.rows.find(r => r.sku === 'TEST-STORM-YL-M')!
    expect(row.error).toContain('SKU not found')
    expect(row.slots.every(s => s.match === 'NOT_KNOWN')).toBe(true)
  })
  it('a read that fails keeps the last good photos and their time, and says why', async () => {
    const good = await readNow(key())
    f.fail = new Error('Amazon 503: the service is not available')
    const read = await scoped(() => refreshLivePlace(ids.root, key(), 'IT')); f.fail = null
    expect(read).toMatchObject({ state: 'FAILED', readAt: good.readAt, error: 'Amazon 503: the service is not available' })
    expect(read.rows).toEqual(good.rows)
  })
  it('"read again" twice, or a moment after a read, asks the channel once', async () => {
    await readNow(key()); const before = f.observed
    expect(await scoped(() => askLiveRead(ids.root, { key: key(), market: 'IT' }))).toMatchObject({ started: false, state: 'OK' })
    expect(f.observed).toBe(before)
    const asks = await scoped(() => Promise.all([askLiveRead(ids.root, { key: key(), market: 'DE' }), askLiveRead(ids.root, { key: key(), market: 'DE' })]))
    expect(asks.filter(a => a.started)).toHaveLength(1)
    await vi.waitFor(async () => expect((await scoped(() => prisma.mediaLiveRead.findFirst({ where: { placeKey: key(), market: 'DE' } })))?.state).toBe('OK'), { timeout: 5000 })
    await expect(scoped(() => askLiveRead(ids.root, { key: key(), market: 'FR' }))).rejects.toThrow(/no listing of this product on FR/)
  })
  it('eBay: the seller\'s address is the proof, colour by colour', async () => {
    f.ebay = `<GetItemResponse><Item><PictureDetails><ExternalPictureURL>https://cdn.example/brown.jpg</ExternalPictureURL><PictureURL>https://i.ebayimg.example/a.jpg</PictureURL></PictureDetails><Variations><Pictures><VariationSpecificName>Colore</VariationSpecificName>
      <VariationSpecificPictureSet><VariationSpecificValue>Nero</VariationSpecificValue><PictureURL>https://i.ebayimg.example/b.jpg</PictureURL></VariationSpecificPictureSet>
      <VariationSpecificPictureSet><VariationSpecificValue>Giallo</VariationSpecificValue><ExternalPictureURL>https://cdn.example/yellow.jpg</ExternalPictureURL><PictureURL>https://i.ebayimg.example/c.jpg</PictureURL></VariationSpecificPictureSet></Pictures></Variations></Item></GetItemResponse>`
    await readNow(ebayKey(), '')
    const rows = (await scoped(() => mediaPlace(ids.root, { key: ebayKey() }))).live.rows
    expect(rows.map(r => [r.row, r.slots.map(s => s.match)])).toEqual([['common', ['SAME']], ['value:color:black', ['NOT_KNOWN']], ['value:color:yellow', ['SAME']]])
    expect(await words('eBay · IT')).toMatchObject({ tone: 'unknown', words: '1 not known' })
  })
  it('one photo of a colour is one photo, however many sizes show it; a size that shows another one counts by itself', () => {
    const slot = (words: string, match = 'DIFFERENT') => ({ slot: 'MAIN', url: 'u', width: null, height: null, match: match as 'SAME', words }), row = (id: string, value: string, s: ReturnType<typeof slot>) => ({ row: id, label: id, productId: id, sku: id, value, error: null, slots: [s] })
    const rows = [row('sku:a', 'color:black', slot('Old photo: brown')), row('sku:b', 'color:black', slot('Old photo: brown')), row('sku:c', 'color:black', slot('Not on sale yet')), row('sku:d', 'color:yellow', slot('Old photo: brown')), row('sku:e', 'color:yellow', slot('Same', 'SAME'))]
    expect(photosIn(rows, 'DIFFERENT')).toBe(3)
    expect(photosIn(rows, 'SAME')).toBe(1)
  })
  it('a market with its own photos waits for the ZIP; it cannot be sent', async () => {
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'LISTING', channel: 'AMAZON', marketplace: 'DE', accountId: ids.amazon, marketOnly: true }, ops: [{ op: 'replace', set: 'value:color:black', assetIds: [p.yellow] }] }, null))
    f.catalog['TEST-STORM-BK-L'] = [on('black'), on('brown', 'PT01')]
    await readNow(key(), 'DE')
    const de = (await scoped(() => mediaPlaces(ids.root))).places.find(x => x.name === 'Amazon · DE')!
    expect(de).toMatchObject({ ownPhotos: true, canSend: false, photos: { tone: 'changed', words: '1 waits for the ZIP', changed: 1 } })
    expect(de.why).toContain('get the ZIP')
  })
  it('"Bring in live photos": what the library holds is answered, what it lacks is stored once, and nothing is placed', async () => {
    f.files.set('https://m.media-amazon.example/green.jpg', await jacket('#1f6b3a'))
    f.catalog = { 'TEST-STORM': [], 'TEST-STORM-BK-M': [on('black'), on('green', 'PT01')], 'TEST-STORM-BK-L': [on('black'), on('green', 'PT01')], 'TEST-STORM-YL-M': [on('yellow')] }
    await expect(scoped(() => bringInLivePhotos(ids.root, { key: ebayKey().replace(':IT:', ':XX:') }, null))).rejects.toThrow(/not one of the product/)
    await readNow(key())
    const plans = () => scoped(() => prisma.productMediaPlan.findMany({ select: { plan: true }, orderBy: { id: 'asc' } })), before = await plans()
    const answer = await scoped(() => bringInLivePhotos(ids.root, { key: key(), market: 'IT' }, null))
    expect(answer).toMatchObject({ failed: [], added: [expect.any(String)], photos: { 'https://m.media-amazon.example/black.jpg': p.black, 'https://m.media-amazon.example/yellow.jpg': p.yellow } })
    expect(answer.photos['https://m.media-amazon.example/green.jpg']).toBe(answer.added[0])
    expect((await scoped(() => bringInLivePhotos(ids.root, { key: key(), market: 'IT' }, null))).added).toEqual([])
    expect(await plans()).toEqual(before)
  })
  it('another business sees none of it', async () => {
    const user = await scoped(() => prisma.userProfile.create({ data: { email: 'other@example.test', displayName: 'Other' } as never }))
    await scoped(() => prisma.workspace.create({ data: { id: 'other_business', name: 'Other', createdByUserId: user.id, creationKey: 'other' } as never }))
    await expect(as('other_business', () => mediaPlaces(ids.root))).rejects.toThrow()
    expect(await as('other_business', () => prisma.mediaLiveRead.count())).toBe(0)
  })
})
