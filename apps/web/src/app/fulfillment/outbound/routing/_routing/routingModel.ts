/**
 * Outbound › Warehouse routing — the pure part of the Rules view (plan U16, boards O32WarehouseRouting, O32cRoutingTest).
 * Framework-free: the Node tests import it.
 *
 *   rules        GET  fulfillment/routing-rules                 → { rules, warehouses } (own, active warehouses)
 *   new / edit   POST fulfillment/routing-rules (keyed) · PATCH …/:id (name, priority, channel, marketplace,
 *                shippingCountry, warehouseId, isActive, notes)
 *   delete       DELETE …/:id
 *   test         POST fulfillment/routing-rules/preview        → the same resolve shipment create runs (rules by priority,
 *                then the score: +10 in the ship-to country, +1 the default warehouse), with its score per warehouse
 *
 * Save of a NEW rule is keyed (Idempotency-Key, scope `routing-rule-create`): one key per editor session, kept while the
 * outcome is unknown, so a second Save replays the first instead of adding a twin (`createKeyKept`). Edit (PATCH), the
 * switch and Delete repeat safely and carry no key; the Test (POST …/preview) is a read.
 */
import { commandConflict, commandConflictMessage, keepsKey } from '@/lib/command-key'
import { statusTone } from '../../_ui/statusTone'

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'

export interface Warehouse { id: string; code: string; name: string; isDefault: boolean }

export interface RoutingRule {
  id: string
  name: string
  priority: number
  channel: string | null
  marketplace: string | null
  shippingCountry: string | null
  warehouseId: string
  warehouse?: { id: string; code: string; name: string } | null
  isActive: boolean
  notes: string | null
  createdAt?: string
}

export interface RulesAnswer { rules: RoutingRule[]; warehouses: Warehouse[] }

export type RouteSource = 'RULE_MATCH' | 'DEFAULT_WAREHOUSE' | 'FALLBACK_OVERRIDE' | 'SCORED' | 'SHARED_STOCK' | 'NONE'

export interface PreviewAnswer {
  warehouseId: string | null
  ruleId: string | null
  ruleName: string | null
  source: RouteSource | string
  scoreSummary?: Record<string, { proximityScore: number; stockScore: number; total: number }> | null
}

export interface Notice { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; description: string }

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PAGE_TITLE = 'Warehouse routing'
export const PAGE_SUBTITLE = 'Which warehouse ships an order, set when its shipment is created: held stock first, then rules, then the score.'
export const FOOT_NOTE = 'Amazon FBA and MCF orders are never routed: Amazon ships them.'
export const PERMISSION = 'carriers.manage'
export const PERMISSION_NAME = 'Manage carriers'

export const CHANNELS: readonly { value: string; label: string }[] = [
  { value: 'AMAZON', label: 'Amazon' },
  { value: 'EBAY', label: 'eBay' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'ETSY', label: 'Etsy' },
]

/** The keys of the rules grid and the page's tab keys (the ONE info icon by the footer lists them; none on a phone). */
export const KEY_HINTS: readonly { keyLabel: string; label: string }[] = [
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'Enter', label: 'Edit' },
  { keyLabel: 'Space', label: 'Switch on or off' },
  { keyLabel: '1–2', label: 'Tabs' },
]

