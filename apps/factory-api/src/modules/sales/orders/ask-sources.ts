import type { TaskSource } from '../../../platform/portal/tasks/sources'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 items 3 and 13): what an ORDER asks of its customer beside an approval, each one task of the
 * portal's one list (PartnerTask). Their words, who they are for and where their door opens: factory-domain portal/tasks/kinds.ts
 * TASK_ABOUT, by the same prefixes. ./asks-follow.ts keeps them in step with the facts; the portal never marks one done by hand.
 *
 *   DepositRequest:<depositRequestId>       the deposit of the order asked for and not paid yet
 *   RestRequest:<depositRequestId>          the rest before shipping asked for and not paid yet
 *   FloorAsk:<helpCallId>:<messageId>       a worker's question passed to the customer ("Ask the customer"): answered by a reply
 */
export const DEPOSIT_REQUEST_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.depositRequest', prefix: 'DepositRequest', kinds: ['PAY_INVOICE'], partnerDone: false })
export const REST_REQUEST_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.restRequest', prefix: 'RestRequest', kinds: ['PAY_INVOICE'], partnerDone: false })
export const FLOOR_ASK_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'sales.floorAsk', prefix: 'FloorAsk', kinds: ['ANSWER_MESSAGE'], partnerDone: false })

export const payRequestKey = (stepKind: 'DEPOSIT' | 'BEFORE_SHIPPING', depositRequestId: string): string => `${stepKind === 'BEFORE_SHIPPING' ? REST_REQUEST_SOURCE.prefix : DEPOSIT_REQUEST_SOURCE.prefix}:${depositRequestId}`
export const floorAskKey = (callId: string, messageId: string): string => `${FLOOR_ASK_SOURCE.prefix}:${callId}:${messageId}`
/** Every key of one call's questions (a call is asked of the customer once today; the prefix holds if that changes). */
export const floorAskKeysOf = (callId: string): string => `${FLOOR_ASK_SOURCE.prefix}:${callId}:`
/** The tasks an order's end takes with it: what the office asked by hand, and the three above. */
export const ORDER_ASK_PREFIXES: readonly string[] = Object.freeze(['Ask', DEPOSIT_REQUEST_SOURCE.prefix, REST_REQUEST_SOURCE.prefix, FLOOR_ASK_SOURCE.prefix])
