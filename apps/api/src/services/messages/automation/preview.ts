/**
 * Messages › Automatic — "What the buyer reads", "Test run" and "Send a test to me". Nothing here is stored and nothing goes
 * to a buyer: the preview fills a text with a real order, the test run asks the same `decide` as the engine, and the test
 * mail goes to the signed-in person's own address only.
 */
import type { Prisma } from '@prisma/client'
import { blockOf, checkMessage, ROUTE_RULES } from '@nexus/shared/message-check'
import { MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, RULE_CHANNELS, RULE_FORBIDS, type MessageRoute, type PreviewOrder, type PreviewView, type TestRunOrder, type TestRunView } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { resolveBusinessIdentity } from '../../business-identity.service.js'
import { sendEmail } from '../../email/transport.js'
import { SHIP_BY_MARGIN_HOURS } from '../../fulfillment/order-wait.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { OLD_SWITCH } from '../message-route.js'
import { refuse } from '../refusal.js'
import { marketOf, shownName } from '../thread-rules.js'
import { colourOfVariant } from '../size-stock.js'
import { compose, shortName, valuesFor } from './compose.js'
import { decide, inScope, sizesOf, twoSizesOf, type LineFacts } from './decide.js'
import { baseFacts, candidateWhere, ORDER_FACTS_SELECT, orderFacts, type FactOrder } from './facts.js'
import { parcelsOf, type Freed } from './goes-away.js'
import { fillText, colourIn, joined, untilWords } from './rule-text.js'
import { readRule, readRuleInput, type EngineRule } from './rule-store.js'
import type { Line } from './lines.js'

const HOUR = 3_600_000
const isLanguage = (value: unknown): value is MessageLanguage => MESSAGE_LANGUAGES.includes(value as MessageLanguage)
const FIRST_WAY: Record<string, MessageRoute> = { AMAZON: 'AMAZON', EBAY: 'EBAY', SHOPIFY: 'EMAIL', ETSY: 'ETSY' }

/** The line a message would be about, whatever the order's state is now. */
function lineFor(rule: Pick<EngineRule, 'kind' | 'scope' | 'twoSizes'>, lines: readonly LineFacts[], wanted: string | null): { line: LineFacts | null; sizes: string[] } {
  const mine = wanted ? lines.filter((l) => l.lineId === wanted || l.productId === wanted) : lines
  const two = twoSizesOf(mine)
  if (two) return { line: two[0], sizes: sizesOf(two) }
  const line = mine.find((l) => inScope(rule.scope, l) && (rule.kind !== 'SIZE_CHECK' || l.size)) ?? mine.find((l) => l.size) ?? mine[0] ?? null
  return { line, sizes: line?.size ? [line.size] : [] }
}
const orderWords = (order: FactOrder, size: string | null): string => {
  const market = marketOf(order.marketplace)
  return [shownName(order.customerName) ?? `Order ${order.channelOrderId}`, `${channelName(order.channel)}${market ? ` ${market}` : ''}`, size].filter(Boolean).join(' · ')
}
const previewOrder = (rule: EngineRule, order: FactOrder, lineId: string | null): PreviewOrder => {
  const facts = baseFacts(order, new Date())
  return { id: order.id, words: orderWords(order, lineFor(rule, facts.lines, lineId).sizes.join(', ') || null), channel: order.channel, market: facts.market, language: facts.language }
}

/** The newest orders with this product, for "What the buyer reads"; without one, the newest orders at all. */
export async function previewOrders(rule: EngineRule, line: Pick<Line, 'id'> | null): Promise<PreviewOrder[]> {
  const where: Prisma.OrderWhereInput = { deletedAt: null, channel: { in: [...RULE_CHANNELS] }, status: { not: 'CANCELLED' }, items: { some: line ? { product: { OR: [{ parentId: line.id }, { id: line.id }] } } : { productId: { not: null } } } }
  const orders = await prisma.order.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 12, select: ORDER_FACTS_SELECT })
  return orders.map((order) => previewOrder(rule, order, line?.id ?? null))
}

