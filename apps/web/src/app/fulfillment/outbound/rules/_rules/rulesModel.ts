/**
 * Outbound › Shipping rules — the pure model of the list (board O30ShippingRules; plan U14, PR ov2/rules-list). Node
 * tests import it.
 *
 * A rule is read from `GET /api/fulfillment/shipping-rules` (priority ASC, then oldest first): the applier walks the
 * active rules in that order when a shipment is created and the first match wins. The board's words are copied here:
 * the condition and action chips, the Matched column, the notices after a write and the delete question.
 *
 * Since #3162 the applier reads the order's weight and hazmat (order-facts.ts), so weight and hazmat chips are plain
 * conditions; the board's "not checked yet" marks and its warning banner are out of date (R1 §258) and not drawn.
 * Signature, insurance, packaging and an extra label count only when a person switched them on in the rule (`useExtras`): they can cost
 * more, and rules saved them long before anything read them. Until then their chips carry "Saved, not in use".
 */
import { needsPermission } from '../../../_lib/heldWords'
import { centsWords } from '../../../_lib/money'
import { whenWords } from '../../../_lib/whenWords'

export interface RuleConditions {
  channel?: string[]
  marketplace?: string[]
  destinationCountry?: string[]
  weightGramsMin?: number
  weightGramsMax?: number
  orderTotalCentsMin?: number
  orderTotalCentsMax?: number
  itemCountMin?: number
  itemCountMax?: number
  isPrime?: boolean
  hasHazmat?: boolean
  skuMatch?: { mode: 'any' | 'all'; skus: string[] }
  /** Tag ids: the order has at least one of them. */
  orderTags?: string[]
}

/** A tag of the business, as the rules read sends it (every tag, by name): a rule keeps only the ids. */
export interface RuleTag { id: string; name: string }
export const TAG_GONE = 'a deleted tag'
export const tagName = (tags: readonly RuleTag[], id: string): string => tags.find((t) => t.id === id)?.name ?? TAG_GONE

export interface RuleActions {
  preferCarrierCode?: string
  preferServiceCode?: string
  requireSignature?: boolean
  requireInsurance?: boolean
  insuranceCents?: number
  packagingId?: string
  holdForReview?: boolean
  addLabel?: string
  /** Signature, insurance, packaging and extra label are in use for the next shipments. */
  useExtras?: boolean
}

/** One row of `GET /api/fulfillment/shipping-rules` (the Prisma row). */
export interface ShippingRule {
  id: string
  name: string
  description: string | null
  priority: number
  isActive: boolean
  conditions: RuleConditions | null
  actions: RuleActions | null
  triggerCount: number
  lastFiredAt: string | null
}

export type ChipTone = 'neutral' | 'info' | 'warning'
/** The chip's glyph (visual pass, board O30: icon pills instead of words joined with " · "). */
export type ChipIcon = 'money' | 'globe' | 'store' | 'prime' | 'sku' | 'lines' | 'weight' | 'hazmat' | 'tag' | 'every'
  | 'carrier' | 'service' | 'hold' | 'signature' | 'insure' | 'box' | 'label'
/**
 * `w` = the full words (the editor, the test, a screen reader, the chip's title); `short` = what the pill prints beside
 * its glyph when the glyph says the rest ("≥ €500" beside €, "GB, US" beside the globe).
 */
export interface Chip { w: string; tone: ChipTone; title?: string; later?: boolean; icon?: ChipIcon; short?: string }

