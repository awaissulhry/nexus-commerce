/**
 * "Copy to other markets" for many ticked products (28 December 2026). The two steps are the ones of the window in the studio
 * (`copy-markets.ts`: `copyPlan`, `copyDo`); here is only what many need more:
 *
 *   start   which products the ticks mean, the places, and on which place each product stands
 *   plan    one product after the other, asked by the page; long word lists travel once and only where a person must pick
 *   last    the last press of this person whose copies can still be taken back: a page that was closed halfway loses no Undo
 *
 * Nothing runs by itself: when nobody looks at the page, nothing goes on.
 */
import { createHash } from 'node:crypto'
import prisma from '../../db.js'
import type { Actor } from '../pim/family-moves.service.js'
import { contentAiProblem, languageName } from '../content/content-ai.js'
import { COPYABLE, copyPlan, CopyError, listedThere, type CopyAsk, type CopyItem } from './copy-markets.js'
import { readSpots } from './places.js'
import { readUnits } from './units.js'

/** As many as "Publish" and "Print sheets" take at once. */
export const COPY_MANY_MAX = 200
export interface ManyProduct { id: string; name: string; sku: string; photo: string | null; /** The ticked sizes; empty = all of it. */ productIds: string[]; sizes: number; /** The places where it has a listing, a draft too. */ at: string[] }
export interface ManyPlace { spot: string; market: string; name: string; account: string; accountId: string; language: string; languageName: string; /** How many of the ticked products stand there. */ products: number }
export interface ManyStart { products: ManyProduct[]; places: ManyPlace[]; from: string | null; gone: number; aiProblem: string | null; last: LastCopy | null }

export async function copyManyStart(ids: readonly string[], actor: Actor): Promise<ManyStart> {
  if (!ids.length) throw new CopyError('Tick at least one product.', 400)
  if (ids.length > COPY_MANY_MAX) throw new CopyError(`Tick ${COPY_MANY_MAX} products or fewer. ${ids.length} are ticked.`, 400)
  const [spots, units, aiProblem, last] = await Promise.all([readSpots(true), readUnits({ ids }), contentAiProblem('listing-content'), lastCopy(actor)]), every = spots.filter((s) => COPYABLE.includes(s.channel)), ticked = new Set(ids), found = new Set<string>()
  const products = units.flatMap((unit): ManyProduct[] => {
    const sizes = unit.sizes.filter((s) => ticked.has(s.id)), at = (members: ReadonlySet<string>) => every.filter((s) => [...listedThere(unit, s)].some((id) => members.has(id))).map((s) => s.key)
    for (const s of sizes) found.add(s.id)
    // Sizes without a family share a name on the page, but each of them has its own listing.
    if (unit.kind === 'loose') return sizes.map((s) => ({ id: s.id, name: s.name.trim(), sku: s.sku, photo: s.photo ?? unit.photo, productIds: [], sizes: 1, at: at(new Set([s.id])) }))
    const whole = ticked.has(unit.id)
    if (whole) found.add(unit.id)
    return whole || sizes.length ? [{ id: unit.id, name: unit.name.trim(), sku: unit.sku, photo: unit.photo, productIds: whole || sizes.length === unit.sizes.length ? [] : sizes.map((s) => s.id), sizes: whole ? unit.sizes.length : sizes.length, at: at(new Set([unit.id, ...unit.sizes.map((s) => s.id)])) }] : []
  })
  // In the order of the ticks.
  const place = new Map(ids.map((id, i) => [id, i])), members = new Map(units.map((u) => [u.id, [u.id, ...u.sizes.map((s) => s.id)]])), first = (p: ManyProduct) => Math.min(...(p.sizes > 1 || !place.has(p.id) ? members.get(p.id) ?? [p.id] : [p.id]).map((id) => place.get(id) ?? ids.length))
  products.sort((a, b) => first(a) - first(b))
  const places = every.map((s): ManyPlace => ({ spot: s.key, market: `${s.channel}:${s.market}`, name: s.name, account: s.account, accountId: s.accountId, language: s.languages[0], languageName: languageName(s.languages[0]), products: products.filter((p) => p.at.includes(s.key)).length }))
  const best = places.reduce<ManyPlace | null>((top, p) => (p.products > (top?.products ?? 0) ? p : top), null)
  return { products, places, from: best?.spot ?? null, gone: ids.filter((id) => !found.has(id)).length, aiProblem, last }
}

/** An item of one product, without the word list of its field: `list` names one of `lists`, and only where a person must pick. */
export type ManyItem = Omit<CopyItem, 'options'> & { list: string | null }
export interface ManyPlan { items: ManyItem[]; lists: Record<string, NonNullable<CopyItem['options']>> }
export async function copyManyPlan(id: string, want: Omit<CopyAsk, 'facts' | 'anyPlace'>): Promise<ManyPlan> {
  const { items } = await copyPlan(id, { ...want, anyPlace: true }), lists: ManyPlan['lists'] = {}, named = new Map<CopyItem['options'], string>()
  const nameOf = (options: NonNullable<CopyItem['options']>) => { const known = named.get(options); if (known) return known; const name = createHash('sha256').update(JSON.stringify(options)).digest('hex').slice(0, 16); named.set(options, name); lists[name] = options; return name }
  return { items: items.map(({ options, ...item }) => ({ ...item, list: item.state === 'WORD' && options ? nameOf(options) : null })), lists }
}

export interface LastCopy { run: string; at: string; products: number; values: number; undo: string[] }
/** The newest press of this person in the last day that still holds something to take back. */
export async function lastCopy(actor: Actor): Promise<LastCopy | null> {
  const since = new Date(Date.now() - 86_400_000)
  const [row] = await prisma.$queryRaw<Array<{ run: string; at: Date; products: number; values: number; undo: string[] }>>`
    SELECT l.metadata->>'run' AS run, max(l."createdAt") AS at, count(DISTINCT l."entityId")::int AS products, sum((l.after->>'values')::int)::int AS values, array_agg(l.id ORDER BY l."createdAt" DESC) AS undo
    FROM "AuditLog" l
    WHERE l."userId" IS NOT DISTINCT FROM ${actor.id} AND l."createdAt" >= ${since} AND l."entityType" = 'Product' AND l.metadata->>'reason' = 'copy-markets' AND l.metadata->>'run' IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "AuditLog" u WHERE u."entityType" = 'Product' AND u."entityId" = l."entityId" AND u."createdAt" >= l."createdAt" AND u.metadata->>'of' = l.id)
    GROUP BY 1 ORDER BY 2 DESC LIMIT 1`
  return row ? { ...row, at: row.at.toISOString() } : null
}
