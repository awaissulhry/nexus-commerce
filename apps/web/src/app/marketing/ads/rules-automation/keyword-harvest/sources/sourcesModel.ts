/**
 * The view Sources: which ad groups a chip shows, which rules can be given or taken away here, and what a take-away asks. Pure.
 *
 * A builder rule reads the ad groups its mapping names: here it can be given to an ad group or taken away from it. A rule that
 * finds its ad groups by its place (market, portfolio, campaign, product) is changed in the rule itself; the server refuses it
 * here, and the page says so before anything is sent.
 */
import type { HarvestSourceRow, Ref } from '../_shared/types'
import type { SourceShow } from '../address'

// ── which ad groups a chip shows ────────────────────────────────────────────────────────────────────────────────────

/** An ad group as the list knows it. `block`: why Nexus may not change its market. */
export interface SourceLine { s: HarvestSourceRow; block: string | null }
/** Each chip and tile counts exactly the rows it shows. */
export const SOURCE_SHOW: Readonly<Record<SourceShow, { word: string; fits: (r: SourceLine) => boolean }>> = {
  '': { word: 'All', fits: () => true }, with: { word: 'With a rule', fits: (r) => r.s.rules.length > 0 }, without: { word: 'Without a rule', fits: (r) => !r.s.rules.length && !r.block }, sold: { word: 'Sold something', fits: (r) => r.s.sellingTerms > 0 }, off: { word: 'Harvest is off', fits: (r) => !!r.s.paused },
}

// ── rules: which can be assigned here ───────────────────────────────────────────────────────────────────────────────

/** How a harvest rule reaches its sources: its mapping (a builder rule: assign / detach here) or its scope (edit the rule). */
export type RuleReach = 'mapping' | 'scope'

const HARVEST_TYPES = new Set(['keyword-harvesting', 'harvest_and_negate', 'promote_to_exact'])

/** A stored rule's reach from its actions; null when it is not a harvest rule. */
export function ruleReachOf(actions: unknown): RuleReach | null {
  const list = Array.isArray(actions) ? (actions as Array<{ type?: unknown }>) : []
  if (!list.some((a) => HARVEST_TYPES.has(String(a?.type ?? '')))) return null
  return list[0]?.type === 'keyword-harvesting' ? 'mapping' : 'scope'
}

export const SCOPE_REFUSAL = 'It reaches its sources by its scope (market, portfolio, campaign or product): change its scope in the rule'

/** A harvest rule; `offered`: it may be assigned here (this market, or every market). */
export interface PickRule { id: string; name: string; reach: RuleReach | null; offered: boolean }

export const EVERY_RULE = '*'

/** The rules the Detach list offers: those on the ticked sources (and "Every rule"); a scope rule is held, with why. */
export function detachOptions(rows: readonly HarvestSourceRow[], reach: ReadonlyMap<string, RuleReach | null>): Array<{ value: string; label: string; heldReason?: string; note?: string }> {
  const seen = new Map<string, Ref>()
  for (const r of rows) for (const x of r.rules) if (!seen.has(x.id)) seen.set(x.id, x)
  const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  const mapping = list.filter((x) => reach.get(x.id) === 'mapping')
  return [
    ...(mapping.length > 1 ? [{ value: EVERY_RULE, label: 'Every rule here' }] : []),
    ...list.map((x) => (reach.get(x.id) === 'mapping' ? { value: x.id, label: x.name } : { value: x.id, label: x.name, heldReason: SCOPE_REFUSAL, note: 'By its scope' })),
  ]
}

// ── the reviews ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The detach requests: per rule, the sources it reads among these (scope rules left out: they cannot be detached). */
export function detachPlan(rows: readonly HarvestSourceRow[], ruleId: string, reach: ReadonlyMap<string, RuleReach | null>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const r of rows) for (const x of r.rules) {
    if ((ruleId !== EVERY_RULE && x.id !== ruleId) || reach.get(x.id) !== 'mapping') continue
    out.set(x.id, [...(out.get(x.id) ?? []), r.id])
  }
  return out
}