export const channelWord =(code: string): string => CHANNELS.find((c) => c.value === code)?.label ?? code

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "3 rules · 2 warehouses · top to bottom, the first match wins" */
export function countWords(rules: number, warehouses: number): string {
  return `${plural(rules, 'rule', 'rules')} · ${plural(warehouses, 'warehouse', 'warehouses')} · top to bottom, the first match wins`
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The server's order: priority, then the older rule first (the resolve reads them so). */
export function sortRules(rules: readonly RoutingRule[]): RoutingRule[] {
  return rules.slice().sort((a, b) => a.priority - b.priority || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
}

export interface Chip { word: string; tone: Tone }

/** What a rule matches, as the board's tags: channel (blue), market, ship-to; nothing set = "Every order". */
export function matchChips(rule: Pick<RoutingRule, 'channel' | 'marketplace' | 'shippingCountry'>): Chip[] {
  const out: Chip[] = []
  if (rule.channel) out.push({ word: channelWord(rule.channel), tone: 'info' })
  if (rule.marketplace) out.push({ word: `Market ${rule.marketplace}`, tone: 'neutral' })
  if (rule.shippingCountry) out.push({ word: `→ ${rule.shippingCountry}`, tone: 'neutral' })
  if (!out.length) out.push({ word: 'Every order', tone: 'neutral' })
  return out
}

export interface RuleRow {
  id: string
  priority: number
  name: string
  notes: string
  chips: Chip[]
  whCode: string
  whName: string
  on: boolean
  rule: RoutingRule
}

/** A warehouse neither the list nor a rule names (never shown as a raw id). */
export const NOT_LISTED = 'Warehouse not in the list'

/** The warehouse a rule ships from: the list's, else the one the rule read carries (an inactive one), else its id. */
function shipsFrom(rule: RoutingRule, warehouses: readonly Warehouse[]): { code: string; name: string } {
  const w = warehouses.find((x) => x.id === rule.warehouseId) ?? rule.warehouse
  return w ? { code: w.code, name: w.name } : { code: '—', name: NOT_LISTED }
}

export function ruleRows(answer: RulesAnswer | null): RuleRow[] {
  if (!answer) return []
  return sortRules(answer.rules).map((r) => {
    const w = shipsFrom(r, answer.warehouses)
    return { id: r.id, priority: r.priority, name: r.name, notes: r.notes?.trim() || '—', chips: matchChips(r), whCode: w.code, whName: w.name, on: r.isActive, rule: r }
  })
}

// ── New / Edit ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Draft {
  id: string | null
  name: string
  priority: string
  channel: string
  marketplace: string
  country: string
  warehouseId: string
  active: boolean
  notes: string
}

/** A new rule goes last: the last priority + 10 (10 when there is none), shipping from the default warehouse. */
export function blankDraft(answer: RulesAnswer | null): Draft {
  const sorted = sortRules(answer?.rules ?? [])
  const last = sorted.length ? sorted[sorted.length - 1]!.priority : 0
  const wh = answer?.warehouses.find((w) => w.isDefault) ?? answer?.warehouses[0]
  return { id: null, name: '', priority: String(last + 10), channel: '', marketplace: '', country: '', warehouseId: wh?.id ?? '', active: true, notes: '' }
}

export function draftOf(rule: RoutingRule): Draft {
  return {
    id: rule.id,
    name: rule.name,
    priority: String(rule.priority),
    channel: rule.channel ?? '',
    marketplace: rule.marketplace ?? '',
    country: rule.shippingCountry ?? '',
    warehouseId: rule.warehouseId,
    active: rule.isActive,
    notes: rule.notes ?? '',
  }
}

/** The column is a PostgreSQL integer: a larger number would fail the save. */
export const PRIORITY_MIN = -2147483648
export const PRIORITY_MAX = 2147483647

export interface DraftErrors { name?: string; priority?: string; warehouse?: string }

export function draftErrors(d: Draft): DraftErrors {
  const out: DraftErrors = {}
  if (!d.name.trim()) out.name = 'Give the rule a name'
  const p = d.priority.trim()
  if (!/^-?\d+$/.test(p)) out.priority = 'A whole number: lower is checked first'
  else if (Number(p) < PRIORITY_MIN || Number(p) > PRIORITY_MAX) out.priority = `Between ${PRIORITY_MIN} and ${PRIORITY_MAX}`
  if (!d.warehouseId) out.warehouse = 'Pick the warehouse it ships from'
  return out
}

export const hasErrors = (e: DraftErrors) => !!(e.name || e.priority || e.warehouse)

const code = (v: string) => v.trim().toUpperCase() || null

/** The POST / PATCH body. Market and country are codes ("IT"), sent in capitals; an empty field matches every order. */
export function draftBody(d: Draft) {
  return {
    name: d.name.trim(),
    priority: Number.parseInt(d.priority.trim(), 10),
    channel: d.channel || null,
    marketplace: code(d.marketplace),
    shippingCountry: code(d.country),
    warehouseId: d.warehouseId,
    isActive: d.active,
    notes: d.notes.trim() || null,
  }
}

export interface Option { value: string; label: string }

/** "Any channel" and the four channels; a rule saved with another channel keeps it as an option. */
export function channelOptions(current: string): Option[] {
  const out: Option[] = [{ value: '', label: 'Any channel' }, ...CHANNELS]
  if (current && !CHANNELS.some((c) => c.value === current)) out.push({ value: current, label: current })
  return out
}

/** "IT-MAIN · Riccione main warehouse (default)"; a rule's warehouse that is no longer active stays, marked so. */
export function warehouseOptions(warehouses: readonly Warehouse[], rule: RoutingRule | null): Option[] {
  const out: Option[] = warehouses.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}${w.isDefault ? ' (default)' : ''}` }))
  if (rule && !warehouses.some((w) => w.id === rule.warehouseId)) {
    out.push({ value: rule.warehouseId, label: rule.warehouse ? `${rule.warehouse.code} · ${rule.warehouse.name} (not active)` : `${rule.warehouseId} (not found)` })
  }
  return out
}

export function editorTitle(d: Draft | null): string {
  return d?.id ? 'Edit routing rule' : 'New routing rule'
}

// ── Answers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * After a Save of a NEW rule: keep the editor's key (true) or drop it. Kept while the outcome is unknown — no answer, a
 * gateway's 502–504, the proxy's own 500, or "the same request is still running" — so the editor stays open and frozen
 * and the next Save sends the same key (the API replays the first answer, never adds a second rule). Any answer that
 * settles it drops the key: a success closes the editor, a refusal leaves the form editable for a new attempt.
 */
export function createKeyKept(status: number | null, body: unknown): boolean {
  return status === null || keepsKey(status, body)
}

/** The frozen editor's reason (its fields and Cancel say it). */
export const FROZEN_HELD = 'Outcome unknown: press Save rule again to finish this rule (it is added once), or Cancel.'

/** The notice of a new rule's Save, with the idempotency layer's own refusals in its words. */
export function createNotice(name: string, status: number | null, body: unknown): Notice {
  const conflict = status === null ? null : commandConflict(status, body)
  if (conflict === 'running') return { tone: 'warning', title: 'Still saving', description: commandConflictMessage('running', 'save of this rule') }
  if (conflict === 'reused') return { tone: 'danger', title: 'The rule was not added', description: commandConflictMessage('reused', 'save of this rule') }
  if (status !== null && keepsKey(status, body)) return { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${status}. ${UNKNOWN.add}` }
  return writeNotice('add', name, status, body as { error?: string } | null)
}

