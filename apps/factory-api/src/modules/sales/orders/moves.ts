import { DomainError, ForbiddenError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { cancelBlocksOf, cancelImpact } from '@nexus/factory-domain/sales/orders/daily'
import { followMoves, openAgainTo, promiseDayChecksAt, promiseProblems, promiseStateProblem, reversalMoves, salesOrderMachine, SHIPMENT_UNDONE, undoneMoves, type SalesOrderFacts, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_CLOSE, ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { actorOf } from '../../../core/context' // B-SA-034
import { lockOrderLines } from '../../production/work-orders/store'
// owr-ov-a5 (BLOCKS A44): the order's draft work orders cancelled with it, in the same command.
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { bumpVersion, moveInCommand as moveWorkOrderInCommand } from '../../production/work-orders/moves'
import { passChecks } from '../../../platform/overrides/overrides'
import { assertSees, mayOn, officeContextOf } from './access' // owb-of1a: assertSees (R20)
import { assertSeesPage } from './access' // owr-s2-1 O16: the order page's "not on this order"
import { impactView, readCancelFacts } from './impact'
import { cancelScheduleInCommand } from './schedule'
import { orderSettlement } from './settlement'
import { asDay, dayOrNull, lockOrder, moveFactsOf, readLines, readOrder, readOrderFacts, type OrderRow, type Reader } from './store'
import { orderView, withLinePictures, type OrderView } from './views'
// B-SA-035: the lines' pictures (read with the order, presigned after the read).
import { linePictureFiles, smallAddresses, type LinePictureFile } from '../../product/images/small-pictures'
import { piecePicturesOf, pictureViews, type BasketPicture } from '../../production/baskets/pictures'
// B-W2b-317 (PLN-173): a typed promise change writes the lines' promise history.
import { typedPromiseRowsInCommand } from '../../planning/promise-keep/typed'
// B-W2b-303: a waiting order's request withdrawn when it is cancelled.
import { withdrawPending } from '../../../platform/approvals/engine'
// B-W2b-398 (LOG-067): a delivered order's time and its terms from delivery.
import { deliveredMoveInCommand, undeliveredInCommand } from './delivered'
// B-SA-042: a cancel proposes the gap to the work orders.
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import { proposeGapsInCommand } from '../../production/work-order-changes/propose'
// B-OP-025: a promise change closes the refused re-promise's follow-up.
import { closeRefusedFollowUpsInCommand } from './still-to-do'
// B-OP-012 (order page plan N2, D1): the work orders follow the cancel in its command where the person may.
import { withAutoApply, type AutoApply, type FollowedWorkOrders } from '../../production/work-order-changes/auto'
// B-OO-003 (order overview N3): a waiting order's standing credit hold (its override request is withdrawn with the cancel).
import { creditHoldOf } from '../credit/check'
// B-OO-009 (order overview N10): the promise reason as a field (the curated code, then the office's note).
import { promiseReasonText, type PromiseReasonCode } from '@nexus/factory-domain/sales/portal-orders/promise'
import { reasonOr } from '@nexus/factory-domain/sales/amendments/reasons' // B-OL-004
import { writeQuietLine } from '../../../platform/threads/quiet-lines' // owb-of-f1a (S1's ask, po2.3): the quiet line of a promise date
import { closeRequestsInCancel } from '../change-requests/close-on-cancel' // gh-s1-cancel-requests (F8)
import { officeSees } from '../../brand-privacy/facts' // N22 (session 6)
import { orderAddressesFor } from '../../brand-privacy/mask' // N22

/**
 * The sales order's moves (B-W1-25; SAL-204: one writer per move; factory-domain sales/orders salesOrderMachine), each
 * ONE command on the order: its row locked first (store `lockOrder`, FOR UPDATE, at the version the caller read), the
 * machine's check on the facts read under that lock, then the status with its time in one row update (the
 * …_sales_guards trigger refuses a CLOSED or CANCELLED one without closedAt, a CANCELLED one without its reason), an
 * audit row per move and `sales_order.status_changed`.
 *
 *   a person (office)   promise date (orders.manage; a reason; the first promise stays), ready by hand (orders.manage; a
 *                       reason; B-OO-002, Owner D1: only once quality released every piece — the catch-up before the system's
 *                       follow; quality release is always in use), cancel (orders.manage; a reason; B-W2a-30: before
 *                       anything shipped, B-OO-003 also while waiting for a yes (its requests for a yes withdrawn with
 *                       it), with the impact check (./impact): no draft work order, no shipment being
 *                       packed, no invoice of it; the lines' work-order locks are taken first, so no work order is made
 *                       for them meanwhile; its OPEN deposit requests and payment steps are cancelled with it; what it
 *                       leaves behind is answered), close (settled: orders.manage or orders.close; not settled: a reason
 *                       AND orders.close)
 *   the system          `followOrder`: the moves the facts ask (production started, quality released everything, the
 *                       shipped quantities, a settled order that left in full closes), from the worker's handlers;
 *                       B-OO-001 (Owner D2): READY back to IN_PRODUCTION only on a release taken back (`reversal`)
 */

const today = (tools: Pick<CommandTools, 'now'>): BusinessDate => businessDate(tools.now)

/**
 * The order the office may see (else 404) and act on with `permission` (else 403). owb-of1a (R20): "may see" is orders.view, or
 * orders.view.own while the caller is on the order (access.ts assertSees → on-the-order.ts, the ONE rule).
 */
export async function officeOrder(caller: CommandCaller, orderId: string, permission: Permission = ORDERS_VIEW, options: { readonly page?: boolean } = {}): Promise<OrderRow> {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const row = await readOrder(client, orderId)
    // owr-s2-1 O16: the order PAGE (GET /sales/orders/:orderId) answers "not on this order" to a designer of its scope who is not on it.
    if (options.page && permission === ORDERS_VIEW) await assertSeesPage(client, context, row, { salesOrderId: row?.id ?? null })
    else await assertSees(client, context, permission, row, { salesOrderId: row?.id ?? null })
    return row!
  })
}

