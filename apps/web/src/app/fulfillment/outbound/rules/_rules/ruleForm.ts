/**
 * Outbound › Shipping rules — the editor and the test, pure (boards O30bRuleEditor and O30cRuleTest; plan U14, PR
 * ov2/rules-editor-test). Node tests import it.
 *
 * The editor is the board's fixed form: every condition the applier knows (apps/api services/shipping-rules/applier.ts)
 * has one field; all filled fields must match. A rule's `conditions` and `actions` are JSON, and a PATCH replaces each
 * whole, so a save is built field by field on the rule as Nexus has it at save time:
 *   - a field the person changed is written from the form;
 *   - a field the person did not touch keeps the stored value exactly (its spelling, a value the form cannot show);
 *   - a key the editor has no field for is never dropped.
 * Weight and hazmat are read from the order since #3162: plain fields, no warning. The order tag is one or more tags of the business; the
 * rule keeps their ids. Signature, insurance, packaging and an extra label count once "Use these for the next shipments" is ticked
 * (`useExtras`): a new rule starts with the tick, a rule from before without it, so that no label changes because of an old value.
 */
import { matrixNumberTextAmbiguous } from '@/design-system/grid/renderers/matrixCells'
import { amountError } from '@/lib/typed-money'
import { needsPermission } from '../../../_lib/heldWords'
import { moneyWords } from '../../../_lib/money'
import {
  CARRIER_WORD, CH_WORD, RULE_CHANNELS, RULES_WRITE_HELD, actChips, errorWords, money,
  TAG_GONE, tagName, type Chip, type Notice, type RuleActions, type RuleConditions, type RuleTag, type ShippingRule,
} from './rulesModel'

// ── The form ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AnyYesNo = 'any' | 'yes' | 'no'

export interface RuleForm {
  name: string
  description: string
  /** Channel code → ticked. The board's channels, plus any other channel the rule already names. */
  ch: Record<string, boolean>
  mk: string
  dest: string
  totMin: string
  totMax: string
  itMin: string
  itMax: string
  wMin: string
  wMax: string
  prime: AnyYesNo
  hazmat: AnyYesNo
  /** Tag ids. */
  tags: string[]
  skuMode: 'any' | 'all'
  skus: string
  carrier: string
  service: string
  hold: boolean
  sig: boolean
  ins: boolean
  insAmt: string
  pack: string
  label: string
  /** The label extras count for the next shipments. */
  useExtras: boolean
}

type Json = Record<string, unknown>
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
const isSkuMatch = (v: unknown): v is NonNullable<RuleConditions['skuMatch']> =>
  !!v && typeof v === 'object' && ((v as Json).mode === 'any' || (v as Json).mode === 'all') && isStrList((v as Json).skus)
/** Euros from cents, without a trailing ".00" or "0" (12345 → "123.45", 50000 → "500"). */
const euros = (cents: number) => String(cents / 100)

/** The form of a stored rule (null = a new rule). A stored value the form cannot show leaves its field empty. */
export function toForm(rule: Pick<ShippingRule, 'name' | 'description' | 'conditions' | 'actions'> | null): RuleForm {
  const c = (rule?.conditions ?? {}) as Json
  const a = (rule?.actions ?? {}) as Json
  const channels = isStrList(c.channel) ? c.channel : []
  const ch: Record<string, boolean> = Object.fromEntries(RULE_CHANNELS.map(([k]) => [k, channels.includes(k)]))
  for (const k of channels) ch[k] = true
  const yn = (v: unknown): AnyYesNo => (v === true ? 'yes' : v === false ? 'no' : 'any')
  const sku = isSkuMatch(c.skuMatch) ? c.skuMatch : null
  return {
    name: rule?.name ?? '',
    description: rule?.description ?? '',
    ch,
    mk: isStrList(c.marketplace) ? c.marketplace.join(', ') : '',
    dest: isStrList(c.destinationCountry) ? c.destinationCountry.join(', ') : '',
    totMin: isNum(c.orderTotalCentsMin) ? euros(c.orderTotalCentsMin) : '',
    totMax: isNum(c.orderTotalCentsMax) ? euros(c.orderTotalCentsMax) : '',
    itMin: isNum(c.itemCountMin) ? String(c.itemCountMin) : '',
    itMax: isNum(c.itemCountMax) ? String(c.itemCountMax) : '',
    wMin: isNum(c.weightGramsMin) ? String(c.weightGramsMin) : '',
    wMax: isNum(c.weightGramsMax) ? String(c.weightGramsMax) : '',
    prime: yn(c.isPrime),
    hazmat: yn(c.hasHazmat),
    tags: isStrList(c.orderTags) ? c.orderTags : [],
    skuMode: sku?.mode ?? 'any',
    skus: sku ? sku.skus.join(', ') : '',
    carrier: typeof a.preferCarrierCode === 'string' ? a.preferCarrierCode : '',
    service: typeof a.preferServiceCode === 'string' ? a.preferServiceCode : '',
    hold: a.holdForReview === true,
    sig: a.requireSignature === true,
    ins: a.requireInsurance === true,
    insAmt: isNum(a.insuranceCents) ? euros(a.insuranceCents) : '',
    pack: typeof a.packagingId === 'string' ? a.packagingId : '',
    label: typeof a.addLabel === 'string' ? a.addLabel : '',
    useExtras: rule ? a.useExtras === true : true,
  }
}

