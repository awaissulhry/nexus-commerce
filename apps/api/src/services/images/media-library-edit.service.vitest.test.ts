import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Images server — the gallery's order, delete with its places and its way back, replace everywhere, alt texts, a crop, and
 *  the same file twice, on the real schema. The photo store and the web are stand-ins: nothing leaves this machine. */
const state = vi.hoisted(() => ({ db: null as any, events: [] as any[], files: new Map<string, Buffer>(), stored: [] as Array<{ bytes: number }>, slow: 0 }))
vi.mock('@nexus/database', async () => {
  const { concurrentDatabase, concurrentDatabaseUrl } = await import('../../test-support/concurrent-database.js')
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  // scripts/run-real-postgres-tests.mjs runs this file on PostgreSQL, where the "same moment" tests really race.
  state.db = concurrentDatabaseUrl() ? await concurrentDatabase() : await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: (event: unknown) => { state.events.push(event) } }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../shopify/media-library.service.js', () => ({ defaultShopifyMediaAccount: async () => null, uploadReadyShopifyAsset: vi.fn(), attachShopifyImage: vi.fn(), attachShopifyMedia: vi.fn(), ShopifyMediaError: class extends Error {} }))
vi.mock('../cloudinary.service.js', async () => ({ isCloudinaryConfigured: () => true, deleteFromCloudinary: async () => true, buildAutoEnhanceUrl: vi.fn(),
  uploadBufferToCloudinary: async (buffer: Buffer) => {
    if (state.slow) await new Promise(resolve => setTimeout(resolve, state.slow))
    const sharp = (await import('sharp')).default, meta = await sharp(buffer).metadata()
    state.stored.push({ bytes: buffer.length })
    const url = `https://store.example/file-${state.stored.length}.jpg`
    state.files.set(url, buffer)
    return { url, publicId: `p/file-${state.stored.length}`, width: meta.width, height: meta.height, format: meta.format, bytes: buffer.length }
  } }))
vi.mock('../net/safe-fetch.js', () => ({ SafeFetchError: class extends Error {}, publicAddress: () => true, safeFetch: async (url: string) => {
  const buffer = state.files.get(url)
  if (!buffer) throw new Error('not found')
  return { buffer, contentType: 'image/jpeg', url: new URL(url) }
} }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, testJpeg, type MediaFamilyIds } from '../../test-support/media-family.js'
import crud from '../../routes/product-images-crud.routes.js'
import { applyMediaPlanOps, readMediaWorkspace } from './media-plan.service.js'
import { removePhotos, replacePhotoEverywhere, restorePhotos, saveAltTexts, undoReplacePhoto } from './media-library-edit.service.js'
import { photoUse } from './photo-use.service.js'
import { openUploads, receiveUpload } from './media-upload.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const app = Fastify()
let ids: MediaFamilyIds, photo: Awaited<ReturnType<typeof makeMediaFamily>>['photo']
const p: Record<string, string> = {}
const call = (method: 'POST' | 'DELETE' | 'PATCH', url: string, payload?: unknown) => scoped(async () => app.inject({ method, url: `/api/products/${ids.root}${url}`, ...(payload ? { payload: payload as object } : {}) }))
const layer = async (where: Record<string, unknown>) => ((await prisma.productMediaPlan.findFirst({ where: { productId: ids.root, ...where } }))?.plan ?? null) as any
const setOf = async (name: 'common' | 'black' | 'yellow', where: Record<string, unknown> = { layer: 'SHARED' }) => { const plan = await layer(where); return ((name === 'common' ? plan?.sets.common : plan?.sets.values?.[`color:${name}`]) ?? []).map((i: any) => i.assetId) }

beforeAll(async () => {
  await app.register(multipart); await app.register(crud, { prefix: '/api' }); await app.ready()
  await scoped(async () => {
    ;({ ids, photo } = await makeMediaFamily(prisma))
    for (const name of ['cover', 'black1', 'black2', 'yellow1', 'spare', 'other']) p[name] = await photo(name)
    await applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [
      { op: 'insert', set: 'common', assetIds: [p.cover] }, { op: 'insert', set: 'value:color:black', assetIds: [p.black1, p.black2] }, { op: 'insert', set: 'value:color:yellow', assetIds: [p.yellow1] } ] }, null)
    await applyMediaPlanOps(ids.root, { address: { layer: 'LISTING', channel: 'EBAY', marketplace: 'IT', accountId: ids.ebay }, ops: [{ op: 'insert', set: 'value:color:yellow', assetIds: [p.black1] }] }, null)
  })
}, 120_000)
beforeEach(() => { state.events.length = 0; state.slow = 0 })
afterAll(async () => { await app.close(); await state.db?.close() })

