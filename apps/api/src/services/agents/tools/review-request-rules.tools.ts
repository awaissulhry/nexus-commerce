/**
 * `set-review-requests`: how Nexus asks for reviews by itself, as the pages Reviews › Requests › Rules and Timing set it, through the same
 * services (services/reviews/review-rules.service.ts, review-queue.service.ts).
 *
 *   pause                       a brake: nothing goes out until somebody goes on. It runs at once, also while Claude waits for a person.
 *   go-on                       the machine writes to buyers again: a person decides.
 *   make- change- delete-rule   which orders a rule decides, when they are asked, what it leaves out, the words of our own mail.
 *   set-days, set-hours         the days by product type, the hour of each weekday.
 *   dont-ask, later             named orders: never, or 1, 3 or 7 days later. They only ask less.
 *   put-back                    the undo of those two. The request names the change, never the orders and days (undo-record.ts): they come from
 *                               the record, so a request written by hand can bring no request forward and take no "never" away.
 *
 * What makes a machine write to buyers, or other words or days for it, waits for a person each time (person-locks.ts). A rule does NOT decide
 * whether buyers are asked: orders without a rule are asked by the days of their product type. The previews say so; only the pause stops it.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { MESSAGE_LANGUAGE_NAMES } from '@nexus/shared/message-language'
import { REQUEST_TEXT_LANGUAGES, STANDARD_REQUEST_TEXT, readRuleEmailText, type RequestTextLanguage, type RuleEmailText } from '@nexus/shared/review-request-text'
import type { ReviewRule } from '@prisma/client'
import prisma from '../../../db.js'
import { basisOf } from '../../automation/row-basis.js'
import { bulkReviewQueue, bulkReviewRules, neverAskOrders, pauseReviewQueue, planRequestsBack, planReviewQueueBulk, putRequestsBack, resumeReviewQueue, reviewSendingState, ruleStats, rulesBulkPlan } from '../../reviews/review-queue.service.js'
import { EVERY_MARKET, changeReviewRule, createReviewRule, marketKey, readSendHours, readTypeDays, ruleHeldWords, saveSendHours, saveTypeDays } from '../../reviews/review-rules.service.js'
import { planOfRule } from '../../reviews/review-scheduler.service.js'
import { DEFAULT_DELAY_DAYS } from '../../reviews/review-timing.service.js'
import { personLockOf } from '../person-locks.js'
import { leakIn } from './leak-check.js'
import { staleRefusal } from './stale-preview.js'
import { recordedUndo } from './undo-record.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult } from '../tool-types.js'

const ACTIONS = ['pause', 'go-on', 'make-rule', 'change-rule', 'delete-rule', 'set-days', 'set-hours', 'dont-ask', 'later', 'put-back'] as const
type Action = (typeof ACTIONS)[number]
const NOTHING = 'Nothing was changed.'
const RULES_ASK_ALL = 'A rule does not decide whether buyers are asked: orders that no rule covers are asked too, by the days of their product type. To stop asking, pause.'

// ── A rule in plain words, both ways ────────────────────────────────────────────────────────────────────────────

const LEAVE_OUT = { refunded: 'has_refund', 'return-open': 'has_active_return', cancelled: 'is_cancelled', 'asked-90-days': 'asked_buyer_90d' } as const
const LEAVE_OUT_WORDS: Record<string, string> = { refunded: 'refunded', 'return-open': 'an open return', cancelled: 'cancelled', 'asked-90-days': 'the buyer was asked in the last 90 days' }
const SHIPPED = { amazon: 'fba_only', us: 'fbm_only' } as const
const FROM = { delivery: 'DELIVERY', shipping: 'SHIP', purchase: 'PURCHASE' } as const
const LEAVE_OUT_KEYS = Object.keys(LEAVE_OUT) as Array<keyof typeof LEAVE_OUT>
const swap = <K extends string, V extends string>(map: Record<K, V>, value: string): K | undefined => (Object.keys(map) as K[]).find((k) => map[k] === value)

const words = (what: string) => z.object({
  subject: z.string().trim().min(1).max(150).describe('the subject'),
  body: z.string().trim().min(1).max(3000).describe('the text; it needs {review_button} and {unsubscribe_link}, and may use {first_name}, {product}, {aspects}'),
}).nullable().optional().describe(`${what}; null = the standard text again`)
const ruleInput = z.object({
  name: z.string().trim().min(1).max(120).optional().describe('the name of the rule'),
  on: z.boolean().optional().describe('on or off; a new rule is off when this is left out'),
  channel: z.enum(['AMAZON', 'SHOPIFY']).optional().describe('whose orders the rule decides (eBay asks its buyers itself)'),
  market: z.string().trim().min(2).max(5).nullable().optional().describe('Amazon: one market (IT, DE …), or null for all markets'),
  productTypes: z.array(z.string().trim().min(1).max(60)).max(20).optional().describe('only products whose type holds one of these words; an empty list = all'),
  shippedBy: z.enum(['anyone', 'amazon', 'us']).optional().describe('Amazon: orders that Amazon ships (FBA), that we ship, or both'),
  minOrderTotal: z.number().min(0).max(100_000).nullable().optional().describe('only orders of at least this total; null = any'),
  firstTryDay: z.number().int().min(1).max(60).nullable().optional().describe('the day on which the buyer is asked first; null = the days by product type'),
  countsFrom: z.enum(['delivery', 'shipping', 'purchase']).optional().describe('shop: what the days count from; Amazon always counts from the delivery'),
  windowFrom: z.number().int().min(4).max(30).optional().describe('the first day a request may go'),
  windowTo: z.number().int().min(4).max(30).optional().describe('the last day a request may go'),
  hour: z.number().int().min(0).max(23).nullable().optional().describe('a fixed hour in the time of the market; null = the hours by weekday'),
  notAtWeekend: z.boolean().optional().describe('a Saturday or Sunday moves to Monday'),
  bestDay: z.boolean().optional().describe('move to the best weekday near it'),
  leaveOut: z.array(z.enum(LEAVE_OUT_KEYS as [keyof typeof LEAVE_OUT, ...Array<keyof typeof LEAVE_OUT>])).max(4).optional().describe('orders that are not asked: refunded, return-open, cancelled, asked-90-days (the same buyer)'),
  howWasItFirst: z.boolean().optional().describe('our mail “How was it?” goes first, the request after the answer or after 5 days'),
  askWithoutAnswer: z.boolean().optional().describe('ask also when nobody answered “How was it?”'),
  note: z.string().trim().max(500).nullable().optional().describe('a note for us'),
  text: z.object({
    it: words('Italian'), de: words('German'), fr: words('French'), es: words('Spanish'), en: words('English, for all other buyers'),
  }).optional().describe('shop only: this rule’s own subject and text of our review mail; a language that is left out stays as it is. An honest review only: nothing offered for it, not only happy buyers, no "5 stars"'),
})
type RuleArgs = z.infer<typeof ruleInput>
type RuleRow = Pick<ReviewRule, 'name' | 'scope' | 'marketplace' | 'isActive' | 'minDaysSinceDelivery' | 'maxDaysSinceDelivery' | 'exclusions' | 'minOrderTotalCents' | 'notes'
  | 'useSentimentDiversion' | 'fallbackOnNoResponse' | 'productTypes' | 'sendDelayDays' | 'anchor' | 'sendHourLocal' | 'skipWeekends' | 'shiftToBestDay' | 'emailText'>

/** What the page's editor starts a new rule with. */
const NEW_RULE: RuleRow = {
  name: '', scope: 'AMAZON_GLOBAL', marketplace: null, isActive: false, minDaysSinceDelivery: 4, maxDaysSinceDelivery: 30, exclusions: ['has_refund', 'has_active_return', 'is_cancelled'],
  minOrderTotalCents: null, notes: null, useSentimentDiversion: false, fallbackOnNoResponse: true, productTypes: [], sendDelayDays: null, anchor: 'DELIVERY', sendHourLocal: null,
  skipWeekends: false, shiftToBestDay: false, emailText: null,
}