/** The answer was lost (no reply, or a gateway's 502–504): the write may have landed. */
export const lostAnswer = (status: number | null) => status === null || status === 502 || status === 503 || status === 504

/** The permission words only for a real permission refusal; a CSRF or unmapped-route 403 says its own words. */
const failWords = (status: number, body: { error?: string; code?: unknown } | null) => (status === 403 && (!body || body.code === 'forbidden' || !body.error)
  ? `You need the ${PERMISSION_NAME} permission to change warehouse routing.`
  : status === 404 ? 'The rule is gone: someone deleted it. The list is read again.'
    : body?.error ?? `Nexus answered ${status}.`)

export type Write = 'add' | 'save' | 'switch' | 'delete'

const UNKNOWN: Record<Write, string> = {
  add: 'Press Save rule again: it sends the same request, so the rule is added once. Cancel leaves it as it is.',
  save: 'Press Save rule again: it sets the same values.',
  switch: 'The list is read again: its switch shows what Nexus holds.',
  delete: 'The list is read again: check whether the rule is still there.',
}

/** The notice after a write: what it did, or why not. `status` null = no answer at all. */
export function writeNotice(write: Write, name: string, status: number | null, body: { error?: string; code?: unknown } | null, nowOn?: boolean): Notice {
  if (lostAnswer(status)) return { tone: 'danger', title: 'Outcome unknown', description: `${status ? `Nexus answered ${status}.` : 'No answer from Nexus.'} ${UNKNOWN[write]}` }
  if (status! >= 400) {
    const title = write === 'add' ? 'The rule was not added' : write === 'delete' ? `“${name}” was not deleted` : write === 'switch' ? `“${name}” was not switched` : 'The rule was not saved'
    return { tone: 'danger', title, description: `${failWords(status!, body)}${status === 404 ? '' : ' Nothing was changed.'}` }
  }
  switch (write) {
    case 'add': return { tone: 'success', title: 'Routing rule added', description: 'Lower numbers are checked first.' }
    case 'save': return { tone: 'success', title: 'Routing rule saved', description: 'It counts for the next orders that come in. Orders already routed keep their warehouse.' }
    case 'switch': return { tone: 'success', title: `“${name}” ${nowOn ? 'switched on' : 'paused'}`, description: 'It counts for the next orders that come in.' }
    case 'delete': return { tone: 'success', title: `“${name}” deleted`, description: 'Orders it routed keep their warehouse.' }
  }
}

export const DELETE_WORDS = {
  title: (name: string) => `Delete “${name}”?`,
  subtitle: 'This cannot be undone.',
  body: 'Orders it already routed keep their warehouse. To stop it for a while, switch it off instead.',
  keep: 'Keep it',
  confirm: 'Delete rule',
}

