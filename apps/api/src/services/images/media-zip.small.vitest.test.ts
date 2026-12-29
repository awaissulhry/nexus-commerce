import JSZip from 'jszip'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Images server — the small ZIP: a good JPEG byte for byte, a too big one as a 2,500 px copy, each photo made once, the size
 *  known before the download, one market's photos only. The photo store is a stand-in; sharp, the ZIP and the schema are real. */
const state = vi.hoisted(() => ({ db: null as any, files: new Map<string, Buffer>(), fetched: [] as string[] }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../pim/catalog-source-fetch.js', () => ({ fetchCatalogSource: async (url: string, maxBytes = 10 * 1024 * 1024) => {
  state.fetched.push(url)
  const buffer = state.files.get(url)
  if (!buffer) throw new Error('Source returned HTTP 404')
  if (buffer.length > maxBytes) throw new Error('Source file is too large')
  return { buffer }
} }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, testJpeg, type MediaFamilyIds } from '../../test-support/media-family.js'
import { amazonArchiveDownload, amazonArchivePreview, prepareAmazonArchive } from './media-plan-archive.service.js'
import { applyMediaPlanOps } from './media-plan.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let ids: MediaFamilyIds
const p: Record<string, string> = {}
const bytes: Record<string, Buffer> = {}
const request = (market = 'IT', kind: 'slots' | 'country' = 'slots') => ({ accountId: ids.amazon, market, kind })
const zipOf = async (archive: Awaited<ReturnType<typeof amazonArchiveDownload>>) => {
  const chunks: Buffer[] = []
  await scoped(async () => { for await (const chunk of archive.stream) chunks.push(chunk as Buffer) })
  const buffer = Buffer.concat(chunks)
  return { buffer, zip: await JSZip.loadAsync(buffer, { checkCRC32: true }) }
}

beforeAll(async () => {
  bytes.good = await testJpeg(1, 2000, 2000)
  // A camera photo: 5,400 px of fine noise, over Amazon's 10 MB.
  const noise = Buffer.alloc(5400 * 3600 * 3); let x = 7
  for (let i = 0; i < noise.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; noise[i] = 96 + (x >>> 27) }
  bytes.big = await sharp(noise, { raw: { width: 5400, height: 3600, channels: 3 } }).jpeg({ quality: 97, chromaSubsampling: '4:4:4' }).toBuffer()
  bytes.png = await testJpeg(3, 1500, 1500, { format: 'png' })
  bytes.turned = await sharp(await testJpeg(4, 1600, 1000)).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  bytes.de = await testJpeg(5, 1800, 1800)
  await scoped(async () => {
    const family = await makeMediaFamily(prisma)
    ids = family.ids
    for (const [name, buffer] of Object.entries(bytes)) {
      const url = `https://cdn.example/${name}.${name === 'png' ? 'png' : 'jpg'}`
      state.files.set(url, buffer)
      const meta = await sharp(buffer).metadata()
      p[name] = await family.photo(name, { url, width: meta.width, height: meta.height, fileSize: buffer.length, mimeType: name === 'png' ? 'image/png' : 'image/jpeg' })
    }
    await applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'insert', set: 'common', assetIds: [p.good, p.png] },
      { op: 'insert', set: 'value:color:black', assetIds: [p.big] }, { op: 'insert', set: 'value:color:yellow', assetIds: [p.turned] }] }, null)
    // Amazon DE alone shows another black photo.
    await applyMediaPlanOps(ids.root, { address: { layer: 'LISTING', channel: 'AMAZON', marketplace: 'DE', accountId: ids.amazon, marketOnly: true }, ops: [{ op: 'replace', set: 'value:color:black', assetIds: [p.de] }] }, null)
  })
}, 120_000)
beforeEach(() => { state.fetched.length = 0 })
afterAll(async () => { await state.db?.close() })