/** The rule as it will stand: the words of the request over what is there. The service saves exactly this. */
function ruleWith(base: RuleRow, a: RuleArgs): RuleRow {
  const channel = a.channel ?? (base.scope === 'SHOPIFY' ? 'SHOPIFY' : 'AMAZON')
  const place = a.market !== undefined ? a.market?.toUpperCase() ?? null : base.marketplace
  const asked = a.channel !== undefined || a.market !== undefined
  const scope = !asked ? base.scope : channel === 'SHOPIFY' ? 'SHOPIFY' : place ? 'AMAZON_PER_MARKETPLACE' : 'AMAZON_GLOBAL'
  const known: string[] = [...Object.values(LEAVE_OUT), ...Object.values(SHIPPED)]
  const skips = a.leaveOut ? LEAVE_OUT_KEYS.filter((k) => a.leaveOut!.includes(k)).map((k) => LEAVE_OUT[k]) : base.exclusions.filter((e) => (Object.values(LEAVE_OUT) as string[]).includes(e))
  const shipped = a.shippedBy !== undefined ? (a.shippedBy === 'anyone' ? [] : [SHIPPED[a.shippedBy]]) : base.exclusions.filter((e) => (Object.values(SHIPPED) as string[]).includes(e))
  const own: RuleEmailText = { ...readRuleEmailText(base.emailText) }
  for (const [lang, text] of Object.entries(a.text ?? {}) as Array<[RequestTextLanguage, { subject: string; body: string } | null | undefined]>) {
    if (text === null) delete own[lang]
    else if (text) own[lang] = text
  }
  return {
    name: a.name ?? base.name,
    scope, marketplace: scope === 'AMAZON_PER_MARKETPLACE' ? place : null,
    isActive: a.on ?? base.isActive,
    minDaysSinceDelivery: a.windowFrom ?? base.minDaysSinceDelivery,
    maxDaysSinceDelivery: a.windowTo ?? base.maxDaysSinceDelivery,
    exclusions: [...skips, ...(scope === 'SHOPIFY' ? [] : shipped), ...base.exclusions.filter((e) => !known.includes(e))],
    minOrderTotalCents: a.minOrderTotal === undefined ? base.minOrderTotalCents : a.minOrderTotal === null ? null : Math.round(a.minOrderTotal * 100),
    notes: a.note === undefined ? base.notes : a.note || null,
    useSentimentDiversion: a.howWasItFirst ?? base.useSentimentDiversion,
    fallbackOnNoResponse: a.askWithoutAnswer ?? base.fallbackOnNoResponse,
    productTypes: a.productTypes ?? base.productTypes,
    sendDelayDays: a.firstTryDay === undefined ? base.sendDelayDays : a.firstTryDay,
    anchor: scope !== 'SHOPIFY' ? 'DELIVERY' : a.countsFrom ? FROM[a.countsFrom] : base.anchor,
    sendHourLocal: a.hour === undefined ? base.sendHourLocal : a.hour,
    skipWeekends: a.notAtWeekend ?? base.skipWeekends,
    shiftToBestDay: a.bestDay ?? base.shiftToBestDay,
    emailText: readRuleEmailText(own) as RuleRow['emailText'],
  }
}