describe('the gallery\'s order', () => {
  it('is saved as the gallery sends it: the photo ids, first to last', async () => {
    const before = (await scoped(() => prisma.productImage.findMany({ where: { productId: ids.root }, orderBy: { sortOrder: 'asc' } }))).map(r => r.id)
    const wanted = [before[2], before[0], before[1], ...before.slice(3)]
    expect((await call('POST', '/images/reorder', { imageIds: wanted })).statusCode).toBe(200)
    expect((await scoped(() => prisma.productImage.findMany({ where: { productId: ids.root }, orderBy: { sortOrder: 'asc' } }))).map(r => r.id)).toEqual(wanted)
  })
  it('a photo somebody added meanwhile keeps its place after the named ones; a photo of another product is refused', async () => {
    const rows = await scoped(() => prisma.productImage.findMany({ where: { productId: ids.root }, orderBy: { sortOrder: 'asc' } }))
    const named = rows.slice(0, 3).map(r => r.id).reverse()
    expect((await call('POST', '/images/reorder', { imageIds: named })).statusCode).toBe(200)
    expect((await scoped(() => prisma.productImage.findMany({ where: { productId: ids.root }, orderBy: { sortOrder: 'asc' } }))).map(r => r.id)).toEqual([...named, ...rows.slice(3).map(r => r.id)])
    const foreign = await scoped(() => prisma.productImage.create({ data: { productId: ids.bm, url: 'https://cdn.example/foreign.jpg', type: 'ALT' } }))
    expect((await call('POST', '/images/reorder', { imageIds: [named[0], foreign.id] })).statusCode).toBe(400)
    await scoped(() => prisma.productImage.delete({ where: { id: foreign.id } }))
  })
})

describe('delete', () => {
  it('never takes a photo from under a photo set, on any layer, and says where it is used', async () => {
    const answer = await call('DELETE', `/images/${p.black1}`)
    expect(answer.statusCode).toBe(409)
    expect(answer.json().message).toContain('Shared photos · Nero 1')
    expect(answer.json().message).toContain('eBay · IT · Giallo 2')
    expect(await scoped(() => prisma.productImage.count({ where: { id: p.black1 } }))).toBe(1)
  })
  it('deletes an unused photo, and the family\'s Images page hears it', async () => {
    const id = await scoped(() => photo('to-delete'))
    expect((await call('DELETE', `/images/${id}`)).statusCode).toBe(200)
    await vi.waitFor(() => expect(state.events).toContainEqual(expect.objectContaining({ type: 'product.media.changed', productId: ids.root, layer: 'LIBRARY' })))
  })
  it('with "take out" removes it from every set and brings all of it back', async () => {
    await expect(scoped(() => removePhotos(ids.root, { ids: [p.black1] }, null))).rejects.toThrow(/in use/)
    const before = [await setOf('black'), await setOf('yellow', { channel: 'EBAY' })]
    const gone = await scoped(() => removePhotos(ids.root, { ids: [p.black1], takeOut: true }, null))
    expect(gone.layersChanged).toBe(2)
    expect(await setOf('black')).toEqual([p.black2])
    expect(await setOf('yellow', { channel: 'EBAY' })).toEqual([p.yellow1])
    expect(await scoped(() => prisma.productImage.count({ where: { id: p.black1 } }))).toBe(0)
    await scoped(() => restorePhotos(ids.root, gone.removalId))
    expect([await setOf('black'), await setOf('yellow', { channel: 'EBAY' })]).toEqual(before)
    expect(await scoped(() => prisma.productImage.findFirst({ where: { id: p.black1 }, select: { url: true, width: true } }))).toEqual({ url: 'https://cdn.example/black1.jpg', width: 1600 })
    await expect(scoped(() => restorePhotos(ids.root, gone.removalId))).rejects.toThrow(/back already/)
  })
  it('🔴 a later edit is never overwritten, and the photo comes back all the same: only that place stays empty, and it is said', async () => {
    const gone = await scoped(() => removePhotos(ids.root, { ids: [p.black2], takeOut: true }, null))
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'value:color:black', assetIds: [p.spare] }] }, null))
    const now = await setOf('black')
    expect(await scoped(() => restorePhotos(ids.root, gone.removalId))).toMatchObject({ restored: 1, placesLeft: 1, notMain: 0, words: '1 photo set was changed after the delete: put the photo in there yourself.' })
    expect(await scoped(() => prisma.productImage.count({ where: { id: p.black2 } }))).toBe(1)
    expect(await setOf('black')).toEqual(now)
    // As it was, for the tests after this one.
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'remove', set: 'value:color:black', assetId: p.spare }, { op: 'insert', set: 'value:color:black', assetIds: [p.black2] }] }, null))
    expect(await setOf('black')).toEqual([p.black1, p.black2])
  })
})