/** The channels a rule can name, in the board's words. */
export const RULE_CHANNELS: readonly (readonly [string, string])[] = [
  ['AMAZON', 'Amazon'], ['EBAY', 'eBay'], ['SHOPIFY', 'Shopify'], ['ETSY', 'Etsy'], ['WOOCOMMERCE', 'WooCommerce'], ['MANUAL', 'Manual orders'],
]
export const CH_WORD: Record<string, string> = Object.fromEntries(RULE_CHANNELS)
export const CARRIER_WORD: Record<string, string> = { SENDCLOUD: 'Sendcloud', AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', MANUAL: 'Manual carrier' }

/** €500, €99.90 (R6: the one money helper, whole euros without cents) */
export const money = (cents: number) => centsWords(cents, 'EUR', { decimals: 'auto' })
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** "When the order has": one chip per condition; none = "Every order". */
export function condChips(c: RuleConditions | null | undefined, tags: readonly RuleTag[] = []): Chip[] {
  const out: Chip[] = []
  const k = c ?? {}
  if (k.channel?.length) out.push({ w: k.channel.map((x) => CH_WORD[x] ?? x).join(' or '), tone: 'info', icon: 'store' })
  if (k.marketplace?.length) out.push({ w: 'Market ' + k.marketplace.join(', '), tone: 'neutral', icon: 'globe', short: k.marketplace.join(', ') })
  if (k.destinationCountry?.length) out.push({ w: 'Ships to ' + k.destinationCountry.join(', '), tone: 'neutral', icon: 'globe', short: k.destinationCountry.join(', ') })
  if (num(k.orderTotalCentsMin)) out.push({ w: 'Total ≥ ' + money(k.orderTotalCentsMin), tone: 'neutral', icon: 'money', short: '≥ ' + money(k.orderTotalCentsMin) })
  if (num(k.orderTotalCentsMax)) out.push({ w: 'Total ≤ ' + money(k.orderTotalCentsMax), tone: 'neutral', icon: 'money', short: '≤ ' + money(k.orderTotalCentsMax) })
  if (num(k.itemCountMin)) out.push({ w: k.itemCountMin + '+ lines', tone: 'neutral', icon: 'lines' })
  if (num(k.itemCountMax)) out.push({ w: 'At most ' + k.itemCountMax + ' lines', tone: 'neutral', icon: 'lines' })
  if (typeof k.isPrime === 'boolean') out.push({ w: k.isPrime ? 'Prime' : 'Not Prime', tone: 'info', icon: 'prime' })
  if (num(k.weightGramsMin)) out.push({ w: 'Weight ≥ ' + k.weightGramsMin + ' g', tone: 'neutral', icon: 'weight', short: '≥ ' + k.weightGramsMin + ' g' })
  if (num(k.weightGramsMax)) out.push({ w: 'Weight ≤ ' + k.weightGramsMax + ' g', tone: 'neutral', icon: 'weight', short: '≤ ' + k.weightGramsMax + ' g' })
  if (typeof k.hasHazmat === 'boolean') out.push({ w: k.hasHazmat ? 'Hazmat' : 'No hazmat', tone: 'neutral', icon: 'hazmat' })
  if (k.skuMatch?.skus?.length) {
    out.push({ w: (k.skuMatch.mode === 'all' ? 'All of ' : 'Any of ') + k.skuMatch.skus.length + ' SKUs', tone: 'neutral', title: k.skuMatch.skus.join(', '), icon: 'sku' })
  }
  if (k.orderTags?.length) {
    const names = k.orderTags.map((id) => tagName(tags, id)), gone = tags.length > 0 && names.every((n) => n === TAG_GONE)
    out.push({ w: 'Tag ' + names.join(' or '), short: names.join(' or '), tone: gone ? 'warning' : 'neutral', icon: 'tag', ...(gone ? { title: 'Its tag is deleted: this rule matches no order' } : {}) })
  }
  if (!out.length) out.push({ w: 'Every order', tone: 'neutral', icon: 'every' })
  return out
}

/** "Then": carrier, service and hold are applied at shipment create; the rest is `later` (saved only) until the rule uses it. */
export function actChips(a: RuleActions | null | undefined): Chip[] {
  const out: Chip[] = []
  const k = a ?? {}
  const later = !k.useExtras
  if (k.preferCarrierCode) out.push({ w: CARRIER_WORD[k.preferCarrierCode] ?? k.preferCarrierCode, tone: 'info', later: false, icon: 'carrier' })
  if (k.preferServiceCode) {
    out.push(k.preferCarrierCode
      ? { w: k.preferServiceCode, tone: 'info', later: false, icon: 'service' }
      : { w: k.preferServiceCode + ' · ignored without a carrier', tone: 'warning', later: false, icon: 'service' })
  }
  if (k.holdForReview) out.push({ w: 'Hold for review', tone: 'warning', later: false, icon: 'hold' })
  if (k.requireSignature) out.push({ w: 'Signature', tone: 'neutral', later, icon: 'signature' })
  if (k.requireInsurance) out.push({ w: 'Insure ' + (num(k.insuranceCents) && k.insuranceCents ? money(k.insuranceCents) : ''), tone: 'neutral', later, icon: 'insure' })
  if (k.packagingId) out.push({ w: k.packagingId, tone: 'neutral', later, icon: 'box' })
  if (k.addLabel) out.push({ w: 'Label “' + k.addLabel + '”', tone: 'neutral', later, icon: 'label' })
  return out
}

export const LATER_TAG = 'Saved, not in use'
export const LATER_TITLE = 'Open the rule and tick “Use these for the next shipments” to use them'


/** The Matched column: "14 times" · "last Today 07:02", or "Never" · "no match yet". */
export function matchedWords(rule: Pick<ShippingRule, 'triggerCount' | 'lastFiredAt'>, now: Date): { fired: string; last: string } {
  const n = rule.triggerCount ?? 0
  return {
    fired: n ? `${n} ${n === 1 ? 'time' : 'times'}` : 'Never',
    last: rule.lastFiredAt ? 'last ' + whenWords(rule.lastFiredAt, { now }) : 'no match yet',
  }
}

/** The Matched heat dot (board O30): matched in the last 7 days, matched before that, or never. */
export type Heat = 'recent' | 'older' | 'never'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
export function heatOf(rule: Pick<ShippingRule, 'triggerCount' | 'lastFiredAt'>, now: Date): Heat {
  if (!rule.triggerCount) return 'never'
  const at = rule.lastFiredAt ? Date.parse(rule.lastFiredAt) : Number.NaN
  return Number.isFinite(at) && now.getTime() - at <= WEEK_MS ? 'recent' : 'older'
}
export const HEAT_WORDS: Record<Heat, string> = { recent: 'matched in the last 7 days', older: 'no match in the last 7 days', never: 'never matched' }

/** One grid row: the rule, its place in the whole list (1-based; paused rules count) and its chips. */
export interface RuleRow {
  rule: ShippingRule
  n: number
  first: boolean
  last: boolean
  conds: Chip[]
  acts: Chip[]
  hasLater: boolean
  fired: string
  lastWords: string
  heat: Heat
}

/** The rows shown: the active rules (and the paused ones when asked), whose name holds the search. */
export function ruleRows(rules: readonly ShippingRule[], opts: { showPaused: boolean; q: string; now: Date; tags?: readonly RuleTag[] }): RuleRow[] {
  const q = opts.q.trim().toLowerCase()
  return rules.flatMap((rule, i) => {
    if (!opts.showPaused && !rule.isActive) return []
    if (q && !rule.name.toLowerCase().includes(q)) return []
    const acts = actChips(rule.actions)
    const m = matchedWords(rule, opts.now)
    return [{
      rule, n: i + 1, first: i === 0, last: i === rules.length - 1,
      conds: condChips(rule.conditions, opts.tags), acts, hasLater: acts.some((a) => a.later), fired: m.fired, lastWords: m.last,
      heat: heatOf(rule, opts.now),
    }]
  })
}

export const pausedCount = (rules: readonly ShippingRule[]) => rules.filter((r) => !r.isActive).length

/** A phone card's line under the rule's name: its place in the order, which decides the match ("Order 1"). */
export const orderWords = (n: number) => `Order ${n}`

// ── The waterfall (visual pass, board O30): every rule in the order it is checked, then the default ─────────────────

export interface WaterfallRow { id: string; label: string; sub: string; value: number | null; valueText: string; tone: 'cat-1' | 'neutral' }

/** What a rule does, in one short line: "Sendcloud · GLS Business Parcel 0-2 kg", "Hold for review", "label extras only". */
export function doesWords(a: RuleActions | null | undefined): string {
  const now = actChips(a).filter((c) => !c.later)
  if (now.length) return now.map((c) => c.w).join(' · ')
  return actChips(a).length ? 'label extras only' : 'nothing set'
}

export const DEFAULT_ROW_ID = 'default-carrier'

/**
 * One bar per rule in priority order (never sorted by value), paused ones too ("Paused · …", no bar), then the default
 * carrier: the fall-through is not logged, so it has no number ("not counted"). The bar is `triggerCount`, all time.
 */
export function waterfallRows(rules: readonly ShippingRule[]): WaterfallRow[] {
  const out: WaterfallRow[] = rules.map((r, i) => {
    const n = r.triggerCount ?? 0
    const does = doesWords(r.actions)
    return {
      id: r.id,
      label: `${i + 1}. ${r.name}`,
      sub: r.isActive ? does : `Paused · ${does}`,
      value: n,
      valueText: n ? n.toLocaleString('en-GB') : 'never',
      tone: r.isActive ? 'cat-1' : 'neutral',
    }
  })
  out.push({ id: DEFAULT_ROW_ID, label: 'Default carrier — everything else', sub: 'Shipments no rule matched · not logged', value: null, valueText: 'not counted', tone: 'neutral' })
  return out
}

/** "Matched since created · 7 rules, 6 on · checked top to bottom" */
export function waterfallSub(rules: readonly ShippingRule[]): string {
  const n = rules.length
  return `Matched since created · ${n} ${n === 1 ? 'rule' : 'rules'}, ${n - pausedCount(rules)} on · checked top to bottom`
}


// ── Order: first match wins ──────────────────────────────────────────────────────────────────────────────────────────

/** The list with the rule swapped with its neighbour (−1 up, +1 down), or null at an end. */
export function moved<T extends { id: string }>(rules: readonly T[], id: string, dir: -1 | 1): T[] | null {
  const i = rules.findIndex((r) => r.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= rules.length) return null
  const out = rules.slice()
  ;[out[i], out[j]] = [out[j]!, out[i]!]
  return out
}

/** The PATCHes that make the order stick: priorities 10, 20, 30 … for every rule whose priority is not its slot's. */
export function priorityPatches(ordered: readonly Pick<ShippingRule, 'id' | 'priority'>[]): { id: string; priority: number }[] {
  return ordered.flatMap((r, i) => (r.priority === (i + 1) * 10 ? [] : [{ id: r.id, priority: (i + 1) * 10 }]))
}

/** Duplicate: the copy's body (paused, right under the original: its slot's priority). */
export function copyBody(rules: readonly ShippingRule[], id: string) {
  const i = rules.findIndex((r) => r.id === id)
  const r = rules[i]
  if (!r) return null
  return {
    name: `${r.name} (copy)`, description: r.description, isActive: false, priority: (i + 2) * 10,
    conditions: r.conditions ?? {}, actions: r.actions ?? {},
  }
}

/** The order after a copy: the new rule right under its original. */
export function withCopy<T extends { id: string }>(rules: readonly T[], originalId: string, copy: T): T[] {
  const i = rules.findIndex((r) => r.id === originalId)
  const out = rules.filter((r) => r.id !== copy.id)
  out.splice(i < 0 ? out.length : i + 1, 0, copy)
  return out
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Notice { tone: 'success' | 'danger'; title: string; description: string }

export const movedNotice = (name: string, dir: -1 | 1): Notice => ({
  tone: 'success', title: `“${name}” moved ${dir < 0 ? 'up' : 'down'}`,
  description: 'The new order is saved (priorities 10, 20, 30 …). It counts for the next shipments created.',
})
export const toggledNotice = (name: string, nowOn: boolean): Notice => ({
  tone: 'success', title: `“${name}” ${nowOn ? 'switched on' : 'paused'}`,
  description: nowOn ? 'It counts for the next shipments created.' : 'New shipments skip it. Shipments already made keep what it chose.',
})
export const copiedNotice = (name: string): Notice => ({
  tone: 'success', title: `Copied as “${name} (copy)”`,
  description: 'The copy starts paused, right under the original. Edit it, then switch it on.',
})
export const deletedNotice = (name: string): Notice => ({
  tone: 'success', title: `“${name}” deleted`, description: 'Shipments it already shaped keep their carrier and service.',
})
export const failedNotice = (title: string, error: string): Notice => ({
  tone: 'danger', title, description: error === RULE_GONE_WORDS ? error : `${error} The list below is read again.`,
})

export const deleteQuestion = (rule: Pick<ShippingRule, 'name' | 'triggerCount'>) => ({
  title: `Delete “${rule.name}”?`,
  subtitle: `${rule.triggerCount ? `It matched ${rule.triggerCount} ${rule.triggerCount === 1 ? 'time' : 'times'}.` : 'It never matched.'} This cannot be undone.`,
  body: 'Shipments it already shaped keep their carrier and service. To stop it for a while, switch it off instead.',
})

/** The re-run changes shipments, so it asks for the right to do that, not only for the right to change rules. */
export const RERUN_NO_ROLE = needsPermission('Manage outbound', 'change open shipments')
export const RULES_WRITE_HELD = needsPermission('Adjust inventory', 'change the shipping rules')
export const FOOT_WORDS = 'First match wins. Rules run when a shipment is created; “Re-run on open shipments” asks them again.'
/** The waterfall's InfoTip: what the footer said, and why the default has no count. */
export const WATERFALL_TIP = `${FOOT_WORDS} The default carrier takes every shipment no rule matched; those are not logged, so they have no count.`

/** The answer to a PATCH / DELETE of a rule someone else deleted (the API's 404). */
export const RULE_GONE_WORDS = 'This rule was deleted by someone else. The list is read again.'

/**
 * Why a read or a write failed, in words. A refused read names View inventory, a refused write Adjust inventory. Server
 * text that is an internal error (Prisma's "Invalid `prisma…` invocation") is never shown: the status is.
 */
export function errorWords(status: number | null, body: { error?: unknown } | null, kind: 'read' | 'write'): string {
  if (status === 403) return kind === 'read' ? needsPermission('View inventory', 'see the shipping rules') : RULES_WRITE_HELD
  if (status === 404 && kind === 'write') return RULE_GONE_WORDS
  const text = typeof body?.error === 'string' ? body.error.trim() : ''
  if (text && !/prisma|invocation/i.test(text)) return text
  return status ? `The server answered ${status}.` : 'No answer from Nexus.'
}

/**
 * A new order that was saved in part (a PATCH failed; the ones after it were not sent): how many moved, and the list is
 * the server's order from now on.
 */
export function orderFailedNotice(saved: number, total: number, error: string): Notice {
  return {
    tone: 'danger',
    title: saved > 0 ? `Part of the new order was saved (${saved} of ${total})` : 'The new order was not saved',
    description: `${error} The list shows the order Nexus has now.`,
  }
}

/** Duplicate: the copy exists, but its place under the original was saved only in part. */
export const copyPlaceFailedNotice = (name: string, saved: number, total: number, error: string): Notice => ({
  ...orderFailedNotice(saved, total, error),
  title: `Copied as “${name} (copy)”, but ${saved > 0 ? `only part of its place was saved (${saved} of ${total})` : 'its place was not saved'}`,
})

/** A change was sent but the list could not be read after it: the rules shown are the last read, the order may differ. */
export const ORDER_UNSURE = {
  title: 'The order may have changed',
  description: 'Nexus could not be read after the change. The rules below are from the last read; Try again shows the order Nexus has now.',
}

/** A rule the fresh read no longer holds, or holds at the end already: nothing is sent. */
export const notMovedNotice = (name: string): Notice => ({
  tone: 'danger', title: `“${name}” was not moved`, description: 'The list changed since it was shown. The list is read again.',
})

/** The page's ONE key hint (board O30, left of the pager). */
export const RULES_KEY_HINTS = [
  { keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }, { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'Enter', label: 'Edit' }, { keyLabel: 'Alt+↑', label: 'Move up' }, { keyLabel: 'Alt+↓', label: 'Move down' },
  { keyLabel: 'Space', label: 'Switch on or off' },
] as const

// ── The address: `?rule=<id|new>` opens the editor, `?test=1` the test, `?rerun=1` the re-run ─────────────────────────────────────────────

export function parseRulesParams(query: string): { rule: string | null; test: boolean; rerun: boolean } {
  const p = new URLSearchParams(query)
  const rule = p.get('rule')?.trim() || null
  return { rule, test: p.get('test') === '1', rerun: p.get('rerun') === '1' }
}

/** The query with `?rule=`, `?test=` and `?rerun=` set as asked (null drops them); other params stay. '' or '?…'. */
export function withRulesParams(query: string, next: { rule?: string | null; test?: boolean; rerun?: boolean }): string {
  const p = new URLSearchParams(query)
  if ('rule' in next) { if (next.rule) p.set('rule', next.rule); else p.delete('rule') }
  for (const k of ['test', 'rerun'] as const) if (k in next) { if (next[k]) p.set(k, '1'); else p.delete(k) }
  const s = p.toString()
  return s ? `?${s}` : ''
}
