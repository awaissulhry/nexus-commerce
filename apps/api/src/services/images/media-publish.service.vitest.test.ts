import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Images server — "Publish photos" as a job, on the real schema. Every channel is a stand-in at its client: no request
 *  leaves this machine (a real fetch fails the file). */
const f = vi.hoisted(() => ({ db: null as any, amazon: {} as Record<string, { slots: Record<string, string>; answer?: any; throws?: Error; test?: any }>, sent: [] as Array<{ sku: string; patches: any[] }>, during: null as null | ((sku: string) => Promise<void>),
  ebay: '', preview: vi.fn(), select: vi.fn(), submit: vi.fn(), result: vi.fn(), shopify: { media: [] as Array<{ id: string; url: string; alt: string }>, mode: 'live', uploads: 0, writes: [] as string[], variants: {} as Record<string, string[]> } }))
vi.mock('@nexus/database', async () => {
  const { concurrentDatabase, concurrentDatabaseUrl } = await import('../../test-support/concurrent-database.js')
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  // scripts/run-real-postgres-tests.mjs runs this file on PostgreSQL, where the "same moment" tests really race.
  f.db = concurrentDatabaseUrl() ? await concurrentDatabase() : await formulaDatabase()
  return { default: f.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../amazon-publish-gate.service.js', async original => ({ ...await original<object>(), getAmazonPublishMode: () => 'live' }))
vi.mock('../ebay-publish-gate.service.js', async original => ({ ...await original<object>(), getEbayPublishMode: () => 'live' }))
vi.mock('../shopify-publish-gate.service.js', async original => ({ ...await original<object>(), getShopifyPublishMode: () => f.shopify.mode }))
vi.mock('./amazon-media-client.js', async original => ({ ...await original<object>(), amazonMediaWriteRefusal: () => null, amazonMediaClient: async () => ({ marketplaceId: 'MP-IT', sellerId: 'S',
  observe: async (item: any) => ({ asin: item.asin, productType: 'COAT', slots: f.amazon[item.sku]?.slots ?? {}, supported: ['MAIN', 'PT01', 'PT02', 'PT03', 'SWCH'], catalog: Object.entries(f.amazon[item.sku]?.slots ?? {}).map(([slot, url]) => ({ slot, url, width: 1600, height: 1600 })), catalogError: null }),
  patch: async (sku: string, _type: string, patches: any[], test: boolean) => {
    const own = f.amazon[sku] ??= { slots: {} }
    if (test) return own.test ?? { status: 'VALID', issues: [] }
    f.sent.push({ sku, patches }); await f.during?.(sku)
    if (own.throws) throw own.throws
    if (!own.answer || own.answer.status === 'ACCEPTED') for (const p of patches) { const slot = p.path.includes('main_product') ? 'MAIN' : `PT0${p.path.match(/_(\d)$/)?.[1]}`; if (p.op === 'delete') delete own.slots[slot]; else own.slots[slot] = p.value[0].media_location }
    return own.answer ?? { status: 'ACCEPTED', submissionId: `sub-${sku}`, issues: [] }
  } }) }))
vi.mock('../pim/studio-publication.service.js', () => ({ previewStudioPublication: f.preview, previewStudioPublicationSelection: f.select, submitStudioPublication: f.submit, studioPublicationResult: f.result }))
vi.mock('../pim/studio-publication-ebay.js', () => ({ requestLiveItem: async () => ({ ack: 'Success', raw: f.ebay }) }))
vi.mock('../pim/channel-specs/shopify.js', () => ({ readShopifyMappingSchema: async () => ({ locales: [{ locale: 'it', primary: true }, { locale: 'de', primary: false }], native: { scopes: ['write_products', 'write_files', 'write_translations'] } }) }))
vi.mock('../shopify/admin-client.js', async original => ({ ...await original<object>(), shopifyAdmin: async () => ({ graphql: async (query: string, v: any = {}) => {
  const page = (nodes: any[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } }), name = query.match(/(?:query|mutation)\s+(\w+)/)![1]
  const node = (m: any) => ({ id: m.id, alt: m.alt, mediaContentType: 'IMAGE', status: 'READY', image: { url: m.url, width: 1600, height: 1600 }, preview: { image: { url: m.url, width: 1600, height: 1600 } } })
  if (name === 'NexusLivePhotos' || name === 'NexusInformationMedia') return { product: { id: v.id, media: page(f.shopify.media.map(node)) } }
  if (name === 'NexusLiveVariantPhotos') return { product: { variants: page([]) } }
  if (name === 'NexusInformationMediaVariants') return { product: { variants: page([]) } }
  if (name === 'NexusImage') { const file = (f.shopify as any)[v.query]; return { files: { nodes: file ? [{ id: file.id, fileStatus: 'READY' }] : [] } } }
  if (name === 'NexusImageCreate') { f.shopify.uploads++; const id = `gid://shopify/MediaImage/${100 + f.shopify.uploads}`; (f.shopify as any)[id] = (f.shopify as any)[`filename:${v.files[0].filename}`] = { id, url: v.files[0].originalSource, alt: v.files[0].alt }; return { fileCreate: { files: [{ id, fileStatus: 'READY' }], userErrors: [] } } }
  if (name === 'NexusInformationFileReferences') { f.shopify.writes.push(name); for (const x of v.files) { if (x.referencesToAdd) f.shopify.media.push((f.shopify as any)[x.id]); if (x.referencesToRemove) f.shopify.media = f.shopify.media.filter(m => m.id !== x.id) } return { fileUpdate: { userErrors: [], files: [] } } }
  if (name === 'NexusInformationReorder') { f.shopify.writes.push(name); for (const m of v.moves) { const i = f.shopify.media.findIndex(x => x.id === m.id), [item] = f.shopify.media.splice(i, 1); f.shopify.media.splice(Number(m.newPosition), 0, item) } return { productReorderMedia: { job: { id: 'job' }, mediaUserErrors: [], userErrors: [] } } }
  if (name === 'NexusStoreFile') { const file = (f.shopify as any)[v.id]; return { node: file ? { id: file.id, fileStatus: 'READY', alt: file.alt } : null } }
  if (name === 'NexusSheetVariantMedia') return { productVariant: { id: v.id, product: { id: 'gid://shopify/Product/9001' }, media: page((f.shopify.variants[v.id] ?? []).map(id => ({ id }))) } }
  if (name === 'NexusSheetVariantDetach') { for (const m of v.media) f.shopify.variants[m.variantId] = (f.shopify.variants[m.variantId] ?? []).filter(id => !m.mediaIds.includes(id)); return { productVariantDetachMedia: { userErrors: [] } } }
  if (name === 'NexusSheetVariantAppend') { for (const m of v.media) f.shopify.variants[m.variantId] = [...(f.shopify.variants[m.variantId] ?? []), ...m.mediaIds]; return { productVariantAppendMedia: { userErrors: [] } } }
  if (name === 'NexusInformationMediaJob') return { job: { id: 'job', done: true } }
  throw new Error(`not expected here: ${name}`)
} }) }))
vi.mock('./photo-derive.service.js', () => ({ readPhotoBytes: async () => { throw new Error('no web here') }, derivePhoto: vi.fn() }))

import prisma from '../../db.js'
// Loaded before the worker asks for it from several lines at once, so every line gets the stand-in.
import './amazon-media-client.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, type MediaFamilyIds } from '../../test-support/media-family.js'
import { refreshLivePlace } from './media-live.service.js'
import { applyMediaPlanOps } from './media-plan.service.js'
import { confirmSentPhotos, processPhotoPublishes, readPhotoPublish, retryPhotoPublish, startPhotoPublish, stopPhotoPublish } from './media-publish.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let ids: MediaFamilyIds
const p: Record<string, string> = {}
const web = vi.fn(async () => { throw new Error('a real request was made') })
const amazon = () => `LISTING:AMAZON:GLOBAL:${ids.amazon}:`, ebay = () => `LISTING:EBAY:IT:${ids.ebay}:`, shopify = () => `LISTING:SHOPIFY:GLOBAL:${ids.shopify}:`
let n = 0
const press = (places: Array<string | { key: string; seen?: string; takeOff?: boolean }>, requestKey = `press-${++n}`) => scoped(() => startPhotoPublish(ids.root, { requestKey, places: places.map(x => typeof x === 'string' ? { key: x } : x) }, 'user-1'))
const work = () => scoped(() => processPhotoPublishes())
const read = (id: string) => scoped(() => readPhotoPublish(ids.root, id))
const by = (run: Awaited<ReturnType<typeof read>>) => Object.fromEntries(run.lines.map(l => [l.sku, l.status]))
const url = (name: string) => `https://cdn.example/${name}.jpg`

beforeAll(async () => {
  vi.stubGlobal('fetch', web)
  await scoped(async () => {
    const family = await makeMediaFamily(prisma); ids = family.ids
    for (const name of ['cover', 'black', 'yellow', 'late']) p[name] = await family.photo(name)
    await applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [p.cover] }, { op: 'insert', set: 'value:color:black', assetIds: [p.black] }, { op: 'insert', set: 'value:color:yellow', assetIds: [p.yellow] }] }, null)
  })
}, 120_000)
/** eBay's answer to a read: its gallery, by the seller's own addresses. */
const ebayShows = (...names: string[]) => { f.ebay = `<?xml version="1.0"?><GetItemResponse><Ack>Success</Ack><Item><ItemID>110000000001</ItemID><PictureDetails>${names.map((n, i) => `<PictureURL>https://i.ebayimg.example/${i}.jpg</PictureURL>`).join('')}${names.map(n => `<ExternalPictureURL>${url(n)}</ExternalPictureURL>`).join('')}</PictureDetails></Item></GetItemResponse>` }
beforeEach(async () => {
  ebayShows('cover'); f.amazon = {}; f.sent.length = 0; f.during = null; f.shopify.writes.length = 0
  for (const mock of [f.preview, f.select, f.submit, f.result]) mock.mockReset()
  await scoped(async () => { await prisma.mediaPublishLine.deleteMany({}); await prisma.mediaPublishRun.deleteMany({}); await prisma.channelListing.updateMany({ data: { syncPaused: false, offerClosedAt: null, listingStatus: 'ACTIVE' } as never }) })
})
afterAll(async () => { vi.unstubAllGlobals(); await f.db?.close() })

describe('Amazon', () => {
  it('the press answers at once with one line per SKU and sends nothing; the worker sends each SKU its own colour', async () => {
    const run = await press([amazon()])
    expect(run).toMatchObject({ status: 'WAITING', total: 4, counts: { WAITING: 4 } })
    expect(f.sent).toEqual([])
    expect(await work()).toBe(1)
    const done = await read(run.id)
    expect(done).toMatchObject({ status: 'DONE', counts: { SENT: 4 } })
    const main = (sku: string) => f.sent.find(s => s.sku === sku)!.patches[0].value[0].media_location
    expect([main('TEST-STORM-BK-M'), main('TEST-STORM-YL-M')]).toEqual([url('black'), url('yellow')])
    // The same photos again: read, found the same, not sent.
    const again = await press([amazon()]); f.sent.length = 0; await work()
    expect((await read(again.id)).counts.SAME).toBe(4)
    expect(f.sent).toEqual([])
  })
  it('the same press twice sends once, also at the same moment; a second press while it runs starts nothing', async () => {
    const [a, b] = await Promise.all([press([amazon()], 'one-press'), press([amazon()], 'one-press')])
    expect(a.id).toBe(b.id)
    expect((await press([amazon()])).id).toBe(a.id)
    expect(await scoped(() => prisma.mediaPublishRun.count())).toBe(1)
    await work(); await work()
    expect(f.sent).toHaveLength(4)
  })
  it('one SKU fails with Amazon\'s own words, the others go; "try again" sends only that one', async () => {
    f.amazon['TEST-STORM-YL-M'] = { slots: {}, answer: { status: 'INVALID', issues: [{ severity: 'ERROR', code: '1', message: 'We could not open the image for slot PT04.' }] } }
    const run = await press([amazon()]); await work()
    const first = await read(run.id)
    expect(first.counts).toMatchObject({ SENT: 3, FAILED: 1 })
    expect(first.lines.find(l => l.status === 'FAILED')).toMatchObject({ sku: 'TEST-STORM-YL-M', message: 'We could not open the image for slot PT04.', canRetry: true })
    delete f.amazon['TEST-STORM-YL-M'].answer; f.sent.length = 0
    await scoped(() => retryPhotoPublish(ids.root, run.id)); await work()
    expect(f.sent.map(s => s.sku)).toEqual(['TEST-STORM-YL-M'])
    expect((await read(run.id)).counts.SENT).toBe(4)
    await expect(scoped(() => retryPhotoPublish(ids.root, run.id))).rejects.toThrow(/nothing to try again/)
  })
  it('"stop the rest" sends no more SKU; what was sent stays sent', async () => {
    const run = await press([amazon()])
    // The three SKUs that are on their way wait until the stop is written; the fourth still waits for its turn.
    let stopping: Promise<unknown> | null = null
    f.during = async () => { await (stopping ??= scoped(() => stopPhotoPublish(ids.root, run.id))) }
    await work()
    const done = await read(run.id)
    expect(done.status).toBe('STOPPED')
    expect(done.counts.STOPPED).toBeGreaterThan(0)
    expect(f.sent.length).toBe(4 - done.counts.STOPPED)
    await work()
    expect(f.sent.length).toBe(4 - done.counts.STOPPED)
  })
  it('photos changed after the press are never sent unseen; the next try sends the new ones', async () => {
    const run = await press([amazon()])
    const edit = await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'value:color:black', assetIds: [p.late], index: 0 }] }, null))
    await work()
    const done = await read(run.id)
    expect(by(done)).toMatchObject({ 'TEST-STORM-BK-M': 'FAILED', 'TEST-STORM-BK-L': 'FAILED', 'TEST-STORM-YL-M': 'SENT' })
    expect(done.lines.find(l => l.sku === 'TEST-STORM-BK-M')!.message).toContain('changed after you pressed')
    f.sent.length = 0; await scoped(() => retryPhotoPublish(ids.root, run.id)); await work()
    expect(f.sent.map(s => s.patches[0].value[0].media_location)).toEqual([url('late'), url('late')])
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: edit.undo }, null))
  })
  it('a paused, an ended and a never published listing get no photos, with the reason', async () => {
    const listing = (productId: string, data: object, only?: string) => scoped(() => prisma.channelListing.updateMany({ where: { productId, channel: 'AMAZON', ...(only ? { marketplace: only } : {}) }, data: data as never }))
    // Paused in one market is enough: Amazon shows one photo set in all of them. Ended in one market is not.
    await listing(ids.bm, { syncPaused: true }, 'IT'); await listing(ids.bl, { listingStatus: 'ENDED' }); await listing(ids.ym, { listingStatus: 'ENDED' }, 'DE')
    const run = await press([amazon()]); await work()
    const done = await read(run.id)
    expect(by(done)).toMatchObject({ 'TEST-STORM-BK-M': 'FAILED', 'TEST-STORM-BK-L': 'FAILED', 'TEST-STORM-YL-M': 'SENT' })
    expect(done.lines.find(l => l.sku === 'TEST-STORM-BK-M')!.message).toContain('sync is paused')
    expect(done.lines.find(l => l.sku === 'TEST-STORM-BK-L')!.message).toContain('ended on the channel')
    expect(f.sent.map(s => s.sku)).not.toContain('TEST-STORM-BK-M')
  })
  it('a send that waited too long is not sent any more', async () => {
    const run = await press([amazon()])
    await scoped(() => prisma.$executeRaw`UPDATE "MediaPublishLine" SET "updatedAt" = now() - interval '45 minutes'`)
    await work()
    expect((await read(run.id)).counts.FAILED).toBe(4)
    expect(f.sent).toEqual([])
  })
  it('a lost answer is "unknown", never "sent"; the photos seen on sale later make it live', async () => {
    f.amazon['TEST-STORM-BK-M'] = { slots: {}, throws: new Error('socket hang up') }
    const run = await press([amazon()]); await work()
    expect(by(await read(run.id))).toMatchObject({ 'TEST-STORM-BK-M': 'UNKNOWN', 'TEST-STORM-BK-L': 'SENT' })
    f.amazon['TEST-STORM-BK-M'].slots = { MAIN: url('black'), PT01: url('cover') }
    f.amazon['TEST-STORM-BK-L'].slots = { MAIN: url('late'), PT01: url('cover') }
    await scoped(() => prisma.$executeRaw`UPDATE "MediaPublishLine" SET "sentAt" = now() - interval '3 minutes' WHERE "sentAt" IS NOT NULL`)
    await scoped(() => confirmSentPhotos())
    // BK-L shows another photo than the one sent: it stays "sent" until its photo is seen.
    expect(by(await read(run.id))).toMatchObject({ 'TEST-STORM-BK-M': 'LIVE', 'TEST-STORM-BK-L': 'SENT', 'TEST-STORM-YL-M': 'LIVE' })
  })
  it('a worker that died before the send goes on; after the send it does not send again', async () => {
    const run = await press([amazon()])
    const [first, second] = await scoped(() => prisma.mediaPublishLine.findMany({ where: { runId: run.id }, orderBy: { sku: 'asc' } }))
    await scoped(async () => {
      await prisma.mediaPublishLine.update({ where: { id: first.id }, data: { status: 'SENDING', sentAt: new Date() } })
      await prisma.mediaPublishLine.update({ where: { id: second.id }, data: { status: 'SENDING' } })
      await prisma.mediaPublishRun.update({ where: { id: run.id }, data: { status: 'WORKING', leaseToken: 'dead', leaseUntil: new Date(Date.now() - 1000) } })
    })
    await work()
    const done = by(await read(run.id))
    expect(done[first.sku]).toBe('UNKNOWN'); expect(done[second.sku]).toBe('SENT')
    expect(f.sent.map(s => s.sku)).not.toContain(first.sku)
  })
})

