import type { Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { askTo, SIGNAL_REFUSALS, type AskTo, type FloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { CALL_LIMITS, OPEN_CALL_STATUSES, type CallRefusal } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller } from '../../../core/command'
import { answerCall } from './answer'
import { assertMayCall, contextOf, refuse } from './access'
import { readCall, type Reader } from './store'
// owr-s5-f1 (FLOOR finish audit rows 1-2): the department each asking basket stands at now (the desk card's sub line).
import type { DepartmentLook } from '@nexus/factory-domain/production/baskets/steps'
import { stepNowOf } from '../baskets/step-now'
import { basketWordsOf } from '@nexus/factory-domain/production/baskets/label'
// owr-s5-15 (W-19 (2)): an ask goes to the person the worker picked (HelpCall.askTo), else by its code.
import { asksRoutedTo } from './routing'

/**
 * The floor's asks to the designer, for S2's Design desk (owb- order workflow, S5 fl3 step 1; LF shared-asks 2026-11-28 00:36;
 * `_owb-fl-common.md` settle 5; pick C: no chat — the answer goes back as the call's resolutionNote, "An answer for you").
 *
 *   openDesignerAsks(db, { companyId, orderIds?, wall? })   the OPEN asks the designer answers of the company's sites, oldest
 *                                                           first: ASKED (sent, seen) or TAKEN (someone is on it). owr-s5-15 (lead
 *                                                           14's yes, W-19 (2)): the asks the worker sent to the Designer (any of the
 *                                                           window's five: HelpCall.askTo), and the asks that name nobody by their
 *                                                           code (ASK_LOGO, ASK_PATCH, ASK_UNCLEAR: every call sent before)
 *   takeAsk(caller, callId)                                  "I take it" = today's ON_THE_WAY step (./answer.ts)
 *   answerAsk(caller, callId, words)                         "Done — tell the worker" = today's SOLVED with resolutionNote = the
 *                                                           words the worker reads (resolution code ANSWERED)
 *
 * owr-s5-7 step 2 (LF2 shared-asks 2026-11-30 06:18; prototype office.js:79 + :91, the red card "Design not clear"):
 *
 *   openDesignerProblems(db, { companyId, orderIds?, wall? })   the OPEN problem calls of code UNCLEAR ("Design not clear", the floor's
 *                                                               problem tile) of the company's sites — the same walls and row shape
 *                                                               as the asks, plus `kind: 'PROBLEM'`, oldest first
 *   clearDesignProblem(caller, callId, body)                    "It is clear now" (POST /production/calls/:callId/clear-now): today's
 *                                                               SOLVED with resolution code CLEAR_NOW and no words (the design draws
 *                                                               one press: the worker's basket reads "Solved"); only an UNCLEAR problem
 *
 * Who answers: owr-s5-15 — the person the worker picked (HelpCall.askTo, set once), else by the code (factory-domain
 * production/baskets/signals `askTo(code, chosen)`; ./routing.ts asksRoutedTo for a list). The read takes the reader's
 * client: S2 passes its reader's db and, for a person limited to some customers, `wall` (./access.ts `callWall`: a call on
 * another customer's work order is left out). The commands check the caller with production.calls.answer and the brand wall
 * (answer.ts knownCall), as every responder's step. No person is named: the worker who asked stays out.
 */

export interface DesignerAsk {
  readonly callId: string
  readonly salesOrderId: string | null
  readonly workOrderId: string | null
  readonly bundleId: string | null
  readonly basketCode: string | null
  /** The basket's cell (its picture: ../baskets/pictures.ts) and what it is ("Race suit"); null: no basket. */
  readonly cellId: string | null
  readonly label: string | null
  readonly typeCode: FloorAskCode
  readonly to: AskTo
  /** When the worker asked (UTC ISO). */
  readonly since: string
  /** owr-s5-f1 (P fplus.js:50 ASK_STATE.cust): WITH_CUSTOMER once the office passed it to the customer (HelpCall.customerAskedAt). */
  readonly state: 'ASKED' | 'TAKEN' | 'WITH_CUSTOMER'
  /** owr-s5-f1: when the customer was asked (UTC ISO), else null. */
  readonly customerAskedAt: string | null
  /** owr-s5-f1 (P office.js:86 `STG(b.stage).short`): the department the basket stands at now; null: no basket, or none. */
  readonly department: Pick<DepartmentLook, 'number' | 'shortName' | 'tone' | 'nameI18n'> | null
}

const ASKS_MAX = 200

/** The input of the designer's reads: the company, optionally only some sales orders (the ones the reader sees), the brand wall. */
export interface DesignerCallsInput {
  readonly companyId: string
  readonly orderIds?: readonly string[] | undefined
  readonly wall?: Prisma.HelpCallWhereInput | undefined
}

/** The open help calls of the company's sites the filter picks (and of those orders, behind the wall), oldest first. */
async function openCallsOf(db: Reader, input: DesignerCallsInput, which: Prisma.HelpCallWhereInput) {
  const orders = input.orderIds ? [...new Set(input.orderIds)] : null
  if (orders !== null && orders.length === 0) return []
  const ofOrders: Prisma.HelpCallWhereInput = orders
    ? {
        OR: [
          { bundle: { is: { workOrderSize: { salesOrderLine: { is: { orderId: { in: orders } } } } } } },
          { bundleId: null, workOrder: { is: { sizes: { some: { salesOrderLine: { is: { orderId: { in: orders } } } } } } } },
        ],
      }
    : {}
  return db.helpCall.findMany({
    where: { AND: [{ status: { in: [...OPEN_CALL_STATUSES] }, station: { companyId: input.companyId } }, which, ofOrders, input.wall ?? {}] },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: ASKS_MAX,
    select: {
      id: true,
      status: true,
      sentAt: true,
      workOrderId: true,
      bundleId: true,
      type: { select: { code: true } },
      askTo: true,
      customerAskedAt: true,
      bundle: { select: { code: true, part: true, quantity: true, workOrderId: true, workOrderSizeId: true, workOrder: { select: { style: { select: { name: true } } } }, workOrderSize: { select: { salesOrderLine: { select: { orderId: true } } } } } },
      workOrder: { select: { sizes: { where: { salesOrderLineId: { not: null } }, take: 1, select: { salesOrderLine: { select: { orderId: true } } } } } },
    },
  })
}

type OpenCallRow = Awaited<ReturnType<typeof openCallsOf>>[number]

/** The row both reads give (no worker named: the one who asked stays out). */
const designerRowOf = (row: OpenCallRow) => ({
  callId: row.id,
  salesOrderId: row.bundle?.workOrderSize.salesOrderLine?.orderId ?? row.workOrder?.sizes[0]?.salesOrderLine?.orderId ?? null,
  workOrderId: row.workOrderId,
  bundleId: row.bundleId,
  basketCode: row.bundle?.code ?? null,
  since: toUtcIso(row.sentAt),
  state: row.status === 'ON_THE_WAY' ? ('TAKEN' as const) : ('ASKED' as const),
})

/** The designer's open asks of a company (optionally of some sales orders), oldest first. */
export async function openDesignerAsks(db: Reader, input: DesignerCallsInput): Promise<DesignerAsk[]> {
  const rows = (await openCallsOf(db, input, asksRoutedTo('DESIGNER'))).filter((row) => askTo(row.type.code, row.askTo) === 'DESIGNER')
  // owr-s5-f1: where each asking basket stands now (its department), read once for all of them.
  const stepNow = await stepNowOf(db, rows.flatMap((row) => (row.bundleId && row.bundle ? [{ id: row.bundleId, workOrderId: row.bundle.workOrderId }] : [])))
  return rows.map((row) => {
    const { callId, salesOrderId, workOrderId, bundleId, basketCode, since, state } = designerRowOf(row)
    const department = bundleId ? (stepNow.get(bundleId) ?? null) : null
    return {
      callId,
      salesOrderId,
      workOrderId,
      bundleId,
      basketCode,
      cellId: row.bundle?.workOrderSizeId ?? null,
      label: row.bundle ? basketWordsOf({ styleName: row.bundle.workOrder.style.name, part: row.bundle.part, quantity: row.bundle.quantity, smallParts: false }).label : null,
      typeCode: row.type.code as FloorAskCode,
      to: 'DESIGNER' as const,
      since,
      state: row.customerAskedAt !== null ? ('WITH_CUSTOMER' as const) : state,
      customerAskedAt: row.customerAskedAt ? toUtcIso(row.customerAskedAt) : null,
      // No `name` key: the walls' person-key checks read every `name` as a person's (floor-calls.pg PERSON_KEYS); its words are shortName + nameI18n.
      department: department ? { number: department.number, shortName: department.shortName, tone: department.tone, nameI18n: department.nameI18n } : null,
    }
  })
}

// ---- owr-s5-7 step 2: the floor's "Design not clear" PROBLEM on the Design desk (prototype office.js:79, :91) ----------------------

/** The problem code the designer answers ("Design not clear"; prototype core.js PROBLEMS 'unclear'). */
export const DESIGN_PROBLEM_CODE = 'UNCLEAR' as const

/** A "Design not clear" problem as the desk reads it: the ask's row shape, `kind: 'PROBLEM'`. */
export interface DesignerProblem {
  readonly kind: 'PROBLEM'
  readonly callId: string
  readonly salesOrderId: string | null
  readonly workOrderId: string | null
  readonly bundleId: string | null
  readonly basketCode: string | null
  readonly typeCode: typeof DESIGN_PROBLEM_CODE
  readonly to: AskTo
  /** When the worker told it (UTC ISO). */
  readonly since: string
  readonly state: 'ASKED' | 'TAKEN'
}

/** The open "Design not clear" problems of a company (optionally of some sales orders, behind the wall), oldest first. */
export async function openDesignerProblems(db: Reader, input: DesignerCallsInput): Promise<DesignerProblem[]> {
  const rows = await openCallsOf(db, input, { type: { code: DESIGN_PROBLEM_CODE } })
  return rows.flatMap((row) => {
    if (row.type.code !== DESIGN_PROBLEM_CODE) return []
    return [{ kind: 'PROBLEM' as const, ...designerRowOf(row), typeCode: DESIGN_PROBLEM_CODE, to: 'DESIGNER' as const }]
  })
}

/** The refusal of "It is clear now" on any other call (the floor's call refusal shape: 409 refusal/<CODE> + fix). */
export const NOT_UNCLEAR: CallRefusal = Object.freeze({ code: 'NOT_UNCLEAR', ...inWords('This call is not a "Design not clear" problem.', 'Questa chiamata non è un problema di «Disegno non chiaro».'), fix: 'Answer it from Help calls.' })

/** The resolution code "It is clear now" solves with. */
export const CLEAR_NOW = 'CLEAR_NOW'

/**
 * "It is clear now" (POST /production/calls/:callId/clear-now): today's SOLVED of an open "Design not clear" problem, resolution code
 * CLEAR_NOW, no words (the design draws one press; the worker's basket reads "Solved"). production.calls.answer and the brand wall, as
 * every responder's step (answer.ts); a call of another code is refused (NOT_UNCLEAR), an unknown one is not found.
 */
export async function clearDesignProblem(caller: CommandCaller, callId: string, body: { readonly version?: number | undefined } = {}, idempotencyKey?: string) {
  const call = isUuid(callId) ? await caller.withClient((db) => readCall(db, callId)) : null
  if (!call) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  // The brand wall before any word about the call (another customer's call is not found, whatever its code).
  assertMayCall(contextOf(caller), PRODUCTION_CALLS_ANSWER, call)
  if (call.type.code !== DESIGN_PROBLEM_CODE) refuse(NOT_UNCLEAR)
  return answerCall(caller, callId, 'SOLVED', { version: body.version, resolutionCode: CLEAR_NOW }, idempotencyKey)
}

/** The call must be an ask for the designer (else a refusal in words; an unknown call is not found). */
async function designerAsk(caller: CommandCaller, callId: string): Promise<void> {
  const call = isUuid(callId) ? await caller.withClient((db) => readCall(db, callId)) : null
  if (!call) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
  // owr-s5-15: an ask the worker sent to the Designer, or one that names nobody and goes to the designer by its code.
  if (askTo(call.type.code, call.askTo) !== 'DESIGNER') refuse(SIGNAL_REFUSALS.NOT_AN_ASK)
}

/** "I take it": today's ON_THE_WAY step of the ask (production.calls.answer, the brand wall: answer.ts). */
export async function takeAsk(caller: CommandCaller, callId: string, idempotencyKey?: string) {
  await designerAsk(caller, callId)
  return answerCall(caller, callId, 'ON_THE_WAY', {}, idempotencyKey)
}

/** The resolution code an answered ask is solved with. */
export const ASK_ANSWERED = 'ANSWERED'

/** "Done — tell the worker": today's SOLVED with the words the worker reads as "An answer for you". */
export async function answerAsk(caller: CommandCaller, callId: string, words: string, idempotencyKey?: string) {
  const answer = words.trim()
  if (answer.length === 0) refuse(SIGNAL_REFUSALS.NO_ANSWER_WORDS)
  await designerAsk(caller, callId)
  return answerCall(caller, callId, 'SOLVED', { resolutionCode: ASK_ANSWERED, resolutionNote: answer.slice(0, CALL_LIMITS.resolutionNote) }, idempotencyKey)
}
