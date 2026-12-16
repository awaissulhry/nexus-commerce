/**
 * FBA v3 X06 (ISR v2 Lane S) — the supply add-on of the Stock product window (board S03 + X06), as pure functions.
 * No React, no fetch: the Node tests import it. The reads are lane F's (`_area/supply/useSupplyStatus`: GET
 * /api/fulfillment/supply/:productId, live on `supply.status_changed`; the story's GET …/:productId/story); this file
 * only says what the window shows from them.
 *
 *   windowHero(bundle, now, status)   the hero's ONE next step: a recalled lot or a failed push first (not supply
 *                                     matters), then the supply status's own next step (`status.next`: its words and
 *                                     its page), so the hero, the M card and the grid's Status cell never disagree.
 *                                     No status (not read yet, not judged, read failed): the hero as S03 drew it.
 *   sizeSupplyRows(bundle)            a parent's sizes as supply rows: the same read and the same words as Overview's rows
 *   sizesHero(sizes)                  a parent's hero: its sizes counted by their supply status (D1: one meaning of
 *                                     "critical"); a status that is not read is said, never guessed from the shelves
 *   supplyLanes(view, status)         the M card's own-lane name from the window's own locations ("Own · IT-MAIN +
 *                                     IT-RICCIONE") and both lanes' words ("0.53 a day · lead 21 d"). The Amazon lane is
 *                                     named after the ONE pool the status judged (`where.fba.pool`: "Amazon · IT"), never
 *                                     after the window's FBA rows (other markets; the card adds "+40 at Amazon DE").
 *   fbaMissing(view)                  no FBA lane in the status: Amazon's stock not read (the window has an FBA row), or
 *                                     not sold through FBA
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { isAtRisk, supplyOtherPoolsWords, supplyPoolName, worstLevel, type SupplyLaneStatus, type SupplyLevel, type SupplyStatus } from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { coverDaysText, speedText } from '@/design-system/viz/supply/supplyModel'
import { NEUTRAL, type StockSupplyView, type SupplyRow } from '../../_area/supply/stockSupplyModel'
import { heroOf, sizeRows, type Hero, type HeroTone, type LocationRow, type ProductBundle } from './productWindowModel'

/** The hero's button when the supply status acts: the page that acts and its address. */
export interface SupplyHeroAction { href: string; label: string }

export interface WindowHero extends Omit<Hero, 'id'> {
  id: Hero['id'] | 'supply' | 'sizes'
  /** Set when the supply status gives the step (`id === 'supply'`); null: no button (nothing to do, or the step is here). */
  supplyAction: SupplyHeroAction | null
}

const LEVEL_TITLE: Record<SupplyLevel, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'Enough stock', OVER: 'Too much' }
const LEVEL_TONE: Record<SupplyLevel, HeroTone> = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'neutral', OVER: 'info' }

const n = (v: number) => Math.max(0, v).toLocaleString('en-GB')

function days(lane: SupplyLaneStatus): string {
  const d = coverDaysText(lane.coverDays)
  if (lane.level === 'OUT') return 'nothing to sell'
  if (!d) return `${n(lane.units)} ${lane.units === 1 ? 'unit' : 'units'}, no sales`
  return d === '<1 d' ? 'under a day' : `${d.replace(' d', '')} ${d === '1 d' ? 'day' : 'days'}`
}

/** "19 days of own stock (lead 21 d)." / "Amazon IT 12 days (lead 16 d)." (the judged pool; plain "Amazon" if unknown) */
export function laneSentence(lane: SupplyLaneStatus): string {
  if (lane.lane === 'OWN') {
    return lane.level === 'OUT' ? `No own stock to sell (lead ${lane.leadTimeDays} d).` : `${days(lane)} of own stock (lead ${lane.leadTimeDays} d).`.replace(/^./, (c) => c.toUpperCase())
  }
  // The other Amazon pools' units are facts, never judged here; without them "nothing to sell" reads as all of Amazon.
  const others = supplyOtherPoolsWords(lane.otherPools)
  return `${lane.pool ? supplyPoolName(lane.pool) : 'Amazon'} ${days(lane)} (lead ${lane.leadTimeDays} d${others ? `; ${others}` : ''}).`
}

