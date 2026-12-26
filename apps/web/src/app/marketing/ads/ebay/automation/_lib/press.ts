/**
 * One press on the old page of the eBay rules. What is "up" is measured from the server, read at that moment: the page may be older, and
 * somebody else may have put eBay or a rule lower since. A step up sends nothing: the page opens the look with its tick (`StepUp.tsx`).
 */
import { modeRank, type BidMode } from '../../../rules-automation/bid/rules/bidRulesModel'
import { setMode } from '../../../rules-automation/_rules/ebayRules'
import type { Said } from '../../../rules-automation/_rules/inOrder'
import { lostWords } from '../../../_shared/lostWords'
import { getEbayAds, postEbayAds } from '../../_lib/fetch'
import type { AutomationRule } from './rules'

interface Switch { state: { globalMode: string; halted: boolean; haltReason: string | null } }
const RANK = ['OFF', 'SUGGEST', 'AUTO'], readSwitch = () => getEbayAds<Switch>('/automation/state').then((a) => a.state)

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
  const s = await readSwitch()
  if (!s.halted) return null
  const rules = await getEbayAds<{ rules: AutomationRule[] }>('/automation/rules').then((a) => a.rules, () => null), auto = rules?.filter((r) => setMode(r) === 'AUTO').length ?? null
  const one = auto === 1, does = LETS[s.globalMode] ?? (auto === 0 ? 'They only ask' : `${one ? 'It changes' : 'They change'} your eBay ads by ${one ? 'itself' : 'themselves'} again, from ${one ? 'its' : 'their'} next check`)
  return { reason: s.haltReason, note: `${auto === null ? 'Nexus could not read how many rules are on Auto' : `${auto} of ${rules!.length} ${rules!.length === 1 ? 'rule' : 'rules'} ${one ? 'is' : 'are'} on Auto`}. ${does}` }
}
/** One write, as an answer for the look: null, why not, or that nobody knows. */
export async function ebayWrite(path: string, body: unknown): Promise<Said> {
  try { await postEbayAds(path, body); return null } catch (e) { return e instanceof TypeError || /^(?:HTTP 5\d\d|Internal Server Error)$/.test((e as Error).message) ? { words: lostWords(), lost: true } : (e as Error).message }
}
