/**
 * Messages › Automatic — may this order get this message, when, and until when does its parcel wait? PURE: facts in, one
 * answer out. The planner asks it once, the runner asks it again with fresh facts, and the test run shows it.
 *
 *   ASK       yes: which line, when it may go (day hours of the buyer), the last moment, the end of the wait.
 *   NO        never for this order, with the reason in words. It is written down once and stays: one question per order.
 *   LATER     not yet (the line has no product, the parcel is not delivered). Nothing is written; it is looked at again.
 *   NOT_MINE  this rule is not about this order. Nothing is written.
 *
 * The first reason that fits wins, in this order: Amazon ships · the channel forbids it · closed, left, label · somebody
 * wrote already · a person put the order aside · no messages wanted · no way to the buyer · no product · bought this size
 * before · company · no text · no ship-by time · too late.
 */
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, RULE_FORBIDS, type MessageChannel, type MessageRoute, type RuleKind, type RuleScope } from '@nexus/shared/messages'
import { SHIP_BY_MARGIN_HOURS } from '../../fulfillment/order-wait.js'
import { sizeKey } from '../../reviews/review-fit.js'
import { nextMoment } from './hours.js'
import { textFor, type FoundText, type TextRow } from './rule-text.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Less time than this to answer is no question any more. */
export const MIN_ANSWER_MS = HOUR
/** A line without a product may still get one (the order comes in before its listing is linked). */
export const PRODUCT_WAIT_MS = 24 * HOUR
/** An old delivery is no reason to write any more. */
const DELIVERY_LATE_MS = 3 * 24 * HOUR

export interface RuleFacts {
  id: string
  kind: RuleKind
  channels: readonly string[]
  markets: readonly string[]
  delayMinutes: number
  scope: RuleScope
  twoSizes: boolean
  waitHours: number | null
  skipWhen: readonly string[]
  sendFrom: number
  sendTo: number
  texts: readonly TextRow[]
}
export interface LineFacts { itemId: string; sku: string; productId: string | null; lineId: string | null; familyId: string | null; type: string | null; name: string; size: string | null; colour: string | null; quantity: number }
export interface OrderFacts {
  id: string
  channel: string
  market: string | null
  /** The way a first message to this buyer takes. */
  route: MessageRoute
  language: MessageLanguage
  timeZone: string
  /** The clock at the buyer's home is a guess (no country, a country with more clocks): then nothing goes by itself. */
  clockUnsure?: boolean
  status: string
  /** When it was paid; null = not paid yet. */
  paidAt: Date | null
  /** When Nexus got it. */
  importedAt: Date
  shipByDate: Date | null
  /** A day a carrier or the channel said, never a guess. */
  deliveredAt: Date | null
  amazonShips: boolean
  left: boolean
  hasLabel: boolean
  /** Who wrote about this order already. */
  wrote: 'BUYER' | 'SHOP' | null
  putAside: boolean
  /** A cancel is open at the channel, not answered yet. */
  cancelOpen: boolean
  optedOut: boolean
  /** Why the channel's way to this buyer is closed (no address, not connected); null = it is open. */
  noWay: string | null
  company: boolean
  /** "<line id>:<size>" of what this buyer bought before. */
  boughtBefore: ReadonlySet<string>
  /** What is missing in the address: NUMBER, PHONE; null = nothing Nexus can see. */
  addressGap: 'NUMBER' | 'PHONE' | null
  problemOpen: boolean
  lines: readonly LineFacts[]
}

export type NoReason =
  | 'AMAZON_SHIPS' | 'CHANNEL_FORBIDS' | 'CLOSED' | 'HAS_LEFT' | 'HAS_LABEL' | 'CANCEL_OPEN' | 'WROTE_ALREADY' | 'PUT_ASIDE' | 'OPTED_OUT' | 'NO_WAY' | 'NO_PRODUCT' | 'SIZE_BEFORE' | 'COMPANY' | 'PROBLEM_OPEN' | 'NO_TEXT' | 'NO_SHIP_BY' | 'TOO_LATE'
  // Found only when it is written down (planner.ts, runner.ts).
  | 'ASKED_ALREADY' | 'TEXT_REFUSED' | 'LIMIT' | 'RULE_OFF' | 'CHANGED' | 'STOPPED' | 'PAUSED' | 'NOT_SENT_IN_TIME' | 'SENDING_OFF' | 'REFUSED'
