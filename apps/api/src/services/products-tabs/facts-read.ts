/**
 * Products › Not finished: what is still missing? One row for each product (a family counts once), seven facts for each row.
 *
 * A product stands here while its status is "Draft". The word is only in Nexus: such a product can be on sale, and then the row
 * says so. A listing that somebody started in the old wizard has a list of its own, so nothing is lost.
 */
import type { PriceParts } from '@nexus/shared/price-keep'
import prisma from '../../db.js'
import { partsOf, priceBook } from '../pricing/prices/price-book.js'
import { masterCurrency } from '../fx-rate.service.js'
import { nameKey } from './colour-size.js'
import { coloursOf, readUnits, sizeWord, type Unit } from './units.js'

export const FACTS = ['name', 'brand', 'type', 'photo', 'text', 'price', 'code'] as const
export type FactId = (typeof FACTS)[number]
export interface UnfinishedRow {
  id: string; kind: Unit['kind']; name: string; sku: string; photo: string | null
  colours: string[]; sizes: number
  /** Every product of the row: the parent and its sizes. */
  ids: string[]
  /** Those of them that say "Draft": "Make active" and "Delete" of loose sizes take these, never a finished size of the same name. */
  drafts: string[]
  miss: FactId[]; percent: number
  noCode: Array<{ id: string; sku: string; label: string }>
  noPrice: number
  live: Array<{ channel: string; market: string }>
  madeAt: string; madeBy: string | null; madeByMe: boolean
  brand: string | null; type: string | null; costCents: number | null
  /** What Nexus would take. Only for a fact that is missing. */
  suggest: { type?: string; photos?: Array<{ id: string; url: string }> }
  wizard: { id: string; step: number; at: string } | null
}
export interface UnfinishedPage {
  rows: UnfinishedRow[]
  /** Active products with a listing that somebody started and did not send. */
  started: UnfinishedRow[]
  brand: { name: string; of: number; all: number } | null
  types: string[]
  brands: string[]
  currency: string
  /** What a price leaves on Amazon at home, to count under the price while a person types; null = the cost book cannot say. */
  keep: { place: string; parts: Omit<PriceParts, 'costCents'>; perEuro: number } | null
  at: string
}

export const missingOf = (u: Unit): FactId[] => {
  const miss: FactId[] = []
  if (!u.name.trim()) miss.push('name')
  if (!u.brand?.trim()) miss.push('brand')
  if (!u.type?.trim()) miss.push('type')
  if (!u.photos && !u.sizes.some((s) => s.photos)) miss.push('photo')
  if (!u.description?.replace(/<[^>]*>/g, '').trim()) miss.push('text')
  if (!u.sizes.length ? u.priceCents === null : u.sizes.some((s) => s.priceCents === null)) miss.push('price')
  if (!u.sizes.length || u.sizes.some((s) => !s.code)) miss.push('code')
  return miss
}
export const percentOf = (miss: readonly unknown[]) => Math.round(((FACTS.length - miss.length) / FACTS.length) * 100)
export const isDraft = (u: Unit) => u.status === 'DRAFT'

/** The kind that most products with the same words in their name have; null when the names do not agree. */
export function guessType(name: string, known: ReadonlyArray<{ name: string; type: string | null }>): string | null {
  const words = nameKey(name).split(' ').filter((w) => w.length > 2)
  const votes = new Map<string, number>()
  words.slice(0, 6).forEach((word, i) => {
    const kinds = new Map<string, number>()
    for (const k of known) if (k.type && nameKey(k.name).split(' ').includes(word)) kinds.set(k.type, (kinds.get(k.type) ?? 0) + 1)
    const all = [...kinds.values()].reduce((a, b) => a + b, 0)
    // The first words of a name say what it is ("Tuta moto …"); a word that stands on every kind says nothing.
    for (const [type, n] of kinds) if (n / all >= 0.6) votes.set(type, (votes.get(type) ?? 0) + (n / all) * (i < 2 ? 3 : 1))
  })
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1])
  return first && first[1] >= 1 && (!second || first[1] > second[1] * 1.3) ? first[0] : null
}

/** How many products are not finished: the number on the tab. One question to the database, families counted once. */
export async function countUnfinished(units?: readonly Unit[]): Promise<number> { return (units ?? (await readUnits())).filter(isDraft).length }

