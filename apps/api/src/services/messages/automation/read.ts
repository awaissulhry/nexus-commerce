/**
 * Messages › Automatic — the whole page in one read: the big switch and what holds it, the rules with their numbers of 30
 * days, and the log: what goes out next, what was sent, what was not sent and why. READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import { MESSAGE_LANGUAGES } from '@nexus/shared/message-language'
import { channelName, RULE_KIND_WORDS, type AutomationView, type RuleKind, type MessageRoute, type RuleView, type RunView } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { findReviewMailerState } from '../../reviews/review-mailer-state.service.js'
import { aiProblem } from '../ai-state.js'
import { readSwitches, routeState } from '../message-ways.js'
import { readPeople } from '../people.js'
import { marketOf, shownName } from '../thread-rules.js'
import { shortName } from './compose.js'
import { sizesOf, twoSizesOf } from './decide.js'
import { linesOf } from './facts.js'
import { aloneToday, refusedToday } from './send-alone.js'
import { choicesOf, lineInScope, linesOfKind, readLines, typeName, wrongSizeReturns, type Line } from './lines.js'
import { engineHeld, sendHeld, shutLocks } from './locks.js'
import { cellState, joined } from './rule-text.js'
import { readRules, readState, type AutomationState, type EngineRule } from './rule-store.js'
import { runAfter } from './run-store.js'

const DAY = 86_400_000
/** The way a FIRST message takes on a channel a rule can be ticked for. Etsy has none. */
export const FIRST_WAY: Record<string, MessageRoute> = { AMAZON: 'AMAZON', EBAY: 'EBAY', SHOPIFY: 'EMAIL' }
const PRODUCT = { select: { id: true, sku: true, name: true, parentId: true, familyId: true, productType: true, categoryAttributes: true, variantAttributes: true, parent: { select: { id: true, name: true, familyId: true, productType: true } } } } as const
const RUN_SELECT = {
  id: true, kind: true, orderId: true, threadId: true, state: true, plannedFor: true, lastMoment: true, waitUntil: true, reason: true, reasonWords: true, answer: true, answerSize: true, answeredAt: true, updatedAt: true, orderItemId: true, rule: { select: { name: true } },
  messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' as const }, take: 1, select: { id: true, status: true, error: true, errorCode: true, sentAt: true, sentByUserId: true } },
  order: { select: { channelOrderId: true, channel: true, marketplace: true, customerName: true, items: { select: { id: true, sku: true, quantity: true, productId: true, ebayMetadata: true, product: PRODUCT } } } },
} as const

type RunRow = Awaited<ReturnType<typeof readRuns>>[number]
const readRuns = (states: string[], order: 'asc' | 'desc', take: number, since: Date | null) => prisma.messageRuleRun.findMany({
  where: { state: { in: states }, ...(since ? { updatedAt: { gte: since } } : {}) }, orderBy: order === 'asc' ? [{ plannedFor: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }], take, select: RUN_SELECT,
})