export type Decision =
  | { kind: 'ASK'; line: LineFacts | null; sizes: string[]; text: FoundText; plannedFor: Date; lastMoment: Date | null; waitUntil: Date | null }
  | { kind: 'NO'; reason: NoReason; words: string }
  | { kind: 'LATER' | 'NOT_MINE'; words: string }

export const inScope = (scope: RuleScope, line: Pick<LineFacts, 'productId' | 'lineId' | 'familyId' | 'type'>): boolean =>
  scope.all || (!!line.productId && scope.productIds.includes(line.productId)) || (!!line.lineId && (scope.lineIds.includes(line.lineId) || scope.productIds.includes(line.lineId))) || (!!line.familyId && scope.familyIds.includes(line.familyId)) || (!!line.type && scope.types.includes(line.type))
const isNever = (scope: RuleScope, line: LineFacts) => [line.productId, line.lineId, line.familyId, line.type].some((id) => !!id && scope.never.includes(id))

/** Two sizes of one product in the same order: often one of them goes back. */
export function twoSizesOf(lines: readonly LineFacts[]): LineFacts[] | null {
  for (const first of lines) {
    if (!first.lineId || !first.size) continue
    const same = lines.filter((l) => l.lineId === first.lineId && l.size)
    if (new Set(same.map((l) => sizeKey(l.size!))).size > 1) return same
  }
  return null
}

/** The sizes of these lines, each once. */
export const sizesOf = (lines: readonly LineFacts[]): string[] => {
  const sizes = lines.flatMap((l) => l.size ?? [])
  return sizes.filter((size, i) => sizes.findIndex((other) => sizeKey(other) === sizeKey(size)) === i)
}

/** The line the message is about; a decision when there is none. */
function lineFor(rule: RuleFacts, order: OrderFacts, now: Date): { line: LineFacts | null; sizes: string[] } | Decision {
  const wantsSize = rule.kind === 'SIZE_CHECK'
  const known = order.lines.filter((l) => l.productId)
  const allowed = known.filter((l) => !isNever(rule.scope, l) && textFor(rule.texts, { productId: l.productId, lineId: l.lineId, familyId: l.familyId, type: l.type }, order.language) !== 'NEVER')
  const two = wantsSize && rule.twoSizes ? twoSizesOf(allowed) : null
  const hit = two?.[0] ?? allowed.find((l) => inScope(rule.scope, l) && (!wantsSize || l.size)) ?? null
  if (hit) return { line: hit, sizes: sizesOf(two ?? [hit]) }
  if (known.length < order.lines.length || !order.lines.length) {
    return now.getTime() - order.importedAt.getTime() < PRODUCT_WAIT_MS ? { kind: 'LATER', words: 'It waits for its product: a line of this order has none yet.' } : { kind: 'NO', reason: 'NO_PRODUCT', words: 'Nexus does not know which product was bought.' }
  }
  const first = known[0]
  if (known.some((l) => isNever(rule.scope, l)) || known.length > allowed.length) return { kind: 'NOT_MINE', words: `You said: never ask about ${first.name}.` }
  return { kind: 'NOT_MINE', words: wantsSize && known.some((l) => inScope(rule.scope, l)) ? `${first.name} has no size.` : `${first.name} is not in the list.` }
}

/** For the log: why this buyer gets no message, or why a ready one was taken away. */
export const CANCEL_ASKED_WORDS = 'A cancel of this order is asked at the channel.'

/**
 * The order went on without the message: closed, left, a cancel is asked, the label is printed, or (after a delivery) a
 * problem is open. Asked for the plan, before the draft is written, every two minutes while the draft waits for a yes, and
 * at the press on Send.
 */
export function overOf(kind: RuleKind, order: Pick<OrderFacts, 'status' | 'left' | 'cancelOpen' | 'hasLabel' | 'problemOpen'>): { reason: NoReason; words: string } | null {
  if (kind === 'AFTER_DELIVERY') return order.problemOpen ? { reason: 'PROBLEM_OPEN', words: 'A return or a problem is open for this order.' } : null
  if (['CANCELLED', 'REFUNDED', 'RETURNED'].includes(order.status)) return { reason: 'CLOSED', words: 'The order was cancelled.' }
  if (order.left) return { reason: 'HAS_LEFT', words: 'The parcel has left already.' }
  if (order.cancelOpen) return { reason: 'CANCEL_OPEN', words: CANCEL_ASKED_WORDS }
  return kind !== 'ORDER_RECEIVED' && order.hasLabel ? { reason: 'HAS_LABEL', words: 'The label is printed already.' } : null
}

