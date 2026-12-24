/** Products › Families: the loose sizes, the families, what belongs together, and what was done. */
import prisma from '../../db.js'
import { masterCurrency } from '../fx-rate.service.js'
import { relationshipAliasConflicts } from '../pim/relationship-alias-guard.js'
import { bestFamily, suggest, type Suggestion } from './family-fit.js'
import { coloursOf, readUnits, sizeWord, type Unit, type UnitSize } from './units.js'

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
/** "Amazon IT"; a channel with one place has only its name. */
export const placeName = (channel: string, market: string) => `${CHANNEL[channel] ?? channel}${market && market !== 'GLOBAL' && market !== 'DEFAULT' ? ` ${market}` : ''}`

export interface FamilySize { id: string; sku: string; size: string; /** A page of its own on Amazon that is live. */ ownPage: string | null; places: string[]; here: number; amazon: number; held?: string }
export interface FamilyColour { key: string; name: string | null; photo: string | null; sizes: FamilySize[] }
export interface LooseGroup { id: string; name: string; sku: string; colour: string | null; photo: string | null; brand: string | null; sizes: FamilySize[]; guessed: boolean; fits: { id: string; sku: string } | null; /** No size and no colour: a product of its own. */ single: boolean }
export interface FamilyView { id: string; name: string; sku: string; photo: string | null; brand: string | null; type: string | null; status: string; sizeCount: number; colours: FamilyColour[] }
export interface FamiliesPage {
  loose: LooseGroup[]; families: FamilyView[]
  found: Array<Suggestion & { name: string; colour: string | null; photo: string | null; sizes: FamilySize[]; stay: FamilySize[] }>
  /** Colours a person can pick in "Look": the ones in use, most used first. */
  colours: string[]
  looked: number; at: string
}

const ALIAS_WORDS = 'has a second listing'
const heldWords = (s: Pick<UnitSize, 'sku'>) => `${s.sku} is listed two times on one channel. Close one of the two listings first, then it can move.`

export async function familiesPage(): Promise<FamiliesPage> {
  const [units, no, currency] = await Promise.all([readUnits(), prisma.familySuggestionNo.findMany({ select: { key: true } }), Promise.resolve(masterCurrency())])
  const ids = units.flatMap((u) => u.sizes.map((s) => s.id))
  const held = await relationshipAliasConflicts(prisma, ids)
  const money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(cents / 100)
  const view = (s: UnitSize): FamilySize => {
    const live = s.listings.filter((l) => l.live && !l.aliasKey)
    const own = live.find((l) => l.channel === 'AMAZON' && l.externalId)
    return { id: s.id, sku: s.sku, size: sizeWord(s.size), ownPage: own ? placeName(own.channel, own.market) : null, places: [...new Set(live.map((l) => placeName(l.channel, l.market)))].sort(), here: s.stockHere, amazon: s.stockAmazon, ...(held.has(s.id) ? { held: heldWords(s) } : {}) }
  }
  const families = units.filter((u) => u.kind === 'family'), loose = units.filter((u) => u.kind === 'loose')
  const skus = new Set((await prisma.product.findMany({ select: { sku: true } })).map((p) => p.sku.toUpperCase()))
  const byId = new Map<string, { unit: Unit; size: UnitSize }>(loose.flatMap((u) => u.sizes.map((s) => [s.id, { unit: u, size: s }] as const)))
  const found = suggest(units, { held, no: new Set(no.map((n) => n.key)), skus, money }).map((g) => {
    const first = byId.get(g.looseIds[0])!
    const colours = new Set(g.looseIds.map((id) => byId.get(id)!.size.colour ?? ''))
    // The sizes of the same product that may not move, so nobody wonders where they are.
    const stay = [...new Set(g.looseIds.map((id) => byId.get(id)!.unit))].flatMap((u) => u.sizes.filter((s) => held.has(s.id)))
    // A page of its own on Amazon is one more reason to look: buyers see two pages become one.
    const own = ownPages(g.looseIds.map((id) => byId.get(id)!.size), view)
    return { ...g, sure: Math.max(1, g.sure - (own.length ? 12 : 0)), name: first.unit.name, colour: colours.size === 1 ? first.size.colour : null, photo: first.unit.photo, sizes: g.looseIds.map((id) => view(byId.get(id)!.size)), stay: stay.map(view), look: [...g.look, ...own, ...stay.map((s) => `Size ${sizeWord(s.size)} stays out: it ${ALIAS_WORDS}.`)] }
  }).sort((a, b) => b.sure - a.sure || a.name.localeCompare(b.name))
  const used = new Map<string, number>()
  for (const s of units.flatMap((u) => u.sizes)) if (s.colour) used.set(s.colour, (used.get(s.colour) ?? 0) + 1)
  return {
    loose: loose.map((u) => { const best = bestFamily(u, families, money); return { id: u.id, name: u.name, sku: u.sku, colour: u.sizes[0].colour, photo: u.photo, brand: u.brand, sizes: u.sizes.map(view), guessed: u.sizes.some((s) => s.guessed), fits: best ? { id: best.family.id, sku: best.family.sku } : null, single: u.sizes.length === 1 && !u.sizes[0].size && !u.sizes[0].colour } }).sort((a, b) => a.name.localeCompare(b.name) || (a.colour ?? '').localeCompare(b.colour ?? '')),
    families: families.map((u) => ({ id: u.id, name: u.name, sku: u.sku, photo: u.photo, brand: u.brand, type: u.type, status: u.status, sizeCount: u.sizes.length, colours: coloursOf(u).map((c) => ({ key: c.key, name: c.name, photo: c.photo ?? u.photo, sizes: c.sizes.map(view) })) })).sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku)),
    found, colours: [...used].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c), looked: ids.length, at: new Date().toISOString(),
  }
}
function ownPages(sizes: readonly UnitSize[], view: (s: UnitSize) => FamilySize): string[] {
  const own = sizes.map(view).filter((s) => s.ownPage)
  if (!own.length) return []
  const places = [...new Set(own.map((s) => s.ownPage!))]
  return [`${own.length === 1 ? (sizes.length === 1 ? 'It has its' : `${own[0].size} has its`) : own.length === sizes.length ? (own.length === 2 ? 'Both have their' : 'All have their') : `${own.length} have their`} own page on ${places.join(', ')}`]
}