/** What stands at the end of a line, and its colour. */
function wordsOf(run: RunRow, state: RunView['state'], now: Date): { words: string; tone: RunView['tone'] } {
  const status = run.messages[0]?.status
  if (state === 'PLANNED') return { words: 'Planned', tone: 'neutral' }
  if (state === 'DRAFT') return status === 'QUEUED' || status === 'SENDING' ? { words: 'Goes out now', tone: 'info' } : status === 'DRY_RUN' ? { words: 'Not sent: sending is off', tone: 'warning' } : status === 'UNKNOWN' ? { words: 'Not sure it went out', tone: 'warning' } : status === 'FAILED' ? { words: 'Did not go out', tone: 'danger' } : { words: 'Waits for you', tone: 'info' }
  if (state === 'REFUSED') return { words: 'Refused', tone: 'danger' }
  if (state === 'SKIPPED') return { words: ['STOPPED', 'NOT_SENT_IN_TIME', 'SENDING_OFF', 'PAUSED', 'RULE_OFF', 'LIMIT', 'TEXT_REFUSED'].includes(run.reason ?? '') ? 'Not sent' : 'Not asked', tone: 'neutral' }
  if (run.answer === 'OTHER') return { words: run.answerSize ? `Wants ${run.answerSize}` : 'Wants another size', tone: 'warning' }
  if (run.answer === 'RIGHT') return { words: 'Size is right', tone: 'success' }
  if (run.answeredAt) return { words: 'Answered', tone: 'info' }
  return { words: run.waitUntil && run.waitUntil <= now ? 'No answer' : 'No answer yet', tone: 'neutral' }
}
function viewOf(run: RunRow, now: Date): RunView {
  const lines = linesOf(run.order.items as never)
  const line = lines.find((l) => l.itemId === run.orderItemId) ?? lines[0]
  const two = run.kind === 'SIZE_CHECK' ? twoSizesOf(lines) : null
  // The page tells the truth at once; the job writes it down within two minutes.
  const next = runAfter(run.state, run.messages[0] ?? null)
  const state = (next?.state ?? run.state) as RunView['state']
  const at = state === 'PLANNED' || state === 'DRAFT' ? run.plannedFor : state === 'SENT' ? run.messages[0]?.sentAt ?? run.updatedAt : run.updatedAt
  return {
    id: run.id, kind: run.kind as RuleKind, rule: run.rule?.name ?? RULE_KIND_WORDS[run.kind as RuleKind] ?? run.kind, orderId: run.orderId, orderNumber: run.order.channelOrderId, threadId: run.threadId, channel: run.order.channel, marketplace: marketOf(run.order.marketplace),
    buyer: shownName(run.order.customerName) ?? 'Buyer', product: line ? [shortName(line.name), two?.some((l) => l.itemId === line.itemId) ? joined(sizesOf(two), 'en') : line.size].filter(Boolean).join(' · ') : null,
    state, at: at?.toISOString() ?? null, reason: next ? next.words : run.reasonWords, answer: run.answer as RunView['answer'], answerSize: run.answerSize, messageId: run.messages[0]?.id ?? null, lastMoment: run.lastMoment?.toISOString() ?? null, ...wordsOf(run, state, now),
    ...(run.messages[0] && !run.messages[0].sentByUserId && ['QUEUED', 'SENDING', 'SENT', 'UNKNOWN', 'FAILED'].includes(run.messages[0].status) ? { alone: true } : {}),
  }
}

/** "Outerwear, Boots" · "All products" · "Orders with 2 sizes": what a rule is about, by name. */
export function coversOf(rule: Pick<EngineRule, 'scope'>, lines: readonly Line[]): string[] {
  if (rule.scope.all) return ['All products']
  const { types, familyIds, lineIds, productIds } = rule.scope
  const families = new Map(lines.flatMap((l) => (l.familyId && l.family ? [[l.familyId, l.family] as const] : [])))
  const single = lineIds.length + productIds.length
  return [...types.map(typeName), ...familyIds.map((id) => families.get(id) ?? 'A family that is gone'), ...(single ? [single === 1 ? lines.find((l) => l.id === lineIds[0])?.name ?? '1 product' : `${single} products`] : [])]
}

/** Does this message go by itself? While it does not, it makes drafts, and the page says why. */
function aloneOf(rule: EngineRule, state: Pick<AutomationState, 'automation' | 'sendYesAt' | 'pausedAt'>): NonNullable<RuleView['alone']> {
  const shut = shutLocks({ ...state, rule, open: true })
  const at = rule.sendYesAt?.toISOString() ?? null
  if (!shut.length) return { yes: true, at, words: 'Goes by itself' }
  return { yes: false, at: null, words: rule.mode === 'DRAFT' ? 'Drafts first' : state.pausedAt ? 'Paused' : shut.includes('YES') ? 'Drafts: no owner said yes yet' : 'Drafts' }
}

const RUN_LISTS = { waiting: ['PLANNED', 'DRAFT'], sent: ['SENT'], 'not-sent': ['SKIPPED', 'REFUSED'] } as const
export type RunList = keyof typeof RUN_LISTS
/** One page of the log for a reader that turns pages (Claude). The same lines as the page; `chat` = the chat's draft can be opened. */
export async function readRunPage(input: { list: RunList; ruleId?: string | null; take: number; cursor?: string | null }, now = new Date()): Promise<{ runs: RunView[]; next: string | null; total: number }> {
  const waiting = input.list === 'waiting'
  const where = { state: { in: [...RUN_LISTS[input.list]] }, ...(input.ruleId ? { ruleId: input.ruleId } : {}), ...(waiting ? {} : { updatedAt: { gte: new Date(now.getTime() - 30 * DAY) } }) }
  const at = input.cursor ? await prisma.messageRuleRun.findFirst({ where: { id: input.cursor }, select: { id: true } }) : null
  const [rows, total] = await Promise.all([
    prisma.messageRuleRun.findMany({ where, orderBy: waiting ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }], take: input.take + 1, ...(at ? { cursor: { id: at.id }, skip: 1 } : {}), select: RUN_SELECT }),
    prisma.messageRuleRun.count({ where }),
  ])
  return { runs: rows.slice(0, input.take).map((run) => viewOf(run, now)), next: rows.length > input.take ? rows[input.take - 1].id : null, total }
}