/** The rule as a request would name it, whole: what an undo asks for, and what `review-requests` shows. */
function ruleArgs(rule: RuleRow): RuleArgs {
  const own = readRuleEmailText(rule.emailText)
  return {
    name: rule.name, on: rule.isActive,
    ...(rule.scope === 'SHOPIFY' ? { channel: 'SHOPIFY' as const } : rule.scope.startsWith('AMAZON') ? { channel: 'AMAZON' as const, market: rule.marketplace } : {}),
    productTypes: rule.productTypes,
    shippedBy: rule.exclusions.map((e) => swap(SHIPPED, e)).find(Boolean) ?? 'anyone',
    minOrderTotal: rule.minOrderTotalCents == null ? null : rule.minOrderTotalCents / 100,
    firstTryDay: rule.sendDelayDays, countsFrom: swap(FROM, rule.anchor) ?? 'delivery',
    windowFrom: Math.max(4, rule.minDaysSinceDelivery), windowTo: Math.min(30, rule.maxDaysSinceDelivery),
    hour: rule.sendHourLocal, notAtWeekend: rule.skipWeekends, bestDay: rule.shiftToBestDay,
    leaveOut: LEAVE_OUT_KEYS.filter((k) => rule.exclusions.includes(LEAVE_OUT[k])),
    howWasItFirst: rule.useSentimentDiversion, askWithoutAnswer: rule.fallbackOnNoResponse, note: rule.notes,
    text: Object.fromEntries(REQUEST_TEXT_LANGUAGES.map((lang) => [lang, own?.[lang] ?? null])) as RuleArgs['text'],
  }
}