/**
 * The record as it is after a write (every write route answers it), read once the command committed: its history (the
 * promise changes) is made of the command's own audit rows, which command() writes after the work. A replayed request
 * answers the record as it is now.
 */
export async function recordAfter(caller: CommandCaller, orderId: string): Promise<OrderView> {
  // B-SA-034: the reader, so the live watch list names only the work orders it reaches.
  const context = caller.factoryContext
  const viewer = context && context.audience === 'office' ? actorOf(context) : null
  const { view, pictures, own } = await caller.withClient(async (client) => {
    const order = (await readOrder(client, orderId))!
    // B-OP-020: and the office reader, so the open requests for a yes are the ones it may see and decide.
    const whole = await orderView(client, order, businessDate(serverClock.now()), await orderSettlement().settlementOf(client, order), viewer, context && context.audience === 'office' ? context : null)
    // N22 (session 6): the factory's designer reads the order without its addresses, unless the customer's Admin shares them.
    const view = context && context.audience === 'office' ? orderAddressesFor(whole, await officeSees(client, context, order, { salesOrderId: order.id })) : whole
    // B-SA-035: each colour line's picture the reader may open (files.read), read with the order.
    return {
      view,
      pictures: viewer ? await linePictureFiles(client, viewer, view.lines) : new Map<string, LinePictureFile>(),
      // The picture its baskets show comes first: the design of the line (production/baskets/pictures.ts).
      own: viewer && holds(viewer, FILES_READ) ? await piecePicturesOf(client, view.lines.map((line) => line.id)) : new Map<string, BasketPicture>(),
    }
  })
  // B-SA-035: the small previews' addresses outside the read, one presign per distinct file.
  return pictures.size + own.size === 0 ? view : withLinePictures(view, pictures, await smallAddresses(caller, [...pictures.values()]), await pictureViews(caller, own))
}

// B-SA-001: the payload names the order's customer, the order row's own (read on the server), never a caller's value.
function statusChanged(tools: CommandTools, order: Pick<OrderRow, 'id' | 'number' | 'companyId' | 'partyId'>, from: SalesOrderStatus, to: SalesOrderStatus, by: 'person' | 'system'): void {
  tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from, to, by, partyId: order.partyId } })
}

const reasonOf = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

// ---- the promise date --------------------------------------------------------------------------------------------------

export interface PromiseInput {
  readonly version?: number | undefined
  readonly promiseDate: BusinessDate
  /** The reason as stored: B-OO-009, the route's `CODE: note` (promiseReasonText), or a caller's own words. */
  readonly reason: string
  /** Only these lines get the new promise (their own date); none: the whole order. */
  readonly lineIds?: readonly string[] | undefined
  /** owr-s4-f7 (row 33): a day in the past passes with a reason (the kit's PROMISE_DAY_PAST); absent: it is refused (409). */
  readonly override?: OverrideInput | null | undefined
}

/** B-OO-009 (order overview N10): the promise route's body — the curated reason code and/or the office's own note. */
export interface PromiseBody extends Omit<PromiseInput, 'reason'> {
  readonly reasonCode?: PromiseReasonCode | undefined
  readonly reason?: string | undefined
}

/**
 * orders.manage: a new promise date with a reason (SAL-206; the design's "Change promise date"), for the order or for
 * some of its lines. The first promise (originalPromiseDate) is never overwritten: an order promised for the first time
 * gets it set to this date, once (the trigger holds it too). Lines change only before anything shipped.
 * B-OO-009: the reason is the picked code (the customer reads its curated words) and/or the office's note (never the
 * customer's), stored as `CODE: note`. B-OL-004 (order lines plan D2): neither is fine — the automatic words are stored, and the
 * customer reads no reason for that move (factory-domain portal-orders/promise customerPromiseHistory).
 */
