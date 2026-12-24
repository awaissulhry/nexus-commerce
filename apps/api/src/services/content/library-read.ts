/**
 * Content › Library (2026-12-24) — every photo, video and file of the business as one list of cards. A card is one picture: the
 * same file on ten sizes, in two products and in the business's own library (DigitalAsset) is one card (`pictureKeys`, the
 * studio's own rule), with all its rows behind it. Every number on the page — folders, "Needs work", kinds — is counted from
 * these cards, so a number and its list can never differ. Read whole and kept for a moment: a business has some thousand files.
 */
import prisma from '../../db.js'
import { workspaceContext } from '../../lib/workspace-context.js'
import { aplusParts } from '../aplus/aplus-modules.js'
import { DHASH256_SAME_PICTURE_THRESHOLD, NEAR_DUP_HAMMING_THRESHOLD } from '../images/image-hash.service.js'
import { pictureKeys } from '../images/media-library-identity.js'
import { readAltTexts } from '../images/media-library-edit.service.js'
import { PHOTO_ZOOM_EDGE } from '../images/photo-file.js'

export type CardKind = 'photo' | 'video' | 'file'
export type Problem = 'small' | 'nosize' | 'alt' | 'twin' | 'unused'
export const PROBLEMS: Problem[] = ['small', 'nosize', 'alt', 'twin', 'unused']

interface PhotoRow { id: string; productId: string; rootId: string }
export interface Card {
  /** `pi_…` (a product's photo) or `da_…` (a file of the business). */
  id: string
  kind: CardKind; name: string; label: string; url: string; poster: string | null
  width: number | null; height: number | null; bytes: number | null; mime: string | null; seconds: number | null
  createdAt: string; folderId: string | null; tagIds: string[]
  alt: Record<string, string>; /** The one text of before, without a language. */ altOne: string | null
  /** The rows behind the card. */
  photos: PhotoRow[]; assetId: string | null; storage: string | null
  /** Families whose photo sets show it, and where else it is used. */
  products: string[]; channels: string[]; documents: string[]; logo: boolean
  twins: string[]; problems: Problem[]; language: string
}

const stem = (address: string) => { try { return decodeURIComponent(address.split('?')[0].split('/').pop() ?? '') } catch { return address.split('?')[0].split('/').pop() ?? '' } }
const number = (value: unknown) => (typeof value === 'number' && value > 0 ? Math.round(value) : null)
/** "RV-1-BK_front.jpg" → "RV 1 BK front": a name a person can read when nobody gave one. */
const readable = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim() || name
/** The old single alt text is often only the file's name: then it is no text. */
export const realAlt = (alt: string | null, name: string) => { const text = alt?.trim() ?? ''; return text && text.toLowerCase() !== name.toLowerCase() && text.toLowerCase() !== name.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase() ? text : null }

// ── Look the same ──
const BITS = new Uint8Array(65536).map((_, i) => { let n = 0; for (let v = i; v; v &= v - 1) n++; return n })
const words16 = (hex: string) => Uint16Array.from(hex.match(/.{1,4}/g) ?? [], part => parseInt(part, 16))
const far = (a: Uint16Array, b: Uint16Array, limit: number) => { if (a.length !== b.length) return true; let n = 0; for (let i = 0; i < a.length; i++) { n += BITS[a[i] ^ b[i]]; if (n > limit) return true } return false }
interface Print { id: string; a: Uint16Array; d: Uint16Array; ids: Set<string>; distinct: Set<string>; version: string | null }
/** The upload gate's calibrated rule for "the same picture": both prints agree. Answers "not the same" and language versions stay apart. */
export function sameLooking(prints: readonly Print[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (let i = 0; i < prints.length; i++) for (let j = i + 1; j < prints.length; j++) {
    const x = prints[i], y = prints[j]
    if (far(x.a, y.a, NEAR_DUP_HAMMING_THRESHOLD) || far(x.d, y.d, DHASH256_SAME_PICTURE_THRESHOLD)) continue
    if ((x.version && x.version === y.version) || [...y.ids].some(id => x.distinct.has(id)) || [...x.ids].some(id => y.distinct.has(id))) continue
    out.set(x.id, [...(out.get(x.id) ?? []), y.id]); out.set(y.id, [...(out.get(y.id) ?? []), x.id])
  }
  return out
}

interface Library { cards: Card[]; byId: Map<string, Card>; names: Map<string, { name: string; sku: string; photo: string | null }>; at: number }
const kept = new Map<string, { stamp: string; library: Library }>()
const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }

async function stampNow(): Promise<string> {
  const [a, b, c, d, e] = await Promise.all([
    prisma.productImage.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }), prisma.digitalAsset.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.productMediaPlan.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }), prisma.aPlusModule.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }), Promise.all([prisma.assetTag.count(), prisma.brandKit.aggregate({ _max: { updatedAt: true } }), prisma.product.count({ where: { deletedAt: null } })]),
  ])
  return JSON.stringify([a, b, c, d, e])
}

/** The whole library. Read again as soon as anything in it changed. */
export async function loadLibrary(): Promise<Library> {
  const business = workspaceContext()?.workspaceId ?? '', stamp = await stampNow(), before = kept.get(business)
  if (before?.stamp === stamp) return before.library
  const [photos, assets, plans, modules, kits, listings] = await Promise.all([
    prisma.productImage.findMany({ where: { product: { deletedAt: null } }, orderBy: [{ createdAt: 'desc' }, { sortOrder: 'asc' }], select: { id: true, productId: true, url: true, contentHash: true, sameAsImageId: true, perceptualHash: true, dhash256: true, distinctFromIds: true, versionGroupId: true, width: true, height: true, fileSize: true, mimeType: true, mediaType: true, posterUrl: true, durationSec: true, alt: true, altByLanguage: true, fileName: true, folderId: true, tagIds: true, languageTag: true, createdAt: true, sortOrder: true, isPrimary: true, publicId: true, product: { select: { parentId: true, name: true, sku: true } } } }),
    prisma.digitalAsset.findMany({ orderBy: { createdAt: 'desc' }, include: { tags: { select: { tagId: true } }, usages: { select: { productId: true, product: { select: { parentId: true, deletedAt: true } } } } } }),
    prisma.productMediaPlan.findMany({ select: { productId: true, channel: true, plan: true } }),
    prisma.aPlusModule.findMany({ where: { content: { removedAt: null, isPattern: false } }, select: { type: true, payload: true, content: { select: { id: true } } } }),
    prisma.brandKit.findMany({ select: { logos: true } }),
    prisma.channelListing.findMany({ where: { product: { deletedAt: null, parentId: null } }, select: { productId: true, channel: true }, distinct: ['productId', 'channel'] }),
  ])
  // Which photo stands in which set of which family.
  const placed = new Map<string, Set<string>>(), onChannel = new Map<string, Set<string>>()
  for (const l of listings) onChannel.set(l.productId, (onChannel.get(l.productId) ?? new Set()).add(CHANNEL[l.channel] ?? l.channel))
  const planned = new Set(plans.map(p => p.productId))
  for (const plan of plans) for (const [, id] of JSON.stringify(plan.plan).matchAll(/"assetId":"([^"]+)"/g)) {
    const at = placed.get(id) ?? new Set(); at.add(`${plan.productId}|${plan.channel}`); placed.set(id, at)
  }
  const inDocuments = new Map<string, Set<string>>()
  for (const m of modules) for (const part of aplusParts(m.type, m.payload)) if (part.kind === 'image' && typeof part.value.assetId === 'string') inDocuments.set(part.value.assetId, (inDocuments.get(part.value.assetId) ?? new Set()).add(m.content.id))
  const logos = new Set(kits.flatMap(k => (Array.isArray(k.logos) ? (k.logos as Array<{ assetId?: string; url?: string }>) : []).flatMap(l => [l?.assetId, l?.url].filter((x): x is string => !!x))))

  // One card for one picture, over products and the business's own files.
  const rows = [...photos.map(p => ({ id: `pi_${p.id}`, productId: p.productId, url: p.url, contentHash: p.contentHash, sameAsImageId: p.sameAsImageId ? `pi_${p.sameAsImageId}` : null })), ...assets.map(a => ({ id: `da_${a.id}`, productId: '', url: a.url, contentHash: a.contentHash, sameAsImageId: null }))]
  const keys = pictureKeys(rows), groups = new Map<string, { photos: typeof photos; assets: typeof assets }>()
  const group = (id: string) => { const key = keys.get(id)!; if (!groups.has(key)) groups.set(key, { photos: [], assets: [] }); return groups.get(key)! }
  for (const p of photos) group(`pi_${p.id}`).photos.push(p)
  for (const a of assets) group(`da_${a.id}`).assets.push(a)

  const names: Library['names'] = new Map(), prints: Print[] = [], cards: Card[] = []
  for (const p of photos) if (!p.product.parentId) { const seen = names.get(p.productId); if (!seen || p.isPrimary) names.set(p.productId, { name: p.product.name, sku: p.product.sku, photo: p.mediaType === 'IMAGE' ? p.url : seen?.photo ?? null }) }
  for (const { photos: mine, assets: files } of groups.values()) {
    const root = (p: (typeof photos)[number]) => p.product.parentId ?? p.productId
    // The card's own row: the business's file, else the parent's photo, else the first.
    const file = files[0], lead = [...mine].sort((a, b) => Number(!!a.sameAsImageId) - Number(!!b.sameAsImageId) || Number(!!a.product.parentId) - Number(!!b.product.parentId) || Number(b.isPrimary) - Number(a.isPrimary))[0]
    const id = file ? `da_${file.id}` : `pi_${lead.id}`, meta = (file?.metadata ?? {}) as Record<string, unknown>, url = file?.url ?? lead.url
    const type = file?.type ?? (lead.mediaType === 'VIDEO' ? 'video' : lead.mediaType === 'IMAGE' ? 'image' : 'document'), kind: CardKind = type === 'video' ? 'video' : type === 'image' ? 'photo' : 'file'
    const name = mine.find(p => p.fileName)?.fileName ?? file?.label ?? stem(url), alt = Object.assign({}, ...mine.map(p => readAltTexts(p.altByLanguage)), readAltTexts(file?.altByLanguage)) as Record<string, string>
    const used = new Set<string>(), channels = new Set<string>()
    for (const p of mine) {
      for (const at of placed.get(p.id) ?? []) { const [family, channel] = at.split('|'); used.add(family); if (channel) channels.add(CHANNEL[channel] ?? channel); else onChannel.get(family)?.forEach(c => channels.add(c)) }
      // A family without a photo plan shows its whole gallery.
      if (!planned.has(root(p))) { used.add(root(p)); onChannel.get(root(p))?.forEach(c => channels.add(c)) }
    }
    // A video or a manual hangs on a product by this record only; a photo is used where a photo set shows it.
    if (!mine.length && kind !== 'photo') for (const u of file?.usages ?? []) if (u.productId && u.product && !u.product.deletedAt) used.add(u.product.parentId ?? u.productId)
    const documents = new Set([...mine.map(p => `pi_${p.id}`), ...files.map(f => `da_${f.id}`)].flatMap(x => [...(inDocuments.get(x) ?? [])]))
    const width = lead?.width ?? number(meta.width), height = lead?.height ?? number(meta.height), altOne = realAlt(lead?.alt ?? (typeof meta.alt === 'string' ? meta.alt : null), name)
    const card: Card = { id, kind, name, label: readable(name), url, poster: lead?.posterUrl ?? (typeof meta.posterUrl === 'string' ? meta.posterUrl : null), width, height, bytes: lead?.fileSize ?? (file?.sizeBytes || null), mime: lead?.mimeType ?? file?.mimeType ?? null, seconds: lead?.durationSec ?? (typeof meta.durationSeconds === 'number' ? meta.durationSeconds : null),
      createdAt: [...mine.map(p => p.createdAt), ...files.map(f => f.createdAt)].reduce((a, b) => (a < b ? a : b)).toISOString(), folderId: file?.folderId ?? mine.find(p => p.folderId)?.folderId ?? null, tagIds: [...new Set([...files.flatMap(f => f.tags.map(t => t.tagId)), ...mine.flatMap(p => p.tagIds)])],
      alt, altOne, photos: mine.map(p => ({ id: p.id, productId: p.productId, rootId: root(p) })), assetId: file?.id ?? null, storage: file?.storageProvider ?? null,
      products: [...used], channels: ['Amazon', 'eBay', 'Shopify', 'Etsy'].filter(c => channels.has(c)), documents: [...documents], logo: logos.has(url) || files.some(f => logos.has(`da_${f.id}`) || logos.has(f.id)) || mine.some(p => logos.has(`pi_${p.id}`)), twins: [], problems: [], language: lead?.languageTag ?? 'zxx' }
    cards.push(card)
    const hash = mine.find(p => p.perceptualHash && p.dhash256) ?? files.find(f => f.perceptualHash && f.dhash256)
    if (kind === 'photo' && hash) prints.push({ id, a: words16(hash.perceptualHash!), d: words16(hash.dhash256!), ids: new Set(mine.map(p => p.id)), distinct: new Set(mine.flatMap(p => p.distinctFromIds)), version: mine.find(p => p.versionGroupId)?.versionGroupId ?? null })
  }
  const twins = sameLooking(prints)
  for (const card of cards) {
    card.twins = twins.get(card.id) ?? []
    const unused = !card.products.length && !card.documents.length && !card.logo
    if (card.kind === 'photo') {
      if (card.width && card.height ? Math.max(card.width, card.height) < PHOTO_ZOOM_EDGE : false) card.problems.push('small')
      if (!card.width || !card.height) card.problems.push('nosize')
      if (!unused && !Object.keys(card.alt).length && !card.altOne) card.problems.push('alt')
      if (card.twins.length) card.problems.push('twin')
    }
    if (unused) card.problems.push('unused')
  }
  // Family names for products whose photos are only on their sizes.
  const nameless = [...new Set(cards.flatMap(c => [...c.products, ...c.photos.map(p => p.rootId)]))].filter(id => !names.has(id))
  for (const p of nameless.length ? await prisma.product.findMany({ where: { id: { in: nameless } }, select: { id: true, name: true, sku: true } }) : []) names.set(p.id, { name: p.name, sku: p.sku, photo: null })
  cards.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name))
  const library = { cards, byId: new Map(cards.flatMap(c => [[c.id, c] as const, ...c.photos.map(p => [`pi_${p.id}`, c] as const)])), names, at: Date.now() }
  kept.set(business, { stamp, library })
  return library
}
export const forgetLibrary = () => { kept.delete(workspaceContext()?.workspaceId ?? '') }