const NUMBERS = new Intl.NumberFormat('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** The settings of a rule as a person reads them, one line each. */
function ruleWords(rule: RuleRow): Record<string, string> {
  const a = ruleArgs(rule)
  const own = readRuleEmailText(rule.emailText)
  return {
    Name: rule.name,
    State: rule.isActive ? 'on' : 'off',
    'Decides the orders of': rule.scope === 'SHOPIFY' ? 'the shop' : rule.scope.startsWith('AMAZON') ? `Amazon ${rule.scope === 'AMAZON_GLOBAL' ? '(all markets)' : rule.marketplace ?? '(no market set)'}` : rule.scope,
    'Product types': rule.productTypes.length ? rule.productTypes.join(', ') : 'all',
    ...(rule.scope === 'SHOPIFY' ? {} : { 'Shipped by': { anyone: 'anyone', amazon: 'Amazon (FBA)', us: 'us' }[a.shippedBy!] }),
    'Orders from': rule.minOrderTotalCents == null ? 'any total' : NUMBERS.format(rule.minOrderTotalCents / 100),
    'First asked': rule.sendDelayDays == null ? `on the day of the product type, after the ${a.countsFrom}` : `on day ${rule.sendDelayDays} after the ${a.countsFrom}`,
    'Between the days': `${rule.minDaysSinceDelivery} and ${rule.maxDaysSinceDelivery} after the delivery`,
    Hour: rule.sendHourLocal == null ? 'by weekday' : `${String(rule.sendHourLocal).padStart(2, '0')}:00`,
    'At the weekend': rule.skipWeekends ? 'moves to Monday' : 'as on other days',
    'Best weekday': rule.shiftToBestDay ? 'moves to it' : 'does not move',
    'Leaves out': a.leaveOut!.length ? a.leaveOut!.map((k) => LEAVE_OUT_WORDS[k]).join(', ') : 'nobody',
    '“How was it?” first': rule.useSentimentDiversion ? 'yes' : 'no',
    'Nobody answered “How was it?”': rule.fallbackOnNoResponse ? 'asked after 5 days' : 'not asked',
    ...(rule.scope === 'SHOPIFY' ? Object.fromEntries(REQUEST_TEXT_LANGUAGES.map((lang) => [`Our mail in ${MESSAGE_LANGUAGE_NAMES[lang]}`, own?.[lang] ? `its own words (“${own[lang]!.subject}”)` : 'the standard text'])) : {}),
    Note: rule.notes ?? 'none',
  }
}
type Changes = Record<string, { from: string; to: string }>
function changesOf(before: RuleRow | null, after: RuleRow | null): Changes {
  const from = before ? ruleWords(before) : {}
  const to = after ? ruleWords(after) : {}
  // The same subject and another text under it: the line would look the same.
  for (const lang of before && after ? REQUEST_TEXT_LANGUAGES : []) {
    const [was, is] = [readRuleEmailText(before!.emailText)?.[lang], readRuleEmailText(after!.emailText)?.[lang]]
    if (was && is && was.subject === is.subject && was.body !== is.body) to[`Our mail in ${MESSAGE_LANGUAGE_NAMES[lang]}`] += ', another text'
  }
  return Object.fromEntries([...new Set([...Object.keys(to), ...Object.keys(from)])].filter((k) => from[k] !== to[k]).map((k) => [k, { from: from[k] ?? 'nothing', to: to[k] ?? 'nothing' }]))
}

// ── Days and hours ──────────────────────────────────────────────────────────────────────────────────────────────

const WEEK = [['mon', 1, 'Monday'], ['tue', 2, 'Tuesday'], ['wed', 3, 'Wednesday'], ['thu', 4, 'Thursday'], ['fri', 5, 'Friday'], ['sat', 6, 'Saturday'], ['sun', 0, 'Sunday']] as const
type DayName = (typeof WEEK)[number][0]
const hourWords = (hour: number | null | undefined) => (hour == null ? 'none set' : `${String(hour).padStart(2, '0')}:00`)
const marketWords = (m: string) => (m === EVERY_MARKET ? 'every market without hours of its own' : m)

/** The rules, days and hours for `review-requests`; `short` = one line for each rule. */
export async function rulesForReading(short = false) {
  const [rules, stats] = await Promise.all([
    prisma.reviewRule.findMany({ orderBy: [{ isActive: 'desc' }, { scope: 'asc' }, { name: 'asc' }], take: 50 }),
    short ? null : ruleStats().catch(() => null),
  ])
  const first = (r: RuleRow) => ruleWords(r)['First asked']
  if (short) return { rules: rules.map((r) => ({ ruleId: r.id, name: r.name, on: r.isActive, of: ruleWords(r)['Decides the orders of'], asks: first(r) })), aboutRules: RULES_ASK_ALL }
  const [days, hours, tests] = await Promise.all([
    readTypeDays(), readSendHours(), prisma.reviewTimingTest.findMany({ where: { status: 'RUNNING' }, select: { id: true, kind: true, channel: true, market: true, productType: true } }),
  ])
  const markets = [...new Set(hours.map((h) => h.marketplace))]
  return {
    aboutRules: `The most exact rule that is on decides an order (one market before all markets). ${RULES_ASK_ALL}`,
    rules: rules.map((r) => {
      const s = stats?.byRule.get(r.id)
      const { text, ...set } = ruleArgs(r)
      return {
        ruleId: r.id, ...set, ...(r.scope === 'SHOPIFY' ? { text: Object.fromEntries(Object.entries(text ?? {}).filter(([, t]) => t)) } : {}),
        ...(ruleHeldWords(r) ? { asksNobody: ruleHeldWords(r) } : {}),
        in30Days: { ordersDecided: s?.matched30 ?? 0, asked: s?.sent30 ?? 0, reviewPercent: s?.rate30 == null ? null : Math.round(s.rate30 * 1000) / 10, ...(s?.rateWords ? { note: s.rateWords } : {}) },
      }
    }),
    daysByProductType: { about: `For orders and rules without a day of their own; the first line whose word is in the type of the product counts, none = ${DEFAULT_DELAY_DAYS} days.`, list: days.map((d) => ({ productType: d.pattern, label: d.label, day: d.delayDays, place: d.sortOrder, ...(d.isActive ? {} : { off: true }) })) },
    hoursByWeekday: markets.map((m) => ({ market: m === EVERY_MARKET ? '*' : m, for: marketWords(m), hours: Object.fromEntries(WEEK.map(([name, dow]) => [name, hours.find((h) => h.marketplace === m && h.dayOfWeek === dow && h.isActive)?.hourLocal ?? null])) })),
    standardTextOfOurMail: STANDARD_REQUEST_TEXT.en,
    runningTests: tests.map((t) => ({ testId: t.id, kind: t.kind === 'AB' ? 'two rules against each other' : 'days against each other', channel: t.channel, market: t.market, productType: t.productType })),
  }
}

// ── The request ─────────────────────────────────────────────────────────────────────────────────────────────────

const orderRef = z.string().trim().min(1).max(64)
const hourOf = z.number().int().min(0).max(23).optional()
const input = z.object({
  action: z.enum(ACTIONS).describe('pause (stops at once) · go-on · make-rule · change-rule · delete-rule · set-days (days by product type) · set-hours (hours by weekday) · dont-ask (these orders are never asked) · later (these orders wait 1, 3 or 7 days more) · put-back (undo of dont-ask and later)'),
  reason: z.string().trim().min(3).max(300).optional().describe('pause: why; it stands on Reviews › Requests (no name or word of a buyer)'),
  ruleId: orderRef.optional().describe('change-rule, delete-rule: the rule, from review-requests with show rules'),
  rule: ruleInput.optional().describe('make-rule: the new rule; change-rule: only what changes'),
  textInEnglish: z.string().trim().min(3).max(6000).optional().describe('needed with a text that is not English: what it says in English, for the person who decides'),
  days: z.array(z.object({
    productType: z.string().trim().min(1).max(60).describe('the word in the type of the product: casco, giacca'),
    day: z.number().int().min(1).max(60).nullable().describe('the day after the delivery; null takes the line away'),
    label: z.string().trim().min(1).max(80).optional().describe('its name on the page'),
    place: z.number().int().min(0).max(100_000).optional().describe('its place in the list: a smaller number is looked at first'),
  })).min(1).max(50).optional().describe('set-days: the lines that change; the others stay'),
  market: z.string().trim().min(1).max(5).optional().describe('set-hours: the market (IT, DE …), or * for every market without hours of its own'),
  hours: z.object({ mon: hourOf, tue: hourOf, wed: hourOf, thu: hourOf, fri: hourOf, sat: hourOf, sun: hourOf }).nullable().optional()
    .describe('set-hours: the hour (0–23, time of the market) for each day that changes; null = the market has no hours of its own any more'),
  orderIds: z.array(orderRef).min(1).max(100).optional().describe('dont-ask, later: order ids of Nexus or order numbers of the channel'),
  waitDays: z.union([z.literal(1), z.literal(3), z.literal(7)]).optional().describe('later: 1, 3 or 7 days'),
  changeId: orderRef.optional().describe('put-back only: the change that undo-change puts back; a call by hand does not run'),
})
type Args = z.infer<typeof input>

/** The one thing a run does, worked out by the dry run: the same for the preview and for the run. */
interface Work { preview: Record<string, unknown>; run: (ctx: ToolContext) => Promise<{ data: unknown; change: ToolChange }> }
const no = (why: string) => ({ no: `${why} ${NOTHING}` })
type Planned = Work | { no: string }

const ruleState = async (ruleId: string) => {
  const rule = await prisma.reviewRule.findUnique({ where: { id: ruleId } })
  return { what: 'rule', ruleId, rule: rule ? ruleArgs(rule) : null }
}
const daysState = async (types: string[]) => {
  const rows = await readTypeDays()
  return { what: 'days', days: types.map((productType) => { const d = rows.find((r) => r.pattern === productType); return { productType, day: d?.delayDays ?? null, ...(d ? { label: d.label, place: d.sortOrder } : {}) } }) }
}
const hoursState = async (market: string) => {
  const own = (await readSendHours(market)).filter((h) => h.isActive)
  return { what: 'hours', market, hours: own.length ? Object.fromEntries(own.map((h) => [WEEK.find(([, dow]) => dow === h.dayOfWeek)![0], h.hourLocal])) : null }
}
const WAITS = ['SCHEDULED', 'ELIGIBLE', 'FAILED']
/** Each request and the day it waits for. `on` is null only where nothing waits: an undo reads it as "there was no request". */
const requestsState = async (ids: string[]) => {
  const rows = await prisma.reviewRequest.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, scheduledFor: true, nextRetryAt: true, updatedAt: true } })
  return {
    what: 'requests',
    requests: ids.map((requestId) => {
      const r = rows.find((x) => x.id === requestId)
      const on = r && WAITS.includes(r.status) ? (r.status === 'FAILED' ? r.nextRetryAt : null) ?? r.scheduledFor ?? r.updatedAt : null
      return { requestId, state: r?.status ?? null, on: on?.toISOString() ?? null }
    }),
  }
}
const pausedState = async () => ({ what: 'sending', paused: (await reviewSendingState()).paused !== null })