describe('the small Amazon ZIP', () => {
  it('says its files and about how big it is before any photo was read', async () => {
    const read = await scoped(() => amazonArchivePreview(ids.root, request()))
    expect(state.fetched).toEqual([])
    expect(read.issues).toEqual([])
    expect(read.size).toMatchObject({ exact: false, ready: 0, photos: 4, files: 11 })
    expect(read.size.bytes).toBeGreaterThan(bytes.good.length * 4)
    expect(read.photos.find(x => x.assetId === p.big)).toMatchObject({ state: 'WAITING', files: 2, source: { bytes: bytes.big.length, width: 5400 } })
  })
  it('a good JPEG goes in byte for byte; a photo over 10 MB becomes a 2,500 px copy; a PNG and a turned photo become upright JPEGs', async () => {
    expect(bytes.big.length).toBeGreaterThan(10 * 1024 * 1024)
    const { size, photos } = await scoped(() => prepareAmazonArchive(ids.root, request()))
    expect(size).toMatchObject({ exact: true, ready: 4 })
    const big = photos.find(x => x.assetId === p.big)!
    expect(big).toMatchObject({ asIs: false, width: 2500, height: 1667 })
    expect(big.bytes).toBeLessThan(10 * 1024 * 1024)
    const preview = await scoped(() => amazonArchivePreview(ids.root, request()))
    const archive = await scoped(() => amazonArchiveDownload(ids.root, { ...request(), digest: preview.digest }))
    const { buffer, zip } = await zipOf(archive)
    expect(buffer.length).toBe(archive.bytes)
    expect(archive.bytes).toBe(preview.size.bytes)
    const nameOf = (id: string) => preview.files.filter(f => f.assetId === id).map(f => f.name)
    for (const name of nameOf(p.good)) expect((await zip.file(name)!.async('nodebuffer')).equals(bytes.good)).toBe(true)
    expect(nameOf(p.big).sort()).toEqual(['B0FXTEST02.MAIN.jpg', 'B0FXTEST03.MAIN.jpg'])
    const turned = await sharp(await zip.file(nameOf(p.turned)[0])!.async('nodebuffer')).metadata()
    expect([turned.format, turned.width, turned.height]).toEqual(['jpeg', 1000, 1600])
    expect((await sharp(await zip.file(nameOf(p.png)[0])!.async('nodebuffer')).metadata()).format).toBe('jpeg')
  })
  it('makes each photo once and keeps it: the next ZIP makes nothing again', async () => {
    const preview = await scoped(() => amazonArchivePreview(ids.root, request()))
    state.fetched.length = 0
    const archive = await scoped(() => amazonArchiveDownload(ids.root, { ...request(), digest: preview.digest }))
    expect(state.fetched).toEqual([])
    await zipOf(archive)
    // Only the good JPEG is read from the photo store, once, although it fills four files.
    expect(state.fetched).toEqual(['https://cdn.example/good.jpg'])
  })
  it('a market\'s ZIP holds that market\'s photos and never another market\'s', async () => {
    const de = await scoped(() => amazonArchivePreview(ids.root, request('DE', 'country')))
    expect(de.files.filter(f => f.slot === 'MAIN' && f.asin === 'B0FXTEST02').map(f => f.assetId)).toEqual([p.de])
    expect(de.files.some(f => f.assetId === p.big)).toBe(false)
    const it_ = await scoped(() => amazonArchivePreview(ids.root, request('IT')))
    expect(it_.files.some(f => f.assetId === p.de)).toBe(false)
  })
  it('a photo that changed at its address breaks the download; it is never sent as another photo', async () => {
    const preview = await scoped(() => amazonArchivePreview(ids.root, request()))
    const archive = await scoped(() => amazonArchiveDownload(ids.root, { ...request(), digest: preview.digest }))
    state.files.set('https://cdn.example/good.jpg', bytes.de)
    await expect(zipOf(archive)).rejects.toThrow(/changed at its address/)
    state.files.set('https://cdn.example/good.jpg', bytes.good)
  })
})
