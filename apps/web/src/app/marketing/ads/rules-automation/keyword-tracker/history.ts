/**
 * The history of a search: every change to the bids behind it, by a person, a rule, a plan or Claude. Bids that were set
 * together are one line, and go back together. Pure, over GET /advertising/keyword-actions/changes.
 */
import { cash, plural } from '../_searches/words'
import { changeStateOf } from '../bid/_shared/delivery'
import type { BidChange } from './rankTypes'

export interface HistoryLine { key: string; at: string; label: string; detail: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral'; n: number; /** Its way back, or why there is none; '' when there is nothing to say. */ undo: string | null; held: string }
const WHO: Readonly<Record<string, string>> = { rule: 'A rule', plan: 'The hourly plan', brain: 'The Brain', claude: 'Claude', person: 'You', operator: 'You' }
/** Who did it, as the change log names it. */
export function whoOf(c: Pick<BidChange, 'source' | 'origin' | 'actor'>, me: string | null): string {
  const kind = `${c.origin?.kind ?? ''} ${c.source} ${c.actor ?? ''}`.toLowerCase(), name = c.origin?.name?.trim()
  if (c.actor?.startsWith('user:') || /operator|person/.test(kind)) return !me || c.actor === `user:${me}` ? 'You' : name || 'Somebody of your business'
  if (/brain/.test(kind)) return WHO.brain!
  if (/external/.test(kind)) return 'Somebody, outside Nexus,'
  if (/schedule|plan|daypart/.test(kind)) return name ? `The hourly plan “${name}”` : WHO.plan!
  if (/claude|agent|fleet/.test(kind)) return WHO.claude!
  if (/rule|automation/.test(kind)) return name ? `The rule “${name}”` : WHO.rule!
  return name || 'Nexus'
}
const cents = (v: string | null): number | null => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
/** One line for each press or check: the same change set, else the same author within a minute. Newest first. */
export function linesOf(items: readonly BidChange[], market: string, me: string | null): HistoryLine[] {
  const by = new Map<string, BidChange[]>()
  for (const c of items) { const key = c.undo.changeSetId ?? `${c.actor}|${Math.floor(Date.parse(c.at) / 60_000)}`; by.set(key, [...(by.get(key) ?? []), c]) }
  return [...by].map(([key, list]): HistoryLine => {
    const bids = list.filter((c) => c.field === 'bid'), some = bids.length ? bids : list, first = some[0]!, who = whoOf(first, me), n = some.length, to = [...new Set(some.map((c) => cents(c.newValue)))], from = some.map((c) => cents(c.oldValue)).filter((x): x is number => x !== null), camps = new Set(some.map((c) => c.campaign?.id ?? '')).size
    // The way back is a change of its own in the log.
    const what = bids.length && /\bundone\b/i.test(first.reason ?? '') ? `took back ${plural(n, 'bid')}` : bids.length ? `set ${plural(n, 'bid')}${to.length === 1 && to[0] !== null ? ` to ${cash({ market }, to[0])}` : ''}` : `changed ${plural(n, 'keyword')}`
    const low = Math.min(...from), high = Math.max(...from), before = bids.length && from.length ? `Before: ${cash({ market }, low)}${high > low ? ` to ${cash({ market }, high)}` : ''}` : ''
    const states = some.map((c) => (c.stopped ? 'cancelled' : changeStateOf({ delivery: c.delivery?.state, undoBlocked: c.undo.reason, reason: c.reason }))), all = (s: string) => states.every((x) => x === s), bad = states.filter((x) => x === 'failed').length
    const went = all('live') ? 'Amazon said yes' : all('cancelled') ? 'Stopped: nothing was sent' : all('undone') ? 'Taken back since' : bad ? `${plural(bad, 'bid')} refused${some.find((c) => c.delivery?.lastError)?.delivery?.lastError ? `: ${some.find((c) => c.delivery?.lastError)!.delivery!.lastError}` : ''}` : all('replaced') ? 'A newer change took its place' : states.some((x) => x === 'waiting' || x === 'sent') ? 'On its way' : ''
    const can = some.find((c) => c.undo.eligible && c.undoActionLogId), over = all('cancelled') || all('undone') || all('replaced') || all('failed')
    return {
      key, at: some.reduce((a, c) => (c.at > a ? c.at : a), first.at), label: `${who} ${what}`, detail: [before && `${before}, in ${plural(camps, 'campaign')}`, went, who === 'You' || !first.reason ? '' : first.reason].filter(Boolean).join('. '),
      tone: bad ? 'danger' : over ? 'neutral' : who === 'You' ? 'success' : 'info', n, undo: can?.undoActionLogId ?? null, held: can || over ? '' : first.undo.reason ?? 'It has no way back here',
    }
  }).sort((a, b) => b.at.localeCompare(a.at))
}
