/**
 * Content › Library (2026-12-24) — a new file of the business: from the computer, from a ZIP (its folders come along), from a web
 * address, or made from a library photo ("Make a version"). One way in: the file's own bytes say what it is, the same file is
 * never stored twice, it goes where the business keeps its files (its Shopify store when one is connected, else our photo
 * store), and it gets the two prints that find doubles.
 */
import JSZip from 'jszip'
import type { Prisma } from '@prisma/client'
import sharp, { type OverlayOptions } from 'sharp'
import prisma from '../../db.js'
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../cloudinary.service.js'
import { aHashBuffer, dHash256Buffer, sha256Buffer } from '../images/image-hash.service.js'
import { inspectPhotoFile, PhotoFileError, photoSizeNotes, sizeWords } from '../images/photo-file.js'
import { readPhotoBytes } from '../images/photo-derive.service.js'
import { safeFetch, SafeFetchError } from '../net/safe-fetch.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { cardsOf } from './library-edit.service.js'
import { forgetLibrary } from './library-read.js'

const MB = 1024 * 1024
export const FILE_MAX_BYTES = 200 * MB
export const ZIP_MAX_BYTES = 500 * MB
const ZIP_MAX_FILES = 1000
const refuse = (message: string, status = 409): never => { throw new WorkspaceScopeError(message, status) }

