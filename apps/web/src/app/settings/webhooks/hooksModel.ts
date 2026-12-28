/** Settings › Developer › Outgoing webhooks — what is sent, how the last message went, and the form, in words. Pure. */
import { momentWords } from '../../channels/_lib/words'

export interface WebhookRow {
  id: string
  label: string
  url: string
  secretPrefix: string
  /** Empty: everything Nexus sends. */
  events: string[]
  isActive: boolean
  lastFiredAt: string | null
  lastStatus: number | null
  lastError: string | null
  consecutiveFails: number
  createdAt: string
}
/** Only what Nexus really sends. "New order", "Return" and "AI is done" could be ticked until 25 December 2026, and nothing ever sent them. */
export const EVENTS = [
  { value: 'SYNC_FAILURE', label: 'Problems of a shop', words: 'A shop does not answer, or needs a new sign-in' },
  { value: 'SUPPLY_STATUS', label: 'Stock alerts', words: 'Low stock and empty shelves, to the webhook you choose in Settings › Alerts' },
] as const
/** After so many failed messages in a row the server pauses the webhook (`webhook-dispatch.service.ts`). */
export const PAUSED_AFTER = 10

export function sendsWords(events: readonly string[]): string[] {
  if (!events.length) return ['Everything Nexus sends']
  const known = EVENTS.filter((one) => events.includes(one.value)).map((one) => one.label)
  return known.length ? known : ['Nothing that Nexus sends today']
}
export function stateOf(row: WebhookRow): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  if (!row.isActive) return row.consecutiveFails >= PAUSED_AFTER ? { label: 'Paused by Nexus', tone: 'danger' } : { label: 'Paused', tone: 'neutral' }
  return row.consecutiveFails > 0 ? { label: 'Does not arrive', tone: 'danger' } : { label: 'On', tone: 'success' }
}
export function lastWords(row: WebhookRow, now: Date): { words: string; bad: boolean } {
  if (!row.lastFiredAt) return { words: 'Nothing sent yet', bad: false }
  const when = momentWords(new Date(row.lastFiredAt), now), ok = row.lastStatus !== null && row.lastStatus >= 200 && row.lastStatus < 300 && !row.lastError
  if (ok) return { words: `Last message ${when}: it arrived`, bad: false }
  const fails = row.consecutiveFails > 1 ? `, ${row.consecutiveFails} times in a row` : ''
  return { words: `Last message ${when}: it did not arrive${fails}. ${whyWords(row.lastStatus, row.lastError)}`, bad: true }
}
/** The program's answer in words: its number, and what it said. */
export function whyWords(status: number | null, error: string | null): string {
  const said = error?.replace(/^HTTP \d+:?\s*/i, '').trim()
  // Nothing was sent at all: the server's own sentence says why.
  if (!status && said && /nothing was sent/i.test(said)) return said
  return [status ? `Your program answered ${status}.` : 'Nobody answered at this address.', said ? `It said: ${said}` : ''].filter(Boolean).join(' ')
}
export interface TestAnswer { ok: boolean; status: number; error: string | null; tookMs: number }
export const testWords = (t: TestAnswer): string => (t.ok ? `The test arrived. Your program answered ${t.status} after ${(t.tookMs / 1000).toFixed(1)} s.` : `The test did not arrive. ${whyWords(t.status || null, t.error)}`)

export interface HookForm { name: string; url: string; events: string[] }
export const NEW_HOOK: HookForm = { name: '', url: '', events: EVENTS.map((one) => one.value) }
export const formOf = (row: WebhookRow): HookForm => ({ name: row.label, url: row.url, events: row.events.length ? EVENTS.map((one) => one.value).filter((one) => row.events.includes(one)) : EVENTS.map((one) => one.value) })
/** The server knows an empty list as "everything", so both boxes ticked are kept as an empty list: what Nexus learns to send later comes too. */
export const bodyOf = (form: HookForm) => ({ label: form.name.trim(), url: form.url.trim(), events: form.events.length === EVENTS.length ? [] : form.events })
/** `row`: the webhook that is changed; null for a new one. A press without a change sends nothing. */
export function whyHeld(form: HookForm, row: WebhookRow | null = null): string | null {
  if (!form.name.trim()) return 'Give it a name first.'
  if (!/^https:\/\/\S+\.\S+/i.test(form.url.trim())) return 'The address begins with https://'
  if (!form.events.length) return 'Choose what is sent.'
  const plain = (one: HookForm) => JSON.stringify({ ...bodyOf(one), events: [...one.events].sort() })
  return row && plain(form) === plain(formOf(row)) ? 'Nothing is changed yet.' : null
}
