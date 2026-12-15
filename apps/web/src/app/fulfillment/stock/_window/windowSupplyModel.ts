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
 *   supplyLanes(view, status)         the M card's lane names and words from the window's own locations
 *                                     ("Own · IT-MAIN + IT-RICCIONE", "0.53 a day · lead 21 d", "Amazon · DE")
 *   fbaMissing(view)                  no FBA lane in the status: Amazon's stock not read (the window has an FBA row), or
 *                                     not sold through FBA
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { isAtRisk, type SupplyLaneStatus, type SupplyLevel, type SupplyStatus, type SupplyWhich } from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { coverDaysText, speedText } from '@/design-system/viz/supply/supplyModel'
import { heroOf, type Hero, type HeroTone, type LocationRow, type ProductBundle } from './productWindowModel'

/** The hero's button when the supply status acts: the page that acts and its address. */
export interface SupplyHeroAction { href: string; label: string }

export interface WindowHero extends Omit<Hero, 'id'> {
  id: Hero['id'] | 'supply'
  /** Set when the supply status gives the step (`id === 'supply'`); null: no button (nothing to do, or the step is here). */
  supplyAction: SupplyHeroAction | null
}

const LEVEL_TITLE: Record<SupplyLevel, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', OK: 'Enough stock', OVER: 'Too much' }
const WHERE_TITLE: Record<SupplyWhich, string> = { OWN: 'here', FBA: 'at Amazon', BOTH: 'here and at Amazon' }
const LEVEL_TONE: Record<SupplyLevel, HeroTone> = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'neutral', OVER: 'info' }

const n = (v: number) => Math.max(0, v).toLocaleString('en-GB')

function days(lane: SupplyLaneStatus): string {
  const d = coverDaysText(lane.coverDays)
  if (lane.level === 'OUT') return 'nothing to sell'
  if (!d) return `${n(lane.units)} ${lane.units === 1 ? 'unit' : 'units'}, no sales`
  return d === '<1 d' ? 'under a day' : `${d.replace(' d', '')} ${d === '1 d' ? 'day' : 'days'}`
}

/** "19 days of own stock (lead 21 d)." / "Amazon DE 12 days (lead 16 d)." */
export function laneSentence(lane: SupplyLaneStatus, fbaName?: string | null): string {
  if (lane.lane === 'OWN') {
    return lane.level === 'OUT' ? `No own stock to sell (lead ${lane.leadTimeDays} d).` : `${days(lane)} of own stock (lead ${lane.leadTimeDays} d).`.replace(/^./, (c) => c.toUpperCase())
  }
  return `${fbaName ? `Amazon ${fbaName}` : 'Amazon'} ${days(lane)} (lead ${lane.leadTimeDays} d).`
}

/** The hero from the supply status alone. */
export function supplyHero(status: SupplyStatus, opts: { fbaName?: string | null } = {}): WindowHero {
  const { level, next, where } = status
  if (level === 'OK') {
    return { id: 'supply', tone: 'neutral', title: 'Nothing to do', desc: `${laneSentence(where.own)}${where.fba ? ` ${laneSentence(where.fba, opts.fbaName)}` : ''} Stock covers the lead time.`, action: null, actionLabel: null, supplyAction: null }
  }
  const tail = next.late ? ' · an arrival is late' : next.waits ? ' · arrivals cover it' : ''
  const lanes = [where.own, where.fba].filter((l): l is SupplyLaneStatus => !!l && (where.which === 'BOTH' || l.lane === (where.which === 'FBA' ? 'FBA' : 'OWN')))
  const step = `${next.waits ? 'Wait: ' : ''}${next.words}.${next.waits && !next.late ? ' Nothing to decide today.' : ''}`
  // The Stock page is this window: no button to itself.
  const acts = next.page && next.href && next.page !== 'stock'
  return {
    id: 'supply',
    tone: next.late && LEVEL_TONE[level] === 'warning' ? 'warning' : LEVEL_TONE[level],
    title: `${LEVEL_TITLE[level]} ${WHERE_TITLE[where.which]}${tail}`,
    desc: [...lanes.map((l) => laneSentence(l, opts.fbaName)), step].join(' '),
    action: null,
    actionLabel: acts ? SUPPLY_LABELS.openIn(SUPPLY_LABELS.pages[next.page!]) : null,
    supplyAction: acts ? { href: next.href!, label: SUPPLY_LABELS.openIn(SUPPLY_LABELS.pages[next.page!]) } : null,
  }
}

/**
 * The window's hero. A recalled lot and a failed push stay first (they are not supply matters). Then the supply status:
 * at risk or over, its step; OK, the S03 info heroes (all at Amazon, shared pool) stay, and S03's own "Reorder soon"
 * never shows against it. No status: the hero as S03 drew it.
 */
export function windowHero(b: ProductBundle, now: number, status: SupplyStatus | null, opts: { fbaName?: string | null } = {}): WindowHero {
  const base: WindowHero = { ...heroOf(b, now), supplyAction: null }
  if (!status || b.product.isParent) return base
  if (base.id === 'recall' || base.id === 'push') return base
  if (isAtRisk(status.level) || status.level === 'OVER') return supplyHero(status, opts)
  if (base.id === 'reorder' || base.id === 'none') return supplyHero(status, opts)
  return base
}

/** "DE", "DE + IT": the FBA markets the window lists (its kept-apart Amazon rows). */
export function fbaMarkets(apart: readonly Pick<LocationRow, 'kind' | 'code'>[]): string | null {
  const codes = [...new Set(apart.filter((r) => r.kind === 'fba').map((r) => r.code))]
  return codes.length ? codes.join(' + ') : null
}

export interface SupplyLaneWords { name?: string; sub?: string }

/** The M card's lane names and words from the window's locations: "Own · IT-MAIN + IT-RICCIONE" · "0.53 a day · lead 21 d". */
export function supplyLanes(view: { own: readonly Pick<LocationRow, 'code'>[]; apart: readonly Pick<LocationRow, 'kind' | 'code'>[] }, status: SupplyStatus): Partial<Record<'OWN' | 'FBA', SupplyLaneWords>> {
  const own = status.where.own
  const ownCodes = [...new Set(view.own.map((r) => r.code))]
  const ownSub = [own.speed > 0 ? SUPPLY_LABELS.aDay(speedText(own.speed)) : null, `lead ${own.leadTimeDays} d`].filter(Boolean).join(' · ')
  const lanes: Partial<Record<'OWN' | 'FBA', SupplyLaneWords>> = {
    OWN: { name: ownCodes.length ? `${SUPPLY_LABELS.own} · ${ownCodes.join(' + ')}` : SUPPLY_LABELS.own, sub: ownSub },
  }
  const markets = fbaMarkets(view.apart)
  if (markets) {
    const fba = status.where.fba
    lanes.FBA = { name: `${SUPPLY_LABELS.amazon} · ${markets}`, ...(fba ? { sub: [fba.speed > 0 ? SUPPLY_LABELS.aDay(speedText(fba.speed)) : null, `lead ${fba.leadTimeDays} d`].filter(Boolean).join(' · ') } : {}) }
  }
  return lanes
}

/** No FBA lane in the status: the window lists an Amazon row, so Amazon's stock was not read; else not sold on FBA. */
export function fbaMissing(apart: readonly Pick<LocationRow, 'kind'>[]): 'not-read' | 'not-sold' {
  return apart.some((r) => r.kind === 'fba') ? 'not-read' : 'not-sold'
}