async function planRule(a: Args): Promise<Planned> {
  const base = a.action === 'make-rule' ? null : a.ruleId ? await prisma.reviewRule.findUnique({ where: { id: a.ruleId } }) : null
  if (a.action !== 'make-rule' && !a.ruleId) return no('Name the rule (ruleId, from review-requests with show rules).')
  if (a.action !== 'make-rule' && !base) return no('This business has no such rule.')
  if (a.action !== 'delete-rule' && !a.rule) return no('Give the settings of the rule (rule).')
  const next = a.action === 'delete-rule' ? null : ruleWith(base ?? NEW_RULE, a.rule!)
  if (next) {
    if (!next.name) return no('Give the rule a name.')
    if (!base && !a.rule!.channel) return no('Say whose orders the rule decides (channel: AMAZON or SHOPIFY).')
    if (a.rule!.text && next.scope !== 'SHOPIFY') return no('Only the shop gets our own mail: Amazon writes its own request, so a rule for Amazon has no text.')
    const held = ruleHeldWords(next) ?? (next.isActive && base && !base.isActive ? rulesBulkPlan([base.id], [{ id: base.id, name: next.name, scope: next.scope, marketplace: next.marketplace, isActive: false }], 'on').held[0]?.words : null)
    if (held) return no(held)
    const own = readRuleEmailText(next.emailText)
    const before = readRuleEmailText(base?.emailText)
    const newTexts = REQUEST_TEXT_LANGUAGES.filter((lang) => own?.[lang] && basisOf(own[lang]) !== basisOf(before?.[lang]))
    const leak = await leakIn(newTexts.flatMap((lang) => [own![lang]!.subject, own![lang]!.body]))
    if (leak) return { no: leak }
    if (newTexts.some((lang) => lang !== 'en') && !a.textInEnglish) return no('Give the text in English too (textInEnglish), so that the person who decides can read it.')
  }
  const changes = changesOf(base, next)
  if (!Object.keys(changes).length) return no(`“${base!.name}” is like this already.`)
  const newTexts = next ? REQUEST_TEXT_LANGUAGES.filter((lang) => basisOf(readRuleEmailText(next.emailText)?.[lang]) !== basisOf(readRuleEmailText(base?.emailText)?.[lang])) : []
  // The Test run of the page: the delivered orders without a request that the rule, when it is on, would ask.
  const now = next && next.isActive ? await planOfRule({ ...next, id: base?.id ?? 'new-rule', updatedAt: new Date() }) : []
  const asks = now.filter((s) => s.step === 'ask').length
  const what = !base ? `Make the rule “${next!.name}” (${next!.isActive ? 'on' : 'off'})` : !next ? `Delete the rule “${base.name}”` : `Change the rule “${base.name}”`
  const from = base ? { what: 'rule', ruleId: base.id, rule: ruleArgs(base) } : null
  return {
    preview: {
      summary: `${what}: ${next && base ? Object.entries(changes).slice(0, 4).map(([k, v]) => `${k.toLowerCase()} ${v.from} → ${v.to}`).join('; ') : ruleWords((next ?? base)!)['First asked']}.`,
      rule: { id: base?.id ?? null, name: next?.name ?? base!.name },
      changes,
      ...(newTexts.length ? { texts: newTexts.map((lang) => ({ language: MESSAGE_LANGUAGE_NAMES[lang], ...(readRuleEmailText(next!.emailText)?.[lang] ?? STANDARD_REQUEST_TEXT[lang]) })), ...(a.textInEnglish ? { textInEnglish: a.textInEnglish } : {}) } : {}),
      ...(next?.isActive ? { ordersItWouldAskNow: asks } : {}),
      warnings: [
        ...(next?.isActive ? ['With this rule on, Nexus writes to these buyers by itself, from the next hourly run.'] : []),
        ...(!next || (base?.isActive && !next.isActive) ? [RULES_ASK_ALL] : []),
        ...(newTexts.length ? ['Requests that wait already go out with the text that stands there on their day.'] : []),
      ],
      basis: basisOf(from),
    },
    async run(ctx) {
      const by = ctx.userId ?? 'claude'
      let ruleId = base?.id ?? ''
      if (!next) await bulkReviewRules({ ids: [ruleId], action: 'delete' })
      else if (base) await changeReviewRule(ruleId, { ...next })
      else ruleId = (await createReviewRule({ ...next }, by)).id
      const after = await ruleState(ruleId)
      return { data: { rule: { id: ruleId, name: next?.name ?? base!.name }, changed: Object.keys(changes) }, change: { before: from ?? { what: 'rule', ruleId, rule: null }, after } }
    },
  }
}