/** "it, de ,, sm" → ["IT", "DE", "SM"]: codes, comma between; capitals do not matter. */
const codes = (s: string) => s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)
/**
 * A number field as typed: empty → undefined; "12.50", "12,50", "-3" → the number; anything else ("1.2.3", "abc",
 * "1,234.5") → NaN, which `formErrors` refuses. The fields are text (inputMode decimal), so the browser never turns
 * an entry it cannot read into an empty field, and an empty field is never what the person did not type.
 */
export function numOf(s: string): number | undefined {
  const t = s.trim()
  if (t === '') return undefined
  // "1.000" is 1000 to one person and 1 to another: it is asked, never guessed (lib/typed-money).
  if (matrixNumberTextAmbiguous(t)) return Number.NaN
  return /^-?\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : Number.NaN
}
const centsOf = (s: string) => { const n = numOf(s); return n === undefined ? undefined : Math.round(n * 100) }

/** Is one of the label extras filled in? */
export const hasExtras = (f: Pick<RuleForm, 'sig' | 'ins' | 'pack' | 'label'>): boolean => f.sig || f.ins || !!f.pack.trim() || !!f.label.trim()

/** The conditions and actions the form says (an empty field says nothing). */
export function fromForm(f: RuleForm): { conditions: RuleConditions; actions: RuleActions } {
  const c: RuleConditions = {}
  const a: RuleActions = {}
  const ch = Object.keys(f.ch).filter((k) => f.ch[k])
  if (ch.length) c.channel = ch
  if (codes(f.mk).length) c.marketplace = codes(f.mk)
  if (codes(f.dest).length) c.destinationCountry = codes(f.dest)
  const totMin = centsOf(f.totMin); if (totMin !== undefined) c.orderTotalCentsMin = totMin
  const totMax = centsOf(f.totMax); if (totMax !== undefined) c.orderTotalCentsMax = totMax
  const itMin = numOf(f.itMin); if (itMin !== undefined) c.itemCountMin = itMin
  const itMax = numOf(f.itMax); if (itMax !== undefined) c.itemCountMax = itMax
  const wMin = numOf(f.wMin); if (wMin !== undefined) c.weightGramsMin = wMin
  const wMax = numOf(f.wMax); if (wMax !== undefined) c.weightGramsMax = wMax
  if (f.prime !== 'any') c.isPrime = f.prime === 'yes'
  if (f.hazmat !== 'any') c.hasHazmat = f.hazmat === 'yes'
  if (f.tags.length) c.orderTags = [...f.tags]
  if (codes(f.skus).length) c.skuMatch = { mode: f.skuMode, skus: codes(f.skus) }
  if (f.carrier) a.preferCarrierCode = f.carrier
  if (f.service.trim()) a.preferServiceCode = f.service.trim()
  if (f.hold) a.holdForReview = true
  if (f.sig) a.requireSignature = true
  if (f.ins) a.requireInsurance = true
  const insAmt = centsOf(f.insAmt); if (insAmt !== undefined) a.insuranceCents = insAmt
  if (f.pack.trim()) a.packagingId = f.pack.trim()
  if (f.label.trim()) a.addLabel = f.label.trim()
  if (f.useExtras && hasExtras(f)) a.useExtras = true
  return { conditions: c, actions: a }
}

