/**
 * What the old Returns pages say and send, without the screen (24 December 2026). The server decides about money and
 * stock; these functions only keep the pages from saying more than it answered.
 */
import type { ReturnMoney } from '@/app/_shared/returns'

export interface ReturnsFilters {
  tab: 'ALL' | 'NON_FBA' | 'FBA'
  status: string
  queue: string
  channel: string
  search: string
}

/** The filters of the list as the API takes them: the list and the export send the same. */
export function filterQuery(f: ReturnsFilters): URLSearchParams {
  const qs = new URLSearchParams()
  if (f.status !== 'ALL') qs.set('status', f.status)
  if (f.queue) qs.set('queue', f.queue)
  if (f.channel) qs.set('channel', f.channel)
  if (f.tab === 'FBA') qs.set('fbaOnly', 'true')
  else if (f.tab === 'NON_FBA') qs.set('fbaOnly', 'false')
  if (f.search.trim()) qs.set('q', f.search.trim())
  return qs
}

/** A number above the list counts the whole business: its press drops the filters it does not know. */
export const queueFilters = (queue: string, active: string): Record<string, string | null> =>
  queue === active ? { queue: null, page: '1' } : { queue, status: null, channel: null, q: null, tab: null, page: '1' }

/** Only the grades a person set on this screen; the others stay as they are saved. */
export const gradesToSave = (items: Array<{ id: string }>, set: Record<string, string>): Array<{ itemId: string; conditionGrade: string }> =>
  items.filter((item) => set[item.id]).map((item) => ({ itemId: item.id, conditionGrade: set[item.id] }))

/** The one line above the details of a refund answer. */
export const REFUND_WORDS: Record<string, string> = {
  OK: 'Refund paid on the channel.',
  CONFIRMED: 'The refund is paid.',
  SKIPPED: 'Marked refunded here. Nothing was sent.',
  OK_MANUAL_REQUIRED: 'Not paid yet. Pay it on the channel, then confirm it here.',
  NOT_IMPLEMENTED: 'Not paid yet. Pay it on the channel, then confirm it here.',
  UNKNOWN: 'No clear answer. The money may be paid.',
  REFUSED: 'Nothing was sent.',
  FAILED: 'The channel refused the refund. No money moved.',
  DRY_RUN: 'Dry run: no money moved. The return is not refunded.',
}

/** The tone of a refund answer: green only when the money is paid. */
export const refundTone = (outcome: string): 'success' | 'warning' | 'danger' =>
  outcome === 'OK' || outcome === 'CONFIRMED' || outcome === 'SKIPPED' ? 'success' : outcome === 'FAILED' ? 'danger' : 'warning'

/** The badge beside the status, only where the status alone would hide where the money is. */
export const moneyBadge = (money: ReturnMoney | undefined): string | null =>
  money === 'to_be_paid' ? 'To be paid' : money === 'unknown' ? 'Refund: no answer' : null

/** What to tell after "send mail". `ask` = the server wants a language first. */
export function mailResult(status: number, answer: { sent?: boolean; message?: string; error?: string; code?: string }): { ok: boolean; words: string; ask?: true } {
  if (answer.code === 'NO_TEXT_IN_LANGUAGE') return { ok: false, words: answer.error ?? 'There is no text in this buyer\'s language.', ask: true }
  if (status >= 400) return { ok: false, words: answer.error ?? 'The mail was not sent.' }
  return answer.sent ? { ok: true, words: 'Mail sent.' } : { ok: false, words: answer.message ?? 'The mail was not sent.' }
}