/** What became of each message in the last 30 days: written, sent as it was, sent after a person changed it, stopped by a person, not sent for another reason, answered. */
export interface RuleNumbers { written: number; sent: number; sentChanged: number; stopped: number; notSent: number; answered: number }
export async function readNumbers(now = new Date()): Promise<(ruleId: string) => RuleNumbers> {
  const since = new Date(now.getTime() - 30 * DAY)
  const count = (where: Prisma.MessageRuleRunWhereInput) => prisma.messageRuleRun.groupBy({ by: ['ruleId'], where, _count: { _all: true } })
  const sent = { status: 'SENT', sentAt: { gte: since } }
  const [written, asWritten, changed, stopped, others, answered] = await Promise.all([
    count({ messages: { some: { createdAt: { gte: since } } } }), count({ messages: { some: { ...sent, savedByUserId: null } } }), count({ messages: { some: { ...sent, savedByUserId: { not: null } } } }),
    count({ state: 'SKIPPED', reason: 'STOPPED', updatedAt: { gte: since } }), count({ state: { in: ['SKIPPED', 'REFUSED'] }, updatedAt: { gte: since }, NOT: { reason: 'STOPPED' } }), count({ answeredAt: { not: null }, messages: { some: sent } }),
  ])
  const of = (rows: Awaited<ReturnType<typeof count>>, id: string) => rows.find((row) => row.ruleId === id)?._count._all ?? 0
  return (id) => ({ written: of(written, id), sent: of(asWritten, id), sentChanged: of(changed, id), stopped: of(stopped, id), notSent: of(others, id), answered: of(answered, id) })
}

/** What a brake would take away now, of all messages or of one: planned and not written, drafts nobody touched, drafts a person wrote in (they stay in their chat), on their way by themselves, parcels that wait for one of them. */
export async function whatWaits(ruleId?: string): Promise<{ planned: number; drafts: number; touched: number; leaving: number; parcels: number }> {
  const mine = ruleId ? { ruleId } : {}
  const message = (where: Prisma.BuyerMessageWhereInput) => ({ ...mine, state: 'DRAFT', messages: { some: { deletedAt: null, ...where } } })
  const [planned, drafts, touched, leaving, ids] = await Promise.all([
    prisma.messageRuleRun.count({ where: { ...mine, state: 'PLANNED' } }), prisma.messageRuleRun.count({ where: message({ status: 'DRAFT', savedByUserId: null }) }), prisma.messageRuleRun.count({ where: message({ status: 'DRAFT', savedByUserId: { not: null } }) }),
    prisma.messageRuleRun.count({ where: message({ status: { in: ['QUEUED', 'SENDING'] }, sentByUserId: null }) }), prisma.messageRuleRun.findMany({ where: { ...mine, state: { in: ['PLANNED', 'DRAFT'] }, waitUntil: { not: null } }, select: { id: true } }),
  ])
  return { planned, drafts, touched, leaving, parcels: ids.length ? await prisma.order.count({ where: { shipSnoozeRunId: { in: ids.map((run) => run.id) } } }) : 0 }
}