/** Which stored keys each field writes. A field the person did not change keeps these keys as Nexus has them. */
const FIELD_KEYS: readonly { fields: readonly (keyof RuleForm)[]; part: 'conditions' | 'actions'; keys: readonly string[] }[] = [
  { fields: ['ch'], part: 'conditions', keys: ['channel'] },
  { fields: ['mk'], part: 'conditions', keys: ['marketplace'] },
  { fields: ['dest'], part: 'conditions', keys: ['destinationCountry'] },
  { fields: ['totMin'], part: 'conditions', keys: ['orderTotalCentsMin'] },
  { fields: ['totMax'], part: 'conditions', keys: ['orderTotalCentsMax'] },
  { fields: ['itMin'], part: 'conditions', keys: ['itemCountMin'] },
  { fields: ['itMax'], part: 'conditions', keys: ['itemCountMax'] },
  { fields: ['wMin'], part: 'conditions', keys: ['weightGramsMin'] },
  { fields: ['wMax'], part: 'conditions', keys: ['weightGramsMax'] },
  { fields: ['prime'], part: 'conditions', keys: ['isPrime'] },
  { fields: ['hazmat'], part: 'conditions', keys: ['hasHazmat'] },
  { fields: ['tags'], part: 'conditions', keys: ['orderTags'] },
  { fields: ['skuMode', 'skus'], part: 'conditions', keys: ['skuMatch'] },
  { fields: ['carrier'], part: 'actions', keys: ['preferCarrierCode'] },
  { fields: ['service'], part: 'actions', keys: ['preferServiceCode'] },
  { fields: ['hold'], part: 'actions', keys: ['holdForReview'] },
  { fields: ['sig'], part: 'actions', keys: ['requireSignature'] },
  { fields: ['ins'], part: 'actions', keys: ['requireInsurance'] },
  { fields: ['insAmt'], part: 'actions', keys: ['insuranceCents'] },
  { fields: ['pack'], part: 'actions', keys: ['packagingId'] },
  { fields: ['label'], part: 'actions', keys: ['addLabel'] },
  { fields: ['useExtras', 'sig', 'ins', 'pack', 'label'], part: 'actions', keys: ['useExtras'] },
]

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)

/** Has the person changed anything since the editor opened? */
export const isDirty = (form: RuleForm, start: RuleForm) => !same(form, start)

export interface SaveBody {
  name?: string
  description?: string | null
  conditions: Json
  actions: Json
}

/**
 * The PATCH (or POST) body: changed fields from the form; every other key — an untouched field, a key the editor has no
 * field for — as `stored` has it (the rule read again just before the save; null for a new rule).
 */
export function saveBody(form: RuleForm, start: RuleForm, stored: Pick<ShippingRule, 'conditions' | 'actions'> | null): SaveBody {
  const own = fromForm(form) as { conditions: Json; actions: Json }
  const conditions: Json = { ...((stored?.conditions ?? {}) as Json) }
  const actions: Json = { ...((stored?.actions ?? {}) as Json) }
  const out = { conditions, actions }
  for (const group of FIELD_KEYS) {
    if (group.fields.every((k) => same(form[k], start[k]))) continue
    for (const key of group.keys) {
      if (key in own[group.part]) out[group.part][key] = own[group.part][key]
      else delete out[group.part][key]
    }
  }
  const body: SaveBody = { conditions, actions }
  if (!stored || form.name.trim() !== start.name.trim()) body.name = form.name.trim()
  if (!stored || form.description !== start.description) body.description = form.description.trim() || null
  return body
}

// ── Checks before a save (nothing is sent while one fails) ──────────────────────────────────────────────────────────

export type FormErrors = Partial<Record<keyof RuleForm, string>>

export const NAME_MISSING = 'Give the rule a name'
export const AMOUNT_WRONG = 'Enter an amount of 0 or more'
export const COUNT_WRONG = 'Enter a whole number of 0 or more'
export const GRAMS_WRONG = 'Enter grams, 0 or more'
export const INSURED_MISSING = 'Write up to how much the parcel is insured'
export const RANGE_WRONG = 'Must not be less than the “from” value'