describe('photos that a channel has and the plan does not know (03-3)', () => {
  const held = (sku: string) => { f.amazon[sku] = { slots: { MAIN: url('old'), PT02: url('by-hand'), SWCH: url('dot') } } }
  const took = () => f.sent.flatMap(s => s.patches.filter(p => p.op === 'delete').map(p => p.path.split('/').pop()))
  it('Amazon: a swatch and a photo in a slot my plan leaves empty stay, and the line names them', async () => {
    held('TEST-STORM-BK-M')
    const run = await press([amazon()]); await work()
    const line = (await read(run.id)).lines.find(l => l.sku === 'TEST-STORM-BK-M')!
    expect(took()).toEqual([])
    expect(line).toMatchObject({ status: 'SENT', message: expect.stringContaining('Amazon has a photo in slot 2 and a colour swatch here, your plan has none. They stay on sale.') })
  })
  it('Amazon: they go when a person ticks "Take them off", also when nothing else is new', async () => {
    held('TEST-STORM-BK-M')
    await press([{ key: amazon(), takeOff: true }]); await work()
    expect(took().sort()).toEqual(['other_product_image_locator_2', 'swatch_product_image_locator'])
  })
  it('eBay: nothing is sent while eBay shows a photo Nexus does not know; with the tick it goes', async () => {
    ebayShows('cover', 'by-hand')
    f.preview.mockResolvedValue({ id: 'review-9', issues: [], changes: [{ id: JSON.stringify(['parent', 'pictures']), field: 'pictures', label: 'Gallery', status: 'CHANGED', selectable: true }], scope: {}, rows: [] })
    f.select.mockResolvedValue({ token: 'tok' }); f.submit.mockResolvedValue({ status: 'ACCEPTED', results: [] })
    const run = await press([ebay()]); await work()
    expect((await read(run.id)).lines[0]).toMatchObject({ status: 'FAILED', message: expect.stringContaining('eBay shows 1 photo that Nexus does not know') })
    expect(f.submit).not.toHaveBeenCalled()
    const again = await press([{ key: ebay(), takeOff: true }]); await work()
    expect((await read(again.id)).lines[0].status).toBe('SENT')
    expect(f.submit).toHaveBeenCalledTimes(1)
  })
})