export async function readAutomation(options: { all?: boolean } = {}, now = new Date()): Promise<AutomationView> {
  const since = new Date(now.getTime() - 30 * DAY)
  const recent = { messages: { some: { status: 'SENT', sentAt: { gte: since } } } }
  const [switches, state, rules, people, lines, next, sent, notSent, asked, answered, changed, counted, mailer, reviews, aiHeld] = await Promise.all([
    readSwitches(), readState(), readRules(), readPeople(), readLines(), readRuns(['PLANNED', 'DRAFT'], 'asc', 200, null), readRuns(['SENT'], 'desc', options.all ? 300 : 20, since), readRuns(['SKIPPED', 'REFUSED'], 'desc', options.all ? 300 : 20, since),
    prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: recent, _count: { _all: true } }), prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: { ...recent, answeredAt: { not: null } }, _count: { _all: true } }),
    // "Took another size" counts only what a person confirmed; an answer alone changes nothing.
    prisma.messageRuleRun.groupBy({ by: ['ruleId'], where: { ...recent, answer: 'OTHER', confirmedBy: { not: null } }, _count: { _all: true } }),
    prisma.messageRuleRun.groupBy({ by: ['state'], where: { OR: [{ state: { in: ['PLANNED', 'DRAFT'] } }, { updatedAt: { gte: since } }] }, _count: { _all: true } }),
    findReviewMailerState(), prisma.reviewRequest.count({ where: { sentAt: { gte: since } } }), aiProblem('message-translate'),
  ])
  const countOf = (rows: { ruleId: string | null; _count: { _all: number } }[], id: string) => rows.find((row) => row.ruleId === id)?._count._all ?? 0
  const inState = (...states: string[]) => counted.filter((row) => states.includes(row.state)).reduce((sum, row) => sum + row._count._all, 0)
  const returns = await Promise.all(rules.map((rule) => (rule.kind === 'SIZE_CHECK' ? wrongSizeReturns(rule.version ? rule.id : null, rule.scope, now) : null)))
  const runs = [...next, ...sent, ...notSent].map((run) => viewOf(run, now))
  const open = (channel: string) => { const route = FIRST_WAY[channel]; return !!route && routeState(route, switches).open }
  const onChannels = [...new Set(rules.filter((rule) => rule.isOn).flatMap((rule) => rule.channels))].filter((channel) => FIRST_WAY[channel])
  const [today, refused] = await Promise.all([aloneToday(prisma, now), refusedToday(state, now)])
  const waiting = runs.filter((run) => run.state === 'PLANNED' || run.state === 'DRAFT')
  return {
    state: {
      mode: state.automation, pausedAt: state.pausedAt?.toISOString() ?? null, pausedBy: people.people.find((p) => p.id === state.pausedBy)?.name ?? null, sendYesAt: state.sendYesAt?.toISOString() ?? null,
      engineHeld: engineHeld(), sendHeld: sendHeld(), aiHeld, sendingOn: (['AMAZON', 'EBAY', 'EMAIL'] as const).some((route) => routeState(route, switches).open),
      pausedWhy: state.pausedWhy, asleep: state.asleep, today: { sent: today, most: state.dailyMax, refused }, shut: onChannels.filter((channel) => !open(channel)).map(channelName),
    },
    rules: rules.map((rule, i): RuleView => {
      const mine = linesOfKind(lines, rule.kind).filter((line) => lineInScope(rule.scope, line))
      const { texts, sendYesAt: _yes, ...settings } = rule
      return {
        ...(settings as Omit<RuleView, 'numbers'>), numbers: { sent: countOf(asked, rule.id), answered: countOf(answered, rule.id), changed: rule.kind === 'SIZE_CHECK' ? countOf(changed, rule.id) : null },
        ...(state.automation === 'SEND' && rule.isOn ? { alone: aloneOf(rule, state) } : {}),
        ...(returns[i] ? { returns: returns[i]! } : {}), products: mine.length, covers: coversOf(rule, lines),
        missing: mine.reduce((sum, line) => sum + MESSAGE_LANGUAGES.filter((l) => cellState(texts, { productId: null, lineId: line.id, familyId: line.familyId, type: line.type }, l) === 'MISSING').length, 0),
      }
    }),
    runs: { next: waiting, sent: runs.filter((run) => run.state === 'SENT'), notSent: runs.filter((run) => run.state === 'SKIPPED' || run.state === 'REFUSED') },
    counts: { next: inState('PLANNED', 'DRAFT'), drafts: inState('DRAFT'), sent: inState('SENT'), notSent: inState('SKIPPED', 'REFUSED') },
    review: { isOn: !mailer?.isPaused && process.env.NEXUS_ENABLE_REVIEW_INGEST === '1', sent: reviews },
    choices: choicesOf(lines),
  }
}