/** Each number field's label and an example, for "<label>: write a number, for example <example>". */
export const NUMBER_FIELDS: Readonly<Partial<Record<keyof RuleForm, { label: string; example: string }>>> = {
  totMin: { label: 'Order total from', example: '12.50' },
  totMax: { label: 'Order total up to', example: '12.50' },
  itMin: { label: 'Order lines from', example: '3' },
  itMax: { label: 'Order lines up to', example: '3' },
  wMin: { label: 'Weight from', example: '500' },
  wMax: { label: 'Weight up to', example: '500' },
  insAmt: { label: 'Insured up to', example: '450' },
}
export const notANumber = (k: keyof RuleForm) => {
  const f = NUMBER_FIELDS[k]!
  return `${f.label}: write a number, for example ${f.example}`
}

/** What is wrong with the form, by field (empty when it may be saved). */
export function formErrors(f: RuleForm): FormErrors {
  const e: FormErrors = {}
  if (!f.name.trim()) e.name = NAME_MISSING
  const check = (k: keyof RuleForm, whole: boolean, words: string) => {
    const n = numOf(f[k] as string)
    if (n === undefined) return
    if (!Number.isFinite(n)) e[k] = amountError(f[k] as string, notANumber(k)) ?? notANumber(k)
    else if (n < 0 || (whole && !Number.isInteger(n))) e[k] = words
  }
  check('totMin', false, AMOUNT_WRONG); check('totMax', false, AMOUNT_WRONG); check('insAmt', false, AMOUNT_WRONG)
  check('itMin', true, COUNT_WRONG); check('itMax', true, COUNT_WRONG)
  check('wMin', false, GRAMS_WRONG); check('wMax', false, GRAMS_WRONG)
  if (f.ins && f.useExtras && !e.insAmt && !((numOf(f.insAmt) ?? 0) > 0)) e.insAmt = INSURED_MISSING
  const range = (lo: keyof RuleForm, hi: keyof RuleForm) => {
    const a = numOf(f[lo] as string), b = numOf(f[hi] as string)
    if (!e[lo] && !e[hi] && a !== undefined && b !== undefined && b < a) e[hi] = RANGE_WRONG
  }
  range('totMin', 'totMax'); range('itMin', 'itMax'); range('wMin', 'wMax')
  return e
}

/** The fields in the order they are drawn: the first one with a problem takes the focus. */
export const FIELD_ORDER: readonly (keyof RuleForm)[] = ['name', 'totMin', 'totMax', 'itMin', 'itMax', 'wMin', 'wMax', 'insAmt']

// ── The editor's options and words (board O30bRuleEditor) ───────────────────────────────────────────────────────────

export interface Option { v: string; l: string }

export const PRIME_OPTIONS: readonly Option[] = [{ v: 'any', l: 'Any order' }, { v: 'yes', l: 'Prime only' }, { v: 'no', l: 'Not Prime' }]
export const HAZMAT_OPTIONS: readonly Option[] = [{ v: 'any', l: 'Any order' }, { v: 'yes', l: 'Has hazmat' }, { v: 'no', l: 'No hazmat' }]
export const SKU_MODE_OPTIONS: readonly Option[] = [{ v: 'any', l: 'Any of these SKUs' }, { v: 'all', l: 'All of these SKUs' }]

/** "Keep the default", the board's carriers, and a carrier the rule already names that is not one of them. */
export function carrierOptions(current: string): Option[] {
  const out: Option[] = [{ v: '', l: 'Keep the default' }, ...Object.entries(CARRIER_WORD).map(([v, l]) => ({ v, l }))]
  if (current && !(current in CARRIER_WORD)) out.push({ v: current, l: current })
  return out
}

/**
 * The Service select (board O30bRuleEditor): "Keep the default", then the services Sendcloud offers (read live, the same
 * list Carriers › Services shows), by name as rules store them; a service the rule already names that the list does not
 * hold stays, so opening and saving never drops it. Null services = not read (yet), or the carrier is not Sendcloud: only
 * the default and the stored one.
 */