async function planDays(a: Args): Promise<Planned> {
  if (!a.days) return no('Give the days (days).')
  const rows = await readTypeDays()
  const list = rows.map((r) => ({ pattern: r.pattern, label: r.label, delayDays: r.delayDays, sortOrder: r.sortOrder, isActive: r.isActive }))
  const types = [...new Set(a.days.map((d) => d.productType.toLowerCase()))]
  if (types.length !== a.days.length) return no('One product type stands in the list twice.')
  const changes: Changes = {}
  for (const d of a.days) {
    const pattern = d.productType.toLowerCase()
    const at = list.findIndex((r) => r.pattern === pattern)
    const from = at < 0 ? 'no line' : `day ${list[at].delayDays}`
    if (d.day === null) {
      if (at < 0) return no(`There is no line for “${pattern}”.`)
      list.splice(at, 1)
    } else if (at < 0) list.push({ pattern, label: d.label ?? d.productType, delayDays: d.day, sortOrder: d.place ?? Math.max(0, ...list.map((r) => r.sortOrder)) + 10, isActive: true })
    else list[at] = { ...list[at], delayDays: d.day, label: d.label ?? list[at].label, sortOrder: d.place ?? list[at].sortOrder }
    const to = d.day === null ? 'no line' : `day ${d.day}`
    if (from !== to || d.label || d.place !== undefined) changes[`First asked, ${pattern}`] = { from, to }
  }
  if (!Object.keys(changes).length) return no('These days stand there already.')
  const before = await daysState(types)
  return {
    preview: {
      summary: `Change when buyers are first asked: ${Object.entries(changes).slice(0, 5).map(([k, v]) => `${k.replace('First asked, ', '')} ${v.from} → ${v.to}`).join('; ')}.`,
      changes, basis: basisOf(before),
      warnings: ['It counts for orders and rules without a day of their own, from the next hourly run. Requests that are planned already keep their day.'],
    },
    async run() {
      await saveTypeDays(list)
      return { data: { changed: Object.keys(changes).length }, change: { before, after: await daysState(types) } }
    },
  }
}

async function planHours(a: Args): Promise<Planned> {
  if (!a.market || a.hours === undefined) return no('Give the market and the hours (hours null takes the market’s own hours away).')
  const market = marketKey(a.market)
  const [own, every] = await Promise.all([readSendHours(market), readSendHours(EVERY_MARKET)])
  if (a.hours === null && market === EVERY_MARKET) return no('The hours for every market cannot be taken away, only changed.')
  if (a.hours === null && !own.length) return no(`${market} has no hours of its own.`)
  const start = own.length ? own : every
  const now = (rows: typeof start, dow: number) => rows.find((r) => r.dayOfWeek === dow && r.isActive)?.hourLocal ?? null
  const week = WEEK.map(([name, dow, long]) => ({ dow, long, from: now(start, dow), to: a.hours === null ? now(every, dow) : a.hours![name as DayName] ?? now(start, dow), rank: start.find((r) => r.dayOfWeek === dow)?.dayRank ?? 4 }))
  const changes: Changes = Object.fromEntries(week.filter((d) => d.from !== d.to).map((d) => [d.long, { from: hourWords(d.from), to: hourWords(d.to) }]))
  if (!Object.keys(changes).length && a.hours !== null) return no('These hours stand there already.')
  const before = await hoursState(market)
  return {
    preview: {
      summary: a.hours === null ? `${market} follows the hours for every market again.` : `Change the hour of the requests for ${marketWords(market)}: ${Object.entries(changes).map(([k, v]) => `${k} ${v.from} → ${v.to}`).join('; ')}.`,
      market, changes, basis: basisOf({ before, every }),
      warnings: ['Nexus sends in the 3 hours after it, in the time of the market. A rule with an hour of its own keeps it.'],
    },
    async run() {
      await saveSendHours(market, a.hours === null ? [] : week.filter((d) => d.to !== null).map((d) => ({ dayOfWeek: d.dow, hourLocal: d.to!, dayRank: d.rank })))
      return { data: { market, changed: Object.keys(changes) }, change: { before, after: await hoursState(market) } }
    },
  }
}

async function planOrders(a: Args): Promise<Planned> {
  const never = a.action === 'dont-ask'
  if (!a.orderIds) return no('Name the orders (orderIds).')
  if (!never && !a.waitDays) return no('Say how many days they wait (waitDays: 1, 3 or 7).')
  const orders = await prisma.order.findMany({
    where: { deletedAt: null, OR: [{ id: { in: a.orderIds } }, { channelOrderId: { in: a.orderIds } }] },
    select: { id: true, channelOrderId: true, channel: true, marketplace: true, reviewRequests: { select: { id: true, channel: true, status: true } } },
  })
  const rowOf = (o: (typeof orders)[number]) => o.reviewRequests.find((r) => r.channel === o.channel) ?? null
  const requestOf = (o: (typeof orders)[number]) => rowOf(o)?.id ?? null
  const ids = orders.map(requestOf).filter((v): v is string => !!v)
  const body = { ids, action: never ? 'skip' : 'snooze', ...(never ? {} : { days: a.waitDays }) }
  const held = new Map((ids.length ? (await planReviewQueueBulk(body)).plan.held : []).map((h) => [h.id, h.words]))
  const lines = orders.map((o) => {
    const requestId = requestOf(o)
    const out = ['SKIPPED', 'SUPPRESSED'].includes(rowOf(o)?.status ?? '')
    return { o, requestId, why: out ? 'It is left out already' : requestId ? held.get(requestId) ?? null : never ? null : 'Nexus planned no request for it yet' }
  })
  const go = lines.filter((l) => !l.why)
  const out = lines.filter((l) => l.why)
  const missed = a.orderIds.length - new Set(a.orderIds.filter((ref) => orders.some((o) => o.id === ref || o.channelOrderId === ref))).size
  if (!go.length) return no(out.length ? `None of these orders: ${[...new Set(out.map((l) => l.why))].join('. ')}.` : 'This business has no such order.')
  const before = await requestsState(go.map((l) => l.requestId).filter((v): v is string => !!v))
  return {
    preview: {
      summary: never ? `Never ask the buyers of ${go.length === 1 ? '1 order' : `${go.length} orders`} for a review.` : `Ask the buyers of ${go.length === 1 ? '1 order' : `${go.length} orders`} ${a.waitDays === 1 ? '1 day' : `${a.waitDays} days`} later.`,
      totals: { orders: go.length, ordersThatStayAsTheyAre: out.length + missed },
      orders: go.map((l) => ({ orderId: l.o.id, order: l.o.channelOrderId })),
      ...(out.length ? { leftOut: out.map((l) => ({ orderId: l.o.id, order: l.o.channelOrderId, why: l.why })) } : {}),
      basis: basisOf(before),
      warnings: ['A buyer who was asked already is not touched: a sent request cannot be taken back.'],
    },
    async run() {
      const mine = go.map((l) => l.requestId).filter((v): v is string => !!v)
      if (mine.length) await bulkReviewQueue({ ...body, ids: mine })
      const made = never ? await neverAskOrders(go.filter((l) => !l.requestId).map((l) => l.o)) : []
      const after = await requestsState([...before.requests.map((r) => r.requestId), ...made])
      return { data: { orders: go.length }, change: { before: { ...before, requests: [...before.requests, ...made.map((requestId) => ({ requestId, state: null, on: null }))] }, after } }
    },
  }
}