describe('one main photo for one product', () => {
  // A lock that only live's migrations make: the schema of the tests does not have it.
  beforeAll(async () => { await state.db.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS "ProductImage_productId_isPrimary_unique_true" ON "ProductImage"("productId") WHERE "isPrimary" = true') })
  it('🔴 the main photo is deleted, another one is chosen, Undo: it comes back as an ordinary photo, and it is said', async () => {
    const [was, next] = await scoped(async () => [await photo('main-was', { isPrimary: true }), await photo('main-next')])
    const main = async () => (await scoped(() => prisma.productImage.findMany({ where: { productId: ids.root, isPrimary: true }, select: { id: true } }))).map(r => r.id)
    const gone = await scoped(() => removePhotos(ids.root, { ids: [was], takeOut: true }, null))
    await scoped(() => prisma.productImage.update({ where: { id: next }, data: { isPrimary: true } }))
    expect(await scoped(() => restorePhotos(ids.root, gone.removalId))).toMatchObject({ restored: 1, notMain: 1, words: 'Another photo is the main one now, so this one is back as an ordinary photo.' })
    expect(await main()).toEqual([next])
    // Nobody chose another one: it is the main photo again.
    const again = await scoped(() => removePhotos(ids.root, { ids: [next], takeOut: true }, null))
    expect(await scoped(() => restorePhotos(ids.root, again.removalId))).toMatchObject({ notMain: 0, words: null })
    expect(await main()).toEqual([next])
    await scoped(() => prisma.productImage.deleteMany({ where: { id: { in: [was, next] } } }))
  })
})

describe('where a photo is used, and replace everywhere', () => {
  it('names every place and slot, not only Shared', async () => {
    const use = await scoped(() => photoUse(ids.root, p.black1))
    const at = (name: string) => use.places.find(x => x.name === name)?.slots.map(s => `${s.label} ${s.slot}`)
    expect(at('Amazon · all markets')).toEqual(['Nero MAIN'])
    expect(at('eBay · IT')).toEqual(['Nero 1', 'Giallo 2'])
    expect(at('eBay · IT · Outlet')).toEqual(['Nero 1'])
  })
  it('puts the new photo in the same slot of every layer, and Undo puts the old one back', async () => {
    const done = await scoped(() => replacePhotoEverywhere(ids.root, { from: p.black1, to: p.other }, null))
    expect(done.layersChanged).toBe(2)
    expect(await setOf('black')).toEqual([p.other, p.black2])
    expect(await setOf('yellow', { channel: 'EBAY' })).toEqual([p.yellow1, p.other])
    await scoped(() => undoReplacePhoto(ids.root, done.undo))
    expect(await setOf('black')).toEqual([p.black1, p.black2])
    expect(await setOf('yellow', { channel: 'EBAY' })).toEqual([p.yellow1, p.black1])
  })
  it('a set that shows the new photo already keeps it once', async () => {
    const done = await scoped(() => replacePhotoEverywhere(ids.root, { from: p.black1, to: p.black2 }, null))
    expect(await setOf('black')).toEqual([p.black2])
    await scoped(() => undoReplacePhoto(ids.root, done.undo))
  })
})

describe('alt text per language', () => {
  it('keeps each language, on the picture\'s copies too, and says what was there before', async () => {
    const copy = await scoped(() => prisma.productImage.create({ data: { productId: ids.bm, url: 'https://cdn.example/cover.jpg', type: 'ALT' } }))
    await scoped(() => saveAltTexts(ids.root, p.cover, { it: 'Giacca da moto', de: 'Motorradjacke' }))
    const second = await scoped(() => saveAltTexts(ids.root, p.cover, { de: '', en: 'Motorcycle jacket' }))
    expect(second).toMatchObject({ alt: { it: 'Giacca da moto', en: 'Motorcycle jacket' }, before: { de: 'Motorradjacke', en: null } })
    expect((await scoped(() => prisma.productImage.findUniqueOrThrow({ where: { id: copy.id } }))).altByLanguage).toEqual({ it: 'Giacca da moto', en: 'Motorcycle jacket' })
    expect((await scoped(() => readMediaWorkspace(ids.root))).library.find(a => a.id === p.cover)).toMatchObject({ altByLanguage: { it: 'Giacca da moto', en: 'Motorcycle jacket' } })
    await expect(scoped(() => saveAltTexts(ids.root, p.cover, { it: 'x'.repeat(501) }))).rejects.toThrow(/501 letters/)
  })
})

describe('crop, turn and square', () => {
  it('works for a photo that is not in Cloudinary: a new file with the right size, the original stays', async () => {
    const url = 'https://cdn.shopify.example/original.jpg'
    state.files.set(url, await testJpeg(7, 1200, 800))
    const source = await scoped(() => photo('shopify-photo', { url, width: 1200, height: 800, languageTag: 'it' }))
    const answer = await call('POST', `/images/${source}/derive`, { crop: { x: 100, y: 50, width: 600, height: 300 }, rotate: 90 })
    expect(answer.statusCode, answer.body).toBe(201)
    expect(answer.json()).toMatchObject({ width: 300, height: 600, derivedFromImageId: source, languageTag: 'it' })
    const square = await call('POST', `/images/${source}/derive`, { square: true })
    expect(square.json()).toMatchObject({ width: 1200, height: 1200 })
    expect(await scoped(() => prisma.productImage.count({ where: { id: source } }))).toBe(1)
    expect((await call('POST', `/images/${source}/derive`, {})).statusCode).toBe(400)
  })
})

describe('uploads', () => {
  const file = (buffer: Buffer, uploadId: string, extra: Partial<Parameters<typeof receiveUpload>[0]> = {}) => scoped(() => receiveUpload({ productId: ids.root, uploadId, buffer, fileName: `${uploadId}.jpg`, ...extra }))
  it('the same file sent by two windows at the same moment is one photo', async () => {
    state.slow = 40
    const buffer = await testJpeg(21), stored = state.stored.length
    const [a, b] = await Promise.all([file(buffer, 'up-a'), file(buffer, 'up-b')])
    expect([a.state, b.state].sort()).toEqual(['READY', 'SAME'])
    expect(a.photo!.id).toBe(b.photo!.id)
    expect(state.stored.length).toBe(stored + 1)
  })
  it('says in plain words what is wrong with a file, and stores nothing', async () => {
    const stored = state.stored.length
    expect(await file(Buffer.from('%PDF-1.7 made up'), 'up-pdf')).toMatchObject({ state: 'FAILED', message: expect.stringContaining('PDF') })
    expect(await file(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0'), 'up-heic')).toMatchObject({ state: 'FAILED', message: expect.stringContaining('HEIC') })
    expect(state.stored.length).toBe(stored)
    const small = await file(await testJpeg(22, 640, 480), 'up-small')
    expect(small).toMatchObject({ state: 'READY', notes: ['640 px. Amazon wants 1,000 px or more, so buyers can zoom.'] })
  })
  it('a file that failed is sent again under the same id; a lost answer stores nothing twice', async () => {
    const good = await testJpeg(23)
    expect((await file(Buffer.alloc(0), 'up-again')).state).toBe('FAILED')
    const again = await file(good, 'up-again')
    expect(again.state).toBe('READY')
    const stored = state.stored.length
    expect((await file(good, 'up-again')).photo!.id).toBe(again.photo!.id)
    expect(state.stored.length).toBe(stored)
  })
  it('keeps the slot of the drop, waits for a place after the page closed, and is done when the photo is placed', async () => {
    const target = { address: { layer: 'SHARED' }, set: 'value:color:yellow', position: 2 }
    const up = await file(await testJpeg(24), 'up-slot', { target })
    expect((await scoped(() => openUploads(ids.root))).find(u => u.id === 'up-slot')).toMatchObject({ state: 'READY', target, photo: { id: up.photo!.id } })
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'value:color:yellow', assetIds: [up.photo!.id], index: 1 }] }, null))
    expect((await scoped(() => openUploads(ids.root))).some(u => u.id === 'up-slot')).toBe(false)
  })
})
