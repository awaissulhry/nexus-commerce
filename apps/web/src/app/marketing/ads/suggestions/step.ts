/** The step of one rule, saved the way the page of the rules saves it. Null when it worked, else why not. */
import type { AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { noteChange } from '../campaigns/_manager/read'
import { LEVEL_OF_MODE } from '../rules-automation/bid/rules/bidRulesModel'
import { EBAY_ID } from '../rules-automation/_rules/ebayRules'
import { restoreMode, saveEbayMode, saveMode } from '../rules-automation/_rules/ruleApi'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { plainWords } from '../_shared/serverWords'

export async function saveStep(r: Pick<AdsTodayRule, 'id' | 'channel'>, step: AdsTodayStep): Promise<string | null> {
  const out = r.channel === 'ebay' ? await saveEbayMode(`${EBAY_ID}${r.id}`, step) : await saveMode(r.id, step)
  noteChange()
  if (!out.ok) return plainWords(out.words)
  emitAdsChange('ads.rule.changed')
  return null
}
/** A level out of the list of switches, back again. That list knows the level only, so the rule's own switch stays: one that asks asks on. It says how the rule runs then. */
export async function setLevelBack(id: string, step: AdsTodayStep): Promise<{ why: string } | { runs: AdsTodayStep }> {
  const out = await restoreMode(id, { level: LEVEL_OF_MODE[step] })
  noteChange()
  if (!out.ok) return { why: plainWords(out.words) }
  emitAdsChange('ads.rule.changed')
  return { runs: (out.body as { runs?: AdsTodayStep } | null)?.runs ?? step }
}