export interface DoneChange { id: string; kind: 'IN' | 'OUT'; sku: string; name: string; from: string | null; to: string | null; back: boolean }
export interface DoneSession { id: string; at: string; who: string | null; mine: boolean; words: string; undoUntil: string; open: boolean; back: boolean; changes: DoneChange[]; families: Array<{ id: string; sku: string }> }

/** Last changes: the newest 50 sessions. The old Organize page wrote its sessions here too. */
export async function familiesDone(userId: string | null): Promise<DoneSession[]> {
  const sessions = await prisma.catalogOrganizeSession.findMany({ where: { status: { in: ['PUBLISHED', 'UNDONE'] } }, orderBy: { publishedAt: 'desc' }, take: 50, include: { changes: { orderBy: { createdAt: 'asc' } } } })
  const ids = [...new Set(sessions.flatMap((s) => [...s.madeParentIds, ...s.changes.flatMap((c) => [c.productId, c.toParentId, c.fromParentId ?? ''])]).filter(Boolean))]
  const names = new Map((await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true } })).map((p) => [p.id, p]))
  const sku = (id: string | null) => (id ? names.get(id)?.sku ?? 'a deleted family' : null)
  const now = new Date()
  return sessions.filter((s) => s.changes.length).map((s) => {
    const [ins, outs] = [s.changes.filter((c) => c.kind !== 'OUT'), s.changes.filter((c) => c.kind === 'OUT')]
    const goal = [...new Set(ins.map((c) => c.toParentId))], left = [...new Set(outs.map((c) => c.fromParentId!))]
    const count = (n: number) => `${n} ${n === 1 ? 'size' : 'sizes'}`
    const made = goal.filter((g) => s.madeParentIds.includes(g))
    const words = [
      ...(made.length ? [`New ${made.length === 1 ? 'family' : 'families'} ${made.map((m) => sku(m)).join(', ')} from ${count(ins.filter((c) => made.includes(c.toParentId)).length)}`] : []),
      ...(goal.length > made.length ? [`${count(ins.filter((c) => !made.includes(c.toParentId)).length)} put under ${goal.filter((g) => !made.includes(g)).map((g) => sku(g)).join(', ')}`] : []),
      ...(outs.length ? [`${outs.length === 1 ? sku(outs[0].productId) : count(outs.length)} taken out of ${left.map((l) => sku(l)).join(', ')}`] : []),
    ].join(' · ')
    const open = s.changes.some((c) => c.status === 'APPLIED')
    return {
      id: s.id, at: s.publishedAt.toISOString(), who: s.createdByName, mine: !!userId && s.createdById === userId, words, undoUntil: s.undoExpiresAt.toISOString(), open: open && now < s.undoExpiresAt, back: !open,
      changes: s.changes.map((c) => ({ id: c.id, kind: c.kind === 'OUT' ? 'OUT' as const : 'IN' as const, sku: sku(c.productId) ?? '', name: names.get(c.productId)?.name ?? '', from: sku(c.fromParentId), to: sku(c.toParentId || null), back: c.status !== 'APPLIED' })),
      families: [...new Set([...goal, ...left])].filter((id) => names.has(id)).map((id) => ({ id, sku: names.get(id)!.sku })),
    }
  })
}

/** "No": Nexus does not suggest these together again. Undo takes the answer away. */
export async function sayNotAFamily(input: { key: string; productIds: string[]; parentId: string | null; actor: { id: string | null; name: string | null } }): Promise<void> {
  await prisma.familySuggestionNo.createMany({ data: [{ key: input.key, productIds: input.productIds, parentId: input.parentId, createdById: input.actor.id, createdByName: input.actor.name }], skipDuplicates: true })
}
export async function takeBackNotAFamily(key: string): Promise<void> { await prisma.familySuggestionNo.deleteMany({ where: { key } }) }
