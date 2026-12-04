import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { HOLD_PASS_KINDS, PASS_CODES } from '@nexus/factory-domain/production/baskets/pass'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'

/**
 * owr-s5-c15-fold (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19; the Owner's override rule of 12-03, on the override
 * kit) — a hold passed for ONE basket, or its run let go on while its first piece waits:
 *
 *   POST /production/baskets/:bundleId/pass   floor (its own site) and office; ONE command keyed `<device>.<clientEventId>` (floor) or
 *                                             the Idempotency-Key (office)
 *
 * Without `override`: 409 `conflict` listing every stop of the basket at its step (the kit's issues): `override/QUALITY_HOLD`,
 * `override/WORK_ORDER_ON_HOLD`, `override/FIRST_PIECE_PENDING` for a reader holding that kind's right (quality.holds.pass or, in the
 * office, quality.holds.release; production.holds.pass or workorders.hold; quality.firstpiece.override), `check/…` for a stop nobody
 * passes here (`check/CUSTOMER_PAUSE`: the customer's pause, C14) or one this reader may not pass. A reader who may pass none of them:
 * 403. With `override` naming every code and a reason (3 to 500): one HoldPass per standing record, the audit row's
 * `after.overridden`, the event production.basket_hold_passed (the office is told).
 */
export const passBody = input({
  /** The phone's id for the act (A1 §3.8): one pass act, once. The office's act is keyed by its Idempotency-Key. */
  clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.').optional(),
  occurredAt: instant().optional(),
  /** The step the basket is to be worked at (the terminal's named operation); absent: the step it stands at (the basket page's). */
  workOrderOperationId: id().optional(),
  override: overrideField().optional(),
})
export type PassBody = z.infer<typeof passBody>

const passView = output({
  id: id(),
  kind: z.enum(HOLD_PASS_KINDS),
  code: z.enum([PASS_CODES.QUALITY_HOLD, PASS_CODES.WORK_ORDER_ON_HOLD, PASS_CODES.FIRST_PIECE_PENDING]),
  /** The record it passes (the quality hold, the production hold, the first piece). */
  recordId: id(),
  /** The basket it lets work; null: the whole run of a first piece. */
  bundleId: id().nullable(),
  reason: z.string(),
  givenAt: z.string(),
})

const passAnswer = output({
  bundleId: id(),
  passes: z.array(passView),
})
export type PassAnswer = z.infer<typeof passAnswer>

export const passContract = defineContract({
  params: input({ bundleId: id() }),
  body: passBody,
  response: { 201: passAnswer, 200: passAnswer },
})
