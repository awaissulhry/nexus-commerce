/**
 * What the test of an unsaved rule says about numbers: the value each check read, and which check left how many out. The
 * fields come from the engine's own translation of the draft (ads-rule-adapter), so a check is never read from anywhere
 * else than where the rule will read it. Pure.
 */
import { readKey, type RuleMiss } from '@nexus/shared/ads-rule-maker'
import { evaluateConditions } from '../../automation/conditions-tree.js'

export interface DraftCheck { metric?: string; op?: string; value?: string | number; scope?: string }
interface Leaf { field: string; op: string; value: unknown }
export interface ReadCheck extends DraftCheck { key: string; leaf: Leaf }

export const fieldValue = (ctx: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), ctx)

const SHARES = new Set(['acos', 'ctr', 'cvr', 'budgetUtilization', 'sovPct', 'topSharePct'])
/** The engine's unit → the page's: cents → whole money, a share of one → percent. */
export function asWritten(field: string, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const name = field.split('.').at(-1) ?? ''
  if (name.endsWith('Cents')) return value / 100
  return SHARES.has(name) ? Math.round(value * 1e6) / 1e4 : value
}

/**
 * The checks of each part of the draft beside the leaf the engine reads for it. A part that the adapter gave more leaves
 * (the ad groups of a pause) keeps them out: they are not a check of the person.
 */
export function readChecks(conditions: unknown, blocks: ReadonlyArray<{ conditions: unknown }>): ReadCheck[][] {
  const parts = (Array.isArray(conditions) ? conditions : []) as Array<{ conditions?: DraftCheck[] }>
  return parts.map((p, i) => {
    const leaves = (blocks[i]?.conditions ?? []) as Leaf[]
    return (p.conditions ?? []).flatMap((c, k) => (c.metric && leaves[k] ? [{ ...c, key: readKey(c.metric, c.scope), leaf: leaves[k]! }] : []))
  })
}

export function readsOf(ctx: unknown, parts: ReadCheck[][], also: ReadonlyArray<{ key: string; field: string }> = []): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const { key, field } of [...parts.flat().map((c) => ({ key: c.key, field: c.leaf.field })), ...also]) if (!(key in out)) out[key] = asWritten(field, fieldValue(ctx, field))
  return out
}

/** The first check of the first part that each left out one does not pass; the one that stops most first. */
export function missesOf(left: readonly unknown[], parts: ReadCheck[][]): RuleMiss[] {
  const first = parts[0] ?? []
  const out = new Map<string, RuleMiss>()
  for (const ctx of left) {
    const c = first.find((x) => !evaluateConditions([x.leaf] as never, ctx))
    if (!c) continue
    const id = `${c.key}|${c.op}|${c.value}`
    const miss = out.get(id) ?? { key: c.key, metric: c.metric!, scope: c.scope && c.scope !== 'campaign' ? c.scope : null, op: String(c.op ?? ''), value: String(c.value ?? ''), none: 0, no: 0 }
    if (asWritten(c.leaf.field, fieldValue(ctx, c.leaf.field)) == null) miss.none++
    else miss.no++
    out.set(id, miss)
  }
  return [...out.values()].sort((a, b) => b.none + b.no - a.none - a.no)
}