export async function changePromise(caller: CommandCaller, orderId: string, body: PromiseBody, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  // B-OP-025: the new date answers the customer's refusal of an earlier one — its follow-up closes in the same command (+ audit).
  const context = officeContextOf(caller)
  // B-OO-009: one stored reason for the audit row, the lines' promise rows and the closed follow-ups.
  // B-OL-004 (order lines plan D2; 18 F23): neither a code nor words — the automatic words (the customer then reads no reason).
  const reason = reasonOr('promise', promiseReasonText(body.reasonCode, body.reason))
  const change: PromiseInput = { version: body.version, promiseDate: body.promiseDate, reason, lineIds: body.lineIds, override: body.override /* owr-s4-f7 (row 33) */ }
  await command(caller, { name: 'orders.changePromise', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const done = await changePromiseInCommand(tools, order, change)
    const followUpsClosed = await closeRefusedFollowUpsInCommand(tools, context, order, done.lineIds, reason)
    // owb-of-f1a (S1 po2.3, design § 5zi F): one quiet line on the order's thread — the dates only, never the reason's words.
    // owr-s2-c6 (CHAT row 3, S1's args; P rec.js:429 "changed the promised date: 12 Dec → 19 Dec"): { from?, to } — `from` only when
    // a different day was promised before.
    await writeQuietLine(tools, { record: { type: 'SalesOrder', id: order.id }, actorId: context.actorId, eventKey: 'quiet.promiseSet', eventArgs: { to: done.promiseDate, ...(done.previous !== null && done.previous !== done.promiseDate ? { from: done.previous } : {}) } })
    return { ...done, followUpsClosed }
  })
  return { order: await recordAfter(caller, order.id) }
}

/**
 * The promise change inside a command (the route's, or B-W2b-317's re-promise accepted by sales: `history: false`, as that
 * command writes the rows per size itself). B-W2b-317 (PLN-173): the change also writes the lines' promise history
 * (PromiseRecord: the first promise kept, the new date a re-promise; planning/promise-keep/typed.ts).
 */