const placeOf = (lane: SupplyLaneStatus) => (lane.lane === 'OWN' ? 'here' : `at ${lane.pool ? supplyPoolName(lane.pool) : 'Amazon'}`)

/** "Low here and at Amazon IT"; each place keeps its own word when they differ, the worst first: "Out at Amazon IT · Low here". */
export function heroTitle(lanes: readonly SupplyLaneStatus[]): string {
  const [a, b] = lanes
  if (!a) return ''
  if (!b) return `${LEVEL_TITLE[a.level]} ${placeOf(a)}`
  if (a.level === b.level) return `${LEVEL_TITLE[a.level]} ${placeOf(a)} and ${placeOf(b)}`
  const first = worstLevel([a.level, b.level]) === a.level ? [a, b] : [b, a]
  return first.map((l) => `${LEVEL_TITLE[l.level]} ${placeOf(l)}`).join(' · ')
}

/** The hero from the supply status alone. */
export function supplyHero(status: SupplyStatus): WindowHero {
  const { level, next, where } = status
  if (level === 'OK') {
    return { id: 'supply', tone: 'neutral', title: where.fbaNotRead ? 'Own stock is fine · Amazon not known' : 'Nothing to do', desc: `${laneSentence(where.own)}${where.fba ? ` ${laneSentence(where.fba)}` : ''}${where.fbaNotRead ? ` Our stock covers the lead time. ${where.fbaNotRead}.` : ' Stock covers the lead time.'}`, action: null, actionLabel: null, supplyAction: null }
  }
  const tail = next.late ? ' · an arrival is late' : next.waits ? ' · arrivals cover it' : ''
  const lanes = [where.own, where.fba].filter((l): l is SupplyLaneStatus => !!l && (where.which === 'BOTH' || l.lane === (where.which === 'FBA' ? 'FBA' : 'OWN')))
  const step = `${next.waits ? 'Wait: ' : ''}${next.words}.${next.waits && !next.late ? ' Nothing to decide today.' : ''}`
  // The Stock page is this window: no button to itself.
  const acts = next.page && next.href && next.page !== 'stock'
  return {
    id: 'supply',
    tone: next.late && LEVEL_TONE[level] === 'warning' ? 'warning' : LEVEL_TONE[level],
    title: `${heroTitle(lanes)}${tail}`,
    desc: [...lanes.map((l) => laneSentence(l)), ...(where.fbaNotRead ? [`${where.fbaNotRead}.`] : []), step].join(' '),
    action: null,
    actionLabel: acts ? SUPPLY_LABELS.openIn(SUPPLY_LABELS.pages[next.page!]) : null,
    supplyAction: acts ? { href: next.href!, label: SUPPLY_LABELS.openIn(SUPPLY_LABELS.pages[next.page!]) } : null,
  }
}

/**
 * The window's hero. A recalled lot and a failed push stay first (they are not supply matters). Then the supply status:
 * at risk or over, its step; OK, the S03 info heroes (all at Amazon, shared pool) stay, and S03's own "Reorder soon"
 * never shows against it. No status: the hero as S03 drew it. A parent: its sizes' supply statuses (`sizes`).
 */
export function windowHero(b: ProductBundle, now: number, status: SupplyStatus | null, sizes: readonly SizeSupply[] = []): WindowHero {
  const base: WindowHero = { ...heroOf(b, now), supplyAction: null }
  if (b.product.isParent) return base.id === 'none' ? sizesHero(sizes) ?? base : base
  if (!status) return base
  if (base.id === 'recall' || base.id === 'push') return base
  if (isAtRisk(status.level) || status.level === 'OVER') return supplyHero(status)
  if (base.id === 'reorder' || base.id === 'none') return supplyHero(status)
  return base
}

// ── A parent's sizes ──

/** A size and what its supply status shows (the store of `useStockSupply`, as on Overview). */
export interface SizeSupply { label: string; view: StockSupplyView }

/** The sizes as the supply read takes them: each by its own id, like Overview's size rows. */
export function sizeSupplyRows(b: ProductBundle): SupplyRow[] {
  return (b.family?.children ?? []).map((c) => ({
    id: c.id, kind: 'child', productId: c.id, sku: c.sku, sizes: 0, shared: c.poolSource?.available ?? null, tags: c.poolSource ? ['Shared pool'] : [],
  }))
}