describe('eBay', () => {
  const photoId = (field: string) => JSON.stringify(['parent', field])
  const change = (field: string, status: string, extra = {}) => ({ id: photoId(field), field: 'pictures', label: 'Gallery', status, selectable: status !== 'SAME', ...extra })
  it('ticks only the photo changes of the studio\'s own review; price, stock and texts stay', async () => {
    f.preview.mockResolvedValue({ id: 'review-1', issues: [], changes: [change('pictures', 'CHANGED'), { id: photoId('price'), field: 'price', label: 'Price', status: 'CHANGED', selectable: true }], scope: {}, rows: [] })
    f.select.mockResolvedValue({ token: 'tok' }); f.submit.mockResolvedValue({ status: 'ACCEPTED', results: [] })
    const { isPhotoChangeId } = await import('@nexus/shared/studio-publication')
    const run = await press([ebay()]); await work()
    const ticked = f.select.mock.calls[0]?.[2].selectedIds as string[]
    expect(ticked.every(isPhotoChangeId)).toBe(true)
    expect(ticked).toEqual([photoId('pictures')])
    expect(await read(run.id)).toMatchObject({ total: 1, counts: { SENT: 1 } })
    expect(f.submit).toHaveBeenCalledTimes(1)
  })
  it('says eBay\'s words when it refuses, and sends nothing when the photos are the same', async () => {
    f.preview.mockResolvedValue({ id: 'review-2', issues: [], changes: [change('pictures', 'CHANGED')], scope: {}, rows: [] }); f.select.mockResolvedValue({ token: 'tok' })
    f.submit.mockResolvedValue({ status: 'FAILED', results: [{ status: 'FAILED', message: 'The picture is smaller than 500 pixels.' }] })
    const run = await press([ebay()]); await work()
    expect((await read(run.id)).lines[0]).toMatchObject({ status: 'FAILED', message: 'The picture is smaller than 500 pixels.' })
    f.preview.mockResolvedValue({ id: 'review-3', issues: [], changes: [change('pictures', 'SAME')], scope: {}, rows: [] }); f.submit.mockClear()
    const same = await press([ebay()]); await work()
    expect((await read(same.id)).lines[0].status).toBe('SAME')
    expect(f.submit).not.toHaveBeenCalled()
  })
})