export async function changePromiseInCommand(tools: CommandTools, order: Pick<OrderRow, 'id' | 'number' | 'companyId'>, body: PromiseInput, options: { readonly history?: boolean; /** Said with the yes it comes with: no message of its own to the customer (`sales_order.promise_changed` is their news). */ readonly quiet?: boolean } = {}): Promise<{ orderId: string; promiseDate: BusinessDate; lineIds: string[]; previous: BusinessDate | null }> {
  const lineIds = [...(body.lineIds ?? [])]
  // owr-s2-c6: the day promised before (the order's, or the chosen lines' when they all had one day), for the chat's quiet line.
  let promisedBefore: BusinessDate | null = null
  {
    const { tx, now } = tools
    const locked = await lockOrder(tx, order.id, body.version)
    const stateProblem = promiseStateProblem(locked.status, lineIds.length > 0)
    if (stateProblem) throw new InvalidStateError(stateProblem)
    const current = (await readOrder(tx, order.id))!
    const lines = await readLines(tx, order.id)
    const problems = promiseProblems({ status: locked.status, current: dayOrNull(current.promiseDate), promiseDate: body.promiseDate, reason: body.reason, lineIds, knownLineIds: lines.map((line) => line.id), today: today(tools) })
    if (problems.length > 0) throw new ValidationError('The promise date cannot change like this.', problems)
    // owr-s4-f7 (OFFICE-ORDERS row 33): a day in the past is the kit's warning — refused (409 override/PROMISE_DAY_PAST) unless the
    // office passes it with a reason (its audit row carries `overridden`). Every caller without an override is refused, as before.
    await passChecks(tools, promiseDayChecksAt(tools.now, body.promiseDate) /* owr-s4-f7b: the ONE rule, its callers ask it too */, body.override)
    const reason = body.reason.trim()
    const original = dayOrNull(current.originalPromiseDate)
    if (lineIds.length === 0) {
      const previous = dayOrNull(current.promiseDate)
      promisedBefore = previous
      const originalPromiseDate = original ?? body.promiseDate
      await tx.salesOrder.update({ where: { id: order.id }, data: { promiseDate: asDay(body.promiseDate), ...(original === null ? { originalPromiseDate: asDay(originalPromiseDate) } : {}), updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'orders.changePromise', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { promiseDate: previous, originalPromiseDate: original }, after: { promiseDate: body.promiseDate, previous, originalPromiseDate, lineIds: [] }, reason })
      if (!options.quiet) tools.emit({ type: 'sales_order.promise_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, promiseDate: body.promiseDate, previous, lineIds: [], partyId: current.partyId /* B-SA-001: the row read under the lock */ } })
    } else {
      const chosen = lines.filter((line) => lineIds.includes(line.id))
      const before = Object.fromEntries(chosen.map((line) => [line.id, dayOrNull(line.promiseDate) ?? dayOrNull(current.promiseDate)]))
      await tx.salesOrderLine.updateMany({ where: { id: { in: lineIds }, orderId: order.id }, data: { promiseDate: asDay(body.promiseDate), updatedAt: now, version: { increment: 1 } } })
      await tx.salesOrder.update({ where: { id: order.id }, data: { updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      const previous = new Set(Object.values(before)).size === 1 ? (Object.values(before)[0] ?? null) : null
      promisedBefore = previous
      tools.audit({ action: 'orders.changePromise', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { lines: before, originalPromiseDate: original }, after: { promiseDate: body.promiseDate, previous, originalPromiseDate: original, lineIds }, reason })
      tools.emit({ type: 'sales_order.promise_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, promiseDate: body.promiseDate, previous, lineIds, partyId: current.partyId /* B-SA-001 */ } })
    }
    // B-W2b-317 (PLN-173): the lines' promise history.
    if (options.history !== false) await typedPromiseRowsInCommand(tools, { order: { ...current, status: locked.status }, lines, lineIds, promiseDate: body.promiseDate, reason })
    return { orderId: order.id, promiseDate: body.promiseDate, lineIds, previous: promisedBefore }
  }
}

// ---- ready by hand -------------------------------------------------------------------------------------------------------

/**
 * orders.manage: IN_PRODUCTION → READY by hand, with a reason (quality release, B-W1-45, moves it by itself once every
 * ordered piece is released). B-OO-002 (order overview N13, Owner D1): only once quality released every piece too — the machine's
 * READY guard reads the release under the order's lock, so a reason alone is refused (409 "… (2 of 4 released)"), the customer
 * list's bulk Mark N ready included; it is the catch-up for an order the system has not moved yet.
 */
export async function markReady(caller: CommandCaller, orderId: string, body: { readonly version?: number | undefined; readonly reason: string }, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  await command(caller, { name: 'orders.markReady', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const locked = await lockOrder(tx, order.id, body.version)
    const facts = moveFactsOf(await readOrderFacts(tx, order))
    const reason = reasonOf(body.reason)
    assertTransition(salesOrderMachine, locked.status, 'READY', { ...facts, reason })
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'READY', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { status: locked.status }, after: { status: 'READY', releasedByQuality: facts.released === true }, ...(reason ? { reason } : {}) })
    statusChanged(tools, order, locked.status, 'READY', 'person')
    return { orderId: order.id, status: 'READY' }
  })
  return { order: await recordAfter(caller, order.id) }
}

// ---- cancel ----------------------------------------------------------------------------------------------------------------

/** owr-ov-a5 (BLOCKS A44): the kit's code of an order cancelled with its draft work orders. */
export const CANCEL_DRAFT_WORK_ORDERS = 'CANCEL_DRAFT_WORK_ORDERS'
const draftsCheck = (message: string): CheckResult => ({ code: CANCEL_DRAFT_WORK_ORDERS, words: `${message} They are cancelled with the order.`, overridable: true })
/** The office person who cancels the order (orders.manage over it) cancels its drafts with it: no other right (nothing released). */
const mayCancelDrafts = (tools: Pick<CommandTools, 'context'>, order: Pick<OrderRow, 'companyId' | 'partyId'>): boolean =>
  tools.context.audience === 'office' && can(actorOf(tools.context), ORDERS_MANAGE, { companyId: order.companyId, partyId: order.partyId })

/**
 * owr-ov-a5 (BLOCKS A44; the lead's decision 12-04): a hard stop, never passed — a draft that also makes another order's lines
 * (lines of several orders of one customer may share a work order: factory-domain production/work-orders/cells.ts, B-PR-02).
 * Another order's work never changes without a word, so the whole cancel stops and names every shared draft and its other orders.
 */
export const DRAFT_WORK_ORDER_SHARED = 'DRAFT_WORK_ORDER_SHARED'
async function sharedDraftsCheck(tx: CommandTools['tx'], orderId: string, drafts: readonly { readonly id: string; readonly number?: string | null }[]): Promise<CheckResult | null> {
  if (drafts.length === 0) return null
  const cells = await tx.workOrderSize.findMany({
    where: { workOrderId: { in: drafts.map((draft) => draft.id) }, salesOrderLine: { orderId: { not: orderId } } },
    select: { workOrderId: true, salesOrderLine: { select: { order: { select: { number: true } } } } },
  })
  if (cells.length === 0) return null
  const others = new Map<string, Set<string>>()
  for (const cell of cells) {
    const number = cell.salesOrderLine?.order.number
    if (number) others.set(cell.workOrderId, (others.get(cell.workOrderId) ?? new Set<string>()).add(number))
  }
  if (others.size === 0) return null
  const named = drafts
    .filter((draft) => others.has(draft.id))
    .map((draft) => `${draft.number ?? 'A draft work order'} also makes ${[...others.get(draft.id)!].sort().join(', ')}`)
  const words = `${named.join('; ')}: take this order's lines off it, or cancel it on its own page; then cancel the order.`
  return { code: DRAFT_WORK_ORDER_SHARED, words, overridable: false }
}

/**
 * orders.manage: CONFIRMED, IN_PRODUCTION or READY → CANCELLED with a reason (B-W2a-30, SAL-211; W1 allowed only CONFIRMED
 * without released work orders); B-OO-003 (order overview N3): PENDING_APPROVAL too (factory-domain CANCEL_STATUSES). The impact check (./impact, factory-domain `cancelImpact`) is read again under the
 * order's lock and stops it at a draft work order (cancel those first: none is released for a cancelled order), a
 * shipment being packed, or an invoice of the order (a fiscal document is never deleted: a credit note is Finance's).
 * The lines' work-order locks (modules/production/work-orders `lockOrderLines`, the lock a new work order takes on them)
 * come first, then the order's row, then the work orders of its lines FOR SHARE (a release in flight finishes first and
 * is seen). Its OPEN deposit requests and OPEN payment steps are cancelled with it; what it leaves behind (open work
 * orders and the leather they cut, reserved stock, purchase orders planning counted on, a paid deposit) is named in the
 * answer and on the audit row: the people who own those decide. `confirmNumber`, when sent, must be the order's number
 * (the design's typed confirmation).
 */
export async function cancelOrder(
  caller: CommandCaller,
  orderId: string,
  body: { readonly version?: number | undefined; readonly reason: string; readonly confirmNumber?: string | undefined; /* B-SA-042 */ readonly extraOutcome?: ExtraOutcome | null | undefined; /* owr-ov-a5 (A44) */ readonly override?: OverrideInput | undefined },
  idempotencyKey?: string,
): Promise<{ order: OrderView; paidDepositRequestIds: string[]; impact: ReturnType<typeof impactView>; /* B-OP-012 */ workOrders: FollowedWorkOrders }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  if (body.confirmNumber !== undefined && body.confirmNumber.trim() !== order.number) {
    throw new ValidationError(`Type the order number ${order.number} to cancel it.`, [{ path: 'body/confirmNumber', message: `Type ${order.number} to confirm.` }])
  }
  const { result } = await withAutoApply((autoApply) => command(caller, { name: 'orders.cancel', idempotencyKey, input: { orderId, ...body } }, (tools) => cancelOrderInCommand(tools, context.tenantId, order, body, { autoApply, /* owr-ov-a5 (A44) */ drafts: { override: body.override ?? null } })))
  return { order: await recordAfter(caller, order.id), paidDepositRequestIds: result.paidDepositRequestIds, impact: result.impact, workOrders: result.workOrders }
}

/**
 * The cancel's work inside a command that is already open (the locks, the impact check under them, the move, the deposit
 * requests and payment steps): cancelOrder's own command, and B-W2b-183's accepted whole-order cancel request
 * (modules/sales/change-requests) in the same command that answers the request. The caller checked orders.manage over
 * `order` (and the typed number, when one was sent).
 */
export async function cancelOrderInCommand(
  tools: CommandTools,
  tenantId: string,
  order: OrderRow,
  body: { readonly version?: number | undefined; readonly reason: string; /* B-SA-042 */ readonly extraOutcome?: ExtraOutcome | null | undefined },
  /** B-SA-042: `later` — the caller proposes the gap to the work orders once at its end (Accept of a customer's cancel). B-OP-012: `autoApply`. */
  options: {
    readonly workOrders?: 'now' | 'later'
    readonly autoApply?: AutoApply
    /**
     * owr-ov-a5 (BLOCKS A44; the override kit): the office's own cancel (cancelOrder), and its yes to a customer's cancel (accepted from
     * the cancel's own window) — its draft work orders are cancelled with it when the person passes CANCEL_DRAFT_WORK_ORDERS with a
     * reason. Left out (the approver's no): a draft work order stops the cancel, as before.
     */
    readonly drafts?: { readonly override: OverrideInput | null }
    /** gh-s1-cancel-requests: the customer's request whose accept cancels the order — answered by that accept, not closed here. */
    readonly answering?: string | null
  } = {},
): Promise<{ orderId: string; status: 'CANCELLED'; paidDepositRequestIds: string[]; impact: ReturnType<typeof impactView>; /* B-OP-012 */ workOrders: FollowedWorkOrders }> {
  const { tx, now } = tools
  const reason = reasonOf(body.reason)
  // B-OO-003 (order overview N3): a waiting order's credit override request is taken back with it — first, before the order's
  // locks, as the approver's no always did (the approval engine locks a request before its order). A refused cancel rolls it back.
  if (order.status === 'PENDING_APPROVAL') {
    const hold = await creditHoldOf(tx, order.id)
    if (hold?.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: hold.checkId, byId: tools.context.audience === 'office' ? tools.context.actorId : null, words: `Order cancelled: ${reason ?? ''}`.slice(0, 2000) })
  }
  const lineIds = (await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } })).map((line) => line.id)
  await lockOrderLines(tx, tenantId, lineIds)
  const locked = await lockOrder(tx, order.id, body.version)
  if (lineIds.length > 0) await tx.$queryRaw`SELECT w.id FROM "WorkOrder" w WHERE w.id IN (SELECT c."workOrderId" FROM "WorkOrderSize" c WHERE c."salesOrderLineId" = ANY(${lineIds}::uuid[])) ORDER BY w.id FOR SHARE`
  let facts = await readOrderFacts(tx, order)
  let impact = cancelImpact(await readCancelFacts(tx, { id: order.id, status: locked.status, quoteVersionId: order.quoteVersionId }, facts))
  // owr-ov-a5 (BLOCKS A44; the override kit): "Cancel anyway" — the order's DRAFT work orders (nothing released: none is cut or
  // issued) cancelled with it in this command, with the person's reason; then the facts are read again, so the order still never
  // leaves a draft behind (factory-domain orders.ts CANCELLED). Released work orders stay behind as before (the impact names
  // them); every other block (shipments, invoices, the state) stays a stop.
  // Offered only when the drafts are the one thing that stops it (anything else: the refusal in words, as before).
  const draftBlock = impact.blocks.find((block) => block.code === 'DRAFT_WORK_ORDERS')
  if (draftBlock && impact.blocks.length === 1 && options.drafts && mayCancelDrafts(tools, order)) {
    // owr-ov-a5 (BLOCKS A44; the lead's decision 12-04): offered only when every draft is this order's alone; a shared one stops
    // the whole cancel (check/DRAFT_WORK_ORDER_SHARED, never passed), nothing written.
    const shared = await sharedDraftsCheck(tx, order.id, draftBlock.refs)
    await passChecks(tools, shared ? [shared] : [draftsCheck(draftBlock.message)], options.drafts.override)
    for (const ref of draftBlock.refs) {
      // As the work order's own cancel: its issue lock, then its row (version), then the move.
      await lockWorkOrderIssues(tx, tenantId, ref.id)
      await bumpVersion(tx, ref.id, undefined)
      await moveWorkOrderInCommand(tools, ref.id, 'CANCELLED', `Order ${order.number} cancelled: ${reason ?? ''}`.slice(0, 500))
    }
    facts = await readOrderFacts(tx, order)
    impact = cancelImpact(await readCancelFacts(tx, { id: order.id, status: locked.status, quoteVersionId: order.quoteVersionId }, facts))
  }
  // B-OP-040 (order page N6, lines-derived): garments of the order on a shipment of another of the customer's orders that has
  // not left (DRAFT or PACKED) come off it first, in words (a cancelled order ships nothing). The shipments made for the
  // order itself are the impact's SHIPMENT_IN_PREPARATION. Never a line of another customer (the line's FK carries partyId).
  const carriedBy = await tx.shipment.findMany({ where: { status: { in: ['DRAFT', 'PACKED'] }, salesOrderId: { not: order.id }, lines: { some: { salesOrderLine: { orderId: order.id } } } }, select: { number: true }, orderBy: { number: 'asc' } })
  if (carriedBy.length > 0) throw new InvalidStateError(`Take ${order.number}'s garments off ${carriedBy.map((row) => row.number).join(', ')} first: a cancelled order ships nothing.`)
  assertTransition(salesOrderMachine, locked.status, 'CANCELLED', { ...moveFactsOf(facts), reason, cancelBlocks: cancelBlocksOf(impact) })
  await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelReason: reason!, closedAt: now, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  // B-W2b-303 (SAL-205): a waiting order cancelled: the yes asked on it is taken back (nothing left to approve).
  if (locked.status === 'PENDING_APPROVAL') await withdrawPending(tools, { kind: 'SALES_ORDER', recordId: order.id, byId: tools.context.audience === 'office' ? tools.context.actorId : null, words: `Order cancelled: ${reason}`.slice(0, 2000) })
  // B-W2b-303 (SAL-201): the version's requests that name no order yet; one another order of the version (split from it) holds is its own.
  const requests = await tx.depositRequest.findMany({ where: { OR: [{ orderId: order.id }, ...(order.quoteVersionId ? [{ quoteVersionId: order.quoteVersionId, orderId: null }] : [])] }, select: { id: true, status: true }, orderBy: { id: 'asc' } })
  for (const request of requests.filter((row) => row.status === 'OPEN')) {
    const { count } = await tx.depositRequest.updateMany({ where: { id: request.id, status: 'OPEN' }, data: { status: 'CANCELLED', statusNote: `Order ${order.number} cancelled: ${reason}`, updatedAt: now, version: { increment: 1 } } })
    if (count === 1) tools.audit({ action: 'orders.cancelDeposit', recordType: 'DepositRequest', recordId: request.id, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'CANCELLED', orderId: order.id }, reason: reason! })
  }
  const steps = await cancelScheduleInCommand(tools, order, reason!)
  const paid = requests.filter((row) => row.status === 'PAID').map((row) => row.id)
  const view = impactView(impact)
  tools.audit({
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { status: locked.status },
    after: {
      status: 'CANCELLED',
      cancelReason: reason,
      closedAt: toUtcIso(now),
      paidDepositRequestIds: paid,
      cancelledMilestoneIds: steps,
      touches: impact.touches.map((item) => ({ code: item.code, refs: item.refs.map((ref) => ref.id) })),
      leavesBehind: impact.leavesBehind.map((item) => ({ code: item.code, refs: item.refs.map((ref) => ref.number ?? ref.id) })),
    },
    reason: reason!,
  })
  statusChanged(tools, order, locked.status, 'CANCELLED', 'person')
  // gh-s1-cancel-requests (glitch hunt 12-07, F8): the customer's change requests that still wait are answered by the cancel (REFUSED
  // with its words, a waiting counter-offer withdrawn) — none stays open on a cancelled order, none is left with no door.
  await closeRequestsInCancel(tools, order, { reason: reason ?? null, keep: options.answering ?? null })
  // B-SA-042 (P6', R1): what its open work orders still make of it is proposed to them (to nothing, never below cut); the pieces cut
  // get the outcome named, else stay production's to decide (as the impact's "work orders stay open" said before).
  // B-OP-012: and carried out where the person may (never below cut: a cut piece stays with its outcome).
  const gap = options.workOrders !== 'later' ? await proposeGapsInCommand(tools, { order: { ...order, status: 'CANCELLED' }, requestId: null, amendmentId: null, reason: reason!, extraOutcome: body.extraOutcome ?? null, requireOutcome: false, lineIds }, options.autoApply) : null
  return { orderId: order.id, status: 'CANCELLED', paidDepositRequestIds: paid, impact: view, workOrders: { applied: gap?.applied ?? [], waiting: gap?.waiting ?? [] } }
}