// ── What the page asks ──────────────────────────────────────────────────────────────────────────────

export interface LibraryQuery { kind?: CardKind; folder?: string; problem?: Problem; product?: string; tag?: string; text?: string; since?: string; sort?: 'new' | 'name' | 'size'; from?: number; take?: number }
export interface TileView { id: string; kind: CardKind; name: string; title: string; under: string; url: string; poster: string | null; width: number | null; height: number | null; bytes: number | null; seconds: number | null; createdAt: string; uses: number; problems: Problem[]; folderId: string | null; tags: string[]; ext: string }

const extension = (card: Card) => (/\.([a-z0-9]{2,5})$/i.exec(card.name)?.[1] ?? card.mime?.split('/')[1] ?? '').toUpperCase().slice(0, 5)
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
export function useWords(card: Card): string {
  const words = [card.products.length ? plural(card.products.length, 'product') : '', card.documents.length ? plural(card.documents.length, 'A+ page') : '', card.logo ? 'brand kit' : ''].filter(Boolean)
  return words.length ? words.join(', ') : 'Not used'
}
function tile(card: Card, library: Library, tags: ReadonlyMap<string, string>): TileView {
  const product = card.products[0] ?? card.photos[0]?.rootId, name = product ? library.names.get(product)?.name : undefined
  return { id: card.id, kind: card.kind, name: card.name, title: name ?? card.label, under: name ? `${card.label} · ${useWords(card)}` : useWords(card), url: card.url, poster: card.poster, width: card.width, height: card.height, bytes: card.bytes, seconds: card.seconds, createdAt: card.createdAt,
    uses: card.products.length + card.documents.length + Number(card.logo), problems: card.problems, folderId: card.folderId, tags: card.tagIds.map(t => tags.get(t)).filter((t): t is string => !!t), ext: extension(card) }
}