export async function unfinishedPage(userId: string | null): Promise<UnfinishedPage> {
  const [units, wizards, home] = await Promise.all([
    readUnits(),
    prisma.listingWizard.findMany({ where: { status: 'DRAFT' }, select: { id: true, productId: true, currentStep: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } }),
    prisma.marketplace.findFirst({ where: { channel: 'AMAZON', isActive: true, isParticipating: true }, select: { code: true, currency: true }, orderBy: { code: 'asc' } }).then(async (first) => (await prisma.marketplace.findFirst({ where: { channel: 'AMAZON', code: 'IT', isActive: true, isParticipating: true }, select: { code: true, currency: true } })) ?? first),
  ])
  const root = new Map(units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)].map((id) => [id, u.id] as const)))
  const wizardOf = new Map<string, UnfinishedRow['wizard']>()
  for (const w of wizards) { const id = root.get(w.productId); if (id && !wizardOf.has(id)) wizardOf.set(id, { id: w.id, step: w.currentStep, at: w.updatedAt.toISOString() }) }
  const drafts = units.filter(isDraft), started = units.filter((u) => !isDraft(u) && wizardOf.has(u.id)), shown = [...drafts, ...started]
  const ids = shown.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)])
  const [made, assets, book] = await Promise.all([
    prisma.auditLog.findMany({ where: { entityType: 'Product', entityId: { in: ids }, action: 'create' }, select: { entityId: true, userId: true }, orderBy: { createdAt: 'asc' } }),
    prisma.digitalAsset.findMany({ where: { type: 'image' }, select: { id: true, url: true, label: true, originalFilename: true, code: true } }),
    priceBook().catch(() => null),
  ])
  const people = new Map((await prisma.userProfile.findMany({ where: { id: { in: [...new Set(made.map((m) => m.userId).filter((id): id is string => !!id))] } }, select: { id: true, displayName: true, email: true } })).map((p) => [p.id, p.displayName || p.email]))
  const maker = new Map(made.map((m) => [m.entityId, m.userId]))
  const done = units.filter((u) => !isDraft(u)), known = done.map((u) => ({ name: u.name, type: u.type }))
  const files = assets.map((a) => ({ id: a.id, url: a.url, words: `${a.label} ${a.originalFilename ?? ''} ${a.code ?? ''}`.toUpperCase() }))
  const row = (u: Unit): UnfinishedRow => {
    const miss = missingOf(u), by = maker.get(u.id) ?? u.sizes.map((s) => maker.get(s.id)).find(Boolean) ?? null
    const live = new Map([...u.listings, ...u.sizes.flatMap((s) => s.listings)].filter((l) => l.live).map((l) => [`${l.channel}:${l.market}`, { channel: l.channel, market: l.market }]))
    const type = miss.includes('type') && u.name.trim() ? guessType(u.name, known) : null
    const photos = miss.includes('photo') ? files.filter((f) => f.words.includes(u.sku.toUpperCase())).slice(0, 12).map(({ id, url }) => ({ id, url })) : []
    const colours = coloursOf(u).map((c) => c.name).filter((c): c is string => !!c)
    return {
      id: u.id, kind: u.kind, name: u.name.trim(), sku: u.sku, photo: u.photo, colours, sizes: u.sizes.length, ids: [...new Set([u.id, ...u.sizes.map((s) => s.id)])], drafts: [...(u.kind === 'family' && u.status === 'DRAFT' ? [u.id] : []), ...u.sizes.filter((s) => s.status === 'DRAFT').map((s) => s.id)], miss, percent: percentOf(miss),
      noCode: u.sizes.filter((s) => !s.code).map((s) => ({ id: s.id, sku: s.sku, label: [colours.length > 1 ? s.colour : null, sizeWord(s.size)].filter(Boolean).join(' ') })), noPrice: u.sizes.filter((s) => s.priceCents === null).length,
      live: [...live.values()], madeAt: u.createdAt.toISOString(), madeBy: by ? people.get(by) ?? null : null, madeByMe: !!by && by === userId, brand: u.brand, type: u.type, costCents: u.sizes.find((s) => s.costCents !== null)?.costCents ?? null,
      suggest: { ...(type ? { type } : {}), ...(photos.length ? { photos } : {}) }, wizard: wizardOf.get(u.id) ?? null,
    }
  }
  const brands = new Map<string, number>()
  for (const u of done) if (u.brand) brands.set(u.brand, (brands.get(u.brand) ?? 0) + 1)
  const list = [...brands].sort((a, b) => b[1] - a[1])
  const parts = book && home ? partsOf(book, { channel: 'AMAZON', marketplace: home.code, currency: home.currency, fba: false, costCents: null, referralPercent: null, fbaFeeCents: null }) : null
  const { costCents: _cost, ...rest } = parts?.parts ?? ({} as PriceParts)
  return {
    // The fastest first: what misses least stands on top, the newest of them first.
    rows: drafts.map(row).sort((a, b) => a.miss.length - b.miss.length || b.madeAt.localeCompare(a.madeAt)), started: started.map(row),
    brand: list[0] && list[0][1] >= Math.max(2, done.length * 0.5) ? { name: list[0][0], of: list[0][1], all: done.length } : null, brands: list.map(([b]) => b),
    types: [...new Set(done.map((u) => u.type).filter((t): t is string => !!t))].sort(), currency: masterCurrency(),
    keep: parts && home ? { place: `Amazon ${home.code}`, parts: rest, perEuro: 1 } : null, at: new Date().toISOString(),
  }
}
