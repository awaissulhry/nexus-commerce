/**
 * Content 2026-12-24 — what the A+ pages know around a document: its pictures (address and size), the brand kit's words, the
 * products behind its ASINs and what buyers see on them now. Reads of Nexus only; Amazon is asked in aplus-read.service.ts.
 */
import prisma from '../../db.js'
import { effectiveGlossary } from '../ai/terminology.service.js'
import { aplusParts } from './aplus-modules.js'
import { aplusChecks, type AplusCheck, type AvoidRow, type PictureFacts } from './aplus-checks.js'
import type { DraftModule } from './aplus-old-modules.js'
import { amazonAsinsOf, asinsOf, draftOf, LIVE_ROW, type DocRow } from './aplus-store.service.js'
import { readAltTexts } from '../images/media-library-edit.service.js'

export const languageOf = (locale: string) => locale.split(/[-_]/)[0].toLowerCase()

/** The address of a picture that is at Amazon already: Amazon's image store shows it by its own number. */
export const amazonPicture = (uploadDestinationId: string) => `https://m.media-amazon.com/images/S/${uploadDestinationId.replace(/^\/+/, '')}`

export interface PictureView extends PictureFacts { name: string }
const number = (value: unknown) => (typeof value === 'number' && value > 0 ? Math.round(value) : null)
/** Library pictures by the ids a module names (`pi_…` product photo, `da_…` library file). */
export async function picturesById(ids: Iterable<string>): Promise<Map<string, PictureView>> {
  const all = [...new Set(ids)], photos = all.filter(id => id.startsWith('pi_')).map(id => id.slice(3)), files = all.filter(id => id.startsWith('da_')).map(id => id.slice(3))
  const [a, b] = await Promise.all([
    photos.length ? prisma.productImage.findMany({ where: { id: { in: photos }, product: { deletedAt: null } }, select: { id: true, url: true, width: true, height: true, alt: true, altByLanguage: true, fileName: true } }) : [],
    files.length ? prisma.digitalAsset.findMany({ where: { id: { in: files } }, select: { id: true, url: true, label: true, metadata: true, altByLanguage: true } }) : [],
  ])
  return new Map<string, PictureView>([
    ...a.map((p): [string, PictureView] => [`pi_${p.id}`, { url: p.url, width: p.width, height: p.height, name: p.fileName ?? p.alt ?? 'Photo', alt: readAltTexts(p.altByLanguage) }]),
    ...b.map((f): [string, PictureView] => { const meta = (f.metadata ?? {}) as Record<string, unknown>; return [`da_${f.id}`, { url: f.url, width: number(meta.width), height: number(meta.height), name: f.label, alt: readAltTexts(f.altByLanguage) }] }),
  ])
}
export const assetIdsOf = (modules: readonly DraftModule[]) => modules.flatMap(m => aplusParts(m.type, m.payload).flatMap(p => p.kind === 'image' && typeof p.value.assetId === 'string' ? [p.value.assetId] : []))
/** The address of the first picture of a document, for its line in the list. */
export function firstPicture(modules: readonly DraftModule[], pictures: ReadonlyMap<string, PictureFacts>): string | null {
  for (const m of modules) for (const p of aplusParts(m.type, m.payload)) if (p.kind === 'image') {
    const { assetId, url, uploadDestinationId } = p.value as Record<string, string | undefined>
    const address = assetId ? pictures.get(assetId)?.url : url ?? (uploadDestinationId ? amazonPicture(uploadDestinationId) : null)
    if (address) return address
  }
  return null
}

/** The words this brand avoids in this language: the brand kit's lists, and the glossary's "not this word". */
export async function avoidRows(brand: string | null, language: string): Promise<AvoidRow[]> {
  const rows = await prisma.terminologyPreference.findMany({ where: { language, OR: [{ brand: null }, ...(brand ? [{ brand }] : [])] } })
  const seen = new Set<string>()
  // The same word may stand for several countries of one language: said once.
  return (effectiveGlossary(rows, brand) as AvoidRow[]).flatMap(row => { const avoid = row.avoid.filter(word => { const key = word.trim().toLowerCase(); if (!key || seen.has(key)) return false; seen.add(key); return true }); return avoid.length ? [{ ...row, avoid }] : [] })
}

export async function checksOf(row: DocRow, facts?: { pictures?: ReadonlyMap<string, PictureFacts>; avoid?: readonly AvoidRow[] }): Promise<AplusCheck[]> {
  const modules = draftOf(row)
  const [pictures, avoid] = await Promise.all([facts?.pictures ?? picturesById(assetIdsOf(modules)), facts?.avoid ?? avoidRows(row.brand, languageOf(row.locale))])
  return aplusChecks({ name: row.name, kind: row.kind, locale: row.locale, modules, asins: asinsOf(row), pictures, avoid })
}

// ── Products and their ASINs ────────────────────────────────────────────────────────────────────────

export interface Family { id: string; name: string; sku: string; brand: string | null; photo: string | null; /** Market → its ASINs there. */ asins: Record<string, string[]> }
/** Every product family with an ASIN in these markets. The parent's own ASIN counts only when it has no sizes: buyers see the sizes. */
export async function amazonFamilies(markets: readonly string[], where: { ids?: string[]; asins?: string[] } = {}): Promise<Family[]> {
  const listings = await prisma.channelListing.findMany({
    where: { channel: 'AMAZON', marketplace: { in: [...markets] }, externalListingId: where.asins ? { in: where.asins } : { not: null }, product: { deletedAt: null, ...(where.ids ? { OR: [{ id: { in: where.ids } }, { parentId: { in: where.ids } }] } : {}) } },
    select: { marketplace: true, externalListingId: true, productId: true, product: { select: { id: true, parentId: true } } },
  })
  const parents = new Set(listings.flatMap(l => (l.product.parentId ? [l.product.parentId] : [])))
  const found = new Map<string, Record<string, Set<string>>>()
  for (const l of listings) {
    const asin = l.externalListingId!.trim().toUpperCase()
    if (!/^[A-Z0-9]{10}$/.test(asin) || (!l.product.parentId && parents.has(l.productId))) continue
    const root = l.product.parentId ?? l.productId, family = found.get(root) ?? {}
    ;(family[l.marketplace] ??= new Set()).add(asin)
    found.set(root, family)
  }
  const ids = [...found.keys()]
  const [roots, photos] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, name: true, sku: true, brand: true } }),
    prisma.productImage.findMany({ where: { productId: { in: ids }, mediaType: 'IMAGE' }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], distinct: ['productId'], select: { productId: true, url: true } }),
  ])
  const photo = new Map(photos.map(p => [p.productId, p.url]))
  return roots.map(r => ({ id: r.id, name: r.name, sku: r.sku, brand: r.brand, photo: photo.get(r.id) ?? null, asins: Object.fromEntries(Object.entries(found.get(r.id)!).map(([m, set]) => [m, [...set].sort()])) })).sort((a, b) => a.name.localeCompare(b.name))
}

/** The documents that Amazon shows now, ASIN by ASIN, from the last read. */
export async function shownNow(kind: string, market: string): Promise<Map<string, string>> {
  const rows = await prisma.aPlusContent.findMany({ where: { kind, marketplace: market, ...LIVE_ROW, amazonReadAt: { not: null } }, select: { id: true, amazonAsins: true }, orderBy: { publishedAt: 'asc' } })
  return new Map(rows.flatMap(row => amazonAsinsOf(row).filter(a => a.badges.includes('CONTENT_PUBLISHED')).map(a => [a.asin, row.id] as [string, string])))
}
