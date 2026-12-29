/**
 * Messages › Automatic — looks at new orders and writes one run for each that gets a message, or that does not, with the
 * reason. It reads the orders themselves: a signal "order created" can be lost, an order in the database cannot.
 *
 * ONE QUESTION PER ORDER, for ever: `onceKey` is unique, and it is written first. Two planners at the same moment: the second
 * insert does nothing. The parcel's wait is written in the same transaction, so the parcel cannot leave between the decision
 * and the question, also at night. A size question and an address question never both go to one buyer.
 */
import type { RuleKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { setOrderWait, type WaitKind } from '../../fulfillment/order-wait.js'
import { decide, type Decision, type NoReason } from './decide.js'
import { baseFacts, candidateWhere, ORDER_FACTS_SELECT, orderFacts, type FactOrder } from './facts.js'
import { engineHeld } from './locks.js'
import { readRules, readState, type EngineRule } from './rule-store.js'
import { ENGINE, WAIT_REASON } from './run-store.js'

/** A missing house number stops the parcel for sure, a size only perhaps: the address is asked first. */
const ORDER_OF_KINDS: readonly RuleKind[] = ['ADDRESS_CHECK', 'SIZE_CHECK', 'ORDER_RECEIVED', 'AFTER_DELIVERY']
const ASKS: readonly RuleKind[] = ['ADDRESS_CHECK', 'SIZE_CHECK']
const PAGE = 200
const MAX_ORDERS = 5_000
export const onceKeyOf = (kind: RuleKind, orderId: string) => `${kind}:${orderId}`
export const stateOfNo = (reason: NoReason): 'REFUSED' | 'SKIPPED' => (reason === 'OPTED_OUT' ? 'REFUSED' : 'SKIPPED')

/** The first rule of this kind that is about the order, and what it says. null = none is, or not yet. */
export function firstRule<R extends EngineRule>(rules: readonly R[], order: Parameters<typeof decide>[1], now: Date): { rule: R; decision: Extract<Decision, { kind: 'ASK' | 'NO' }> } | null {
  for (const rule of rules) {
    const decision = decide(rule, order, now)
    if (decision.kind === 'ASK' || decision.kind === 'NO') return { rule, decision }
  }
  return null
}

/** Writes the run (and the wait). 'none' = somebody else wrote it a moment ago. */
async function write(order: FactOrder, rule: EngineRule, decision: Extract<Decision, { kind: 'ASK' | 'NO' }>, now: Date): Promise<'planned' | 'no' | 'none'> {
  return prisma.$transaction(async (tx) => {
    // Pause all, Off and a rule's switch change these rows: they wait for this one order, and then stop its run as well.
    const on = await tx.$queryRaw<unknown[]>`SELECT s.id FROM "MessageSettings" s, "MessageRule" r WHERE r.id = ${rule.id} AND r."isOn" AND r."deletedAt" IS NULL AND s.automation <> 'OFF' AND s."pausedAt" IS NULL FOR SHARE`
    if (!on.length) return 'none'
    const onceKey = onceKeyOf(rule.kind, order.id)
    const ask = decision.kind === 'ASK' ? decision : null
    const { count } = await tx.messageRuleRun.createMany({
      data: [{
        ruleId: rule.id, kind: rule.kind, orderId: order.id, onceKey, ...(ask ? { state: 'PLANNED', orderItemId: ask.line?.itemId ?? null, plannedFor: ask.plannedFor, lastMoment: ask.lastMoment, waitUntil: ask.waitUntil }
          : { state: stateOfNo((decision as { reason: NoReason }).reason), reason: (decision as { reason: NoReason }).reason, reasonWords: (decision as { words: string }).words }),
      }],
      skipDuplicates: true,
    })
    if (!count) return 'none'
    if (!ask) return 'no'
    const run = await tx.messageRuleRun.findUniqueOrThrow({ where: { onceKey } as never, select: { id: true } })
    const skip = async (reason: NoReason, words: string) => { await tx.messageRuleRun.update({ where: { id: run.id }, data: { state: 'SKIPPED', reason, reasonWords: words, waitUntil: null } }); return 'no' as const }
    if (!ASKS.includes(rule.kind)) return 'planned'
    // The order's row: two kinds of question planned at the same moment stand in line here.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR NO KEY UPDATE`
    if (await tx.messageRuleRun.findFirst({ where: { orderId: order.id, id: { not: run.id }, kind: { in: [...ASKS] }, state: { in: ['PLANNED', 'DRAFT', 'SENT'] } }, select: { id: true } })) return skip('ASKED_ALREADY', 'This buyer gets another question already. One question per order.')
    if (!ask.waitUntil) return 'planned'
    const wait = await setOrderWait(tx, { orderId: order.id, kind: rule.kind as WaitKind, reason: WAIT_REASON[rule.kind].draft, until: ask.waitUntil, runId: run.id, actor: ENGINE, now })
    return wait.ok === false ? skip(wait.code === 'TOO_LATE' || wait.code === 'NO_SHIP_BY' || wait.code === 'AMAZON_SHIPS' || wait.code === 'HAS_LEFT' || wait.code === 'PUT_ASIDE' || wait.code === 'CANCEL_OPEN' ? wait.code : wait.code === 'BUYER_BLOCKED' ? 'PUT_ASIDE' : wait.code === 'NOT_OPEN' ? 'CLOSED' : 'HAS_LABEL', wait.words) : 'planned'
  })
}

/** One look at the new orders of the business in context. Safe at any time, twice, and by two processes at once. */
export async function planAutomatic(now = new Date()): Promise<{ on: boolean; looked: number; planned: number; no: number }> {
  const answer = { on: false, looked: 0, planned: 0, no: 0 }
  const state = await readState()
  if (state.automation === 'OFF' || state.pausedAt || engineHeld()) return answer
  const rules = (await readRules()).filter((rule) => rule.isOn)
  answer.on = true
  for (const kind of ORDER_OF_KINDS) {
    const mine = rules.filter((rule) => rule.kind === kind)
    if (!mine.length) continue
    const where = { ...candidateWhere(kind, now, Math.max(...mine.map((r) => r.delayMinutes))), channel: { in: [...new Set(mine.flatMap((r) => r.channels))] as never }, messageRuleRuns: { none: { kind } } }
    let after: string | null = null
    for (let read = 0; read < MAX_ORDERS;) {
      const orders: FactOrder[] = await prisma.order.findMany({ where, orderBy: { id: 'asc' }, take: PAGE, ...(after ? { cursor: { id: after }, skip: 1 } : {}), select: ORDER_FACTS_SELECT })
      if (!orders.length) break
      after = orders[orders.length - 1].id
      read += orders.length
      answer.looked += orders.length
      const about = orders.filter((order) => firstRule(mine, baseFacts(order, now), now))
      const facts = about.length ? await orderFacts(about, mine, now) : new Map()
      for (const order of about) {
        const hit = firstRule(mine, facts.get(order.id)!, now)
        const made = hit ? await write(order, hit.rule, hit.decision, now) : 'none'
        if (made === 'planned') answer.planned++
        else if (made === 'no') answer.no++
      }
      if (orders.length < PAGE) break
    }
  }
  return answer
}