describe('Shopify', () => {
  const seen = async () => (await scoped(async () => { await prisma.mediaLiveRead.deleteMany({ where: { placeKey: shopify() } }); await prisma.mediaLiveRead.create({ data: { productId: ids.root, placeKey: shopify(), state: 'READING', askedAt: new Date() } }); return refreshLivePlace(ids.root, shopify(), '') })).digest!
  beforeEach(() => { f.shopify.mode = 'live'; f.shopify.media = [{ id: 'gid://shopify/MediaImage/1', url: 'https://cdn.shopify.example/old.jpg', alt: 'Old' }] })
  it('sends nothing until the person saw what is in the shop now', async () => {
    await expect(press([shopify()])).rejects.toThrow(/Read the photos on sale first/)
    const digest = await seen()
    f.shopify.media.push({ id: 'gid://shopify/MediaImage/2', url: 'https://cdn.shopify.example/added-by-hand.jpg', alt: '' })
    const run = await press([{ key: shopify(), seen: digest }]); await work()
    expect((await read(run.id)).lines[0]).toMatchObject({ status: 'FAILED', message: expect.stringContaining('changed after you looked') })
    expect(f.shopify.writes).toEqual([])
  })
  it('puts the plan\'s gallery in the shop, in its order, with the alt text of the shop\'s language', async () => {
    await scoped(() => prisma.productImage.update({ where: { id: p.cover }, data: { altByLanguage: { it: 'Giacca da moto' } } }))
    const digest = await seen(), run = await press([{ key: shopify(), seen: digest }]); await work()
    expect((await read(run.id)).lines[0]).toMatchObject({ status: 'SENT', message: 'The shop has 1 photo that Nexus does not know. It stays after your photos.' })
    // Common first, then each colour in the family's order; a photo that somebody put in the shop by hand stays behind them.
    expect(f.shopify.media.map(m => m.url)).toEqual([url('cover'), url('black'), url('yellow'), 'https://cdn.shopify.example/old.jpg'])
    expect(f.shopify.media).toHaveLength(4) // each photo once, although three variants show one of them
    // Each variant shows its own colour: never the photo of another one.
    const shown = (variant: number) => f.shopify.variants[`gid://shopify/ProductVariant/${variant}`].map(id => f.shopify.media.find(m => m.id === id)!.url)
    expect([shown(9102), shown(9103), shown(9104)]).toEqual([[url('black')], [url('black')], [url('yellow')]])
    expect(f.shopify.media[0]).toMatchObject({ url: url('cover'), alt: 'Giacca da moto' })
    // "Take it off": the photo that Nexus does not know goes.
    const off = await press([{ key: shopify(), seen: await seen(), takeOff: true }]); await work()
    expect((await read(off.id)).lines[0]).toMatchObject({ status: 'SENT', message: null })
    expect(f.shopify.media.map(m => m.url)).toEqual([url('cover'), url('black'), url('yellow')])
  })
  it('sent a second time, it uploads no photo again and the gallery stays as it is', async () => {
    const first = await press([{ key: shopify(), seen: await seen() }]); await work()
    expect((await read(first.id)).lines[0].status).toBe('SENT')
    const gallery = f.shopify.media.map(m => m.id), uploads = f.shopify.uploads
    const second = await press([{ key: shopify(), seen: await seen() }]); await work()
    expect((await read(second.id)).lines[0]).toMatchObject({ status: 'SENT' })
    expect(f.shopify.uploads).toBe(uploads)
    expect(f.shopify.media.map(m => m.id)).toEqual(gallery)
  })
  it('is refused when sending is turned off on this server', async () => {
    f.shopify.mode = 'gated'
    await expect(press([{ key: shopify(), seen: 'x' }])).rejects.toThrow(/turned off on this server/)
  })
})

it('made no real request', () => { expect(web).not.toHaveBeenCalled() })
