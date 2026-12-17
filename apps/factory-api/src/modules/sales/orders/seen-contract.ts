import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { markedAnswer, seenManyBody } from './page-contract'

/**
 * N15 (owner round 2026-12-17, Session 3 PR 2): the marks of "not read", the same for both doors (./seen.ts). `ids` of the many: the
 * rows' own ids, orders and Draft / Sent orders mixed (a row's `id` as both lists say it), at most 100; one the person does not see is
 * left out, and `marked` says how many were marked. Marking again is the same as marking once, so no Idempotency-Key is needed.
 */
export const markOrderContract = defineContract({ params: input({ orderId: id() }), response: { 200: markedAnswer } })
export const markRequestContract = defineContract({ params: input({ requestId: id() }), response: { 200: markedAnswer } })
export const markManyContract = defineContract({ body: seenManyBody, response: { 200: markedAnswer } })
