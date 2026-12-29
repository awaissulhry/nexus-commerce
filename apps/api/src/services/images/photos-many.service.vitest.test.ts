import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** "Send only the photos" of many products, on the real schema. Every channel is a stand-in: no request leaves this machine. */
const f = vi.hoisted(() => ({ db: null as any, sent: [] as string[], amazon: null as null | ((line: any) => Promise<any> | any), ebayPhotos: ['cover'] as string[] }))
vi.mock('@nexus/database', async () => {
  const { concurrentDatabase, concurrentDatabaseUrl } = await import('../../test-support/concurrent-database.js')
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  // scripts/run-real-postgres-tests.mjs runs this file on PostgreSQL, where "at the same moment" really races.
  f.db = concurrentDatabaseUrl() ? await concurrentDatabase() : await formulaDatabase()
  return { default: f.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../amazon-publish-gate.service.js', async original => ({ ...await original<object>(), getAmazonPublishMode: () => 'live' }))
vi.mock('../ebay-publish-gate.service.js', async original => ({ ...await original<object>(), getEbayPublishMode: () => 'live' }))
vi.mock('../shopify-publish-gate.service.js', async original => ({ ...await original<object>(), getShopifyPublishMode: () => 'live' }))
vi.mock('../pim/studio-publication-ebay.js', () => ({ requestLiveItem: async () => ({ ack: 'Success', raw: `<?xml version="1.0"?><GetItemResponse><Ack>Success</Ack><Item><PictureDetails>${f.ebayPhotos.map((_, i) => `<PictureURL>https://i.ebayimg.example/${i}.jpg</PictureURL>`).join('')}${f.ebayPhotos.map(n => `<ExternalPictureURL>https://cdn.example/${n}.jpg</ExternalPictureURL>`).join('')}</PictureDetails></Item></GetItemResponse>` }) }))
vi.mock('./photo-derive.service.js', () => ({ readPhotoBytes: async () => { throw new Error('no web here') }, derivePhoto: vi.fn() }))
vi.mock('./media-publish-channels.js', async original => {
  const send = (channel: string) => async (line: any, ...rest: any[]) => {
    const ctx = rest.at(-1), own = channel === 'AMAZON' ? await f.amazon?.(line) : null
    if (own?.status === 'FAILED') return own
    f.sent.push(line.sku); await ctx.beforeWrite()
    return own ?? { status: 'SENT', message: null }
  }
  return { ...await original<object>(), sendAmazonLine: send('AMAZON'), sendEbayLine: send('EBAY'), sendShopifyLine: send('SHOPIFY') }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, type MediaFamilyIds } from '../../test-support/media-family.js'
import { digestOf, type LiveRow } from './media-live.service.js'
import { applyMediaPlanOps } from './media-plan.service.js'
import { confirmSentPhotos, LOOK_FIRST, processPhotoPublishes, startPhotoPublish } from './media-publish.service.js'
import { listPhotosMany, photoCounts, planPhotosMany, readPhotosMany, retryPhotosMany, startPhotosMany, stopPhotosMany, type ManyFamily } from './photos-many.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const url = (name: string) => `https://cdn.example/${name}.jpg`
let ids: MediaFamilyIds, n = 0
const press = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const key = (channel: 'AMAZON' | 'EBAY' | 'SHOPIFY') => channel === 'AMAZON' ? `LISTING:AMAZON:GLOBAL:${ids.amazon}:` : channel === 'EBAY' ? `LISTING:EBAY:IT:${ids.ebay}:` : `LISTING:SHOPIFY:GLOBAL:${ids.shopify}:`
/** What the shop shows, as a read keeps it. */
const shows = (rootId: string, channel: 'AMAZON' | 'EBAY' | 'SHOPIFY', rows: Array<Partial<LiveRow> & { row: string; photos: string[] }>, readAt = new Date()) => scoped(async () => {
  const slots = (photos: string[]) => photos.map((name, i) => ({ slot: channel === 'AMAZON' ? i ? `PT0${i}` : 'MAIN' : String(i + 1), url: name.startsWith('https:') ? name : url(name), width: 1600, height: 1600 }))
  const kept = rows.map(({ photos, ...r }) => ({ label: r.row, productId: null, sku: null, ...r, slots: slots(photos) })), where = { productId: rootId, placeKey: key(channel), market: channel === 'AMAZON' ? 'IT' : '' }
  await prisma.mediaLiveRead.deleteMany({ where })
  await prisma.mediaLiveRead.create({ data: { ...where, state: 'OK', askedAt: readAt, readAt, rows: kept as never, digest: digestOf(kept as never) } })
})
/** One more family on the same accounts: two sizes of one colour on Amazon and eBay. */
async function family(sku: string, photos = ['front', 'back']) {
  const root = await prisma.product.create({ data: { sku, name: `${sku} jacket`, basePrice: 10, isParent: true, variationAxes: ['Colore'], variationAxisCodes: ['color'] } }), out = { root: root.id, sizes: [] as string[], photos: {} as Record<string, string> }
  for (const size of ['M', 'L']) out.sizes.push((await prisma.product.create({ data: { sku: `${sku}-BK-${size}`, name: sku, basePrice: 10, parentId: root.id, categoryAttributes: { variations: { Colore: 'Nero' } } } })).id)
  for (const [i, productId] of [root.id, ...out.sizes].entries()) for (const [channel, marketplace, channelConnectionId] of [['AMAZON', 'IT', ids.amazon], ['EBAY', 'IT', ids.ebay]])
    await prisma.channelListing.create({ data: { productId, channel, marketplace, channelMarket: `${channel}_${marketplace}`, region: marketplace, channelConnectionId, listingStatus: 'ACTIVE', isPublished: true, externalListingId: channel === 'AMAZON' ? `B0${sku.slice(-4)}0${i}` : `11000${sku.slice(-4)}` } as never })
  for (const [i, name] of [...photos, ...(photos.length ? ['black'] : [])].entries()) out.photos[name] = (await prisma.productImage.create({ data: { productId: root.id, url: url(`${sku}-${name}`), alt: name, type: 'ALT', width: 1600, height: 1600, mimeType: 'image/jpeg', fileSize: 300_000, sortOrder: i } })).id
  if (photos.length) await applyMediaPlanOps(root.id, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: photos.map(p => out.photos[p]) }, { op: 'insert', set: 'value:color:black', assetIds: [out.photos.black] }] }, null)
  return out
}
type Fam = Awaited<ReturnType<typeof family>>
const amazonShows = (fam: Fam, photos: string[], readAt?: Date, colour = photos) => shows(fam.root, 'AMAZON', [{ row: 'common', photos }, ...fam.sizes.map(id => ({ row: `sku:${id}`, productId: id, photos: colour }))], readAt)
/** The plan of a family is turned for one moment, and put back. */
const turned = async (fam: Fam, work: () => Promise<void>) => { const order = (...names: string[]) => scoped(() => applyMediaPlanOps(fam.root, { address: { layer: 'SHARED' }, ops: [{ op: 'reorder', set: 'common', assetIds: names.map(n => fam.photos[n]) }] }, null)); await order('back', 'front'); try { await work() } finally { await order('front', 'back') } }
const plan = (...of: string[]) => scoped(() => planPhotosMany(of))
const at = (fam: ManyFamily, channel: string) => fam.places.find(p => p.channel === channel)!
const pressAll = async (families: Fam[], channel = 'AMAZON', id = press()) => {
  const { families: seen } = await plan(...families.map(x => x.root))
  const input = { press: id, families: seen.map(x => ({ id: x.id, places: x.places.filter(p => p.channel === channel).map(p => ({ key: p.key, seen: p.seen ?? 'nothing seen' })) })) }
  return { id, input, start: () => scoped(() => startPhotosMany(input, 'user-1')) }
}
const work = (limit?: number) => scoped(() => processPhotoPublishes(limit)), read = (id: string) => scoped(() => readPhotosMany(id))
let one: Fam, two: Fam, three: Fam

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('a real request was made') }))
  await scoped(async () => { ids = (await makeMediaFamily(prisma)).ids; one = await family('MANY-1001'); two = await family('MANY-1002'); three = await family('MANY-1003') })
}, 180_000)
beforeEach(async () => {
  f.sent.length = 0; f.amazon = null; f.ebayPhotos = ['cover']
  await scoped(async () => {
    await prisma.mediaPublishLine.deleteMany({}); await prisma.mediaPublishRun.deleteMany({}); await prisma.mediaLiveRead.deleteMany({})
    await prisma.channelListing.updateMany({ data: { syncPaused: false, offerClosedAt: null, listingStatus: 'ACTIVE' } as never }); await prisma.channelConnection.updateMany({ data: { isActive: true } })
  })
  for (const fam of [one, two, three]) await amazonShows(fam, ['old'])
})
afterAll(async () => { vi.unstubAllGlobals(); await f.db?.close() })

describe('the plan', () => {
  it('ticked sizes bring their product once; what is not here is named; old and new are counted as a person counts', async () => {
    const { families, missing } = await plan(one.sizes[0], one.sizes[1], one.root, two.root, 'not-here')
    expect(families.map(x => x.sku)).toEqual(['MANY-1001', 'MANY-1002'])
    expect(missing).toEqual(['not-here'])
    // Two sizes of one colour: one photo now, two after. Not four and six.
    expect(at(families[0], 'AMAZON')).toMatchObject({ state: 'GO', name: 'Amazon · all markets', ask: null, now: { first: url('old') }, after: { first: url('MANY-1001-front') } })
    const { now, after } = at(families[0], 'AMAZON')
    expect([now!.photos, after.photos]).toEqual([2, 5])
  })
  it('a place that nobody read, or not today, waits for a look; no number is guessed', async () => {
    const day = new Date(Date.now() - 25 * 3_600_000)
    await amazonShows(one, ['old'], day)
    const { families: [fam] } = await plan(one.root)
    expect(at(fam, 'AMAZON')).toMatchObject({ state: 'LOOK', seen: null, why: 'Nexus looked there more than a day ago.' })
    expect(at(fam, 'EBAY')).toMatchObject({ state: 'LOOK', now: null, seen: null, why: 'Nexus did not look yet what buyers see there.' })
  })
  it('after a send, or when a send found other photos in the shop, Nexus looks again before the next one', async () => {
    const all = await pressAll([one]); await all.start(); await work()
    expect(at((await plan(one.root)).families[0], 'AMAZON')).toMatchObject({ state: 'LOOK', why: 'The photos there changed after Nexus looked.' })
    await amazonShows(one, ['old'], new Date(Date.now() + 1000))
    expect(at((await plan(one.root)).families[0], 'AMAZON').state).toBe('GO')
    await scoped(() => prisma.mediaPublishLine.updateMany({ data: { status: 'FAILED', sentAt: null, message: LOOK_FIRST.shop } })); await scoped(() => prisma.$executeRawUnsafe(`UPDATE "MediaPublishLine" SET "updatedAt" = now() + interval '1 minute'`))
    expect(at((await plan(one.root)).families[0], 'AMAZON').state).toBe('LOOK')
  })
  it('the same photos: nothing to send', async () => {
    await amazonShows(one, ['MANY-1001-front', 'MANY-1001-back'], undefined, ['MANY-1001-black', 'MANY-1001-front', 'MANY-1001-back'])
    expect(at((await plan(one.root)).families[0], 'AMAZON')).toMatchObject({ state: 'SAME', seen: null, why: 'Buyers see your photos already.' })
  })
  it('an account that is not connected, a paused, an ended and a draft listing cannot go, with the reason', async () => {
    const amazon = async () => at((await plan(one.root)).families[0], 'AMAZON'), set = (data: object, where: object = {}) => scoped(() => prisma.channelListing.updateMany({ where: { productId: { in: [one.root, ...one.sizes] }, channel: 'AMAZON', ...where }, data: data as never }))
    await set({ syncPaused: true }, { productId: one.sizes[0] })
    expect(await amazon()).toMatchObject({ state: 'GO', note: expect.stringMatching(/^1 of 3 SKUs cannot go: Listing sync is paused\./) })
    await set({ syncPaused: true })
    expect(await amazon()).toMatchObject({ state: 'NO', why: expect.stringMatching(/Listing sync is paused/) })
    await set({ syncPaused: false, listingStatus: 'ENDED' })
    expect(await amazon()).toMatchObject({ state: 'NO', why: expect.stringMatching(/ended/) })
    await set({ listingStatus: 'ACTIVE' }); await scoped(() => prisma.channelConnection.updateMany({ where: { id: ids.amazon }, data: { isActive: false } }))
    expect(await amazon()).toMatchObject({ state: 'NO', why: 'This account is paused. Connect it again in Channels, then publish.' })
  })
  it('a product without the photo plan and one that is in no shop say so', async () => {
    const [bare, alone] = await scoped(async () => [await family('MANY-1009', []), (await prisma.product.create({ data: { sku: 'MANY-ALONE', name: 'Alone', basePrice: 1 } })).id] as const)
    const { families } = await plan(bare.root, alone)
    expect(families.map(x => x.why)).toEqual([expect.stringMatching(/does not use the photo plan yet/), expect.stringMatching(/does not use the photo plan yet/)])
  })
})

describe('a send that would empty a listing', () => {
  it('eBay: a colour with photos there and none in the plan does not go', async () => {
    await shows(one.root, 'EBAY', [{ row: 'common', photos: ['MANY-1001-back'] }, { row: 'value:color:yellow', label: 'Giallo', photos: ['MANY-1001-front'] }])
    const seen = await plan(one.root)
    expect(at(seen.families[0], 'EBAY')).toMatchObject({ state: 'NO', why: 'Giallo has photos on sale and none in your plan, so buyers would see none there. Look at it on the Images page of the product.' })
    const place = at(seen.families[0], 'EBAY'), answer = await scoped(() => startPhotosMany({ press: press(), families: [{ id: one.root, places: [{ key: place.key, seen: 'whatever' }] }] }, null))
    expect(answer).toMatchObject({ started: [], refused: [{ sku: 'MANY-1001', place: 'eBay · IT' }] })
  })
  it('eBay: a photo that Nexus does not know holds the place, because the send would take it off', async () => {
    await shows(one.root, 'EBAY', [{ row: 'common', photos: ['by-hand'] }])
    expect(at((await plan(one.root)).families[0], 'EBAY')).toMatchObject({ state: 'NO', why: expect.stringMatching(/^eBay shows 1 photo that Nexus does not know/) })
  })
  it('an empty plan sends nothing anywhere', async () => {
    const empty = await scoped(async () => { const fam = await family('MANY-1008', ['only']); await applyMediaPlanOps(fam.root, { address: { layer: 'SHARED' }, ops: [{ op: 'remove', set: 'common', index: 0, assetId: fam.photos.only } as never] }, null).catch(() => undefined); await prisma.productMediaPlan.updateMany({ where: { productId: fam.root }, data: { plan: { version: 1, sets: { common: [] } } as never } }); return fam })
    await amazonShows(empty, ['a', 'b', 'c']); await shows(empty.root, 'EBAY', [{ row: 'common', photos: ['a', 'b'] }])
    const { families: [fam] } = await plan(empty.root)
    expect(fam.places.map(p => p.state)).toEqual(fam.places.map(() => 'NO'))
    expect(fam.places.every(p => p.why)).toBe(true)
  })
  it('half as many photos as now, or fewer: it can go, but a person ticks it', () => {
    const row = (row: string, photos: string[]) => ({ row, label: row, productId: null, sku: null, value: null, error: null, slots: photos.map((p, i) => ({ slot: String(i + 1), url: p, width: null, height: null, match: 'SAME' as const, words: null })) })
    const { now, after, emptied } = photoCounts('SHOPIFY', [{ row: 'gallery', label: 'Gallery', productId: null, sku: null, value: null, slots: [{ slot: '1', assetId: 'a' }] }], [row('gallery', ['1', '2', '3', '4']), row('sku:v1', ['1'])], id => id)
    expect([now.photos, after.photos, emptied]).toEqual([4, 1, []])
  })
  it('the same rule through the plan: the reason stands there and the place starts without its tick', async () => {
    await shows(one.root, 'EBAY', [{ row: 'common', photos: Array.from({ length: 7 }, () => 'MANY-1001-front') }])
    expect(at((await plan(one.root)).families[0], 'EBAY')).toMatchObject({ state: 'GO', ask: 'Buyers see 7 photos now and would see 3 photos. Tick it if that is right.' })
  })
})

describe('the press', () => {
  it('the same press twice, at the same moment and later, is one send for each family', async () => {
    const all = await pressAll([one, two])
    const [a, b] = await Promise.all([all.start(), all.start()])
    expect([...a.started].sort()).toEqual([one.root, two.root].sort()); expect(b.refused).toEqual([])
    expect(await scoped(() => prisma.mediaPublishRun.count())).toBe(2)
    // A lost answer: the page hands the same part over again while the first one waits. It is told "started", not "refused".
    expect(await all.start()).toEqual({ started: expect.arrayContaining([one.root, two.root]), refused: [] })
    await work(); await all.start(); await work()
    expect(f.sent).toHaveLength(6)
    expect(await read(all.id)).toMatchObject({ open: false, total: 6, counts: { SENT: 6 }, places: { total: 2, done: 2 } })
  })
  it('another press on the same listings starts nothing while the first one waits', async () => {
    const all = await pressAll([one]), second = await pressAll([one])
    await all.start()
    const answer = await second.start()
    expect(answer.started).toEqual([]); expect(answer.refused[0].reason).toMatch(/being sent already/)
    await expect(read(second.id)).rejects.toThrow(/not here any more/)
  })
  it('two people press for the same product at the same moment: one send, and the other one is told', async () => {
    const [a, b] = [await pressAll([one]), await pressAll([one])], answers = await Promise.all([a.start(), b.start()])
    expect(answers.map(x => x.started.length).sort()).toEqual([0, 1])
    expect(answers.flatMap(x => x.refused).map(r => r.reason)).toEqual([expect.stringMatching(/being sent already/)])
    expect(await scoped(() => prisma.mediaPublishLine.count())).toBe(3)
    expect(await scoped(() => prisma.mediaPublishRun.count())).toBe(1)
  })
  it('photos that changed since the look are not sent: neither in the shop nor in the plan', async () => {
    const all = await pressAll([one]); await amazonShows(one, ['newer'])
    expect(await all.start()).toMatchObject({ started: [], refused: [{ sku: 'MANY-1001', place: 'Amazon · all markets', reason: 'The photos changed since you looked. Look again, then send.' }] })
    const again = await pressAll([one])
    await turned(one, async () => { const answer = await again.start(); expect(answer.started).toEqual([]); expect(answer.refused[0].reason).toMatch(/changed since you looked/) })
    expect(f.sent).toEqual([])
  })
  it('stop: what waits is not sent; "send the rest" sends it with the photos of the press', async () => {
    const all = await pressAll([one, two, three]); await all.start(); await work(1)
    const stopped = await scoped(() => stopPhotosMany(all.id))
    expect(stopped).toMatchObject({ open: false, stopped: true, counts: { SENT: 3, STOPPED: 6 } })
    await work(); expect(f.sent).toHaveLength(3)
    expect(await scoped(() => retryPhotosMany(all.id, { what: 'STOPPED', ids: [one.root, two.root, three.root] }))).toEqual({ started: 2, refused: [] })
    await work(); expect((await read(all.id)).counts).toMatchObject({ SENT: 9, STOPPED: 0 })
  })
  it('try again: only what failed; a product whose plan changed since waits for a new look', async () => {
    f.amazon = line => line.sku.endsWith('-L') ? { status: 'FAILED', message: 'We could not open the image.' } : null
    const all = await pressAll([one, two]); await all.start(); await work()
    const first = await read(all.id)
    expect(first.families[0].places[0]).toMatchObject({ name: 'Amazon · all markets', counts: { SENT: 2, FAILED: 1 }, bad: [{ message: 'We could not open the image.', look: false }], more: 0 })
    expect(await scoped(() => listPhotosMany())).toEqual([{ press: all.id, startedAt: expect.any(String), products: 2, open: false, failed: 2 }])
    f.amazon = null; f.sent.length = 0
    await turned(two, async () => { expect(await scoped(() => retryPhotosMany(all.id, { what: 'FAILED', ids: [one.root, two.root] }))).toMatchObject({ started: 1, refused: [{ sku: 'MANY-1002', reason: expect.stringMatching(/photos changed after you pressed/) }] }) })
    // The window now offers "Look again" for that product, not "Try again" a second time.
    expect((await read(all.id)).families.find(x => x.id === two.root)!.places[0].bad).toMatchObject([{ look: true }])
    await work(); expect(f.sent).toEqual(['MANY-1001-BK-L'])
  })
})

describe('the worker', () => {
  it('a press for one product goes before the rest of a press for many', async () => {
    const all = await pressAll([one, two]); await all.start(); await amazonShows(three, ['old'])
    await scoped(() => startPhotoPublish(three.root, { requestKey: 'just-this-one', places: [{ key: key('AMAZON') }] }, null))
    await work(1); expect(new Set(f.sent.map(s => s.slice(0, 9)))).toEqual(new Set(['MANY-1003']))
    await work(); expect(f.sent).toHaveLength(9)
  })
  it('a product that waits for the others of its press is not late; when nothing was sent for half an hour it is', async () => {
    const wait = (minutes: number) => scoped(() => prisma.$executeRawUnsafe(`UPDATE "MediaPublishLine" SET "updatedAt" = now() - interval '${minutes} minutes' WHERE status = 'WAITING'`))
    const all = await pressAll([one, two, three]); await all.start(); await work(1); await wait(45); await work(1)
    expect(f.sent).toHaveLength(6)
    await scoped(() => prisma.$executeRawUnsafe(`UPDATE "MediaPublishLine" SET "sentAt" = now() - interval '40 minutes' WHERE "sentAt" IS NOT NULL`)); await wait(45); await work()
    expect(f.sent).toHaveLength(6)
    const done = await read(all.id), late = done.families.flatMap(x => x.places.flatMap(p => p.bad))
    expect(late).toHaveLength(3); expect(late.every(l => l.look && /in time/.test(l.message!))).toBe(true)
    expect((await scoped(() => retryPhotosMany(all.id, { what: 'FAILED', ids: [three.root, two.root, one.root] }))).started).toBe(0)
  })
  it('hundreds of sent photos that wait for a later look do not hide the ones whose look is due', async () => {
    await scoped(async () => {
      const line = (i: number, sentAt: Date, looks?: number) => ({ runId: 'r', productId: `p${i}`, placeKey: 'LISTING:EBAY:IT:x:', channel: 'EBAY', marketplace: 'IT', accountId: 'x', lineKey: `l${i}`, sku: `s${i}`, status: 'SENT', photos: {}, sentAt, ...(looks === undefined ? {} : { reference: { looks } }) })
      await prisma.mediaPublishLine.createMany({ data: [...Array.from({ length: 301 }, (_, i) => line(i, new Date(Date.now() - 3 * 3_600_000), 4)), line(900, new Date(Date.now() - 5 * 60_000)), line(901, new Date(Date.now() - 60_000)), line(902, new Date(Date.now() - 25 * 3_600_000), 6)] as never })
    })
    // The product of the due line does not exist: the read of its place fails, and that is the proof that it was its turn.
    await scoped(() => confirmSentPhotos()).catch(() => undefined)
    expect((await scoped(() => prisma.mediaLiveRead.findMany({ where: { productId: { startsWith: 'p' } } }))).map(r => r.productId)).toEqual(['p900'])
  })
})

describe('another business', () => {
  it('sees neither the products nor the send, and can neither send, stop nor try again', async () => {
    // As on live: with business profiles on.
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    const other = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: 'test_business_two', actorUserId: null, membershipId: null, roleKeys: [] }, work)
    const all = await pressAll([one]); await all.start()
    expect(await other(() => planPhotosMany([one.root, ...one.sizes]))).toEqual({ families: [], missing: [one.root, ...one.sizes] })
    expect(await other(() => startPhotosMany({ ...all.input, press: press() }, null))).toMatchObject({ started: [], refused: [{ reason: 'This product is unavailable.' }] })
    expect(await other(() => listPhotosMany())).toEqual([])
    for (const work of [() => readPhotosMany(all.id), () => stopPhotosMany(all.id), () => retryPhotosMany(all.id, { what: 'FAILED' as const, ids: [one.root] })]) await expect(other<unknown>(work)).rejects.toThrow(/not here any more/)
    expect(await other(() => processPhotoPublishes())).toBe(0)
    expect((await read(all.id)).counts.WAITING).toBe(3)
    vi.unstubAllEnvs()
  })
})
