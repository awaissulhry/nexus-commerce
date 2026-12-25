import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import sharp from 'sharp'

/** Content › Library and Brand kit on the real schema. The photo store is a stand-in; no request leaves this machine. */
const f = vi.hoisted(() => ({ db: null as any, stored: 0, dropped: [] as string[], photo: null as Buffer | null, ai: null as null | ((prompt: string) => unknown), logged: [] as any[] }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); f.db = await formulaDatabase(); return { default: f.db.client } })
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../cloudinary.service.js', async original => ({ ...await original<object>(), isCloudinaryConfigured: () => true, uploadBufferToCloudinary: async (buffer: Buffer) => { const n = ++f.stored; return { url: `https://cdn.example/${n}.jpg`, publicId: `store/${n}`, width: 100, height: 100, bytes: buffer.length, format: 'jpg' } }, deleteFromCloudinary: async (id: string) => { f.dropped.push(id); return true } }))
vi.mock('../shopify/media-library.service.js', async original => ({ ...await original<object>(), defaultShopifyMediaAccount: async () => null }))
vi.mock('../images/photo-derive.service.js', () => ({ readPhotoBytes: async () => f.photo, derivePhoto: vi.fn() }))
vi.mock('../ai/model-resolver.service.js', async original => ({ ...await original<object>(), resolveModelForFeature: async () => 'test-model', getProviderForFeature: async () => f.ai ? { name: 'gemini', defaultModel: 'test-model', generate: async ({ prompt }: any) => ({ text: JSON.stringify(f.ai!(prompt)), usage: { provider: 'gemini', model: 'test-model', inputTokens: 10, outputTokens: 5, costUSD: 0.001 } }) } : null }))
vi.mock('../ai/usage-logger.service.js', () => ({ logUsage: (row: any) => { f.logged.push(row) } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, type MediaFamilyIds } from '../../test-support/media-family.js'
import { applyMediaPlanOps } from '../images/media-plan.service.js'
import { photoUse } from '../images/photo-use.service.js'
import { altTextFor, removePhotos } from '../images/media-library-edit.service.js'
import { isOnMediaPlan } from '../images/media-plan-switch.js'
import { sheetMediaPlan } from '../images/media-plan.service.js'
import { readLibrary, sameLooking, type LibraryQuery } from './library-read.js'
import { addToProduct, changeFile, deleteFiles, deleteFolder, deleteForGood, fileView, keepOne, moveFiles, proposeAlts, readBin, replaceFile, restoreFolder, restoreFromBin, saveAlts, saveFolder, tagFiles, undoLibrary } from './library-edit.service.js'
import { cleanUpUnreferencedMedia } from '../images/media-file-cleanup.service.js'
import { drawVersion, saveVersion, storeFile, storeZip } from './library-store.service.js'
import { brandKit, brands, deleteWord, followsKit, restoreWord, saveKit, saveWord } from './brand-kit.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const read = (q: LibraryQuery = {}) => scoped(() => readLibrary(q))
let ids: MediaFamilyIds, a = '', b = '', lonely = ''
const picture = (r: number, size = 1400) => sharp({ create: { width: size, height: size, channels: 3, background: { r, g: 40, b: 80 } } }).jpeg().toBuffer()
const slots = (photoId: string) => scoped(async () => (await photoUse(ids.root, photoId)).sets.map(s => `${s.set}:${s.position}`))

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('a real request was made') }))
  await scoped(async () => {
    const family = await makeMediaFamily(prisma); ids = family.ids
    a = await family.photo('front'); b = await family.photo('back'); lonely = await family.photo('unused')
    // The same picture on a size: one card.
    await prisma.productImage.create({ data: { productId: (await prisma.product.findFirst({ where: { parentId: ids.root } }))!.id, url: (await prisma.productImage.findFirst({ where: { id: a } }))!.url, type: 'ALT' } })
    await prisma.productImage.updateMany({ where: { id: { in: [a, b] } }, data: { width: 1600, height: 1600, alt: null } }); await prisma.productImage.updateMany({ where: { id: lonely }, data: { width: 480, height: 480 } })
    await applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [a, b] }] }, null)
  })
}, 120_000)
afterAll(async () => { await f.db?.close() })
beforeEach(() => { f.ai = null; f.logged.length = 0; f.dropped.length = 0 })
const pi = (id: string) => `pi_${id}`

