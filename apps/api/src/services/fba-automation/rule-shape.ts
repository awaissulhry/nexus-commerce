/**
 * FBA automation (B5b/B5c) — a rule's stored JSON read back (trigger, overrides) and which rule owns a SKU.
 * Scope: a SKU rule beats a brand rule beats a business rule (P2-fba-spec §B4); on a tie the older rule wins.
 * A rule switched OFF still owns its SKUs: a broader rule never sends what a narrower one switched off.
 */
import {
  FBA_SETTING_MAX_DAYS, isFbaPackMode, isFbaRounding, type FbaSendSettings,
} from '@nexus/shared/fba-send-qty'
import type { FbaAutoScope } from './common.js'

/** When a SKU is due: any of the set conditions. */
export interface FbaTrigger {
  /** Band CRITICAL / HIGH / REORDER (cover ≤ days to Amazon + safety days). */
  reorderPoint: boolean
  /** FBA available + in transit at or below this many units. */
  unitsAtOrBelow: number | null
  /** FBA cover at or below this many days. */
  coverAtOrBelowDays: number | null
}

const wholeOrNull = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null

/** The stored trigger; nothing set → the reorder point (the band). */
export function triggerOf(value: unknown): FbaTrigger {
  const t = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const trigger: FbaTrigger = {
    reorderPoint: t.reorderPoint === true,
    unitsAtOrBelow: wholeOrNull(t.unitsAtOrBelow, 1_000_000),
    coverAtOrBelowDays: wholeOrNull(t.coverAtOrBelowDays, FBA_SETTING_MAX_DAYS),
  }
  if (!trigger.reorderPoint && trigger.unitsAtOrBelow === null && trigger.coverAtOrBelowDays === null) trigger.reorderPoint = true
  return trigger
}

/** Is the SKU due, and why (in words)? */
export function triggerMet(trigger: FbaTrigger, r: { band: string | null; fbaCover: number | null; fbaAvailable: number; fbaInTransit: number }): { due: boolean; why: string } {
  if (trigger.reorderPoint && (r.band === 'CRITICAL' || r.band === 'HIGH' || r.band === 'REORDER')) return { due: true, why: `band ${r.band}` }
  const atAmazon = r.fbaAvailable + r.fbaInTransit
  if (trigger.unitsAtOrBelow !== null && atAmazon <= trigger.unitsAtOrBelow) return { due: true, why: `${atAmazon} units at or below ${trigger.unitsAtOrBelow}` }
  if (trigger.coverAtOrBelowDays !== null && r.fbaCover !== null && r.fbaCover <= trigger.coverAtOrBelowDays) {
    return { due: true, why: `cover ${r.fbaCover} d at or below ${trigger.coverAtOrBelowDays} d` }
  }
  const words: string[] = []
  if (trigger.reorderPoint) words.push(r.band ? `band ${r.band}` : 'no cover (no Amazon sales)')
  if (trigger.unitsAtOrBelow !== null) words.push(`${atAmazon} units > ${trigger.unitsAtOrBelow}`)
  if (trigger.coverAtOrBelowDays !== null) words.push(r.fbaCover === null ? 'no cover' : `cover ${r.fbaCover} d > ${trigger.coverAtOrBelowDays} d`)
  return { due: false, why: `Not due: ${words.join(', ')}` }
}

export type FbaOverrides = Partial<FbaSendSettings>
const DAY_KEYS = ['daysToAmazon', 'safetyDays', 'targetCoverDays', 'keepBackDays'] as const

/** The stored overrides, the valid ones only. */
export function overridesOf(value: unknown): FbaOverrides {
  const o = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const out: FbaOverrides = {}
  for (const key of DAY_KEYS) {
    const n = wholeOrNull(o[key], FBA_SETTING_MAX_DAYS)
    if (n !== null) out[key] = n
  }
  if (isFbaPackMode(o.packMode)) out.packMode = o.packMode
  if (isFbaRounding(o.rounding)) out.rounding = o.rounding
  return out
}

/* ── which rule owns a SKU ────────────────────────────────────────────────────────────────────── */

export interface ScopeRule {
  id: string
  name: string
  level: string
  scope: string
  market: string
  brands: string[]
  productTypes: string[]
  productIds: string[]
  createdAt: Date
}
export interface ProductFacts { id: string; brand: string | null; productType: string | null; parentId: string | null }

const SPECIFIC: Record<FbaAutoScope, number> = { SKU: 3, BRAND: 2, BUSINESS: 1 }
const specificity = (rule: ScopeRule) => SPECIFIC[rule.scope as FbaAutoScope] ?? 0
const lower = (list: readonly string[]) => list.map((v) => v.trim().toLowerCase()).filter(Boolean)

export function ruleMatches(rule: ScopeRule, p: ProductFacts): boolean {
  const byId = rule.productIds.includes(p.id) || (p.parentId !== null && rule.productIds.includes(p.parentId))
  const byBrand = p.brand !== null && lower(rule.brands).includes(p.brand.trim().toLowerCase())
  const byType = p.productType !== null && lower(rule.productTypes).includes(p.productType.trim().toLowerCase())
  if (rule.scope === 'SKU') return byId
  if (rule.scope === 'BRAND') return byBrand && (rule.productTypes.length === 0 || byType)
  return (rule.brands.length === 0 || byBrand) && (rule.productTypes.length === 0 || byType) && (rule.productIds.length === 0 || byId)
}

/** The rule that owns this SKU in its market: the most specific match, then the oldest. Null when none matches. */
export function ownerOf(rules: readonly ScopeRule[], p: ProductFacts): ScopeRule | null {
  let best: ScopeRule | null = null
  for (const rule of rules) {
    if (!ruleMatches(rule, p)) continue
    if (!best || specificity(rule) > specificity(best) || (specificity(rule) === specificity(best) && rule.createdAt.getTime() < best.createdAt.getTime())) best = rule
  }
  return best
}
