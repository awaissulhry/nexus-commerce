/** The way back of changes, for the pages of today: one change, a whole look of a rule, a change at eBay. Each says why when it could not. */
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import type { AdsTodayChange } from '@nexus/shared/ads-today'
import { percent } from '../campaigns/_manager/format'
import { noteChange } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { getBackendUrl } from '@/lib/backend-url'
import { stopAll } from '../_parts/press'
import { leavesWords, limitsFrom } from '../_shared/leaves'
import { askedBack } from '../_shared/askedBack'
import { leftWords } from '../_shared/leftOut'
import { normalBackWords } from '../_shared/normalBack'
import { plainWords, serverWords } from '../_shared/serverWords'

const NO = 'No answer from Nexus. Look at the list again before you press once more'
type Body = { ok?: boolean; detail?: string; reason?: string; error?: string; message?: string; reversed?: number; changedSince?: number; results?: Array<{ ok?: boolean; error?: string; detail?: string; reason?: string }>; skipped?: number; failed?: number; refused?: number }
/**
 * Why an answer is not "it went back"; null when all of it did. Some of a set can be changed again since then: those stay, and the
 * answer says how many went and why the others did not, so it is never told as done. Pure.
 */
export function notBack(status: number, b: Body, shop: 'Amazon' | 'eBay'): string | null {
  if (status < 300 && b.ok !== false && !b.changedSince) return null
  const why = serverWords(b.reason ?? b.message ?? b.error, { status, shop }), n = Number(b.reversed) || 0
  return n > 0 ? `${n} ${n === 1 ? 'change' : 'changes'} went back, the others not. ${why}` : why
}
async function tell(path: string, body: Record<string, unknown>, shop: 'Amazon' | 'eBay'): Promise<{ why: string | null; body: Body }> {
  try {
    const { status, body: b } = await askedBack((yes) => post({ method: 'POST', path: `/api${path}`, body: { ...body, ...yes } })), got = b as Body
    noteChange()
    return { why: notBack(status, got, shop), body: got }
  } catch { return { why: NO, body: {} } }
}

/** Before it goes back: does it go at all, and how many go with it? */
export interface Before { ok: boolean; why: string | null; /** All that go back together, this one too. */ together: number; /** It goes back over what a sale leaves for ads now. */ over?: string | null }
export async function lookBefore(id: string): Promise<Before> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/changes/${encodeURIComponent(id)}/undo-preview`, { cache: 'no-store' }), b = (await r.json()) as { eligible?: boolean; reason?: string; groupedWith?: number }
    return b.eligible ? { ok: true, why: null, together: b.groupedWith ?? 1 } : { ok: false, why: plainWords(b.reason) || 'It cannot go back', together: 1 }
  } catch { return { ok: false, why: 'Nexus could not look if this can go back. Try again', together: 1 } }
}
/** What the server says before an eBay rate goes back (GET …/rollback). */
export interface EbayOver { over: number; of: number; ratePct: number; breakEvenAdRatePct?: number; breakEvenTax?: AdsTaxPair }
/** "40% is over what a sale leaves for ads." with both numbers; null: nothing is over it, or this person may not see it. Pure. */
export function overWords(o: EbayOver | null | undefined): string | null {
  const l = limitsFrom(o?.breakEvenAdRatePct, o?.breakEvenTax)
  if (!o || !l) return null
  return `${o.of > 1 ? `${o.over} of ${o.of} rates go back over the limit. The one most over: ${percent(o.ratePct, 0)}.` : `${percent(o.ratePct, 0)} is over the limit.`} ${leavesWords(l)} It goes back because you ask for it. A rule that works by this limit can lower it again.`
}
/** An eBay change can always go back, one at a time. The limit can have come down since: that is said first. */
export async function lookEbay(id: string): Promise<Before> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/ebay-ads/automation/proposals/${encodeURIComponent(id)}/rollback`, { cache: 'no-store' }), b = (await r.json()) as { over?: EbayOver | null; error?: string }
    return { ok: true, why: null, together: 1, over: r.ok ? overWords(b.over) : 'Nexus could not read what a sale leaves for ads here, so it cannot say if this goes over it.' }
  } catch { return { ok: false, why: 'Nexus could not look what goes back. Try again', together: 1 } }
}
/** What is said beside "it went back". `part`: some of it stayed (eBay: many ads in one yes); else the normal bid is back and an hour or a stop still sets the bid. */
export interface Left { words: string; part: boolean }
/** `why`: it did not go back; null when it did. */
export async function goBack(back: Extract<AdsTodayChange['back'], { can: 'back' }>): Promise<{ why: string | null; left: Left | null }> {
  const { why, body } = await tell(back.via === 'log' ? `/advertising/changes/${encodeURIComponent(back.id)}/undo` : `/ebay-ads/automation/proposals/${encodeURIComponent(back.id)}/rollback`, {}, back.via === 'log' ? 'Amazon' : 'eBay')
  const part = why ? null : leftWords(body.detail), normal = why ? null : normalBackWords(body)
  return { why, left: part ? { words: part, part: true } : normal ? { words: normal, part: false } : null }
}
/** A whole look of a rule, for 24 hours. */
export async function runBack(run: string): Promise<{ why: string | null; left: string | null }> {
  const { why, body } = await tell(`/advertising/actions/${encodeURIComponent(run)}/rollback`, { reason: 'Taken back from the change log' }, 'Amazon')
  return { why, left: why ? null : normalBackWords(body) }
}
/** Stops a change that still waits. */
export async function stopIt(ids: readonly string[]): Promise<{ stopped: number; words: string | null }> {
  const out = [...(await stopAll(ids.map((queueId) => ({ queueId, stopAt: 0 })))).values()]
  noteChange()
  const bad = out.find((o) => !o.ok)
  return { stopped: out.filter((o) => o.ok).length, words: bad ? plainWords(bad.words) : null }
}
/** What somebody changed at eBay: Nexus' value back, or theirs as the one of Nexus. `key`: `<campaign>|<kind>|<listing>`. */
export async function drift(key: string, back: boolean): Promise<string | null> {
  const [campaignId, kind, listingId] = key.split('|')
  const { why, body } = await tell('/ebay-ads/reconciliation/repair', { campaignId, kind, ...(listingId ? { listingId } : {}), action: back ? 'reapply' : 'accept' }, 'eBay'), bad = body.results?.find((r) => r.ok === false)
  return why ?? (bad ? serverWords(bad.error ?? bad.detail ?? bad.reason, { shop: 'eBay' }) : null)
}
/** "Set the rule to Ask me too": so that it does not do the same again alone. It never makes a rule do more than now. */
export async function askMeToo(rule: string): Promise<string | null> {
  const { setRuleStep } = await import('../rules-automation/_rules/step'), out = await setRuleStep(rule, 'ASK')
  return 'no' in out ? plainWords(out.no) : 'up' in out ? 'It does less than that already, so it stays as it is.' : null
}
