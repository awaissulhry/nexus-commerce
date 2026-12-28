/**
 * Messages › Automatic — makes the draft of every run whose time has come. A PERSON SENDS IT.
 *
 * It asks `decide` again with fresh facts: the order may be cancelled, the label printed or the buyer may have written since
 * it was planned. Then it takes the run (PLANNED → DRAFT, one winner) and writes the draft in the same transaction, so there
 * is never a run without its draft or a draft without its run. The daily limit counts under a lock per rule.
 *
 * Sending by itself is not here. When it comes, it stands behind `mayGoByItself` (locks.ts), and nowhere else.
 */
import type { Prisma } from '@prisma/client'
import { blockOf } from '@nexus/shared/message-check'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { waitOf, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { threadChanged } from '../../message-events.service.js'
import { routeOf } from '../message-route.js'
import { checkText } from '../send.service.js'
import { ensureThreadForOrder, recount } from '../thread-store.js'
import { compose } from './compose.js'
import { CANCEL_ASKED_WORDS, decide, MIN_ANSWER_MS, type NoReason } from './decide.js'
import { ORDER_FACTS_SELECT, orderFacts } from './facts.js'
import { dayStart, nextMoment } from './hours.js'
import { textFor } from './rule-text.js'
import { engineRule, readState, type EngineRule } from './rule-store.js'
import { ENGINE, RELEASED, stopRun } from './run-store.js'
import { stateOfNo } from './planner.js'
import { ASKED_TODAY, joinQuestion, settleJoined } from './same-buyer.js'

type Tx = Prisma.TransactionClient
type Outcome = 'draft' | 'no' | 'later' | 'none'
interface Made { outcome: Outcome; threadId?: string; stop?: [NoReason, string]; later?: Date }

interface DueRun { id: string; orderId: string }

/** Messages this rule made since midnight (Rome). Read under the rule's lock, so two runners never both take the last place. */
async function placeToday(tx: Tx, rule: EngineRule, now: Date): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nexus-message-rule:${rule.id}`}, 0))`
  return (await tx.buyerMessage.count({ where: { run: { ruleId: rule.id }, createdAt: { gte: dayStart(now) } } })) < rule.dailyCap
}