export function serviceOptions(services: readonly string[] | null, current: string): Option[] {
  const names = Array.from(new Set((services ?? []).map((n) => n.trim()).filter(Boolean)))
  const out: Option[] = [{ v: '', l: 'Keep the default' }, ...names.map((n) => ({ v: n, l: n }))]
  // The stored value exactly (a controlled select needs an option with its value), shown trimmed; once the list is read
  // and does not hold it, the option says so (audit r2: a rule that can never match must not look fine).
  if (current && !names.includes(current)) out.push({ v: current, l: serviceMissing(services, current) ? `${current.trim()} (not in Sendcloud's list)` : current.trim() })
  return out
}

/** True when Sendcloud's list was read and does not hold the rule's stored service (compared trimmed). */
export function serviceMissing(services: readonly string[] | null, current: string): boolean {
  return !!services && !!current.trim() && !services.some((n) => n.trim() === current.trim())
}

/** The ship-to country Sendcloud's services are read for: the rule's first ship-to country, else Italy. */
export function serviceCountry(dest: string): string {
  return codes(dest).find((c) => /^[A-Z]{2}$/.test(c)) ?? 'IT'
}

/** The Service field's hint: the board's, or why the list is short, or that the stored service is not in it. */
export function serviceHint(state: 'reading' | 'read' | 'other' | string, missing?: { country: string }): string {
  if (state === 'read' && missing) return `Not one of Sendcloud's services to ${missing.country} now: pick one from the list, or Keep the default`
  if (state === 'read') return 'Used only with a carrier picked'
  if (state === 'other') return 'Services are listed for Sendcloud: pick Sendcloud as the carrier to choose one'
  if (state === 'reading') return "Reading Sendcloud's services…"
  return `Sendcloud's services could not be read: ${state}`
}

/** The channel ticks: the board's six, then any other channel the rule names (its code as the word). */
export const channelChecks = (ch: Record<string, boolean>) => Object.keys(ch).map((k) => ({ k, w: CH_WORD[k] ?? k }))

export const editorTitle = (isNew: boolean) => (isNew ? 'New rule' : 'Edit rule')
export const editorSubtitle = (isNew: boolean) => (isNew ? 'Added at the bottom of the list' : 'Changes count for the next shipments created')
export const WHEN_HINT = 'Leave a field empty to match every order. All filled fields must match.'
export const TAG_HINT = 'The order has one of these tags'
export const NO_TAGS = 'No tag exists. Put a tag on an order first (Orders › Tag).'
/** The tags to pick from; one that the rule names and nobody has any more stays, so that a person can take it off. */
export const tagOptions = (tags: readonly RuleTag[], picked: readonly string[]) =>
  [...tags.map((t) => ({ value: t.id, label: t.name })), ...picked.filter((id) => !tags.some((t) => t.id === id)).map((id) => ({ value: id, label: `${TAG_GONE.charAt(0).toUpperCase()}${TAG_GONE.slice(1)}` }))]
export const tagsPicked = (tags: readonly RuleTag[], picked: readonly string[]) => picked.map((id) => tagName(tags, id)).join(', ')
export const EXTRAS_WORDS = 'Signature and insurance go to Amazon Buy Shipping. They can cost more: the price you see before you buy a label includes them. A Sendcloud label does not get them; for a signature there, choose a service with a signature above. Packaging and Extra label are words for the person at the pack station.'
export const USE_EXTRAS = 'Use these for the next shipments'
/** Under the tick of a rule that is there already: how many shipments it means, by what it matched so far. */
export const useExtrasHint = (rule: Pick<ShippingRule, 'triggerCount'> | null, on: boolean): string | null =>
  !rule ? null : on ? `This rule matched ${rule.triggerCount ?? 0} ${rule.triggerCount === 1 ? 'shipment' : 'shipments'} so far. Each new one gets what stands here.` : 'Only saved: no shipment gets them.'

export const savedNotice = (isNew: boolean): Notice => isNew
  ? { tone: 'success', title: 'Rule added at the bottom', description: 'Rules above it win first. Move it up if it should win sooner.' }
  : { tone: 'success', title: 'Rule saved', description: 'It counts for the next shipments created. Shipments already made keep what they have.' }

/** The priority that puts a new rule at the bottom: 10 more than the last one's. */
export const bottomPriority = (rules: readonly Pick<ShippingRule, 'priority'>[]) =>
  rules.reduce((m, r) => Math.max(m, r.priority), 0) + 10

export const DISCARD = {
  title: 'Discard your changes?',
  editBody: 'The rule keeps what it had when you opened it.',
  newBody: 'The new rule is not added.',
  keep: 'Keep editing',
  discard: 'Discard changes',
}