// ---- close -----------------------------------------------------------------------------------------------------------------

/**
 * SHIPPED or DELIVERED → CLOSED by a person (PLAN §4.7: the close command whose guard asks the settlement port; F-SA-201: the
 * machine's DELIVERED → CLOSED, so a delivered order closes as a shipped one does). Settled (every line
 * shipped, invoiced and paid): orders.manage or orders.close, no reason needed. Not settled: a reason (409 with what is
 * missing otherwise) AND orders.close (403 otherwise); the reason and what was missing stay on the audit row.
 */
export async function closeOrder(caller: CommandCaller, orderId: string, body: { readonly version?: number | undefined; readonly reason?: string | null | undefined }, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_VIEW)
  const mayManage = mayOn(context, ORDERS_MANAGE, order)
  const mayClose = mayOn(context, ORDERS_CLOSE, order)
  if (!mayManage && !mayClose) throw new ForbiddenError()
  await command(caller, { name: 'orders.close', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const locked = await lockOrder(tx, order.id, body.version)
    const settlement = await orderSettlement().settlementOf(tx, order)
    const reason = reasonOf(body.reason)
    assertTransition(salesOrderMachine, locked.status, 'CLOSED', { settlement, reason })
    if (!settlement.settled && !mayClose) throw new ForbiddenError('Closing an order that is not settled needs the right to close unsettled orders.')
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CLOSED', closedAt: now, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      recordType: 'SalesOrder',
      recordId: order.id,
      companyId: order.companyId,
      before: { status: locked.status },
      after: { status: 'CLOSED', closedAt: toUtcIso(now), settled: settlement.settled, missing: settlement.missing.map((entry) => entry.code), settlementSource: settlement.source },
      ...(reason ? { reason } : {}),
    })
    statusChanged(tools, order, locked.status, 'CLOSED', 'person')
    return { orderId: order.id, status: 'CLOSED', settled: settlement.settled }
  })
  return { order: await recordAfter(caller, order.id) }
}