describe('the list', () => {
  it('one card for one picture; every number is its list', async () => {
    const all = await read()
    expect(all.items.map(i => i.id).filter(id => [pi(a), pi(b), pi(lonely)].includes(id))).toHaveLength(3)
    for (const [problem, n] of Object.entries(all.problems)) expect((await read({ problem: problem as never })).total, problem).toBe(n)
    expect((await read({ problem: 'unused' })).items.map(i => i.id)).toEqual([pi(lonely)]); expect((await read({ problem: 'small' })).items.map(i => i.id)).toEqual([pi(lonely)])
    expect((await read({ problem: 'alt' })).items.map(i => i.id).sort()).toEqual([pi(a), pi(b)].sort())
    expect(all.kinds.photo).toBe(all.all)
  })
  it('two prints that agree are one picture; an answer "not the same" keeps them apart', () => {
    const print = (id: string, d: number, over = {}) => ({ id, a: Uint16Array.from([1, 2, 3, 4]), d: Uint16Array.from([d]), ids: new Set([id]), distinct: new Set<string>(), version: null, ...over })
    expect([...sameLooking([print('x', 0), print('y', 1), print('z', 0xffff, { a: Uint16Array.from([0xffff, 0xffff, 0, 0]) })]).keys()]).toEqual(['x', 'y'])
    expect(sameLooking([print('x', 0, { distinct: new Set(['y']) }), print('y', 0)]).size).toBe(0)
  })
})

describe('name, folder, tags, alt text', () => {
  it('many at once, every row of a picture, and the way back', async () => {
    const folder = await scoped(() => saveFolder({ name: 'Spring' })), before = await read()
    const tagged = await scoped(() => tagFiles([pi(a), pi(b)], ['Main', ' main ', 'Jacket'])), moved = await scoped(() => moveFiles([pi(a), pi(b)], folder.id))
    const now = await read({ folder: folder.id }); expect(now.total).toBe(2); expect(now.items[0].tags.sort()).toEqual(['Jacket', 'Main']); expect(now.folders.find(x => x.id === folder.id)?.count).toBe(2)
    expect((await read({ text: 'jacket main' })).total).toBe(2)
    expect(await scoped(() => prisma.productImage.count({ where: { folderId: folder.id } }))).toBe(3)
    await scoped(() => undoLibrary(moved.undo)); await scoped(() => undoLibrary(tagged.undo))
    expect((await read()).folders.find(x => x.id === folder.id)?.count).toBe(0); expect((await scoped(() => fileView(pi(a)))).tags).toEqual([]); expect((await read()).all).toBe(before.all)
  })
  it('a name and texts per language stay on the picture; undo puts them back', async () => {
    const changed = await scoped(() => changeFile(pi(a), { name: 'RV_front.jpg', alt: { it: 'Giacca nera', de: '  ' } }))
    expect(changed.file).toMatchObject({ name: 'RV_front.jpg', alt: { it: 'Giacca nera' } }); expect((await read({ problem: 'alt' })).items.map(i => i.id)).toEqual([pi(b)])
    await scoped(() => undoLibrary(changed.undo)); expect((await scoped(() => fileView(pi(a)))).alt).toEqual({})
  })
  it('a folder that goes gives its files to the folder above, and comes back whole', async () => {
    const top = await scoped(() => saveFolder({ name: 'Top' })), sub = await scoped(() => saveFolder({ name: 'Sub', parentId: top.id }))
    await scoped(() => moveFiles([pi(a)], sub.id)); expect((await read()).folders.find(x => x.id === top.id)?.count).toBe(1)
    await expect(scoped(() => saveFolder({ id: top.id, parentId: sub.id }))).rejects.toThrow('cannot stand in itself'); await expect(scoped(() => saveFolder({ name: 'top' }))).rejects.toThrow('with this name already')
    const gone = await scoped(() => deleteFolder(sub.id)); expect((await scoped(() => fileView(pi(a)))).folderId).toBe(top.id)
    await scoped(() => restoreFolder(gone.undo)); expect((await scoped(() => fileView(pi(a)))).folderId).toBe(sub.id); await scoped(() => moveFiles([pi(a)], null))
  })
  it('AI writes proposals only: nothing is saved, the call is counted; without a key it says why', async () => {
    await expect(scoped(() => proposeAlts([pi(b)], ['it']))).rejects.toThrow('There is no AI key on this server.')
    f.ai = () => ({ pictures: [{ id: pi(b), texts: { it: 'Giacca, dietro', de: 'Jacke, Rücken' } }] })
    const answer = await scoped(() => proposeAlts([pi(b)], ['it', 'de'])); expect(answer.files[0].texts).toEqual({ it: 'Giacca, dietro', de: 'Jacke, Rücken' })
    expect((await scoped(() => fileView(pi(b)))).alt).toEqual({}); expect(f.logged).toEqual([expect.objectContaining({ feature: 'alt-text', ok: true })])
    const saved = await scoped(() => saveAlts([{ id: pi(b), alt: answer.files[0].texts }])); expect((await scoped(() => fileView(pi(b)))).alt).toEqual({ it: 'Giacca, dietro', de: 'Jacke, Rücken' }); await scoped(() => undoLibrary(saved.undo))
  })
})