const dayWords = (at: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(at)
/** The undo of dont-ask and later: which orders, and their days, from the recorded change. `approvalId`: the request exists already. */
async function planBack(a: Args, approvalId: string | undefined): Promise<Planned> {
  const recorded = await recordedUndo('set-review-requests', a.changeId, approvalId)
  if ('error' in recorded) return no(`${recorded.error}.`)
  const { what, requests } = recorded.change.before as Stored
  if (what !== 'requests' || !requests?.length) return no('This change is not about single orders: undo-change puts it back with another request.')
  const items = requests.map((r) => ({ requestId: r.requestId, on: r.on ? new Date(r.on) : null }))
  const [before, lines] = await Promise.all([requestsState(items.map((i) => i.requestId)), planRequestsBack(items)])
  const go = lines.flatMap((l) => (l.order && !l.held ? [{ ...l, order: l.order, becomes: !l.at ? 'may be asked again, on the day Nexus plans for it' : l.dayIsOver ? 'asked at the next hourly run (its day is over)' : `asked on ${dayWords(l.at)}` }] : []))
  const stays = lines.filter((l) => l.held)
  if (!go.length) return no(`Nothing can be put back: ${[...new Set(stays.map((l) => l.held))].join('. ')}.`)
  const nowOf = (l: (typeof go)[number]) => { const on = before.requests.find((r) => r.requestId === l.requestId)?.on; return l.wasNever ? 'never asked' : on ? `asked on ${dayWords(new Date(on))}` : 'waits' }
  return {
    preview: {
      summary: go.length === 1 ? `Order ${go[0].order.number}: ${go[0].at ? `${go[0].becomes} again` : go[0].becomes}.` : `${go.length} orders may be asked for a review again, each on the day that stands beside it.`,
      totals: { orders: go.length, ordersThatStayAsTheyAre: stays.length },
      orders: go.map((l) => ({ orderId: l.order.id, order: l.order.number, becomes: l.becomes })),
      ...(stays.length ? { leftOut: stays.map((l) => ({ orderId: l.order?.id ?? l.requestId, order: l.order?.number ?? 'an order that is gone', why: l.held })) } : {}),
      changes: Object.fromEntries(go.map((l) => [`order ${l.order.number}`, { from: nowOf(l), to: l.becomes }])), basis: basisOf(before),
      warnings: ['Nexus writes to these buyers by itself on their day.'],
    },
    async run() {
      const done = await putRequestsBack(items)
      return { data: { changed: done.changed, ...(done.held.length ? { stayed: done.held.map((h) => h.words) } : {}) }, change: { before, after: await requestsState(items.map((i) => i.requestId)) } }
    },
  }
}

async function plan(a: Args, approvalId?: string): Promise<Planned> {
  if (a.action === 'make-rule' || a.action === 'change-rule' || a.action === 'delete-rule') return planRule(a)
  if (a.action === 'set-days') return planDays(a)
  if (a.action === 'set-hours') return planHours(a)
  if (a.action === 'dont-ask' || a.action === 'later') return planOrders(a)
  if (a.changeId && a.action !== 'put-back') return no('changeId belongs to put-back, and undo-change writes it.')
  if (a.action === 'put-back') return planBack(a, approvalId)
  const state = await reviewSendingState()
  const pause = a.action === 'pause'
  if (pause && !a.reason) return no('Say why (reason): it stands on Reviews › Requests.')
  if (pause && state.paused) return no(`Asking for reviews is paused already${state.paused.reason ? ` (${state.paused.reason})` : ''}.`)
  if (!pause && !state.paused) return no('Asking for reviews is not paused.')
  const due = state.due.amazon.total + state.due.email.total
  return {
    preview: {
      summary: pause ? `Pause asking for reviews: nobody is asked until somebody goes on. Why: ${a.reason}` : `Go on asking for reviews: ${due === 1 ? '1 request goes' : `${due} requests go`} at the next hourly run (${state.due.amazon.total} on Amazon, ${state.due.email.total} with our own mail).`,
      changes: { 'Asking for reviews': { from: pause ? 'on' : 'paused', to: pause ? 'paused' : 'on' } },
      ...(pause ? {} : { warnings: ['From then on Nexus writes to buyers by itself again, each hour, as the rules say.', ...(state.paused?.reason ? [`It was paused because: ${state.paused.reason}`] : [])] }),
    },
    async run(ctx) {
      const by = ctx.userId ?? 'claude'
      if (pause) await pauseReviewQueue(a.reason, by)
      else await resumeReviewQueue(by)
      return {
        data: { paused: pause, words: pause ? 'Paused. Nobody is asked for a review until somebody goes on (go-on, or Reviews › Requests).' : 'Nexus asks for reviews again, from the next hourly run.' },
        change: { before: { what: 'sending', paused: !pause }, after: await pausedState() },
      }
    },
  }
}

const refused = (error: unknown): ToolResult => {
  const status = (error as { statusCode?: unknown }).statusCode
  if (typeof status === 'number' && status < 500) return { ok: false, error: `${(error as Error).message.replace(/\.$/, '')}. ${NOTHING}` }
  throw error
}

interface Stored { what: 'sending' | 'rule' | 'days' | 'hours' | 'requests'; paused?: boolean; ruleId?: string; rule?: RuleArgs | null; days?: Array<{ productType: string; day: number | null }>; market?: string; hours?: Partial<Record<DayName, number>> | null; requests?: Array<{ requestId: string; state: string | null; on: string | null }> }

export const setReviewRequestsTool: AgentTool = {
  name: 'set-review-requests',
  title: 'Set how reviews are asked for',
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPersonFor: personLockOf('set-review-requests'),
  brakeFor: (args) => args.action === 'pause',
  // Going on, a rule, days and hours: Nexus writes to buyers by itself then. Pause, never and later reach nobody.
  openWorld: true,
  consequencesFor: (args) => (['pause', 'dont-ask', 'later'].includes(String(args.action)) ? { openWorld: false } : null),
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  requires: [F.reviewsManage],
  input,
  description:
    'How Nexus asks buyers for reviews by itself, as Reviews › Requests sets it. '
    + 'pause stops all of it at once, with no approval. go-on, make-rule, change-rule, delete-rule, set-days and set-hours change what Nexus writes to buyers by itself, so a person approves each one in Nexus, always. '
    + 'dont-ask (never ask these orders) and later (wait 1, 3 or 7 days more) only ask less: they need an approval like other changes. '
    + 'A rule says whose orders it decides (channel, market, product types, who ships, order total), on which day and hour they are asked, who is left out, if “How was it?” goes first, and the words of our own mail to shop buyers; a text that is not English needs its English beside it. '
    + 'A rule that is off or deleted does not stop asking: other rules or the days by product type decide then. '
    + 'It can be undone, but not what buyers got meanwhile. Read the rules first with review-requests (show rules). A test of days or of two rules: start-review-timing-test.',
  handler: async (args, ctx) => {
    try {
      const planned = await plan(args as Args, ctx.approvalId)
      return 'no' in planned ? { ok: false, error: planned.no } : { ok: true, preview: { action: (args as Args).action, ...planned.preview } }
    } catch (error) { return refused(error) }
  },
  async execute(args, ctx) {
    try {
      // Without an approval there is no tie to a recorded change: '' is the id of none.
      const planned = await plan(args as Args, ctx.approvalId ?? '')
      if ('no' in planned) return { ok: false, error: planned.no }
      const stale = staleRefusal(ctx.approvedPreview, { action: (args as Args).action, ...planned.preview }, ['action', 'changes', 'basis'], 'what stands there')
      if (stale) return { ok: false, error: stale }
      return { ok: true, ...(await planned.run(ctx)) }
    } catch (error) { return refused(error) }
  },
  undo: {
    async current(change) {
      const after = change.after as Stored
      if (after.what === 'sending') return pausedState()
      if (after.what === 'rule') return ruleState(after.ruleId!)
      if (after.what === 'days') return daysState(after.days!.map((d) => d.productType))
      if (after.what === 'hours') return hoursState(after.market!)
      return requestsState(after.requests!.map((r) => r.requestId))
    },
    request(change) {
      const before = change.before as Stored
      const after = change.after as Stored
      const ask = (action: Action, args: Partial<Args>) => ({ tool: 'set-review-requests', args: { action, ...args } as Record<string, unknown> })
      if (before.what === 'sending') return before.paused ? ask('pause', { reason: 'Put back: it was paused before.' }) : ask('go-on', {})
      if (before.what === 'rule') {
        if (!before.rule) return ask('delete-rule', { ruleId: after.ruleId })
        const { channel, ...rule } = before.rule
        if (!channel) return { refusal: 'This rule was for a channel that Nexus does not ask on: make it again on Reviews › Requests if you need it.' }
        // An Amazon rule has no text of its own to put back.
        const { text, ...set } = rule
        const full = { channel, ...set, ...(channel === 'SHOPIFY' ? { text } : {}) }
        const textInEnglish = channel === 'SHOPIFY' && Object.values(text ?? {}).some(Boolean) ? 'The words that this rule had before.' : undefined
        return ask(after.rule ? 'change-rule' : 'make-rule', { ...(after.rule ? { ruleId: before.ruleId } : {}), rule: full, ...(textInEnglish ? { textInEnglish } : {}) })
      }
      if (before.what === 'days') return ask('set-days', { days: before.days as Args['days'] })
      if (before.what === 'hours') return before.hours || before.market !== EVERY_MARKET ? ask('set-hours', { market: before.market, hours: before.hours ?? null }) : { refusal: 'There were no hours before, and the hours for every market cannot be taken away.' }
      const moved = after.requests?.every((r) => r.state === 'SCHEDULED')
      return before.requests?.length ? ask('put-back', change.id ? { changeId: change.id } : {}) : { refusal: moved ? 'Nothing was moved.' : 'Nothing was taken out.' }
    },
  },
}