/** Videos and documents by their first bytes; photos are read by sharp. */
function otherFile(buffer: Buffer, name: string): { type: 'video' | 'document' | 'model3d'; mimeType: string } | null {
  const head = buffer.subarray(0, 64).toString('latin1'), ext = name.toLowerCase().split('.').pop() ?? ''
  if (head.slice(4, 8) === 'ftyp' && !/^(heic|heix|hevc|mif1|msf1|heim|heis|avif|avis)$/.test(head.slice(8, 12))) return { type: 'video', mimeType: head.slice(8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4' }
  if (/^\x1aE\xdf\xa3/.test(head)) return { type: 'video', mimeType: 'video/webm' }
  if (head.startsWith('%PDF')) return { type: 'document', mimeType: 'application/pdf' }
  if (head.startsWith('glTF')) return { type: 'model3d', mimeType: 'model/gltf-binary' }
  const office: Record<string, string> = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
  return head.startsWith('PK') && office[ext] ? { type: 'document', mimeType: office[ext] } : null
}

export interface NewFile { buffer: Buffer; name: string; folderId?: string | null; tagIds?: string[]; alt?: Record<string, string>; /** Kept with the file: where it comes from. */ from?: Record<string, unknown> }
export interface StoredFile { id: string; name: string; url: string; state: 'NEW' | 'SAME'; notes: string[]; width: number | null; height: number | null }

export async function storeFile(input: NewFile): Promise<StoredFile> {
  const { buffer } = input, name = input.name.trim().slice(0, 200) || 'File'
  if (!buffer.length) refuse('This file is empty.', 422)
  if (buffer.length > FILE_MAX_BYTES) refuse(`This file is ${sizeWords(buffer.length)}. Nexus takes files up to ${FILE_MAX_BYTES / MB} MB.`, 413)
  if (input.folderId && !(await prisma.assetFolder.count({ where: { id: input.folderId } }))) refuse('This folder is not here any more. Reload the page.', 404)
  const other = otherFile(buffer, name)
  const facts = other ? null : await inspectPhotoFile(buffer).catch((error: unknown) => (error instanceof PhotoFileError ? refuse(error.message, error.statusCode) : Promise.reject(error)))
  const contentHash = sha256Buffer(buffer)
  const known = await prisma.digitalAsset.findFirst({ where: { contentHash } })
  if (known) {
    // It is here already: it goes to the folder the person chose, its name and texts stay.
    if (input.folderId && known.folderId !== input.folderId) await prisma.digitalAsset.update({ where: { id: known.id }, data: { folderId: input.folderId } })
    forgetLibrary()
    return { id: `da_${known.id}`, name: known.label, url: known.url, state: 'SAME', notes: [], width: facts?.width ?? null, height: facts?.height ?? null }
  }
  const cap = Number.parseInt(process.env.MC_STORAGE_HARD_QUOTA_BYTES ?? '', 10)
  if (Number.isFinite(cap) && cap > 0) { const used = (await prisma.digitalAsset.aggregate({ _sum: { sizeBytes: true } }))._sum.sizeBytes ?? 0; if (used + buffer.length > cap) refuse(`The storage is full (${sizeWords(used)} of ${sizeWords(cap)}). Delete files for good in the bin first.`, 507) }
  const prints = facts ? await Promise.all([aHashBuffer(buffer), dHash256Buffer(buffer)]).then(([perceptualHash, dhash256]) => ({ perceptualHash, dhash256 }), () => ({})) : {}
  const extra = { contentHash, ...prints, folderId: input.folderId ?? null, ...(input.alt && Object.keys(input.alt).length ? { altByLanguage: input.alt } : {}) }
  const tag = async (assetId: string) => { if (input.tagIds?.length) await prisma.assetTag.createMany({ data: input.tagIds.map(tagId => ({ assetId, tagId })), skipDuplicates: true }) }
  const { defaultShopifyMediaAccount, uploadReadyShopifyAsset, ShopifyMediaError } = await import('../shopify/media-library.service.js')
  try {
    const accountId = await defaultShopifyMediaAccount()
    if (accountId) {
      const { asset } = await uploadReadyShopifyAsset(accountId, buffer, name)
      const saved = await prisma.digitalAsset.update({ where: { id: asset.id }, data: { ...extra, ...(input.from ? { metadata: { ...((asset.metadata as object) ?? {}), ...input.from } as Prisma.InputJsonValue } : {}) } })
      await tag(saved.id); forgetLibrary()
      return { id: `da_${saved.id}`, name: saved.label, url: saved.url, state: 'NEW', notes: facts ? photoSizeNotes(facts.width, facts.height) : [], width: facts?.width ?? null, height: facts?.height ?? null }
    }
  } catch (error) { if (error instanceof ShopifyMediaError) refuse(error.message, error.statusCode); throw error }
  if (!isCloudinaryConfigured()) refuse('There is no place to keep files yet. Connect a Shopify store in Channels, then upload again.', 503)
  const put = await uploadBufferToCloudinary(buffer, { folder: `marketing-content/${input.folderId ?? 'unfiled'}`, resourceType: other ? (other.type === 'video' ? 'video' : 'raw') : 'image' })
  try {
    const saved = await prisma.digitalAsset.create({ data: { label: name, originalFilename: name, type: other?.type ?? 'image', mimeType: other?.mimeType ?? facts!.mimeType, sizeBytes: put.bytes || buffer.length, storageProvider: 'cloudinary', storageId: put.publicId, url: put.url, ...extra,
      metadata: { width: facts?.width ?? put.width ?? null, height: facts?.height ?? put.height ?? null, format: put.format, durationSeconds: put.durationSeconds ?? null, resourceType: put.resourceType ?? null, ...input.from } as Prisma.InputJsonValue } })
    await tag(saved.id); forgetLibrary()
    return { id: `da_${saved.id}`, name, url: saved.url, state: 'NEW', notes: facts ? photoSizeNotes(facts.width, facts.height) : [], width: facts?.width ?? null, height: facts?.height ?? null }
  } catch (error) {
    // The same file at the same moment from another window: that one is the answer.
    const other = (error as { code?: string }).code === 'P2002' ? await prisma.digitalAsset.findFirst({ where: { contentHash } }) : null
    if (other) return { id: `da_${other.id}`, name: other.label, url: other.url, state: 'SAME', notes: [], width: facts?.width ?? null, height: facts?.height ?? null }
    throw error
  }
}

/** A ZIP with its folders. A file that fails does not stop the others. */
export async function storeZip(buffer: Buffer, folderId: string | null) {
  if (buffer.length > ZIP_MAX_BYTES) refuse(`This ZIP is ${sizeWords(buffer.length)}. The most is ${ZIP_MAX_BYTES / MB} MB.`, 413)
  let zip: JSZip
  try { zip = await JSZip.loadAsync(buffer) } catch { return refuse('This ZIP could not be opened. Make it again, then try once more.', 422) }
  const entries = Object.values(zip.files).filter(f => !f.dir && !f.name.startsWith('__MACOSX/') && !f.name.split('/').some(part => part.startsWith('.')))
  if (entries.length > ZIP_MAX_FILES) refuse(`This ZIP holds ${entries.length} files. The most is ${ZIP_MAX_FILES}.`, 413)
  const folders = new Map<string, string | null>([['', folderId]])
  const folderOf = async (parts: string[]): Promise<string | null> => {
    const key = parts.join('/'); if (folders.has(key)) return folders.get(key)!
    const parentId = await folderOf(parts.slice(0, -1)), name = parts[parts.length - 1].trim().slice(0, 80) || 'Folder'
    const id = (await prisma.assetFolder.findFirst({ where: { parentId, name }, select: { id: true } }))?.id ?? (await prisma.assetFolder.create({ data: { name, parentId }, select: { id: true } })).id
    folders.set(key, id); return id
  }
  const done = { files: entries.length, added: 0, same: 0, failed: [] as Array<{ name: string; reason: string }> }
  for (const entry of entries) {
    const parts = entry.name.split('/').filter(Boolean), name = parts.pop()!
    try { const stored = await storeFile({ buffer: await entry.async('nodebuffer'), name, folderId: await folderOf(parts), from: { source: 'zip_import', zipPath: entry.name } }); if (stored.state === 'NEW') done.added++; else done.same++ } catch (error) { done.failed.push({ name: entry.name, reason: error instanceof WorkspaceScopeError ? error.message : 'It could not be stored. Try it alone.' }) }
  }
  return done
}

/** A file from a public web address. */
export async function storeFromAddress(address: string, folderId: string | null): Promise<StoredFile> {
  let url: URL
  try { url = new URL(address.trim()) } catch { return refuse('This is not a web address. It starts with https://', 422) }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') refuse('This is not a web address. It starts with https://', 422)
  let buffer: Buffer
  try { buffer = (await safeFetch(url.toString(), { maxBytes: FILE_MAX_BYTES, timeoutMs: 30_000, maxRedirects: 5 })).buffer } catch (error) {
    if (error instanceof SafeFetchError && error.reason === 'refused') return refuse(`Nexus does not open this address: ${error.message}.`, 422)
    if (error instanceof SafeFetchError && error.reason === 'too_large') return refuse(`The file is larger than ${FILE_MAX_BYTES / MB} MB.`, 413)
    return refuse(`The address gave no file${error instanceof SafeFetchError && error.status ? ` (it answered ${error.status})` : ''}. Open it in your browser, then try again.`, 502)
  }
  const name = (() => { try { return decodeURIComponent(url.pathname.split('/').pop() ?? '') } catch { return '' } })()
  return storeFile({ buffer, name: name || url.hostname, folderId, from: { sourceUrl: url.toString() } })
}

// ── Make a version ──────────────────────────────────────────────────────────────────────────────────

/** The shapes of the old image templates, made by Nexus itself: they work for a photo from any store. */
export const SHAPES = {
  'white-2000': { name: 'White square, 2000', words: 'Main picture on Amazon', width: 2000, height: 2000, fit: 'contain' },
  'white-1500': { name: 'White square, 1500', words: 'Other pictures, eBay', width: 1500, height: 1500, fit: 'contain' },
  'square-1080': { name: 'Square, 1080', words: 'Social posts', width: 1080, height: 1080, fit: 'cover' },
  'story-1080': { name: 'Tall, 1080 × 1920', words: 'Stories', width: 1080, height: 1920, fit: 'cover' },
  'card-1200': { name: 'Link card, 1200 × 630', words: 'When a link is shared', width: 1200, height: 630, fit: 'cover' },
  'aplus-970': { name: 'A+ banner, 1464 × 600', words: 'Big picture in A+', width: 1464, height: 600, fit: 'cover' },
  'strip-1500': { name: 'Strip, 1500 × 500', words: 'Banners', width: 1500, height: 500, fit: 'cover' },
  same: { name: 'As it is', words: 'Only the logo or the words', width: 0, height: 0, fit: 'contain' },
} as const
export type Shape = keyof typeof SHAPES
export type Mark =
  | { kind: 'logo'; /** A library file. */ file: string; place: 'NE' | 'NW' | 'SE' | 'SW' | 'CENTER'; width: number; strength: number }
  | { kind: 'band'; text: string; place: 'top' | 'bottom'; color: string; ground: string }
  | { kind: 'diagonal'; text: string; color: string; strength: number }
export interface VersionInput { shape: Shape; mark?: Mark | null }
const escape = (text: string) => text.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]!)
const colour = (value: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(value) ? value : fallback)