// ---- open again ------------------------------------------------------------------------------------------------------------

/** The rows of an order's history that say it was closed or opened again, newest first. */
const CLOSING_ACTIONS = ['orders.close', 'orders.openAgain'] as const

/** A person opened the order again and nobody closed it since: the system leaves its closing to a person. */
async function openedByPerson(db: Reader, orderId: string): Promise<boolean> {
  const row = await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: [...CLOSING_ACTIONS] } }, orderBy: { id: 'desc' }, select: { action: true } })
  return row?.action === 'orders.openAgain'
}

/** CLOSED → where it was closed from; the history says who and why, and what the closing had said. */
async function openAgainInCommand(tools: CommandTools, order: OrderRow, reason: string, by: 'person' | 'system'): Promise<SalesOrderStatus> {
  const { deliveredAt } = await tools.tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { deliveredAt: true } })
  const to = openAgainTo({ deliveredAt })
  await tools.tx.salesOrder.update({ where: { id: order.id }, data: { status: to, closedAt: null, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, reason, before: { status: 'CLOSED', closedAt: order.closedAt ? toUtcIso(order.closedAt) : null }, after: { status: to } })
  statusChanged(tools, order, 'CLOSED', to, by)
  return to
}

/**
 * CLOSED → DELIVERED or SHIPPED by a person, with why: the way back from a closing (the app's own, or a person's). By the rights that close:
 * orders.manage or orders.close. From then on a person closes it.
 */