describe('new files, products, doubles, bin', () => {
  it('the same file is stored once; a file that is no file is refused in words', async () => {
    const buffer = await picture(200), one = await scoped(() => storeFile({ buffer, name: 'Logo dark.jpg' })), n = f.stored, two = await scoped(() => storeFile({ buffer, name: 'Again.jpg' }))
    expect([one.state, two.state, two.id, f.stored]).toEqual(['NEW', 'SAME', one.id, n]); await expect(scoped(() => storeFile({ buffer: Buffer.from('hello'), name: 'x.jpg' }))).rejects.toThrow('not a photo Nexus can read')
    const pdf = await scoped(() => storeFile({ buffer: Buffer.from('%PDF-1.7 test'), name: 'manual.pdf' })); expect((await read({ kind: 'file' })).items.map(i => i.id)).toEqual([pdf.id])
  })
  it('a ZIP brings its folders', async () => {
    const { default: JSZip } = await import('jszip'), zip = new JSZip(); zip.file('Shoot/Day 1/a.jpg', await picture(11)); zip.file('__MACOSX/x', 'y'); zip.file('Shoot/note.txt', 'text')
    const done = await scoped(async () => storeZip(await zip.generateAsync({ type: 'nodebuffer' }), null)); expect(done).toMatchObject({ files: 2, added: 1, failed: [{ name: 'Shoot/note.txt' }] }); expect((await read()).folders.map(x => x.name)).toEqual(expect.arrayContaining(['Shoot', 'Day 1']))
  })
  it('to a product: in its library, or shown too; everywhere replaced and back', async () => {
    const fresh = await scoped(async () => storeFile({ buffer: await picture(90), name: 'New front.jpg' }))
    const added = await scoped(() => addToProduct([fresh.id], ids.root, false, null)); expect(added).toMatchObject({ added: 1, there: 0 }); expect((await scoped(() => fileView(fresh.id))).usedIn).toEqual([]); await scoped(() => undoLibrary(added.undo)); expect((await scoped(() => fileView(fresh.id))).alsoIn).toEqual([])
    const before = await slots(a), done = await scoped(() => replaceFile(pi(a), fresh.id, null)); expect(done.products).toBe(1); expect(await slots(a)).toEqual([]); expect((await scoped(() => fileView(fresh.id))).usedIn).toHaveLength(1)
    await scoped(() => undoLibrary(done.undo)); expect(await slots(a)).toEqual(before); expect((await scoped(() => fileView(fresh.id))).usedIn).toEqual([])
  })
  it('🔴 a product that is not on the photo plan goes there first, with all its photos (03-2, 03-10)', async () => {
    const make = async (sku: string) => scoped(async () => { const product = await prisma.product.create({ data: { sku, name: `Gloves ${sku}`, basePrice: 5 } }), photos: string[] = []
      for (const [i, name] of ['one', 'two', 'three'].entries()) photos.push((await prisma.productImage.create({ data: { productId: product.id, url: `https://cdn.example/${sku}-${name}.jpg`, type: i ? 'ALT' : 'MAIN', sortOrder: i, width: 1600, height: 1600 } })).id); return { id: product.id, photos } })
    const row = (rootId: string) => scoped(async () => (await sheetMediaPlan(rootId))!.row(rootId, null, 'it').items.map(i => i.id))
    const chart = await scoped(async () => storeFile({ buffer: await picture(211), fileName: 'chart.jpg' }))
    const gloves = await make('GLV'); await scoped(() => addToProduct([chart.id], gloves.id, true, null))
    const shown = await row(gloves.id); expect(shown.slice(0, 3)).toEqual(gloves.photos); expect(shown).toHaveLength(4)
    // Not shown: its rows stay as they were, on the plan.
    const quiet = await make('GLW'); await scoped(() => addToProduct([chart.id], quiet.id, false, null)); expect(await row(quiet.id)).toEqual(quiet.photos)
    // Replace everywhere: the new photo takes the place of the old one.
    const swap = await make('GLX'), other = await scoped(async () => storeFile({ buffer: await picture(17), fileName: 'other.jpg' }))
    expect((await scoped(() => replaceFile(pi(swap.photos[0]), other.id, null))).products).toBe(1)
    const after = await row(swap.id); expect(after.slice(1)).toEqual(swap.photos.slice(1)); expect(after[0]).not.toBe(swap.photos[0])
    // Where a person must decide first (photos of the older eBay page), nothing is changed.
    const old = await make('GLY'); await scoped(async () => { await prisma.channelListing.create({ data: { productId: old.id, channel: 'EBAY', marketplace: 'IT', channelMarket: 'EBAY_IT', region: 'IT', channelConnectionId: ids.ebay } }); await prisma.listingImage.create({ data: { productId: old.id, platform: 'EBAY', scope: 'PLATFORM', role: 'GALLERY', url: 'https://cdn.example/GLY-two.jpg', position: 0 } as never }) })
    await expect(scoped(() => addToProduct([chart.id], old.id, true, null))).rejects.toThrow('Open its Images page, then do this again')
    expect(await scoped(() => isOnMediaPlan(old.id))).toBe(false); expect(await scoped(() => prisma.productImage.count({ where: { productId: old.id } }))).toBe(3)
  })
  it('🔴 a photo that an A+ page or the brand kit shows is not deleted on the Images page either (03-16)', async () => {
    const doc = await scoped(() => prisma.aPlusContent.create({ data: { name: 'Rain page', marketplace: 'IT', locale: 'it-IT', modules: { create: { type: 'STANDARD_HEADER_IMAGE_TEXT', payload: { block: { image: { assetId: pi(b), altText: 'x' } } } } } } as never }))
    await expect(scoped(() => removePhotos(ids.root, { ids: [b], takeOut: true }, null))).rejects.toThrow('This photo stands in the A+ page “Rain page”. Take it out there first.')
    await scoped(() => prisma.aPlusContent.delete({ where: { id: doc.id } }))
  })
  it('the name of a file is never an alt text for a shop (03-19)', () => {
    const photo = (alt: string | null, over = {}) => altTextFor({ alt, url: 'https://cdn.example/x9.jpg', ...over }, 'it')
    expect([photo('IMG_0032 (2)'), photo('RV-1-BK_front'), photo('front.jpg'), photo('Giacca', { fileName: 'giacca.png' }), photo(null)]).toEqual(['', '', '', '', ''])
    expect(photo('Giacca da moto nera')).toBe('Giacca da moto nera'); expect(photo('IMG_1', { altByLanguage: { it: 'Guanti' } })).toBe('Guanti')
  })
  it('delete is the bin: out of every place, back with every place; "for good" also drops the stored file', async () => {
    const before = await slots(b), gone = await scoped(() => deleteFiles([pi(b)], null)); expect((await read()).items.some(i => i.id === pi(b))).toBe(false); expect((await read()).bin).toBe(1)
    await scoped(() => undoLibrary(gone.undo)); expect(await slots(b)).toEqual(before); expect((await read()).bin).toBe(0)
    const file = await scoped(async () => storeFile({ buffer: await picture(33), name: 'Old.jpg' })); await scoped(() => tagFiles([file.id], ['Old'])); await scoped(() => deleteFiles([file.id], null))
    const [item] = (await scoped(() => readBin())).items; expect(item).toMatchObject({ name: 'Old.jpg', kind: 'photo' }); await scoped(() => restoreFromBin([{ id: item.id }])); expect((await scoped(() => fileView(file.id))).tags).toEqual(['Old'])
    await scoped(() => deleteFiles([file.id], null)); const [again] = (await scoped(() => readBin())).items; expect(await scoped(() => deleteForGood([{ id: again.id }]))).toEqual({ deleted: 1 }); expect(f.dropped).toHaveLength(1); expect((await read()).bin).toBe(0)
  })
  it('🔴 out of the bin after somebody changed the photo set: every photo comes back, only that place stays empty, and it is said', async () => {
    const spare = (await scoped(() => prisma.productImage.create({ data: { productId: ids.root, url: 'https://cdn.example/spare.jpg', type: 'ALT' } }))).id
    const before = await slots(b); await scoped(() => deleteFiles([pi(b)], null)); await scoped(() => deleteFiles([pi(lonely)], null))
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [spare] }] }, null))
    const { items } = await scoped(() => readBin()); expect(items).toHaveLength(2)
    expect(await scoped(() => restoreFromBin(items.map(i => ({ id: i.id, productId: i.productId }))))).toEqual({ restored: 2, placesLeft: 1, words: '1 photo set was changed after the delete: put the photo in there yourself.' })
    expect((await read()).bin).toBe(0); expect(await slots(b)).toEqual([]); for (const id of [b, lonely]) expect((await scoped(() => fileView(pi(id)))).id).toBe(pi(id))
    // One that is back already does not stop another one.
    await scoped(() => deleteFiles([pi(lonely)], null)); const [again] = (await scoped(() => readBin())).items
    expect(await scoped(() => restoreFromBin([{ id: items[0].id, productId: items[0].productId }, { id: again.id, productId: again.productId }]))).toMatchObject({ restored: 1, words: expect.stringContaining('back already') })
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'remove', set: 'common', assetId: spare }, { op: 'insert', set: 'common', assetIds: [b] }] }, null)); expect(await slots(b)).toEqual(before)
    await scoped(() => prisma.productImage.delete({ where: { id: spare } }))
  })
  it('🔴 Undo of a folder leaves the alt text and the tag that somebody else wrote meanwhile; a name that was changed after stays, and it says so', async () => {
    const folder = await scoped(() => saveFolder({ name: 'Undo' })) as { id: string }, card = () => scoped(() => fileView(pi(lonely)))
    const start = await card(), moved = await scoped(() => moveFiles([pi(lonely)], folder.id)); await scoped(() => changeFile(pi(lonely), { alt: { it: 'Di un altro' } })); await scoped(() => tagFiles([pi(lonely)], ['Theirs']))
    await scoped(() => undoLibrary(moved.undo)); expect(await card()).toMatchObject({ folderId: start.folderId, alt: { it: 'Di un altro' }, tags: ['Theirs'] })
    const mine = await scoped(() => changeFile(pi(lonely), { name: 'Mine' })); await scoped(() => changeFile(pi(lonely), { name: 'Theirs' }))
    expect((await scoped(() => undoLibrary(mine.undo))).words).toContain('after you'); expect(JSON.stringify([(await card()).name, (await card()).label])).toContain('Theirs')
  })
  it('🔴 a file that a photo in the bin still needs stays at the photo store, whoever deletes its copy', async () => {
    const file = await scoped(async () => storeFile({ buffer: await picture(44), name: 'Needed.jpg' })), asset = await scoped(() => prisma.digitalAsset.findFirstOrThrow({ where: { label: 'Needed.jpg' } })), bytes = { publicId: asset.storageId, url: asset.url, mediaType: 'IMAGE' }
    await scoped(() => deleteFiles([file.id], null)); expect(await scoped(() => cleanUpUnreferencedMedia(bytes))).toBe(false); expect(f.dropped).toEqual([])
    const [item] = (await scoped(() => readBin())).items; await scoped(() => deleteForGood([{ id: item.id }])); expect(f.dropped).toHaveLength(1)
  })
  it('"Keep one": the kept photo takes the places, the other goes to the bin, and Undo is one press', async () => {
    const before = await slots(b), done = await scoped(() => keepOne(pi(lonely), pi(b), null)); expect(await slots(lonely)).toEqual(before); expect((await read()).bin).toBe(1)
    await scoped(() => undoLibrary(done.undo)); expect(await slots(b)).toEqual(before); expect(await slots(lonely)).toEqual([])
  })
  it('a version: the shape, on white, with the logo; saved beside the original', async () => {
    f.photo = await sharp({ create: { width: 400, height: 800, channels: 3, background: '#336699' } }).jpeg().toBuffer()
    const white = await sharp(await drawVersion(f.photo, { shape: 'white-1500' })).raw().toBuffer({ resolveWithObject: true }); expect([white.info.width, white.info.height, white.data[0]]).toEqual([1500, 1500, 255])
    const logo = await sharp({ create: { width: 100, height: 50, channels: 3, background: '#ff0000' } }).png().toBuffer(), marked = await sharp(await drawVersion(f.photo, { shape: 'square-1080', mark: { kind: 'logo', file: 'x', place: 'SE', width: 20, strength: 100 } }, logo)).extract({ left: 900, top: 980, width: 1, height: 1 }).raw().toBuffer(); expect(marked[0]).toBeGreaterThan(200)
    const made = await scoped(() => saveVersion(pi(a), { shape: 'card-1200' })); expect(made).toMatchObject({ state: 'NEW', width: 1200, height: 630 })
  })
})