export async function drawVersion(photo: Buffer, input: VersionInput, logo?: Buffer | null): Promise<Buffer> {
  const shape = SHAPES[input.shape]
  let image = sharp(photo).rotate()
  if (shape.width) image = image.resize(shape.width, shape.height, shape.fit === 'contain' ? { fit: 'contain', background: '#ffffff' } : { fit: 'cover', position: 'attention' })
  const base = await image.flatten({ background: '#ffffff' }).png({ compressionLevel: 0 }).toBuffer(), { width = 0, height = 0 } = await sharp(base).metadata(), over: OverlayOptions[] = []
  const mark = input.mark
  if (mark?.kind === 'logo' && logo) {
    const wide = Math.max(24, Math.round(width * Math.min(50, Math.max(5, mark.width)) / 100)), pad = Math.round(Math.min(width, height) * 0.03)
    const small = await sharp(logo).resize({ width: wide, height: Math.round(height * 0.5), fit: 'inside' }).ensureAlpha(Math.min(1, Math.max(0.1, mark.strength / 100))).png().toBuffer({ resolveWithObject: true })
    const x = mark.place === 'CENTER' ? Math.round((width - small.info.width) / 2) : mark.place.includes('E') ? width - small.info.width - pad : pad, y = mark.place === 'CENTER' ? Math.round((height - small.info.height) / 2) : mark.place.startsWith('S') ? height - small.info.height - pad : pad
    over.push({ input: small.data, left: Math.max(0, x), top: Math.max(0, y) })
  }
  if (mark?.kind === 'band' && mark.text.trim()) {
    const tall = Math.round(height * 0.16), size = Math.round(Math.min(tall * 0.46, width / Math.max(8, mark.text.trim().length) * 1.7))
    over.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${tall}"><rect width="100%" height="100%" fill="${colour(mark.ground, '#1b2433')}" fill-opacity="0.86"/><text x="${Math.round(width * 0.04)}" y="50%" dominant-baseline="central" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size}" fill="${colour(mark.color, '#ffffff')}">${escape(mark.text.trim().slice(0, 120))}</text></svg>`), left: 0, top: mark.place === 'top' ? 0 : height - tall })
  }
  if (mark?.kind === 'diagonal' && mark.text.trim()) {
    const size = Math.round(Math.min(width, height) * 0.06), step = size * 5, words = escape(mark.text.trim().slice(0, 40))
    const lines = Array.from({ length: Math.ceil((height * 2) / step) }, (_, row) => `<text x="${-width}" y="${row * step - height / 2}" xml:space="preserve">${Array.from({ length: Math.ceil((width * 3) / (words.length * size * 0.6 + size * 3)) + 1 }, () => words).join('      ')}</text>`).join('')
    over.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g transform="rotate(-30 ${width / 2} ${height / 2})" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size}" fill="${colour(mark.color, '#ffffff')}" fill-opacity="${Math.min(1, Math.max(0.05, mark.strength / 100))}">${lines}</g></svg>`), left: 0, top: 0 })
  }
  return sharp(base).composite(over).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
}
async function versionOf(id: string, input: VersionInput) {
  const [card] = await cardsOf([id]); if (card.kind !== 'photo') refuse('Only a photo has versions.', 422)
  const logo = input.mark?.kind === 'logo' ? (await cardsOf([input.mark.file]))[0] : null
  const read = (url: string) => readPhotoBytes(url).catch((error: unknown) => refuse(error instanceof PhotoFileError ? error.message : 'The photo could not be read. Try again.', 502))
  return { card, buffer: await drawVersion(await read(card.url), input, logo ? await read(logo.url) : null) }
}
/** The version as a small picture for the window: nothing is stored. */
export const previewVersion = async (id: string, input: VersionInput) => sharp((await versionOf(id, input)).buffer).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
/** The version as a new file beside the original, with its folder, tags and alt texts. */
export async function saveVersion(id: string, input: VersionInput): Promise<StoredFile> {
  const { card, buffer } = await versionOf(id, input), stem = card.name.replace(/\.[a-z0-9]{2,5}$/i, ''), folderId = card.folderId && (await prisma.assetFolder.count({ where: { id: card.folderId } })) ? card.folderId : null
  return storeFile({ buffer, name: `${stem}_${input.shape === 'same' ? input.mark?.kind ?? 'copy' : input.shape}.jpg`, folderId, tagIds: card.tagIds, alt: card.alt, from: { versionOf: card.id, shape: input.shape } })
}
