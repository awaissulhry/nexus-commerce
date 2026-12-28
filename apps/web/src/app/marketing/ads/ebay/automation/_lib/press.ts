/**
 * One press on the old page of the eBay rules. What is "up" is measured from the server, read at that moment: the page may be older, and
 * somebody else may have put eBay or a rule lower since. A step up sends nothing: the page opens the look with its tick (`StepUp.tsx`).
 */
import { modeRank, type BidMode } from '../../../rules-automation/bid/rules/bidRulesModel'
import { setMode } from '../../../rules-automation/_rules/ebayRules'
import type { Said } from '../../../rules-automation/_rules/inOrder'
import { spentMarkets, stillStopped, type MonthOf } from '../../../_shared/ebayMonth'
import { lostWords } from '../../../_shared/lostWords'
import { getEbayAds, postEbayAds } from '../../_lib/fetch'
import type { AutomationRule } from './rules'

interface Switch { state: { globalMode: string; halted: boolean; haltReason: string | null }; ceilings?: MonthOf[] }
const RANK = ['OFF', 'SUGGEST', 'AUTO'], readAll = () => getEbayAds<Switch>('/automation/state'), readSwitch = () => readAll().then((a) => a.state)

/** The switch of all eBay rules. Null: it is saved. `up`: nothing was sent, and it stands there now. */
export async function pressSwitch(next: string): Promise<{ up: string } | null> {
  const now = (await readSwitch()).globalMode
  if (RANK.indexOf(next) > RANK.indexOf(now)) return { up: now }
  await postEbayAds('/automation/state', { globalMode: next })
  return null
}
/** One rule: on or off, or its step. */
export async function pressRule(id: string, change: { enabled?: boolean; mode?: 'PROPOSE' | 'AUTOPILOT' }): Promise<{ up: { now: BidMode; next: BidMode } } | null> {
  const r = await getEbayAds<AutomationRule>(`/automation/rules/${id}`), now = setMode(r), next = setMode({ ...r, ...change })
  if (modeRank(next) > modeRank(now)) return { up: { now, next } }
  await postEbayAds(`/automation/rules/${id}`, change)
  return null
}
const LETS: Readonly<Record<string, string>> = { OFF: 'eBay stands on Off, so no rule works until you put it higher', SUGGEST: 'eBay stands on Suggest, so rules only ask' }
/** Before eBay is started again: why it stopped, and what the rules do then. Null: it is not stopped any more. */
export async function haltNow(): Promise<{ reason: string | null; note: string } | null> {
  const { state: s, ceilings } = await readAll(), over = spentMarkets(ceilings)
  if (!s.halted) return null
  const rules = await getEbayAds<{ rules: AutomationRule[] }>('/automation/rules').then((a) => a.rules, () => null), auto = rules?.filter((r) => setMode(r) === 'AUTO').length ?? null
  const one = auto === 1, does = LETS[s.globalMode] ?? (auto === 0 ? 'They only ask' : `${one ? 'It changes' : 'They change'} your eBay ads by ${one ? 'itself' : 'themselves'} again, from ${one ? 'its' : 'their'} next check`)
  return { reason: s.haltReason, note: `${over ? `The money of the month for eBay ${over} is used up, so it stops again at once: raise the limit first. ` : ''}${auto === null ? 'Nexus could not read how many rules are on Auto' : `${auto} of ${rules!.length} ${rules!.length === 1 ? 'rule' : 'rules'} ${one ? 'is' : 'are'} on Auto`}. ${does}` }
}
/** Start eBay again. Over a month limit the server stops it again at once and answers so: then it is not started. */
export const startEbay = (): Promise<Said> => ebayWrite('/automation/state', { halted: false }, stillStopped)
/** One write, as an answer for the look: null, why not, or that nobody knows. `reads`: what the answer itself says against it. */
export async function ebayWrite(path: string, body: unknown, reads: (answer: { halted?: boolean; haltReason?: string | null }) => string | null = () => null): Promise<Said> {
  try { return reads(await postEbayAds(path, body)) } catch (e) { return e instanceof TypeError || /^(?:HTTP 5\d\d|Internal Server Error)$/.test((e as Error).message) ? { words: lostWords(), lost: true } : (e as Error).message }
}
