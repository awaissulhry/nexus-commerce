/**
 * What a person says to questions besides a yes (services/advertising/today/): no, quiet for a while, ask me again, wake it up.
 * One route for all sources (POST /advertising/today/answers), each answered where its question lives, so every page that shows
 * the question shows the same state. Nothing here is a change of an ad: no line of a queue, no shop.
 *
 *   no      the question goes. It may come back after 7 days, and only when it is still true
 *   quiet   nobody asks about that keyword, search or campaign until its end; without an end for good
 *   again   the question waits again
 *   wake    quiet ends now
 */
import type { AdsTodayFrom } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { decideProposals } from '../../marketing/ebay-ads-automation.service.js'
import { dismissSuggestion, restoreSuggestion } from '../ads-suggestion-decide.service.js'
import { muteSuggestion, unmuteSuggestion } from '../ads-suggestions.service.js'
import { muteRecommendations, settleRecommendations, unmuteRecommendations } from '../ads-recommendation-mutes.service.js'
import { dismissDecision, muteAiDecision, restoreDecision, unmuteAiCampaign } from '../autopilot/decisions.js'
import { IDEA_NO } from './asks.js'

/** `done`: an idea whose change was sent by a yes to a rule's question about the same thing. Only for ideas. */
export type Say = 'no' | 'quiet' | 'again' | 'wake' | 'done'
export interface AnswerItem { from: AdsTodayFrom; ref: string; /** The name of an idea: it has no row that could tell it later. */ label?: string }
export interface Answered { id: string; ok: boolean; error?: string }
const DAY = 86_400_000
/** As long as the questions of a rule: after a no it is asked again when it is still true. */
export const NO_DAYS = 7

const GONE = 'This question is not there any more: its data moved on'
type One = (ref: string, a: { by: string; until: Date | null; days: number | null; label?: string }) => Promise<{ ok: boolean; error?: string }>
const HOW: Record<Exclude<AdsTodayFrom, 'asked'>, Record<Exclude<Say, 'done'>, One> & { done?: One }> = {
  rule: {
    no: (id, a) => dismissSuggestion(id, a.by), quiet: (id, a) => muteSuggestion(id, { by: a.by, until: a.until }), again: (id) => restoreSuggestion(id), wake: (id) => unmuteSuggestion(id),
  },
  goal: {
    no: (id) => dismissDecision(id), quiet: (id, a) => muteAiDecision(id, { by: a.by, until: a.until }), again: (id) => restoreDecision(id), wake: (campaign) => unmuteAiCampaign(campaign),
  },
  idea: {
    no: async (id, a) => ({ ok: (await muteRecommendations([{ id, label: a.label }], a.by, IDEA_NO, new Date(Date.now() + NO_DAYS * DAY))) > 0 }),
    quiet: async (id, a) => ({ ok: (await muteRecommendations([{ id, label: a.label }], a.by, 'quiet', a.until)) > 0 }),
    again: (id) => shown(id), wake: (id) => shown(id),
    done: async (id, a) => { await settleRecommendations([id], `yes:${a.by}`, new Map(a.label ? [[id, a.label]] : [])); return { ok: true } },
  },
  ebay: {
    no: (id, a) => ebaySays(id, a.by, undefined), quiet: (id, a) => ebaySays(id, a.by, a.days ?? 3650), again: (id) => ebayAgain(id), wake: (id) => ebayAgain(id),
  },
}
const shown = async (id: string) => ((await unmuteRecommendations([id])) ? { ok: true } : { ok: false, error: GONE })
async function ebaySays(id: string, by: string, days: number | undefined) {
  const [r] = await decideProposals(by.replace(/^user:/, ''), [id], 'reject', days)
  return r?.ok ? { ok: true } : { ok: false, error: r?.detail === 'not pending' ? GONE : r?.detail }
}
/** It waits again for as long as a new question of a rule of eBay would. */
async function ebayAgain(id: string) {
  const { count } = await prisma.ebayAdsProposal.updateMany({ where: { id, status: { in: ['REJECTED', 'EXPIRED'] } }, data: { status: 'PENDING', decidedAt: null, decidedBy: null, expiresAt: new Date(Date.now() + 14 * DAY) } })
  return count ? { ok: true } : { ok: false, error: GONE }
}

export async function answerAsks(say: Say, items: readonly AnswerItem[], o: { by: string; days: number | null; /** May this person change the rules? */ mayRules: boolean }): Promise<Answered[]> {
  const until = o.days ? new Date(Date.now() + o.days * DAY) : null, out: Answered[] = []
  for (const i of items) {
    const id = `${i.from}:${i.ref}`
    if ((i.from === 'ebay' || i.from === 'rule') && !o.mayRules) { out.push({ id, ok: false, error: 'The question of a rule needs the permission to change ads automation' }); continue }
    if (i.from === 'asked') { out.push({ id, ok: false, error: 'This one is answered in Approvals' }); continue }
    try {
      const how: One | undefined = HOW[i.from][say]
      if (!how) { out.push({ id, ok: false, error: 'Only an idea can be answered this way' }); continue }
      const r = await how(i.ref, { by: o.by, until, days: o.days, label: i.label })
      out.push(r.ok ? { id, ok: true } : { id, ok: false, error: r.error === 'not_found' || /^already /.test(r.error ?? '') ? GONE : r.error ?? GONE })
    } catch (e) { out.push({ id, ok: false, error: e instanceof Error ? e.message : String(e) }) }
  }
  return out
}
