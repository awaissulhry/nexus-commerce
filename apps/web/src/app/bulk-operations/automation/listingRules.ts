'use client'

/**
 * Listing rules (24 December 2026; until then the page Products › Automation): the rules of the domain "listings" on the shared
 * engine. Nexus has no clock for them: they check the listings only when a person starts the check. The words are pure and tested.
 */
import type { ActionImpact } from '@/design-system/grid/actions/registry'
import { call, each, json, useList } from './automationApi'
import { conditionWords, onlyWrites, type LiveChanges, type RuleRow } from './automationModel'
import type { StatusWords } from '../history/historyModel'

export interface ListingRun { id: string; status: string; dryRun: boolean; startedAt: string; actionResults: unknown; errorMessage: string | null; sku?: string | null; triggerData?: unknown }
export const runSku = (r: Pick<ListingRun, 'sku' | 'triggerData'>): string | null => { const sku = r.sku ?? (r.triggerData as { product?: { sku?: unknown } } | null | undefined)?.product?.sku; return typeof sku === 'string' ? sku : null }
export interface ListingRule extends Omit<RuleRow, 'changes'> { changes: LiveChanges & { texts: boolean }; lastRun: ListingRun | null }

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
export const useListingRules = () => useList<ListingRule>('/api/listing-automation-rules?limit=500', (b) => arr<ListingRule>(b.rules))
export const turnListingRule = (ids: readonly string[], enabled: boolean) => each(ids, async (id) => { const r = await call(`/api/listing-automation-rules/${encodeURIComponent(id)}`, json('PATCH', { enabled })); return r.ok ? { ok: true } : { ok: false, error: r.error } })
/** Only the careful way: a rule that sends becomes one that only writes down what it would do. */
export const onlySay = (id: string) => call(`/api/listing-automation-rules/${encodeURIComponent(id)}`, json('PATCH', { dryRun: true }))
export const deleteListingRule = (id: string) => call(`/api/listing-automation-rules/${encodeURIComponent(id)}`, json('DELETE'))
export async function readListingRuns(id: string): Promise<{ runs: ListingRun[] | null; error: string | null }> {
  const r = await call<{ executions?: ListingRun[] }>(`/api/listing-automation-rules/${encodeURIComponent(id)}/executions?limit=20`)
  return r.ok ? { runs: arr<ListingRun>(r.body.executions), error: null } : { runs: null, error: r.error }
}

const WHEN: Record<string, string> = { price_diverged: 'Prices differ between markets', inventory_low: 'Few pieces left on a listing', listing_health_low: 'A listing misses facts', master_content_changed: 'The shared text changed' }
export const whenWords = (trigger: string) => WHEN[trigger] ?? trigger
const HOW: Record<string, string> = { gt: 'more than', gte: 'at least', lt: 'less than', lte: 'at most' }
const FIELD: Array<[RegExp, (how: string, value: string) => string]> = [[/spreadPct$/, (how, v) => `By ${how} ${v} %`], [/available$/, (how, v) => `${how[0].toUpperCase()}${how.slice(1)} ${v} pieces`], [/score$/, (how, v) => `${how[0].toUpperCase()}${how.slice(1)} ${v} % ready`]]
/** "By more than 10 %", "Less than 3 pieces"; a condition Nexus has no words for reads as in Rules. */
export function onlyWhen(conditions: unknown): string {
  const list = arr<{ field?: string; op?: string; value?: unknown }>(conditions), [one] = list, hit = list.length === 1 && one?.field && HOW[one.op ?? ''] ? FIELD.find(([is]) => is.test(one.field!)) : null
  return hit ? hit[1](HOW[one.op!], String(one.value ?? '')) : conditionWords(conditions)
}
const DO: Record<string, string> = { sync_price_to_marketplaces: 'send the shared price', sync_inventory_to_marketplaces: 'send the stock', cascade_translate_content: 'translate the text and send it', notify: 'tell you', log_only: 'only write it down' }
export const doWords = (actions: unknown): string => { const list = arr<{ type?: string } | null>(actions).map((a) => DO[a?.type ?? ''] ?? a?.type ?? 'something unknown'); return list.length ? `Then: ${list.join(', then ')}` : 'Then: nothing yet' }