export interface SaveProblem { title: string; description: string; unsure?: boolean; gone?: boolean }

/** Why a save did not happen — or may have: no answer means the outcome is not known. */
export function saveProblem(status: number | null, body: { error?: unknown } | null, isNew: boolean): SaveProblem {
  if (status === null) {
    return {
      unsure: true,
      title: 'Nexus did not answer',
      description: isNew
        ? 'The rule may have been added. The list is read again: check it before you save again.'
        : 'The change may have been saved. The list is read again: check the rule before you save again.',
    }
  }
  if (status === 404 && !isNew) {
    return { gone: true, title: 'This rule no longer exists', description: 'Someone else deleted it, so nothing was saved. The list is read again.' }
  }
  if (status === 403) return { title: 'The rule was not saved', description: RULES_WRITE_HELD }
  return { title: 'The rule was not saved', description: `${errorWords(status, body, 'write')} Your changes are still here.` }
}

/** The rule could not be read just before the save: nothing was sent. */
export const notReadProblem = (error: string): SaveProblem => ({
  title: 'The rule was not saved', description: `Nexus could not be read before saving. ${error} Your changes are still here.`,
})
export const goneProblem: SaveProblem = {
  gone: true, title: 'This rule no longer exists', description: 'Someone else deleted it, so nothing was saved. The list is read again.',
}

/** `?rule=<id>` names a rule the list does not hold. */
export const missingRuleNotice: Notice = {
  tone: 'danger', title: 'That rule is not in the list', description: 'It may have been deleted. The list shows the rules Nexus has now.',
}

// ── The test (board O30cRuleTest): POST /api/fulfillment/shipping-rules/simulate { orderId } ──────────────────────

/** One order of `GET /api/fulfillment/outbound/pending-orders` (orders we ship ourselves). */
export interface TestOrder {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string | null
  totalPrice: number | null
  currencyCode?: string | null
}

export const TEST_ORDERS_SHOWN = 50

/**
 * An order's channel and market as Carrier Metrics writes them: "eBay IT"; a channel-wide key ("EBAY-GLOBAL", "GLOBAL":
 * eBay has no per-market split) is "eBay · any market"; no market is the channel alone.
 */
export function channelMarketWords(channel: string, marketplace: string | null | undefined): string {
  const name = CH_WORD[channel] ?? channel
  const key = (marketplace ?? '').trim()
  if (!key) return name
  return /^([A-Za-z]+-)?GLOBAL$/i.test(key) ? `${name} · any market` : `${name} ${key}`
}

/** "13-11903-10288 · eBay IT · €449" */
export function orderOptionWords(o: TestOrder): string {
  const total = typeof o.totalPrice === 'number' && Number.isFinite(o.totalPrice)
    ? moneyWords(o.totalPrice, o.currencyCode, { decimals: 'auto' })
    : null
  return [o.channelOrderId || o.id, channelMarketWords(o.channel, o.marketplace), total].filter(Boolean).join(' · ')
}

/** The order field's hint: what the list holds (the first 50 due when there are more). */
export const ordersHint = (shown: number, total: number) =>
  total > shown ? `Orders we ship ourselves · the ${shown} due first of ${total}` : 'Orders we ship ourselves'

export interface SimulateAnswer {
  context: {
    channel: string
    marketplace: string | null
    destinationCountry: string | null
    weightGrams: number | null
    orderTotalCents: number | null
    itemCount: number
    isPrime: boolean | null
    hasHazmat: boolean
    skus: string[]
    tagIds?: string[]
  }
  matchedRule: { ruleId: string; ruleName: string; priority: number; actions: RuleActions | null } | null
  trace: { ruleId: string; ruleName: string; priority: number; matched: boolean }[]
  rulesEvaluated: number
}

export interface TestResult {
  winner: { name: string; chips: Chip[]; hasLater: boolean; noNow: boolean } | null
  trace: { id: string; name: string; word: string; tone: 'success' | 'info' | 'neutral' }[]
  evaluated: string
  used: { label: string; value: string }[]
}

