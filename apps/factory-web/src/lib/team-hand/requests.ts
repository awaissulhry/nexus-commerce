import { z, type ZodType } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { HandReason, TakeBackRow } from './model'

/**
 * S5 N25 — the hand acts as the server takes them (apps/factory-api production/dispatch and production/onbehalf): ONE list of paths,
 * bodies and answers for the floor (floor/tasks/shared/task-api floorWrite) and the office (lib/api client). Giving and taking back
 * are online only (the server may ask "Do it anyway…"); Start for and Done for carry a client id, so a try and its retry — online or
 * from the phone's queue (`production.scan.onBehalfStart`, `production.scan.onBehalf`) — are one act.
 *
 * Every body may be sent again with `override` (the reason of "Do it anyway…"); the codes passed grow with each warning asked.
 */

export interface HandRequest<T> {
  readonly method: 'POST'
  readonly path: string
  readonly body?: Readonly<Record<string, unknown>>
  readonly schema: ZodType<T>
  readonly idempotencyKey?: string
}

const seg = (value: string): string => encodeURIComponent(value)
const passed = (override: OverrideInput | undefined) => (override ? { override } : {})

/**
 * Video build PR-11 — a person the site's skills rule WARNS about (rule "warn", the default: a missing skill, the person may still work):
 * the API asks the act's own `overrideReason` (409 `refusal/OVERRIDE_REASON_NEEDED`, people/skills/check.ts assertAssignable; kept on the
 * row with who decided; the office's dispatch board asks it in its Assign dialog). The hand acts ask it in their "Do it anyway…" window as
 * one more warning with this code; a give, a whole order, a reassign send the window's reason as `overrideReason`, and only the kit's own
 * codes in `override` (none left: no `override`). Before, the warn was said as a refusal with no way on.
 */
export const SKILL_WARN = 'OVERRIDE_REASON_NEEDED'

/** The bodies of the acts that check the person's skills (assign, reassign, a whole order): the kit's override and the warn's reason. */
const passedGive = (override: OverrideInput | undefined) => {
  if (!override?.codes.includes(SKILL_WARN)) return passed(override)
  const codes = override.codes.filter((code) => code !== SKILL_WARN)
  return { overrideReason: override.reason, ...(codes.length > 0 ? { override: { ...override, codes } } : {}) }
}

const assignmentSchema = z.object({ id: z.string(), version: z.number().int(), workerId: z.string().nullable() })

/** A give's answer: the row that holds the basket now, and who it came from (its Undo gives it back to them; null: nobody). */
export const handAssignedSchema = z.object({ assignment: assignmentSchema, backTo: z.string().nullable().optional() })
export type HandAssigned = z.infer<typeof handAssignedSchema>

export const giveBasketRequest = (workerId: string, bundleIds: readonly string[], override?: OverrideInput): HandRequest<HandAssigned> => ({
  method: 'POST',
  path: '/production/dispatch/assignments',
  body: { workerId, bundleIds, ...passedGive(override) },
  schema: handAssignedSchema,
})

/** A whole step of a work order, no basket named: every basket standing there (the Undo of a whole-step give taken back). */
export const giveStepRequest = (workerId: string, workOrderOperationId: string, override?: OverrideInput): HandRequest<HandAssigned> => ({
  method: 'POST',
  path: '/production/dispatch/assignments',
  body: { workerId, workOrderOperationId, ...passedGive(override) },
  schema: handAssignedSchema,
})

/** The Undo of a give over a give: the row goes back to the person it came from. */
export const reassignRequest = (assignment: { readonly id: string; readonly version: number }, workerId: string, override?: OverrideInput): HandRequest<HandAssigned> => ({
  method: 'POST',
  path: `/production/dispatch/assignments/${seg(assignment.id)}/reassign`,
  body: { version: assignment.version, workerId, ...passedGive(override) },
  schema: handAssignedSchema,
})

const withdrawnSchema = z.object({ removed: z.string().nullable(), assignment: assignmentSchema.nullable(), takenBack: z.array(z.string()) })
export type HandWithdrawn = z.infer<typeof withdrawnSchema>

/** Take back, any time today: the baskets named, or the whole give (a whole-step give always goes whole). */
export const takeBackRequest = (row: Pick<TakeBackRow, 'assignmentId' | 'version' | 'bundleIds'>, override?: OverrideInput): HandRequest<HandWithdrawn> => ({
  method: 'POST',
  path: `/production/dispatch/assignments/${seg(row.assignmentId)}/withdraw`,
  body: { version: row.version, ...(row.bundleIds ? { bundleIds: row.bundleIds } : {}), ...passed(override) },
  schema: withdrawnSchema,
})

const orderWithdrawnSchema = z.object({ takenBack: z.array(z.string()), left: z.array(z.string()).optional().default([]) })
export type HandOrderWithdrawn = z.infer<typeof orderWithdrawnSchema>

/**
 * A whole order back from one person (the office's window; the phone takes back what a person was given). `left`: gives of a whole step
 * that also holds another order's baskets stay, each is taken back by itself (words.ts stillWholeLine says so).
 */