/** Each size with what its supply status shows now. */
export const sizeSupplies = (b: ProductBundle, rows: readonly SupplyRow[], viewOf: (row: SupplyRow) => StockSupplyView): SizeSupply[] => {
  const labels = new Map(sizeRows(b).map((r) => [r.id, r.label]))
  return rows.map((r) => ({ label: labels.get(r.id) ?? r.sku, view: viewOf(r) }))
}

/** "62", "62, 56", "S, M, L and 2 more". */
const sizeNames = (sizes: readonly SizeSupply[]): string => {
  const names = sizes.map((r) => r.label.replace(/^Size /, ''))
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
}

/**
 * A parent's hero from the statuses of the table under it, so it never says "in order" above an Out. None at risk: null
 * ("Nothing to do"), but only once every size is read: before that, or when the read failed, it says so.
 */
export function sizesHero(sizes: readonly SizeSupply[]): WindowHero | null {
  const hero = (tone: HeroTone, title: string, desc: string): WindowHero => ({ id: 'sizes', tone, title, desc, action: null, actionLabel: null, supplyAction: null })
  const groups = (['OUT', 'CRITICAL', 'LOW'] as const)
    .map((level) => ({ level, word: SUPPLY_LABELS.levels[level].toLowerCase(), sizes: sizes.filter((z) => z.view.kind === 'status' && z.view.status.level === level) }))
    .filter((g) => g.sizes.length > 0)
  const unread = sizes.filter((z) => z.view.kind === 'neutral' && z.view.word === NEUTRAL.notRead.word).length
  if (groups.length > 0) {
    const [first, ...rest] = groups
    return hero(LEVEL_TONE[first!.level],
      [`${first!.sizes.length} ${first!.sizes.length === 1 ? 'size' : 'sizes'} ${first!.word}`, ...rest.map((g) => `${g.sizes.length} ${g.word}`)].join(' · '),
      `Supply status: ${groups.map((g) => `${sizeNames(g.sizes)} ${g.word}`).join('; ')}. Open a size for its next step.`)
  }
  if (unread > 0) return hero('warning', 'The supply status of the sizes was not read', 'The stock numbers below are right. It is read again with the product, every 30 seconds.')
  if (sizes.some((z) => z.view.kind === 'loading')) return hero('neutral', 'Reading the supply status of the sizes…', 'The stock numbers below are right.')
  return null
}

// ── The M card ──

export interface SupplyLaneWords { name?: string; sub?: string }

/** The M card's lane names and words from the window's locations: "Own · IT-MAIN + IT-RICCIONE" · "0.53 a day · lead 21 d". */
export function supplyLanes(view: { own: readonly Pick<LocationRow, 'code'>[]; apart: readonly Pick<LocationRow, 'kind' | 'code'>[] }, status: SupplyStatus): Partial<Record<'OWN' | 'FBA', SupplyLaneWords>> {
  const own = status.where.own
  const ownCodes = [...new Set(view.own.map((r) => r.code))]
  const ownSub = [own.speed > 0 ? SUPPLY_LABELS.aDay(speedText(own.speed)) : null, `lead ${own.leadTimeDays} d`].filter(Boolean).join(' · ')
  const lanes: Partial<Record<'OWN' | 'FBA', SupplyLaneWords>> = {
    OWN: { name: ownCodes.length ? `${SUPPLY_LABELS.own} · ${ownCodes.join(' + ')}` : SUPPLY_LABELS.own, sub: ownSub },
  }
  const fba = status.where.fba
  if (view.apart.some((r) => r.kind === 'fba')) {
    lanes.FBA = { ...(fba?.pool ? { name: `${SUPPLY_LABELS.amazon} · ${fba.pool.market ?? fba.pool.code}` } : {}), ...(fba ? { sub: [fba.speed > 0 ? SUPPLY_LABELS.aDay(speedText(fba.speed)) : null, `lead ${fba.leadTimeDays} d`].filter(Boolean).join(' · ') } : {}) }
  }
  return lanes
}

/** No FBA lane in the status: the window lists an Amazon row, so Amazon's stock was not read; else not sold on FBA. */
export function fbaMissing(apart: readonly Pick<LocationRow, 'kind'>[]): 'not-read' | 'not-sold' {
  return apart.some((r) => r.kind === 'fba') ? 'not-read' : 'not-sold'
}