/** The page: counts of every folder, kind and problem for what is asked, and one part of the list. */
export async function readLibrary(q: LibraryQuery) {
  const [library, folders, tagRows, bin] = await Promise.all([loadLibrary(), prisma.assetFolder.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }], select: { id: true, name: true, parentId: true } }), prisma.tag.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), countBin()])
  const tags = new Map(tagRows.map(t => [t.id, t.name])), known = new Set(folders.map(f => f.id)), kind = q.kind ?? 'photo'
  const folderOf = (card: Card) => (card.folderId && known.has(card.folderId) ? card.folderId : null)
  const words = (q.text ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const fits = (card: Card) => {
    if (q.product && !card.products.includes(q.product) && !card.photos.some(p => p.rootId === q.product)) return false
    if (q.tag && !card.tagIds.includes(q.tag)) return false
    if (q.since && card.createdAt < q.since) return false
    if (!words.length) return true
    const hay = [card.name, card.label, card.altOne ?? '', ...Object.values(card.alt), ...card.tagIds.map(t => tags.get(t) ?? ''), ...[...new Set([...card.products, ...card.photos.map(p => p.rootId)])].flatMap(p => { const n = library.names.get(p); return n ? [n.name, n.sku] : [] })].join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  }
  const found = library.cards.filter(fits), ofKind = found.filter(c => c.kind === kind)
  // A folder counts what stands in it and below it.
  const below = (id: string): Set<string> => { const all = new Set([id]); for (let grew = true; grew;) { grew = false; for (const f of folders) if (f.parentId && all.has(f.parentId) && !all.has(f.id)) { all.add(f.id); grew = true } } return all }
  const inFolder = (cards: Card[], id: string | undefined) => { if (!id) return cards; if (id === 'none') return cards.filter(c => !folderOf(c)); const all = below(id); return cards.filter(c => { const at = folderOf(c); return !!at && all.has(at) }) }
  const here = inFolder(ofKind, q.folder), list = q.problem ? here.filter(c => c.problems.includes(q.problem!)) : here
  const sorted = q.sort === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : q.sort === 'size' ? [...list].sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)) : list
  const from = Math.max(0, q.from ?? 0), take = Math.min(Math.max(q.take ?? 120, 1), 400), part = sorted.slice(from, from + take)
  return {
    kinds: { photo: found.filter(c => c.kind === 'photo').length, video: found.filter(c => c.kind === 'video').length, file: found.filter(c => c.kind === 'file').length },
    folders: folders.map(f => ({ ...f, count: inFolder(ofKind, f.id).length })), all: ofKind.length, noFolder: inFolder(ofKind, 'none').length,
    problems: Object.fromEntries(PROBLEMS.map(p => [p, here.filter(c => c.problems.includes(p)).length])) as Record<Problem, number>,
    total: list.length, from, items: part.map(c => tile(c, library, tags)), next: from + part.length < list.length ? from + part.length : null,
    tags: tagRows.map(t => ({ ...t, count: library.cards.filter(c => c.tagIds.includes(t.id)).length })).filter(t => t.count > 0), allTags: tagRows.map(t => t.name),
    products: [...library.names].filter(([id]) => library.cards.some(c => c.products.includes(id) || c.photos.some(p => p.rootId === id))).map(([id, n]) => ({ id, name: n.name })).sort((a, b) => a.name.localeCompare(b.name)),
    bin, languages: await libraryLanguages(), storage: await storageNow(library),
  }
}