describe('brand kit', () => {
  it('voice and words live where every AI text reads them; the check counts our own texts', async () => {
    const brand = 'Testbrand'; await scoped(() => prisma.product.updateMany({ data: { brand } })); await scoped(() => prisma.marketplace.updateMany({ data: { isParticipating: true } }))
    const child = await scoped(() => prisma.product.findFirst({ where: { id: ids.root } })); await scoped(() => prisma.productTranslation.create({ data: { productId: child!.id, language: 'de', name: 'Die sicherste Jacke' } }))
    await scoped(() => saveKit(brand, { line: 'For riders', colours: [{ name: 'Night', hex: '#2B3038' }], voices: { de: { text: 'Kurz und klar.', english: 'Short and clear.' } } }, null))
    expect(await scoped(() => prisma.brandVoice.findFirst({ where: { brand, language: 'de' } }))).toMatchObject({ body: 'Kurz und klar.', english: 'Short and clear.', isActive: true })
    const word = await scoped(() => saveWord(brand, { kind: 'AVOID', language: 'de', word: 'sicherste', why: 'Amazon wants proof', instead: 'robuste', english: 'safest' }))
    await expect(scoped(() => saveWord(brand, { kind: 'AVOID', language: 'de', word: 'Sicherste' }))).rejects.toThrow('in the list already'); await expect(scoped(() => saveWord(brand, { kind: 'USE', language: 'de', word: 'sicherste' }))).rejects.toThrow('Take it out there first')
    const kit = await scoped(() => brandKit(brand)); expect(kit.words).toEqual([expect.objectContaining({ word: 'sicherste', instead: 'robuste', english: 'safest' })]); expect(kit.brain.on).toBe(false)
    expect((await scoped(() => followsKit(brand))).find(l => l.id === 'products')).toMatchObject({ tone: 'bad', count: 1, items: [{ words: '“sicherste”', link: { kind: 'product', language: 'de' } }] })
    const { undo } = await scoped(() => deleteWord(word.id)); expect((await scoped(() => followsKit(brand))).find(l => l.id === 'products')).toBeUndefined(); await scoped(() => restoreWord(undo)); expect((await scoped(() => brandKit(brand))).words).toHaveLength(1)
    await expect(scoped(() => saveKit(brand, { colours: [{ name: 'x', hex: 'red' }] }, null))).rejects.toThrow('is not a colour'); expect((await scoped(() => brands()))[0]).toMatchObject({ brand, hasKit: true })
  })
})

it('each change leaves one line in the audit log: who, what, which files; a look leaves none', async () => {
  const app = Fastify(); app.addHook('preHandler', (_r, _p, done) => { withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done) }); await app.register((await import('../../routes/content-library.routes.js')).default)
  const [one, two] = (await read()).items.map(i => i.id), lines = () => scoped(() => prisma.auditLog.findMany({ where: { action: { startsWith: 'LIBRARY_' } }, orderBy: { createdAt: 'asc' }, select: { action: true, entityId: true, metadata: true } })), before = (await lines()).length
  expect((await app.inject({ method: 'POST', url: '/content/library/tag', payload: { ids: [one, two], add: ['Checked'] } })).statusCode).toBe(200); expect((await app.inject({ method: 'POST', url: '/content/library/delete-facts', payload: { ids: [one] } })).statusCode).toBe(200)
  await vi.waitFor(async () => expect((await lines()).slice(before)).toEqual([{ action: 'LIBRARY_TAG', entityId: one, metadata: { count: 2, files: [one, two] } }])); await app.close()
})
