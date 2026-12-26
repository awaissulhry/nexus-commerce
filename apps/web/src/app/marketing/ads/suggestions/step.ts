/** The step of one rule, saved the way the page of the rules saves it. Null when it worked, else why not. */
import type { AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { noteChange } from '../campaigns/_manager/read'
import { EBAY_ID } from '../rules-automation/_rules/ebayRules'
import { saveEbayMode, saveMode } from '../rules-automation/_rules/ruleApi'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { plainWords } from '../_shared/serverWords'

export async function saveStep(r: Pick<AdsTodayRule, 'id' | 'channel'>, step: AdsTodayStep): Promise<string | null> {
  const out = r.channel === 'ebay' ? await saveEbayMode(`${EBAY_ID}${r.id}`, step) : await saveMode(r.id, step)
  noteChange()
  if (!out.ok) return plainWords(out.words)
  emitAdsChange('ads.rule.changed')
  return null
}