export async function openAgain(caller: CommandCaller, orderId: string, body: { readonly version?: number | undefined; readonly reason: string }, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_VIEW)
  if (!mayOn(context, ORDERS_MANAGE, order) && !mayOn(context, ORDERS_CLOSE, order)) throw new ForbiddenError()
  await command(caller, { name: 'orders.openAgain', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const locked = await lockOrder(tools.tx, order.id, body.version)
    if (locked.status !== 'CLOSED') throw new InvalidStateError('Only a closed order is opened again.')
    const to = await openAgainInCommand(tools, (await readOrder(tools.tx, order.id))!, reasonOf(body.reason)!, 'person')
    return { orderId: order.id, status: to }
  })
  return { order: await recordAfter(caller, order.id) }
}

/**
 * The money of a settled order was taken back (order.unsettled): an order that was closed as settled is open again by itself, and closes
 * again once the money is there. One a person closed though it was not settled stays closed: they knew.
 */
export async function openAgainUnsettled(caller: CommandCaller, orderId: string, causationId: string): Promise<boolean> {
  const wasSettled = async (db: Reader): Promise<boolean> => {
    const row = await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: { in: ['orders.close', 'orders.follow'] }, after: { path: ['status'], equals: 'CLOSED' } }, orderBy: { id: 'desc' }, select: { after: true } })
    return (row?.after as { settled?: unknown } | null)?.settled === true
  }
  const due = async (db: Reader): Promise<boolean> => {
    const order = await readOrder(db, orderId)
    return order?.status === 'CLOSED' && (await wasSettled(db)) && !(await orderSettlement().settlementOf(db, order)).settled
  }
  if (!(await caller.withClient(due))) return false
  const { result } = await command(caller, { name: 'orders.openAgainUnsettled', input: { orderId }, causationId }, async (tools) => {
    await lockOrder(tools.tx, orderId)
    if (!(await due(tools.tx))) return { opened: false }
    await openAgainInCommand(tools, (await readOrder(tools.tx, orderId))!, 'Followed: its money was taken back.', 'system')
    return { opened: true }
  })
  return result.opened
}