export const takeBackOrderRequest = (salesOrderId: string, workerId: string, override?: OverrideInput): HandRequest<HandOrderWithdrawn> => ({
  method: 'POST',
  path: `/production/dispatch/orders/${seg(salesOrderId)}/withdraw`,
  body: { workerId, ...passed(override) },
  schema: orderWithdrawnSchema,
})

const orderGivenSchema = z.object({ groupId: z.string(), gives: z.array(z.object({ bundleIds: z.array(z.string()).optional().default([]) })), ready: z.array(z.unknown()).optional().default([]), already: z.array(z.unknown()).optional().default([]), doneHere: z.array(z.unknown()).optional().default([]) })
export type HandOrderGiven = z.infer<typeof orderGivenSchema>
/** A whole order given: how many baskets it gave, and how many it left out because they were done at their step already (the screens say both). */
export const orderGivenCounts = (answer: HandOrderGiven): { readonly given: number; readonly leftOut: number } => ({ given: answer.gives.reduce((sum, one) => sum + one.bundleIds.length, 0), leftOut: answer.doneHere.length })
/** The answer read as the screens read it (exported for tests). */
export const readOrderGiven = (value: unknown): HandOrderGiven => orderGivenSchema.parse(value)

/** A whole order to one person: every open basket of it, one act with one Undo (its group). */
export const giveOrderRequest = (salesOrderId: string, workerId: string, override?: OverrideInput): HandRequest<HandOrderGiven> => ({
  method: 'POST',
  path: `/production/dispatch/orders/${seg(salesOrderId)}/give`,
  body: { workerId, ...passedGive(override) },
  schema: orderGivenSchema,
})

const orderUndoneSchema = z.object({ undone: z.array(z.unknown()), changed: z.array(z.unknown()) })
export type HandOrderUndone = z.infer<typeof orderUndoneSchema>

export const undoGiveOrderRequest = (groupId: string): HandRequest<HandOrderUndone> => ({
  method: 'POST',
  path: `/production/dispatch/give-groups/${seg(groupId)}/undo`,
  schema: orderUndoneSchema,
})

/** What a Start for and a Done for say: the basket (by its code, as the phone's own Done: the queue names it so), its step, the person and why. */
export interface ForPersonBody extends HandReason {
  readonly code: string
  readonly workOrderOperationId: string
  readonly workerId: string
}

export const startForPayload = (input: ForPersonBody): Record<string, unknown> => ({ code: input.code, workOrderOperationId: input.workOrderOperationId, workerId: input.workerId, reasonCode: input.reasonCode, ...(input.note ? { note: input.note } : {}) })
export const doneForPayload = (input: ForPersonBody & { readonly good: number }): Record<string, unknown> => ({ ...startForPayload(input), good: input.good })

const scanAnswerSchema = z.object({ scan: z.object({ id: z.string() }).nullable().optional(), movedGroupId: z.string().nullable().optional() })
export type HandScanAnswer = z.infer<typeof scanAnswerSchema>

export const startForRequest = (input: ForPersonBody, clientScanId: string, override?: OverrideInput): HandRequest<HandScanAnswer> => ({
  method: 'POST',
  path: '/production/on-behalf/start',
  body: { ...startForPayload(input), clientScanId, ...passed(override) },
  schema: scanAnswerSchema,
  idempotencyKey: clientScanId,
})

export const doneForRequest = (input: ForPersonBody & { readonly good: number }, clientScanId: string, override?: OverrideInput): HandRequest<HandScanAnswer> => ({
  method: 'POST',
  path: '/production/on-behalf/report',
  body: { ...doneForPayload(input), clientScanId, ...passed(override) },
  schema: scanAnswerSchema,
  idempotencyKey: clientScanId,
})

const undoneSchema = z.object({ undone: z.string() })

/** The one Undo of a Start for, right after it. */
export const undoStartForRequest = (scanId: string, clientScanId: string): HandRequest<{ readonly undone: string }> => ({
  method: 'POST',
  path: `/production/on-behalf/start/${seg(scanId)}/undo`,
  body: { clientScanId },
  schema: undoneSchema,
  idempotencyKey: clientScanId,
})

/** The office's one Undo of a Done for, right after it: its report, or its move (a phone's is the scans' own: `/production/scans/:id/undo`). */
export const undoDoneForRequest = (doneId: string, clientScanId: string): HandRequest<{ readonly undone: string }> => ({
  method: 'POST',
  path: `/production/on-behalf/report/${seg(doneId)}/undo`,
  body: { clientScanId },
  schema: undoneSchema,
  idempotencyKey: clientScanId,
})

/**
 * The override of the next try: the reason given with THIS window, the codes of every warning passed so far. A whole order asks its
 * warnings step by step (the first answer lists the first step's only), so the codes grow and the reason stays.
 */
export const widerOverride = (before: OverrideInput | null, codes: readonly string[], reason: string): OverrideInput => ({ reason, codes: [...new Set([...(before?.codes ?? []), ...codes])] })
