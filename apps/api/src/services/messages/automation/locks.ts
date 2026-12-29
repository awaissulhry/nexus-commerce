/**
 * Messages › Automatic — the FOUR LOCKS before a message goes to a buyer without a person. Each one alone stops it.
 *
 *   1. the page: Messages › Automatic says "Sends by itself", it is not paused, and this message does not say "Drafts first"
 *   2. the yes: an owner read the last drafts of THIS message and said yes (MessageSettings.sendYesAt and MessageRule.sendYesAt). A change of the
 *      message takes its yes away, a pause takes all of them away
 *   3. the server: a line that says 0 stops it (NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND, NEXUS_ENABLE_MESSAGE_AUTOMATION). No line is needed to start
 *   4. the way: "Answers from Nexus go out" is On for the channel (message-ways.ts)
 *
 * And only an order that came in AFTER the yes: what stood there before stays a draft. PURE but for the lines of the server, which are read at
 * each question and never kept.
 */
import { saysNo } from '../message-ways.js'

export const AUTOMATION_SWITCH = 'NEXUS_ENABLE_MESSAGE_AUTOMATION'
export const SEND_SWITCH = 'NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND'

export type Lock = 'PAGE' | 'YES' | 'SERVER' | 'WAY'
export interface LockInput {
  automation: string; sendYesAt: Date | null; pausedAt: Date | null
  rule: { isOn: boolean; mode: string; sendYesAt: Date | null }
  /** Does the channel's switch let a message out now? */
  open: boolean
}
/** The locks that are shut now; an empty list = nothing stands in the way. */
export function shutLocks({ automation, sendYesAt, pausedAt, rule, open }: LockInput): Lock[] {
  return [
    ...(automation !== 'SEND' || pausedAt || !rule.isOn || rule.mode === 'DRAFT' ? ['PAGE' as const] : []),
    ...(sendYesAt && rule.sendYesAt ? [] : ['YES' as const]),
    ...(saysNo(SEND_SWITCH) || saysNo(AUTOMATION_SWITCH) ? ['SERVER' as const] : []),
    ...(open ? [] : ['WAY' as const]),
  ]
}
/** Since when an order is there: the earliest of what Nexus and the channel say. An old order that is read in late is an old order. */
export const cameAt = (order: { createdAt: Date; purchaseDate: Date | null; paidAt: Date | null }): Date => new Date(Math.min(...[order.createdAt, order.purchaseDate, order.paidAt].flatMap((at) => (at ? [at.getTime()] : []))))
/** May this message go by itself for this order? */
export const mayGoByItself = (input: LockInput, orderCameAt: Date): boolean => shutLocks(input).length === 0 && orderCameAt >= input.sendYesAt! && orderCameAt >= input.rule.sendYesAt!

const STOPPED = 'The server of Nexus stops it. Ask the person who runs the server.'
/** Why "Sends by itself" can never be chosen now, whatever the drafts say; null = it can. */
export const sendHeld = (): string | null => (saysNo(SEND_SWITCH) || saysNo(AUTOMATION_SWITCH) ? STOPPED : null)
/** Why nothing is planned although the page is on; null = the engine runs. */
export const engineHeld = (): string | null => (saysNo(AUTOMATION_SWITCH) ? `No order is looked at. ${STOPPED}` : null)

// ── The brakes ──────────────────────────────────────────────────────
/** How many messages may go by themselves in one day when nobody said another number, and the most a person may say. */
export const DAILY_MAX = 10
export const DAILY_MOST = 200
/** On their way at the same moment: the first ones show whether the channel takes them. */
export const AT_ONCE = 5
/** So many messages of one day that did not go, or that nobody is sure about, and Nexus pauses itself. */
export const REFUSALS_A_DAY = 3
/** Never by itself outside these hours of the buyer's clock, also when a rule says more. */
export const DAY_FROM = 7
export const DAY_TO = 22
/** One that stood in the queue longer than this (the server was away) does not go any more: it is a draft for a person. */
export const LATE_MS = 15 * 60_000
export const dayHours = (rule: { sendFrom: number; sendTo: number }): { sendFrom: number; sendTo: number } => ({ sendFrom: Math.max(rule.sendFrom, DAY_FROM), sendTo: Math.min(rule.sendTo, DAY_TO) })
