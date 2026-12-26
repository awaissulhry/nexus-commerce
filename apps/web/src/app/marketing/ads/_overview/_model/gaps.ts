/** What the server said about each line of "Not set up yet", in plain words, and what must be looked at again before a save. Pure (`gaps.vitest.test.ts`). */
import { serverWords } from '../../_shared/serverWords'

export type Said = Record<string, { ok: boolean; words: string }>
/** One line of the answer of a start of ads: `key` is the listing. */
export interface AdSaid { key: string; ok: boolean; error?: string | null; blocked?: string | null; warning?: string | null }

/** Did this listing get its ad? A listing the answer does not name is never a good one. */
export function adSaid(listing: string, results: readonly AdSaid[] | undefined, campaign: string): Said[string] {
  const r = results?.find((x) => x.key === listing)
  if (!r) return { ok: false, words: 'No answer for this one. Look at the campaign before you start it again' }
  if (!r.ok) return { ok: false, words: serverWords(r.error ?? r.blocked, { shop: 'eBay' }).replace(/Say why you want it$/, 'Type a lower rate') }
  if (/^already in this campaign/.test(r.warning ?? '')) return { ok: true, words: `It was in “${campaign}” already, with its own rate` }
  return { ok: true, words: `Has an ad in “${campaign}”${/^break-even unknown/.test(r.warning ?? '') ? '. Nobody knows if it earns: its cost or its fee is missing' : ''}` }
}

export interface RuleNow { id: string; name: string; enabled: boolean; mode: string; scope: { campaignIds?: string[] } | null }
/** It works without asking: from the save on it may change the ads of the campaigns it gets. */
export const worksAlone = (r: Pick<RuleNow, 'enabled' | 'mode'>): boolean => r.enabled && r.mode === 'AUTOPILOT'
/** What to save so that the rule watches these campaigns too, counted from the rule as it stands NOW; or why not. */
export function withCampaigns(now: RuleNow, campaigns: readonly string[], saidYes: boolean): { scope: { campaignIds: string[] } } | { why: string } {
  if (!now.scope?.campaignIds?.length) return { why: `“${now.name}” watches a whole market now. Look at it again` }
  if (worksAlone(now) && !saidYes) return { why: `“${now.name}” was set to Auto a moment ago. Look at it again` }
  return { scope: { ...now.scope, campaignIds: [...new Set([...now.scope.campaignIds, ...campaigns])] } }
}

export const HAS_COST = 'Somebody typed a cost meanwhile. It stays as it is'
/** The lines that still have no cost, and those that got one since the window was opened. */
export function stillEmpty<T>(lines: readonly T[], id: (l: T) => string, missing: ReadonlySet<string>): { save: T[]; kept: T[] } {
  return { save: lines.filter((l) => missing.has(id(l))), kept: lines.filter((l) => !missing.has(id(l))) }
}