const what = (r: ListingRule) => [r.changes.prices && 'prices', r.changes.stock && 'stock', r.changes.texts && 'texts'].filter((x): x is string => !!x)
/** What the rule sends to the channels: nothing while it only says so. */
export function sendsWords(r: ListingRule): { words: string; pill: boolean } {
  const list = what(r)
  if (!list.length) return { words: 'Nothing', pill: false }
  return r.dryRun || onlyWrites(r) ? { words: 'Nothing, it only says it', pill: false } : { words: `Sends ${list.join(' and ')}`, pill: true }
}
/** The question before a rule that sends is turned on; null = no question. */
export const turnOnQuestion = (r: ListingRule) => (!r.enabled && !r.dryRun && !onlyWrites(r) && what(r).length ? { title: `Turn on “${r.name}”?`, consequences: [`When somebody starts the check, it sends ${what(r).join(' and ')} to the channels`, ...(r.changes.prices ? ['A listing with its own price loses it: it follows the shared price again, and there is no Undo for a rule'] : []), 'It does not wait for approval'] } : null)

/** The window said "external-id:" before the name. */
export const DELETE_WORDS = { subject: () => 'To delete' }
/** Nothing brings it back, and this page makes no new ones: its name is typed first. (As a plain question the window refused it, and no rule could be deleted.) */
export const deleteQuestion = (r: Pick<ListingRule, 'name'>): ActionImpact => ({
  level: 'type-to-confirm', confirmPhrase: r.name.trim(), subject: { kind: 'external-id', value: r.name.trim() }, reach: 'local-destructive', reversal: { verb: 'Delete', fidelity: 'none' },
  title: `Delete “${r.name.trim()}”?`, confirmLabel: 'Delete', consequences: ['The rule and its runs are removed', 'What it sent before stays as it is'],
})

const STATUS: Record<string, StatusWords> = { SUCCESS: { words: 'Done', tone: 'success' }, PARTIAL: { words: 'Partly done', tone: 'warning' }, FAILED: { words: 'Failed', tone: 'danger' }, DRY_RUN: { words: 'Only said it', tone: 'info' }, NO_MATCH: { words: 'Nothing to do', tone: 'neutral' }, CAP_EXCEEDED: { words: 'Over the daily limit', tone: 'neutral' }, YIELDED: { words: 'Another rule went first', tone: 'neutral' } }
interface Step { type?: string; ok?: boolean; error?: string; output?: Record<string, unknown> }
const DID: Record<string, [string, string]> = { sync_price_to_marketplaces: ['price', 'prices'], sync_inventory_to_marketplaces: ['stock number', 'stock numbers'], cascade_translate_content: ['text', 'texts'] }
function stepWords(s: Step, dry: boolean): string {
  if (s.ok === false) return s.error ?? 'It failed, with no reason given'
  const o = s.output ?? {}, n = [o.enqueued, o.wouldEnqueue].find((x): x is number => typeof x === 'number'), noun = DID[s.type ?? '']
  if (noun && n === 0) return 'Nothing to send'
  if (noun) { const many = n === undefined ? `the ${noun[1]}` : `${n} ${n === 1 ? noun[0] : noun[1]}`; return dry || o.dryRun ? `Would send ${many}` : `Put ${many} in line to send` }
  return s.type === 'notify' ? 'Told you' : s.type === 'log_only' ? 'Wrote it down' : 'Done'
}
/** What one run did, in words. */
export function runWords(run: Pick<ListingRun, 'status' | 'dryRun' | 'actionResults' | 'errorMessage'>): StatusWords & { text: string } {
  const steps = arr<Step>(run.actionResults), text = steps.length ? steps.map((s) => stepWords(s, run.dryRun)).join(' · ') : run.errorMessage ?? (run.status === 'NO_MATCH' ? 'No listing was outside the rule' : 'Nothing written down')
  return { ...(STATUS[run.status] ?? { words: run.status, tone: 'neutral' }), text }
}