/** The languages the business sells in: the order of every page. */
export async function libraryLanguages(): Promise<string[]> {
  const markets = await prisma.marketplace.findMany({ where: { isActive: true, isParticipating: true }, select: { language: true, languages: true } })
  const all = new Set(markets.flatMap(m => [m.language, ...(m.languages ?? [])]).filter((l): l is string => !!l).map(l => l.slice(0, 2).toLowerCase()))
  const order = ['it', 'de', 'fr', 'en', 'es']
  return all.size ? [...order.filter(l => all.has(l)), ...[...all].filter(l => !order.includes(l)).sort()] : ['en']
}
async function countBin() {
  const [files, photos] = await Promise.all([prisma.libraryRemoval.count({ where: { restoredAt: null } }), prisma.mediaPhotoRemoval.count({ where: { restoredAt: null } })])
  return files + photos
}
async function storageNow(library: Library) {
  const cap = Number.parseInt(process.env.MC_STORAGE_HARD_QUOTA_BYTES ?? '', 10)
  // A file counts once, also when ten sizes show it.
  return { bytes: library.cards.reduce((sum, c) => sum + (c.bytes ?? 0), 0), unknown: library.cards.filter(c => c.bytes === null).length, limit: Number.isFinite(cap) && cap > 0 ? cap : null }
}
export async function storageReport() {
  const library = await loadLibrary(), day = 86_400_000, since = (n: number) => library.cards.filter(c => Date.parse(c.createdAt) > Date.now() - n * day).length
  const by = <T extends string>(key: (c: Card) => T) => [...library.cards.reduce((m, c) => { const at = m.get(key(c)) ?? { count: 0, bytes: 0 }; at.count++; at.bytes += c.bytes ?? 0; return m.set(key(c), at) }, new Map<T, { count: number; bytes: number }>())].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.bytes - a.bytes)
  const known = library.cards.filter(c => c.bytes !== null), tags = new Map<string, string>()
  return { ...await storageNow(library), files: library.cards.length, average: known.length ? Math.round(known.reduce((n, c) => n + c.bytes!, 0) / known.length) : null, kinds: by(c => c.kind), formats: by(c => extension(c) || '?').slice(0, 10), added: { week: since(7), month: since(30), quarter: since(90) },
    unused: library.cards.filter(c => c.problems.includes('unused')).length, unusedBytes: library.cards.filter(c => c.problems.includes('unused')).reduce((n, c) => n + (c.bytes ?? 0), 0),
    biggest: [...known].sort((a, b) => b.bytes! - a.bytes!).slice(0, 10).map(c => tile(c, library, tags)), mostUsed: [...library.cards].filter(c => c.products.length > 1).sort((a, b) => b.products.length - a.products.length).slice(0, 10).map(c => ({ ...tile(c, library, tags), uses: c.products.length })) }
}