function checksOf(rule: EngineRule, text: string, language: MessageLanguage): PreviewView['checks'] {
  return RULE_CHANNELS.map((channel) => {
    const forbidden = RULE_FORBIDS[rule.kind][channel]
    if (forbidden) return { channel, ok: false, words: forbidden }
    const way = FIRST_WAY[channel]
    const issues = checkMessage({ text, route: way, language, proactive: true })
    const bad = blockOf(issues) ?? issues[0]
    if (bad) return { channel, ok: bad.level !== 'block', words: bad.words }
    const { max, links } = ROUTE_RULES[way]
    return { channel, ok: true, words: ['OK', way === 'EMAIL' ? 'goes by e-mail' : `${text.length.toLocaleString('en-GB')} of ${max.toLocaleString('en-GB')}`, ...(way === 'AMAZON' ? ['it is a question'] : []), ...(links === 'yes' ? [] : ['no links'])].join(' · ') }
  })
}

/** The words of the window (saved or not), filled with an order. Without any order it shows an example of the product. */
/** `nameless` = the first name stays the word {first name} and no buyer is named: for a preview that is kept (an approval of Claude). */
export async function preview(input: Record<string, unknown>, now = new Date(), nameless = false): Promise<PreviewView> {
  const rule = (await readRule(String(input.ruleId ?? ''))) ?? refuse('NOT_FOUND', 'This message is not here any more.')
  const text = typeof input.text === 'string' ? input.text.slice(0, 4_000) : ''
  const textEn = typeof input.textEn === 'string' && input.textEn.trim() ? input.textEn.slice(0, 4_000) : null
  const lineId = typeof input.targetId === 'string' && input.level === 'LINE' ? input.targetId : null
  const [order, identity] = await Promise.all([typeof input.orderId === 'string' && input.orderId ? prisma.order.findFirst({ where: { id: input.orderId, deletedAt: null }, select: ORDER_FACTS_SELECT }) : null, resolveBusinessIdentity()])
  const shop = identity.ok ? identity.identity.brandName : 'Your shop'
  const language = isLanguage(input.language) ? input.language : order ? baseFacts(order, now).language : 'it'
  const answer = async (fill: (words: string, l: MessageLanguage) => Promise<{ text: string; missing: string[] }> | { text: string; missing: string[] }): Promise<PreviewView> => {
    const mine = await fill(text, language)
    const english = textEn && language !== 'en' ? await fill(textEn, 'en') : null
    return { order: order && previewOrder(rule, nameless ? { ...order, customerName: '' } : order, lineId), shop, text: mine.text, textEn: english?.text ?? null, missing: mine.missing, checks: checksOf(rule, mine.text, language) }
  }
  if (order) {
    const facts = baseFacts(order, now)
    const about = lineFor(rule, facts.lines, lineId)
    const end = order.shipByDate && rule.waitHours !== null ? new Date(order.shipByDate.getTime() - Math.max(rule.waitHours, SHIP_BY_MARGIN_HOURS) * HOUR) : null
    // An old order has no time left: the example then says tomorrow, as a new one would.
    const shown = { order, facts: { ...facts, addressGap: facts.addressGap ?? ('NUMBER' as const) }, line: about.line, sizes: about.sizes, waitUntil: end && end > now ? end : new Date(now.getTime() + 24 * HOUR) }
    return answer(async (words, l) => (nameless ? fillText(words, { ...await valuesFor(shown, l), 'first name': '{first name}' }) : compose(shown, words, l)))
  }
  const variant = lineId ? await prisma.product.findFirst({ where: { OR: [{ parentId: lineId }, { id: lineId }], deletedAt: null }, orderBy: [{ parentId: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], select: { name: true, categoryAttributes: true, variantAttributes: true, parent: { select: { name: true } } } }) : null
  const size = (variant && sizeOfVariant(variant)) || 'M'
  return answer((words, l) => fillText(words, {
    'first name': 'Anna', product: shortName(variant?.parent?.name ?? variant?.name ?? 'Test product'), colour: colourIn(variant ? colourOfVariant(variant) : null, l), size: joined([size], l), 'size help': '', 'order number': '12-34567-89012', 'answer until': untilWords(new Date(now.getTime() + 24 * HOUR), l, 'Europe/Rome'),
    'missing part': { it: 'il numero civico', de: 'die Hausnummer', fr: 'le numéro de la rue', es: 'el número de la calle', en: 'the house number' }[l],
  }))
}

/** Who would be asked now, with the rule as it stands in the window. The same questions as the engine; nothing is written. */
export async function testRun(ruleId: string, input: Record<string, unknown>, now = new Date()): Promise<TestRunView> {
  const stored = (await readRule(ruleId)) ?? refuse('NOT_FOUND', 'This message is not here any more.')
  const { mode: _mode, isOn: _isOn, ...changes } = input
  const rule: EngineRule = { ...stored, ...readRuleInput(stored.kind, changes), kind: stored.kind, isOn: true }
  const orders = await prisma.order.findMany({ where: { ...candidateWhere(rule.kind, now, rule.delayMinutes), channel: { in: rule.channels as never } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500, select: ORDER_FACTS_SELECT })
  const about = orders.filter((order) => !['NOT_MINE', 'LATER'].includes(decide(rule, baseFacts(order, now), now).kind))
  const facts = await orderFacts(about, [rule], now)
  const had = new Set((await prisma.messageRuleRun.findMany({ where: { kind: rule.kind, orderId: { in: about.map((o) => o.id) }, state: { not: 'SKIPPED' } }, select: { orderId: true } })).map((r) => r.orderId))
  let example: TestRunView['example'] = null
  const rows = about.map((order): TestRunOrder => {
    const f = facts.get(order.id)!
    const found = decide(rule, f, now)
    const d = found.kind === 'ASK' && had.has(order.id) ? { kind: 'NO' as const, words: 'It had its question already.' } : found
    const line = d.kind === 'ASK' ? d.line : lineFor(rule, f.lines, null).line
    const product = line ? [shortName(line.name), d.kind === 'ASK' && d.sizes.length ? joined(d.sizes, 'en') : line.size].filter(Boolean).join(' · ') : null
    const buyer = shownName(order.customerName) ?? 'Buyer'
    if (d.kind === 'ASK' && !example) example = { buyer, product, paidAt: (rule.kind === 'AFTER_DELIVERY' ? f.deliveredAt ?? now : f.paidAt ?? now).toISOString(), askAt: d.plannedFor.toISOString(), waitUntil: d.waitUntil?.toISOString() ?? null, shipBy: f.shipByDate?.toISOString() ?? null }
    return { orderId: order.id, number: order.channelOrderId, buyer, channel: order.channel, market: f.market, product, asked: d.kind === 'ASK', words: d.kind === 'ASK' ? 'Would be asked' : d.words }
  })
  rows.sort((a, b) => Number(b.asked) - Number(a.asked))
  return { looked: orders.length, asked: rows.filter((row) => row.asked).length, orders: rows.slice(0, 50), example }
}

/**
 * Planned messages that would not be written any more with these settings and words, and the parcels that wait for them. The runner asks the same
 * `decide` when their time comes, stops them, and the parcels ship as ordered. A draft that stands stays a draft.
 */
export async function droppedBy(stored: EngineRule, after: EngineRule, now = new Date()): Promise<Freed> {
  const runs = await prisma.messageRuleRun.findMany({ where: { ruleId: stored.id, state: 'PLANNED' }, select: { id: true, order: { select: ORDER_FACTS_SELECT } } })
  const facts = await orderFacts(runs.map((run) => run.order), [stored, after], now)
  const lost = runs.filter(({ order }) => { const f = facts.get(order.id)!; return decide(stored, f, now).kind === 'ASK' && decide(after, f, now).kind !== 'ASK' }).map((run) => run.id)
  return { messages: lost.length, ...await parcelsOf(lost) }
}

/** The filled text to the person who asked for it. Their address comes from their own account, never from the page. */
export async function testMail(input: Record<string, unknown>, userId: string | null): Promise<{ to: string }> {
  const user = userId ? await prisma.userProfile.findFirst({ where: { id: userId }, select: { email: true } }) : null
  if (!user?.email) return refuse('NOT_FOUND', 'Your own e-mail address is not known.')
  if (process.env[OLD_SWITCH.EMAIL!] !== 'true') refuse('SWITCH_OFF', 'Mails are switched off on this server.')
  const view = await preview(input)
  if (!view.text) refuse('BAD_INPUT', 'Write the text first.')
  const sent = await sendEmail({ to: user.email, subject: `Test: ${view.shop}`, text: `This is a test. No buyer got it.\n\n${view.text}${view.textEn ? `\n\nIn English:\n${view.textEn}` : ''}`, tag: 'message-test' })
  if (sent.dryRun) refuse('SWITCH_OFF', 'Mails are switched off on this server.')
  if (!sent.ok) refuse('HELD', 'The test mail did not go out. Try again.')
  return { to: user.email }
}