export function decide(rule: RuleFacts, order: OrderFacts, now: Date): Decision {
  const no = (reason: NoReason, words: string): Decision => ({ kind: 'NO', reason, words })
  const channel = channelName(order.channel)
  if (!rule.channels.includes(order.channel)) return { kind: 'NOT_MINE', words: `${channel} is not ticked.` }
  if (rule.markets.length && !rule.markets.includes(order.market ?? '')) return { kind: 'NOT_MINE', words: 'This market is not ticked.' }
  const delivered = rule.kind === 'AFTER_DELIVERY'
  if (delivered ? !order.deliveredAt : !order.paidAt) return { kind: 'LATER', words: delivered ? 'The parcel is not delivered yet.' : 'It is not paid yet.' }
  if (rule.kind === 'ADDRESS_CHECK' && !order.addressGap) return { kind: 'NOT_MINE', words: 'The address is complete.' }
  const start = delivered ? order.deliveredAt! : order.paidAt!
  if (delivered && start.getTime() + rule.delayMinutes * MINUTE + DELIVERY_LATE_MS < now.getTime()) return { kind: 'NOT_MINE', words: 'It was delivered too long ago.' }
  const about = lineFor(rule, order, now)
  if ('kind' in about) return about

  if (order.amazonShips) return no('AMAZON_SHIPS', order.channel === 'AMAZON' ? 'Amazon ships this order: Amazon does not allow the question.' : 'Amazon ships this order: nobody can hold the parcel.')
  const forbidden = RULE_FORBIDS[rule.kind][order.channel as MessageChannel]
  if (forbidden) return no('CHANNEL_FORBIDS', forbidden)
  const over = overOf(rule.kind, order)
  if (over) return no(over.reason, over.words)
  if (order.wrote && !delivered) return no('WROTE_ALREADY', order.wrote === 'BUYER' ? 'The buyer wrote already: a person answers.' : 'Somebody wrote to this buyer already.')
  if (rule.waitHours !== null && order.putAside) return no('PUT_ASIDE', 'Somebody put this order aside.')
  if (order.optedOut) return no('OPTED_OUT', 'This buyer does not want messages. It ships as ordered.')
  if (order.noWay) return no('NO_WAY', order.noWay)
  if (rule.kind === 'SIZE_CHECK' && rule.skipWhen.includes('SIZE_BEFORE') && about.sizes.length === 1 && about.line?.lineId && order.boughtBefore.has(`${about.line.lineId}:${sizeKey(about.sizes[0])}`)) return no('SIZE_BEFORE', `The buyer bought size ${about.sizes[0]} of it before.`)
  if (rule.skipWhen.includes('COMPANY') && order.company) return no('COMPANY', 'A company bought it.')

  const text = textFor(rule.texts, { productId: about.line?.productId ?? null, lineId: about.line?.lineId ?? null, familyId: about.line?.familyId ?? null, type: about.line?.type ?? null }, order.language)
  if (!text || text === 'NEVER') return no('NO_TEXT', `There is no text in ${languageName(order.language)} for this product.`)

  const waits = rule.waitHours !== null && !delivered
  if (waits && !order.shipByDate) return no('NO_SHIP_BY', 'It has no ship-by time: Nexus does not know how long the parcel may wait.')
  const waitUntil = waits ? new Date(order.shipByDate!.getTime() - Math.max(SHIP_BY_MARGIN_HOURS, rule.waitHours!) * HOUR) : null
  const plannedFor = nextMoment(new Date(Math.max(now.getTime(), start.getTime() + rule.delayMinutes * MINUTE)), { sendFrom: rule.sendFrom, sendTo: rule.sendTo, timeZone: order.timeZone })
  if (waitUntil && plannedFor.getTime() + MIN_ANSWER_MS > waitUntil.getTime()) return no('TOO_LATE', 'Too late to ask: it must ship soon. It ships as ordered.')
  const lastMoment = waitUntil ?? (delivered ? new Date(plannedFor.getTime() + DELIVERY_LATE_MS) : order.shipByDate)
  if (lastMoment && plannedFor > lastMoment) return no('TOO_LATE', 'Too late: it ships before the message could go.')
  return { kind: 'ASK', line: about.line, sizes: about.sizes, text, plannedFor, lastMoment, waitUntil }
}
