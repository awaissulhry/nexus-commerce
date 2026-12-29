/**
 * Messages › Automatic — the last look before the wire, for a message that nobody pressed for. The sender (send.service.ts, `deliver`) owns the
 * message at this moment and nothing was called yet: a "no" here makes it a draft again, and the buyer gets nothing.
 *
 * "Pause all", Off and a change of the message write their word first and take the messages back second. So a message whose call has not begun
 * when somebody presses is always caught: by the taking back, or here.
 */
import type { MessageRoute, RuleKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { readRouteState } from '../message-ways.js'
import { overOf } from './decide.js'
import { baseFacts, ORDER_FACTS_SELECT } from './facts.js'
import { nextMoment } from './hours.js'
import { cameAt, dayHours, LATE_MS, mayGoByItself } from './locks.js'
import { ANSWERS_ARE_OFF } from '../send.service.js'
import { buyerWrote } from '../thread-store.js'
import { NO_CLOCK, pauseWhenRefused, WROTE_BEFORE } from './send-alone.js'
import { readState } from './rule-store.js'
import { ENGINE, stopRun } from './run-store.js'

export interface No { code: string; words: string; /** What follows once the message is a draft again. */ after?: () => Promise<unknown> }

export async function gate(message: { runId: string | null; sendAfter: Date | null; route: MessageRoute }, now = new Date()): Promise<No | null> {
  const no = (code: string, words: string, after?: No['after']): No => ({ code, words, after })
  const { runId } = message
  if (!runId) return no('NOT_ALONE', 'Nobody pressed Send for this message. Read it, then send it.')
  const stop = (reason: Parameters<typeof stopRun>[1]['reason'], words: string) => () => stopRun(runId, { reason, words, actor: ENGINE })
  // First what the order and the day say.
  const run = await prisma.messageRuleRun.findUnique({ where: { id: runId }, select: { state: true, kind: true, lastMoment: true, ruleId: true, rule: { select: { sendFrom: true, sendTo: true } }, order: { select: ORDER_FACTS_SELECT } } })
  if (!run?.rule || !run.ruleId || run.state !== 'DRAFT') return no('STOPPED', 'This message was stopped.')
  const facts = baseFacts(run.order, now)
  const over = overOf(run.kind as RuleKind, facts)
  if (over) return no(over.reason, over.words, stop(over.reason, over.words))
  if (facts.amazonShips) return no('AMAZON_SHIPS', 'Amazon ships this order now.', stop('AMAZON_SHIPS', 'Amazon ships this order now: nobody is asked.'))
  if (run.lastMoment && run.lastMoment <= now) return no('TOO_LATE', 'Too late for this message.')
  if (message.sendAfter && now.getTime() - message.sendAfter.getTime() > LATE_MS) return no('LATE', 'Nexus was away for a while, so it did not go. Read it, then send it.')
  if (facts.clockUnsure) return no('NO_CLOCK', NO_CLOCK)
  if (await buyerWrote(run.order)) return no('WROTE_BEFORE', WROTE_BEFORE)
  if (nextMoment(now, { ...dayHours(run.rule), timeZone: facts.timeZone }).getTime() > now.getTime()) return no('NIGHT', 'It is night for the buyer. Send it in the morning.')
  await pauseWhenRefused(now)
  // And last the words of a person, all read at one moment: nothing is asked between them and the wire.
  const [state, rule, way] = await Promise.all([readState(), prisma.messageRule.findFirst({ where: { id: run.ruleId, deletedAt: null }, select: { isOn: true, mode: true, sendYesAt: true } }), readRouteState(message.route)])
  if (state.pausedAt) return no('PAUSED', 'All automatic messages are paused.', stop('PAUSED', 'All automatic messages were paused. It ships as ordered.'))
  if (state.automation === 'OFF') return no('PAUSED', 'Automatic messages are off.', stop('PAUSED', 'Automatic messages were switched off. It ships as ordered.'))
  if (!rule?.isOn) return no('STOPPED', 'This message was switched off.', stop('RULE_OFF', 'This message was switched off. It ships as ordered.'))
  if (!way.open) return no('SENDING_OFF', ANSWERS_ARE_OFF)
  if (!mayGoByItself({ automation: state.automation, sendYesAt: state.sendYesAt, pausedAt: state.pausedAt, rule, open: way.open }, cameAt(run.order))) return no('NOT_ALONE', 'It does not go by itself any more. Read it, then send it.')
  return null
}