/** One run: a draft, a reason why not, or another time. */
async function runOne(run: DueRun, rule: EngineRule | null, now: Date): Promise<Outcome> {
  const stop = async (reason: NoReason, words: string): Promise<Outcome> => ((await stopRun(run.id, { reason, words, actor: ENGINE, state: stateOfNo(reason) })) ? 'no' : 'none')
  if (!rule?.isOn) return stop('RULE_OFF', 'This message was switched off. It ships as ordered.')
  const order = await prisma.order.findFirst({ where: { id: run.orderId, deletedAt: null }, select: ORDER_FACTS_SELECT })
  if (!order) return stop('CLOSED', 'The order is not here any more.')
  const facts = (await orderFacts([order], [rule], now)).get(order.id)!
  const decision = decide(rule, facts, now)
  if (decision.kind === 'NO') return stop(decision.reason, decision.words)
  if (decision.kind !== 'ASK') return stop('CHANGED', decision.words)
  const later = async (at: Date): Promise<Outcome> => ((await prisma.messageRuleRun.updateMany({ where: { id: run.id, state: 'PLANNED' }, data: { plannedFor: at } })).count ? 'later' : 'none')
  // The job was late and it is night now: it goes in the morning.
  if (decision.plannedFor.getTime() > now.getTime() + 60_000) return later(decision.plannedFor)

  const input = { order, facts, line: decision.line, sizes: decision.sizes, waitUntil: decision.waitUntil }
  const words = await compose(input, decision.text.text, facts.language)
  if (words.missing.length) return stop('TEXT_REFUSED', `The text needs {${words.missing[0]}}, and this order cannot fill it.`)
  const english = facts.language === 'en' ? null : textFor(rule.texts, { productId: decision.line?.productId ?? null, lineId: decision.line?.lineId ?? null, familyId: decision.line?.familyId ?? null, type: decision.line?.type ?? null }, 'en')
  // Only the English of the same place says the same: the general English under a product's own words would be wrong.
  const inEnglish = english && english !== 'NEVER' && english.level === decision.text.level ? await compose(input, english.text, 'en') : null
  const bad = blockOf(checkText({ text: words.text, route: facts.route, language: facts.language, proactive: true }))
  if (bad) return stop('TEXT_REFUSED', `The text cannot go out: ${bad.words}`)

  // One buyer, two orders on one day: one question that names both. Never two.
  if (rule.kind === 'SIZE_CHECK' && decision.waitUntil) {
    const other = await joinQuestion({ runId: run.id, order, itemId: decision.line?.itemId ?? null, waitUntil: decision.waitUntil }, now)
    if (other?.joined === false) return stop('ASKED_ALREADY', ASKED_TODAY)
    if (other) { threadChanged(other.threadId); return 'draft' }
  }

  const made: Made = await prisma.$transaction(async (tx): Promise<Made> => {
    const threadId = await ensureThreadForOrder(order.id, tx)
    if (!threadId) return { outcome: 'none', stop: ['CLOSED', 'The order is not here any more.'] }
    await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
    if (!(await placeToday(tx, rule, now))) return { outcome: 'none', later: nextMoment(new Date(dayStart(now).getTime() + 26 * 3_600_000), { sendFrom: rule.sendFrom, sendTo: rule.sendTo, timeZone: facts.timeZone }) }
    const { count } = await tx.messageRuleRun.updateMany({ where: { id: run.id, state: 'PLANNED' }, data: { state: 'DRAFT', threadId, waitUntil: decision.waitUntil, lastMoment: decision.lastMoment } })
    if (!count) return { outcome: 'none' }
    if (decision.waitUntil) {
      // The wait stands since the plan. When it is gone a person released the parcel: then there is nothing to ask any more.
      const row = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { ...WAIT_SELECT, shipSnoozeRunId: true } })
      if (!waitOf(row, now) || row.shipSnoozeRunId !== run.id) throw new Released()
      if (row.cancelOpen) throw new CancelAsked()
    }
    const thread = await tx.buyerThread.findUniqueOrThrow({ where: { id: threadId }, select: { channel: true, connectionId: true, subject: true, replyTo: true, lastInAt: true } })
    const message = await tx.buyerMessage.create({
      data: {
        threadId, orderId: order.id, direction: 'OUT', channel: thread.channel, route: routeOf(thread), connectionId: thread.connectionId, language: facts.language, subject: thread.subject, body: words.text,
        bodyEn: inEnglish && !inEnglish.missing.length ? inEnglish.text : null, bodyEnBy: inEnglish && !inEnglish.missing.length ? 'PERSON' : null, status: 'DRAFT', via: 'rule', runId: run.id,
      },
      select: { id: true },
    })
    await tx.messageRuleRun.update({ where: { id: run.id }, data: { messageId: message.id } })
    await recount(tx, threadId)
    return { outcome: 'draft', threadId }
  }).catch((error: unknown): Made => { if (error instanceof Released) return { outcome: 'none', stop: ['PUT_ASIDE', RELEASED] }; if (error instanceof CancelAsked) return { outcome: 'none', stop: ['CANCEL_OPEN', CANCEL_ASKED_WORDS] }; throw error })
  if (made.stop) return stop(...made.stop)
  // A question needs an hour for its answer; another message only its last moment.
  if (made.later) return made.later.getTime() + (decision.waitUntil ? MIN_ANSWER_MS : 0) > (decision.lastMoment?.getTime() ?? Infinity) ? stop('LIMIT', `Today’s limit of ${rule.dailyCap} is reached, and tomorrow is too late.`) : later(made.later)
  if (made.threadId) threadChanged(made.threadId)
  return made.outcome
}
class Released extends Error {}
class CancelAsked extends Error {}

/** Every run that is due now, the oldest first. One that breaks does not stop the others. */
export async function runDue(now = new Date()): Promise<{ drafts: number; no: number; later: number }> {
  const answer = { drafts: 0, no: 0, later: 0 }
  await settleJoined(now)
  const state = await readState()
  if (state.automation === 'OFF' || state.pausedAt) return answer
  const runs = await prisma.messageRuleRun.findMany({ where: { state: 'PLANNED', plannedFor: { lte: now } }, orderBy: [{ plannedFor: 'asc' }, { id: 'asc' }], take: 300, select: { id: true, orderId: true, ruleId: true } })
  if (!runs.length) return answer
  const rules = new Map((await prisma.messageRule.findMany({ where: { id: { in: runs.flatMap((r) => r.ruleId ?? []) }, deletedAt: null }, include: { texts: true } })).map((rule) => [rule.id, engineRule(rule)]))
  for (const run of runs) {
    try {
      const outcome = await runOne(run, rules.get(run.ruleId ?? '') ?? null, now)
      if (outcome === 'draft') answer.drafts++
      else if (outcome === 'no') answer.no++
      else if (outcome === 'later') answer.later++
    } catch (error) {
      logger.error('message-rules: a draft was not made', { runId: run.id, kind: error instanceof Error ? error.name : typeof error, code: (error as { code?: string }).code ?? null })
    }
  }
  return answer
}
