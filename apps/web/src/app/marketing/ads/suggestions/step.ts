/** The step of one rule, saved the way the page of the rules saves it. Null when it worked, else why not. */
import type { AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { noteChange } from '../campaigns/_manager/read'
import { LEVEL_OF_MODE } from '../rules-automation/bid/rules/bidRulesModel'
import { EBAY_ID } from '../rules-automation/_rules/ebayRules'
import { fetchStoredRule, restoreMode, saveEbayMode, saveMode } from '../rules-automation/_rules/ruleApi'
import { storedBelt, wordOf } from '../rules-automation/_rules/ruleChanges'
import { ruleLevel } from '../rules-automation/_shared/ruleBuilderSave'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { plainWords } from '../_shared/serverWords'

export async function saveStep(r: Pick<AdsTodayRule, 'id' | 'channel'>, step: AdsTodayStep): Promise<string | null> {
  const out = r.channel === 'ebay' ? await saveEbayMode(`${EBAY_ID}${r.id}`, step) : await saveMode(r.id, step)
  noteChange()
  if (!out.ok) return plainWords(out.words)
  emitAdsChange('ads.rule.changed')
  return null
}
const RANK: readonly AdsTodayStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
/**
 * A level out of the list of switches, back again with one press. That list knows the level only, so the rule's own switch stays: one that
 * asks asks on. `runs`: how it runs then. `up`: the rule would do more than now, so nothing was sent: that needs the look with its tick.
 */
export async function setLevelBack(id: string, step: AdsTodayStep): Promise<{ why: string } | { runs: AdsTodayStep } | { up: { now: AdsTodayStep; next: AdsTodayStep } }> {
  let up: { now: AdsTodayStep; next: AdsTodayStep } | null = null
  const out = await restoreMode(id, { level: LEVEL_OF_MODE[step] }, (now, next) => { if (RANK.indexOf(next) <= RANK.indexOf(now)) return true; up = { now, next }; return false })
  if (up) return { up }
  noteChange()
  if (!out.ok) return { why: plainWords(out.words) }
  emitAdsChange('ads.rule.changed')
  return { runs: (out.body as { runs?: AdsTodayStep } | null)?.runs ?? step }
}
/** How a rule runs now, read again: null when it could not be read. */
export const runsNow = async (id: string): Promise<AdsTodayStep | null> => { try { const r = await fetchStoredRule(id); return wordOf({ level: ruleLevel(r), control: storedBelt(r.actions) }) } catch { return null } }