// ---- the system follows the facts ------------------------------------------------------------------------------------------

class NothingToFollow extends DomainError {
  constructor() {
    super('invalid_state', 'Nothing to follow.')
  }
}

/**
 * The moves the facts ask for now (factory-domain `followMoves`): CONFIRMED → IN_PRODUCTION when a work order of its lines
 * was released; → READY when quality released every ordered piece (and nothing left yet); → PARTLY_SHIPPED / SHIPPED from
 * the shipped quantities (SHIPPED back to PARTLY_SHIPPED when a shipment came back); a SHIPPED order the settlement port
 * calls settled → CLOSED. As the system (the worker's handlers) or the office; ONE command on the order (its row locked,
 * the facts read again under the lock), one audit row and one `sales_order.status_changed` (by: system) per move. Nothing
 * to do: no command at all. Safe to repeat: it moves on facts, never on the event.
 * B-OO-001 (Owner D2): `reversal` (only the quality.release_reversed handler sends it) first lets a READY order whose pieces
 * are not all released any more, with nothing shipped, go back to IN_PRODUCTION (factory-domain `reversalMoves`); no other
 * cause moves an order back.
 */
export async function followOrder(caller: CommandCaller, orderId: string, cause: { readonly what: string; readonly causationId?: string; /* B-OO-001 */ readonly reversal?: boolean; /** One of its shipments was taken back. */ readonly undone?: boolean }): Promise<{ moved: SalesOrderStatus[] }> {
  const context = caller.factoryContext
  if (!context || (context.audience !== 'system' && context.audience !== 'office')) throw new ForbiddenError()
  // B-OO-001: the move back first (a reversal only), then what the facts ask from there.
  const plan = (status: SalesOrderStatus, facts: SalesOrderFacts): SalesOrderStatus[] => {
    const back = cause.reversal === true ? reversalMoves(status, facts) : cause.undone === true ? undoneMoves(status, facts) : []
    return [...back, ...followMoves(back.at(-1) ?? status, facts)]
  }
  const planned = await caller.withClient(async (client) => {
    const order = await readOrder(client, orderId)
    if (!order) return []
    return plan(order.status, { ...moveFactsOf(await readOrderFacts(client, order), await orderSettlement().settlementOf(client, order)), openedAgain: await openedByPerson(client, orderId) })
  })
  if (planned.length === 0) return { moved: [] }
  try {
    const { result } = await command(caller, { name: 'orders.follow', input: { orderId, cause: cause.what }, ...(cause.causationId ? { causationId: cause.causationId } : {}) }, async (tools) => {
      const { tx, now } = tools
      const locked = await lockOrder(tx, orderId)
      const order = (await readOrder(tx, orderId))!
      const facts = { ...moveFactsOf(await readOrderFacts(tx, order), await orderSettlement().settlementOf(tx, order)), openedAgain: await openedByPerson(tx, orderId) }
      const moves = plan(locked.status, facts)
      if (moves.length === 0) throw new NothingToFollow()
      let from = locked.status
      if (cause.undone === true) await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${SHIPMENT_UNDONE}]::text[], ${cause.what}) AS ok`
      for (const to of moves) {
        assertTransition(salesOrderMachine, from, to, { ...facts, reason: null, ...(cause.undone === true ? { shipmentUndone: true } : {}) })
        if (from === 'DELIVERED' && to === 'SHIPPED') await undeliveredInCommand(tools, order)
        // B-W2b-398 (LOG-067): the delivery time and the terms that run from it (delivered.ts).
        const delivered = to === 'DELIVERED' ? await deliveredMoveInCommand(tools, order) : null
        await tx.salesOrder.update({ where: { id: orderId }, data: { status: to, ...(to === 'CLOSED' ? { closedAt: now } : {}), ...(delivered ? { deliveredAt: delivered.deliveredAt } : {}), ...(from === 'DELIVERED' && to === 'SHIPPED' ? { deliveredAt: null } : {}), updatedAt: now, version: { increment: 1 } }, select: { id: true } })
        tools.audit({
          recordType: 'SalesOrder',
          recordId: orderId,
          companyId: order.companyId,
          before: { status: from },
          after: { status: to, ...(to === 'CLOSED' ? { closedAt: toUtcIso(now), settled: true, settlementSource: facts.settlement?.source ?? null } : {}), ...(delivered ? { deliveredAt: toUtcIso(delivered.deliveredAt) } : {}) },
          reason: `Followed: ${cause.what}.`,
        })
        statusChanged(tools, order, from, to, 'system')
        from = to
      }
      return { moved: moves }
    })
    return result
  } catch (error) {
    if (error instanceof NothingToFollow) return { moved: [] }
    throw error
  }
}
