/**
 * The step of one rule, set from a page that is not the list of its rules: the Ad Manager, All automations, the change log. Such a page
 * knows the level only, so the rule's own switch stays as it is: one that asks asks on.
 *
 * Down goes with one press. Up sends nothing before the person has seen it and ticked it (`StepUp.tsx`). What is up is measured from the
 * rule at the server, never from a page that may be old.
 */
import { emitAdsChange } from '../_shared/adsBus'
import { LEVEL_OF_MODE, modeRank, type BidMode } from '../bid/rules/bidRulesModel'
import { saidOf, type Said } from './inOrder'
import { fetchStoredRule, restoreMode, type Outcome } from './ruleApi'
import { storedBelt, type ModeBefore } from './ruleChanges'
import { ruleLevel } from '../_shared/ruleBuilderSave'

/** `runs`: it is saved, and the rule runs so now. `up`: nothing was sent, it would do more than now. `no`: why it was not done. */
export async function setRuleStep(id: string, next: BidMode): Promise<{ no: string } | { runs: BidMode } | { up: { now: BidMode; next: BidMode } }> {
  let up: { now: BidMode; next: BidMode } | null = null
  const out = await restoreMode(id, { level: LEVEL_OF_MODE[next] }, (now, then) => { if (modeRank(then) <= modeRank(now)) return true; up = { now, next: then }; return false })
  if (up) return { up }
  emitAdsChange('ads.rule.changed')
  return out.ok ? { runs: (out.body as { runs: BidMode }).runs } : { no: out.words }
}
/** The step up, after the look, and the way back: exactly to what stood there. Saved once more after a lost answer, the first memory stays. */
export function upWays(id: string, next: BidMode): { save: () => Promise<Said>; back: () => Promise<Said> } {
  let before: ModeBefore | undefined
  const told = async (work: () => Promise<Outcome>): Promise<Said> => { try { return saidOf(await work()) } finally { emitAdsChange('ads.rule.changed') } }
  return {
    save: () => told(async () => { const out = await restoreMode(id, { level: LEVEL_OF_MODE[next] }); if (out.ok || out.lost || out.now) before ??= out.before; return out }),
    back: () => told(async () => (before ? restoreMode(id, before) : { ok: false, words: 'What it was is not known: pick its mode again' })),
  }
}
/** The same for a page that saves a step up in a way of its own (`run`: null, or why not): how the rule stood is read before it. */
export function waysAround(id: string, run: () => Promise<string | null>): { save: () => Promise<Said>; back: () => Promise<Said> } {
  let before: ModeBefore | undefined
  return {
    save: async () => { if (!before) { try { const r = await fetchStoredRule(id); before = { level: ruleLevel(r), control: storedBelt(r.actions) } } catch (e) { return (e as Error).message } } return run() },
    back: async () => { try { return before ? saidOf(await restoreMode(id, before)) : 'What it was is not known: pick its mode again' } finally { emitAdsChange('ads.rule.changed') } },
  }
}