/** The answer in the board's words. The weight and hazmat are the order's own (#3162), not the board's "Not passed". */
export function testResult(a: SimulateAnswer, tags: readonly RuleTag[] = []): TestResult {
  const chips = a.matchedRule ? actChips(a.matchedRule.actions) : []
  const winnerId = a.matchedRule?.ruleId ?? null
  const x = a.context
  return {
    winner: a.matchedRule
      ? { name: a.matchedRule.ruleName, chips, hasLater: chips.some((c) => c.later), noNow: !chips.some((c) => !c.later) }
      : null,
    trace: a.trace.map((t) => {
      const wins = t.ruleId === winnerId
      return { id: t.ruleId, name: t.ruleName, word: wins ? 'Wins' : t.matched ? 'Would match, but a rule above won' : 'No match', tone: wins ? 'success' : t.matched ? 'info' : 'neutral' }
    }),
    evaluated: `${a.rulesEvaluated} ${a.rulesEvaluated === 1 ? 'rule' : 'rules'} checked (paused rules are skipped)`,
    used: [
      { label: 'Channel', value: CH_WORD[x.channel] ?? x.channel },
      { label: 'Market', value: !x.marketplace ? '—' : /^([A-Za-z]+-)?GLOBAL$/i.test(x.marketplace.trim()) ? 'Any market' : x.marketplace },
      { label: 'Ships to', value: x.destinationCountry || 'Not known' },
      { label: 'Order total', value: isNum(x.orderTotalCents) ? money(x.orderTotalCents) : 'Not known' },
      { label: 'Order lines', value: String(x.itemCount) },
      { label: 'Prime', value: x.isPrime == null ? (x.channel === 'AMAZON' ? 'Not known' : 'Not an Amazon order') : x.isPrime ? 'Yes' : 'No' },
      { label: 'Weight', value: isNum(x.weightGrams) ? `${Math.round(x.weightGrams)} g` : 'Not known (a product has no weight): weight rules do not match' },
      { label: 'Hazmat', value: x.hasHazmat ? 'Yes' : 'No' },
      { label: 'Tags', value: x.tagIds?.length ? tagsPicked(tags, x.tagIds) : 'None' },
      { label: 'SKUs', value: x.skus.length ? x.skus.join(', ') : '—' },
    ],
  }
}

export const NO_ROLE_TEST = needsPermission('Adjust inventory', 'test the shipping rules')
export const TEST_NOT_RAN = 'Pick an order and run the test. Nothing is saved and no shipment is made.'
export const LABEL_EXTRAS_ONLY = 'Carrier and service stay the default: this rule only has label extras, and they are not in use.'

/** A test that did not run. A test saves nothing, so running it again is always safe. */
export function testProblem(status: number | null, body: { error?: unknown } | null): string {
  if (status === null) return 'No answer from Nexus. A test saves nothing: run it again.'
  if (status === 403) return NO_ROLE_TEST
  if (status === 404) return 'This order is no longer in Nexus. Pick another one.'
  return `${errorWords(status, body, 'read')} Nothing was saved.`
}

export function ordersProblem(status: number | null, body: { error?: unknown } | null): string {
  if (status === 403) return needsPermission('View inventory', 'see the orders to test with')
  return errorWords(status, body, 'read')
}

// ── The address asks for a window that cannot open ──────────────────────────────────────────────────────────────────

export const EDIT_NO_ROLE = needsPermission('Adjust inventory', 'edit shipping rules')
export const EDITOR_NOT_LOADED = 'The rules did not load, so the editor cannot open. Try again.'

/**
 * `?rule=` or `?test=1` that cannot open for this person now — no Adjust inventory, or (the editor) the list did not
 * load: the notice to show and the params to drop. Null when nothing is in the way.
 */
export function addressRefusal(
  params: { rule: string | null; test: boolean },
  state: { writeHeld: boolean; listFailed: boolean },
): { notice: Notice; drop: { rule?: null; test?: false } } | null {
  if (params.rule && state.writeHeld) return { notice: { tone: 'danger', title: 'The editor did not open', description: EDIT_NO_ROLE }, drop: { rule: null, test: false } }
  if (params.test && state.writeHeld) return { notice: { tone: 'danger', title: 'The test did not open', description: NO_ROLE_TEST }, drop: { test: false } }
  if (params.rule && state.listFailed) return { notice: { tone: 'danger', title: 'The editor did not open', description: EDITOR_NOT_LOADED }, drop: { rule: null } }
  return null
}