// ── Test routing ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const TEST_WORDS = {
  title: 'Test routing',
  subtitle: 'The rules and the score, as at shipment create. Nothing is saved. A real order whose stock is held in a warehouse ships from there first.',
  idle: 'Fill in where an order comes from and run the test.',
  scoreNote: 'No rule matched, so the best total wins: +10 when the warehouse is in the ship-to country, +1 for the default warehouse. Stock is not scored yet.',
}

export interface TestInput { channel: string; marketplace: string; country: string }

export const TEST_START: TestInput = { channel: 'SHOPIFY', marketplace: '', country: 'DE' }

export function testBody(t: TestInput) {
  return { channel: t.channel || null, marketplace: code(t.marketplace), shippingCountry: code(t.country) }
}

/** A routing method's word with its one tone (R4, `_ui/statusTone.ts`); the log and the order detail use the same words. */
export function tonedMethods(words: Readonly<Record<string, string>>): Record<string, { word: string; tone: Tone }> {
  return Object.fromEntries(Object.entries(words).map(([k, word]) => [k, { word, tone: statusTone(word) }]))
}

const METHOD: Record<string, { word: string; tone: Tone }> = tonedMethods({
  RULE_MATCH: 'Rule match',
  SCORED: 'Scored',
  SHARED_STOCK: 'Shared stock',
  DEFAULT_WAREHOUSE: 'Fallback',
  FALLBACK_OVERRIDE: 'Fallback',
  NONE: 'No warehouse',
})

export const methodOf = (source: string) => METHOD[source] ?? { word: source, tone: 'neutral' as Tone }

export interface ScoreRow { id: string; warehouse: string; same: number; def: number; total: number; chosen: boolean }

export interface TestView {
  tone: 'success' | 'danger'
  title: string
  method: { word: string; tone: Tone }
  rule: string
  scored: boolean
  scores: ScoreRow[]
}

/** "IT-MAIN · Riccione main warehouse": the list's warehouse, else one a rule names (an inactive one), else NOT_LISTED. */
function whOf(id: string, warehouses: readonly Warehouse[], rules: readonly RoutingRule[]): { code: string; name: string } | null {
  const w = warehouses.find((x) => x.id === id) ?? rules.find((r) => r.warehouseId === id && r.warehouse)?.warehouse
  return w ? { code: w.code, name: w.name } : null
}

/** The test's answer as drawn: "Ships from Riccione main warehouse (IT-MAIN)", the way, the rule; the scores when scored. */
export function testView(a: PreviewAnswer, warehouses: readonly Warehouse[], rules: readonly RoutingRule[] = []): TestView {
  const w = a.warehouseId ? whOf(a.warehouseId, warehouses, rules) : null
  const scores: ScoreRow[] = Object.entries(a.scoreSummary ?? {})
    .map(([id, s]) => {
      const x = whOf(id, warehouses, rules)
      return { id, warehouse: x ? `${x.code} · ${x.name}` : NOT_LISTED, same: s.proximityScore, def: s.stockScore, total: s.total, chosen: id === a.warehouseId }
    })
    // Best first; on a tie the warehouse the resolve chose leads.
    .sort((x, y) => y.total - x.total || Number(y.chosen) - Number(x.chosen) || x.warehouse.localeCompare(y.warehouse))
  return {
    tone: a.warehouseId ? 'success' : 'danger',
    title: a.warehouseId ? `Ships from ${w ? `${w.name} (${w.code})` : `a warehouse not in the list`}` : 'No warehouse can ship it',
    method: methodOf(a.source),
    rule: a.source === 'RULE_MATCH' ? (a.ruleName ?? rules.find((r) => r.id === a.ruleId)?.name ?? 'A rule not in the list') : a.warehouseId ? 'No rule matched' : 'No rule matched and no active warehouse to score',
    scored: a.source === 'SCORED' && scores.length > 0,
    scores,
  }
}

// ── Test runs (an answer counts only for the inputs it was asked for) ──────────────────────────────────────────────

export interface TestRun { seq: number; input: TestInput }

/** The answer of `sent` is shown only when nothing changed since: same run (no edit, close or reopen) and same inputs. */
export function answerFits(sent: TestRun, now: TestRun): boolean {
  return sent.seq === now.seq && sent.input.channel === now.input.channel && sent.input.marketplace === now.input.marketplace && sent.input.country === now.input.country
}

// ── Delete: where the focus goes ───────────────────────────────────────────────────────────────────────────────────

/** After a row is deleted: the next row, else the previous one, else none (the page then focuses New rule). */
export function focusAfterDelete(ids: readonly string[], deleted: string): string | null {
  const i = ids.indexOf(deleted)
  if (i < 0) return ids[0] ?? null
  return ids[i + 1] ?? ids[i - 1] ?? null
}
