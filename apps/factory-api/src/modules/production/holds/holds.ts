import type { WorkOrderStatus as DbWorkOrderStatus } from '@nexus/factory-db'
import { bothOf, said, inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_HOLD_LIST, type WorkOrderHoldKind } from '@nexus/factory-domain/production/holds/kinds'
// B-PR-27a: the words of a customer's pause.
import { CUSTOMER_PAUSE_REASON, plainHoldWordsOf } from '@nexus/factory-domain/production-brand/accept'
import { afterHoldEnds, customerWordsOf, liftProblems, placeProblems, productionHoldMove, unholdableWords, wordsOrNull } from '@nexus/factory-domain/production/holds/rules'
import { WORKORDERS_HOLD, WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { reasonFor, reasonWords } from '../../../platform/reasons/service'
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { waitForHolds } from '../../quality/holds/checks'
import { mayOn, officeContextOf } from '../work-orders/access'
import { bumpVersion } from '../work-orders/moves'
import { readWorkOrder, type Header, type Reader } from '../work-orders/store'
import { officeWorkOrder } from '../work-orders/work-orders'
import { lockWorkOrderRow, plainHoldReason, standingHoldsOf } from './standing'

/**
 * B-PR-21 — the plain production hold (production plan §5 "holds (one dialog)", 08-backend §4.5; R-22: ONE "Put on hold" dialog,
 * the reason picked decides the kind: a HOLD reason places today's quality hold through /quality/holds, a PRODUCTION_HOLD reason a
 * WorkOrderHold of kind PRODUCTION here; the list's Hold N opens the same dialog and, with a production reason, places one hold per
 * work order in ONE command). Office only; each work order is found through the brand wall (B-PR-03: another customer's work
 * order is "Work order not found.", as an unknown one), then workorders.hold over it (else forbidden).
 *
 *   place   a reason of the PRODUCTION_HOLD list (its note when the reason asks one), the office's note, the words the customer
 *           reads. Lock order per work order, in id order: its issue lock (an issue in flight finishes first), its gate lock
 *           ('factory.work-order-gate': scans, cuts, bundles in flight finish first), its row (FOR UPDATE, then the version
 *           read when sent); then DRAFT / RELEASED / IN_PROGRESS go ON_HOLD (held from its status; the reason's words, which
 *           the floor reads, never the note; the hold as its record), one ON_HOLD already stays held under the record it has;
 *           COMPLETED, CLOSED, CANCELLED are refused in words. The WorkOrderHold row after the work order (its guard reads the
 *           work order FOR SHARE: ours already).
 *   lift    why (one line). The work order's row first, then the quality holds being placed on it finish (their hold locks,
 *           SHARED), then the hold row: ACTIVE at the version read → LIFTED; the work order leaves ON_HOLD only when no hold names
 *           it any more — no ACTIVE quality hold of it, no other ACTIVE WorkOrderHold — else it stays held under the oldest one
 *           still standing (production/holds/rules `afterHoldEnds`, the rule quality's release and close use too). A customer's
 *           pause (BRAND) is lifted here as well: "Lift the hold" is the factory's own act (08-backend §4.6).
 *   read    the work order's plain holds, standing first, with the office's note (office only) and what the customer reads.
 *
 * `placeWorkOrderHoldsInCommand` and `liftWorkOrderHoldInCommand` run inside another command too (B-PR-27a: accepting a
 * customer's HOLD places a BRAND hold on each open work order of the order; RESUME lifts them). Events:
 * work_order_hold.placed / .lifted (ids, number, kind only), workorder.status_changed for each work order held or lifted; one
 * audit row per hold on its work order (the record's history).
 */

const sortedIds = (ids: readonly string[]): string[] => [...new Set(ids)].sort()

const refuse = (problems: readonly Issue[], words: string): never => {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : words, problems.map((problem) => ({ ...problem, path: problem.path.startsWith('body/') ? problem.path : `body/${problem.path}` })))
}

const tenantOf = (tools: Pick<CommandTools, 'context'>): string => {
  const context = tools.context
  if (!('tenantId' in context) || !context.tenantId) throw new Error('a hold command needs a tenant context')
  return context.tenantId
}

// ---- reading -----------------------------------------------------------------------------------------------------------

const HOLD_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  workOrderId: true,
  partyId: true,
  kind: true,
  reasonCode: true,
  note: true,
  brandWords: true,
  requestId: true,
  status: true,
  placedAt: true,
  placedById: true,
  liftedAt: true,
  liftedById: true,
  liftReason: true,
  version: true,
} as const

interface HoldRow {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly workOrderId: string
  readonly partyId: string | null
  readonly kind: WorkOrderHoldKind
  readonly reasonCode: string
  readonly note: string | null
  readonly brandWords: string | null
  readonly requestId: string | null
  readonly status: 'ACTIVE' | 'LIFTED'
  readonly placedAt: Date
  readonly placedById: string
  readonly liftedAt: Date | null
  readonly liftedById: string | null
  readonly liftReason: string | null
  readonly version: number
}

/** The answers' views of holds: the reason in words, the people by name (office users). */
async function holdViews(db: Reader, rows: readonly HoldRow[]) {
  if (rows.length === 0) return []
  const words = await reasonWords(db as CommandTx, PRODUCTION_HOLD_LIST)
  const people = sortedIds(rows.flatMap((row) => [row.placedById, ...(row.liftedById ? [row.liftedById] : [])]))
  const names = new Map((await db.user.findMany({ where: { id: { in: people } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const personOf = (id: string | null) => (id && names.has(id) ? { id, name: names.get(id)! } : null)
  return rows.map((row) => {
    // B-PR-27a: a customer's pause in its own words.
    const reason = plainHoldWordsOf(row, words.get(row.reasonCode)?.labelEn)
    return {
      id: row.id,
      workOrderId: row.workOrderId,
      kind: row.kind,
      status: row.status,
      reasonCode: row.reasonCode,
      reason,
      note: row.note,
      brandWords: row.brandWords,
      customerReads: customerWordsOf(row, reason),
      requestId: row.requestId,
      placedAt: toUtcIso(row.placedAt),
      placedBy: personOf(row.placedById),
      liftedAt: row.liftedAt ? toUtcIso(row.liftedAt) : null,
      liftedBy: personOf(row.liftedById),
      liftReason: row.liftReason,
      version: row.version,
    }
  })
}

/** The work order as a hold left it. */
async function heldWorkOrderOf(db: Reader, workOrderId: string) {
  const row = (await readWorkOrder(db, workOrderId))!
  return {
    id: row.id,
    number: row.number,
    status: row.status as WorkOrderStatus,
    version: row.version,
    hold:
      row.status === 'ON_HOLD'
        ? { reason: row.holdReason, at: row.heldAt ? toUtcIso(row.heldAt) : null, fromStatus: (row.heldFromStatus as WorkOrderStatus | null) ?? null, recordType: row.holdRecordType, recordId: row.holdRecordId }
        : null,
  }
}

/** GET /production/work-orders/:workOrderId/holds (workorders.view). */
export async function listWorkOrderHolds(caller: CommandCaller, workOrderId: string) {
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_VIEW)
  return caller.withClient(async (client) => {
    const rows = (await client.workOrderHold.findMany({ where: { workOrderId: workOrder.id }, select: HOLD_COLUMNS, orderBy: [{ placedAt: 'desc' }, { id: 'desc' }] })) as HoldRow[]
    const ordered = [...rows.filter((row) => row.status === 'ACTIVE'), ...rows.filter((row) => row.status !== 'ACTIVE')]
    const qualityHoldsActive = await client.qualityHold.count({ where: { status: 'ACTIVE', subjectType: 'WorkOrder', subjectIds: { has: workOrder.id } } })
    return { workOrder: await heldWorkOrderOf(client, workOrder.id), holds: await holdViews(client, ordered), qualityHoldsActive }
  })
}

/** The views of holds found by another list (its walls first), in its order: `quality/problems` reads what stands still across work orders. */
export async function listWorkOrderHoldsIn(db: Reader, holdIds: readonly string[]) {
  const rows = (await db.workOrderHold.findMany({ where: { id: { in: [...holdIds] } }, select: HOLD_COLUMNS })) as HoldRow[]
  return holdViews(db, rows)
}

// ---- place -------------------------------------------------------------------------------------------------------------

export interface PlaceWorkOrderHolds {
  readonly workOrderIds: readonly string[]
  readonly kind: WorkOrderHoldKind
  readonly reasonCode: string
  readonly note?: string | null | undefined
  readonly brandWords?: string | null | undefined
  /** BRAND: the customer's HOLD ask (B-PR-27a). PRODUCTION: none. */
  readonly requestId?: string | null | undefined
  /** One work order: its version read (else not checked). */
  readonly version?: number | undefined
  /** B-OO-005: each work order's version read (`{ [workOrderId]: version }`; one left out: not checked). */
  readonly versions?: Readonly<Record<string, number>> | undefined
}

export interface PlacedWorkOrderHold {
  readonly hold: HoldRow
  readonly workOrder: { readonly id: string; readonly number: string; readonly status: WorkOrderStatus }
  /** It went ON_HOLD now (false: it was on hold already). */
  readonly held: boolean
}

/**
 * Places one plain hold on each work order INSIDE the caller's command (the routes', or B-PR-27a's accept). The caller found each
 * work order through the brand wall first; here they are read again under their locks. Refusals in words at `body/<field>`
 * (`body/workOrderIds/<n>` for one of several).
 */
export async function placeWorkOrderHoldsInCommand(tools: CommandTools, input: PlaceWorkOrderHolds): Promise<PlacedWorkOrderHold[]> {
  const { tx, context } = tools
  if (context.audience !== 'office') throw new ForbiddenError('Work orders are put on hold in the office.', 'Gli ordini di lavoro si mettono in sospeso dall’ufficio.')
  const tenantId = tenantOf(tools)
  const problems = placeProblems(input)
  if (problems.length > 0) refuse(problems, said('The hold is not valid.', 'Il blocco non è valido.'))
  if ((input.kind === 'BRAND') !== Boolean(input.requestId)) throw new Error("a customer's hold answers its HOLD ask; a production hold none")
  const note = wordsOrNull(input.note)
  const brandWords = wordsOrNull(input.brandWords)
  // Why: an active code of the PRODUCTION_HOLD list (a customer's pause keeps the code its accept gives).
  let reasonWordsEn = input.reasonCode
  if (input.kind === 'PRODUCTION') {
    const reason = await reasonFor(tx, PRODUCTION_HOLD_LIST, input.reasonCode)
    if (!reason || !reason.active) refuse([{ path: 'reasonCode', ...inWords('Pick an active reason of the production hold list.', 'Scegli un motivo attivo dall’elenco dei blocchi di produzione.') }], said('The reason is not an active production hold reason.', 'Il motivo non è un motivo attivo dei blocchi di produzione.'))
    if (reason!.needsDetail && !note) refuse([{ path: 'note', ...inWords(`${reason!.labelEn} needs a note: say what is missing or wrong.`, `${reason!.labelIt} richiede una nota: scrivi che cosa manca o che cosa non va.`) }], said('The reason needs a note.', 'Questo motivo richiede una nota.'))
    reasonWordsEn = reason!.labelEn
  }
  // B-PR-27a: a customer's pause (its accepted HOLD ask) shows its own words, never a code (factory-domain production-brand/accept).
  if (input.kind === 'BRAND') reasonWordsEn = CUSTOMER_PAUSE_REASON.en
  const holdReason = plainHoldReason(reasonWordsEn)

  // The work orders' issue locks, then their gate locks, then their rows, each in id order; then every one is checked, then held.
  const order = sortedIds(input.workOrderIds)
  for (const id of order) await lockWorkOrderIssues(tx, tenantId, id)
  for (const id of order) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.work-order-gate', ${tenantId}::uuid, ${id}::uuid), 0))`
  const rows: Header[] = []
  for (const id of order) {
    await lockWorkOrderRow(tx, id)
    const row = await readWorkOrder(tx, id)
    if (!row) throw new NotFoundError('Work order not found.')
    rows.push(row)
  }
  // B-OO-005 (F16): every version sent is checked under the locks, before anything is written: one that changed → nothing held.
  const stale = rows.filter((row) => {
    const sent = input.versions?.[row.id]
    return sent !== undefined && sent !== row.version
  })
  if (stale.length > 0) throw staleWorkOrders(stale, input.workOrderIds)
  const refused = rows.flatMap((row) => {
    const words = unholdableWords(row.number, row.status as WorkOrderStatus)
    return words ? [words] : []
  })
  if (refused.length > 0) throw new InvalidStateError(refused.length === 1 ? refused[0]! : `${refused.length} of these work orders take no hold now. ${refused.join(' ')}`, refused.length === 1 ? undefined : `${refused.length} di questi ordini di lavoro ora non si possono mettere in sospeso. ${refused.map((words) => bothOf(words)?.it ?? words).join(' ')}`)
  const placed = new Map<string, PlacedWorkOrderHold>()
  for (const row of rows) placed.set(row.id, await placeOne(tools, row, { ...input, note, brandWords, holdReason }))
  return input.workOrderIds.map((id) => placed.get(id)!)
}

async function placeOne(
  tools: CommandTools,
  row: Header,
  input: PlaceWorkOrderHolds & { readonly note: string | null; readonly brandWords: string | null; readonly holdReason: string },
): Promise<PlacedWorkOrderHold> {
  const { tx, now } = tools
  const actorId = (tools.context as OfficeContext).actorId
  const holdId = newId()
  const move = productionHoldMove(row.status as WorkOrderStatus)
  // B-OO-005: the version read of each one (checked above), else the one work order's.
  await bumpVersion(tx, row.id, input.versions?.[row.id] ?? (input.workOrderIds.length === 1 ? input.version : undefined))
  // The work order FIRST (ON_HOLD with this hold as its record), then the hold's row.
  if (move === 'HOLD') {
    await tx.workOrder.update({
      where: { id: row.id },
      data: { status: 'ON_HOLD', heldFromStatus: row.status, heldAt: now, heldById: actorId, holdReason: input.holdReason, holdRecordType: 'WorkOrderHold', holdRecordId: holdId },
      select: { id: true },
    })
  }
  const hold = (await tx.workOrderHold.create({
    data: {
      id: holdId,
      companyId: row.companyId,
      siteId: row.siteId,
      workOrderId: row.id,
      partyId: row.partyId,
      kind: input.kind,
      reasonCode: input.reasonCode,
      note: input.note,
      brandWords: input.brandWords,
      requestId: input.requestId ?? null,
      status: 'ACTIVE',
      placedAt: now,
      placedById: actorId,
      createdAt: now,
      updatedAt: now,
      createdById: actorId,
    },
    select: HOLD_COLUMNS,
  })) as HoldRow
  tools.audit({
    action: 'production.placeHold',
    recordType: 'WorkOrder',
    recordId: row.id,
    companyId: row.companyId,
    siteId: row.siteId,
    before: { status: row.status },
    after: { holdId, kind: input.kind, reasonCode: input.reasonCode, note: input.note, brandWords: input.brandWords, requestId: input.requestId ?? null, status: 'ON_HOLD', ...(move === 'HOLD' ? { heldFromStatus: row.status, holdRecordType: 'WorkOrderHold', holdRecordId: holdId } : {}) },
    reason: input.holdReason,
  })
  tools.emit({
    type: 'work_order_hold.placed',
    subject: holdId,
    companyId: row.companyId,
    siteId: row.siteId,
    payload: { holdId, workOrderId: row.id, number: row.number, siteId: row.siteId, partyId: row.partyId, kind: input.kind, requestId: input.requestId ?? null },
  })
  if (move === 'HOLD') {
    tools.emit({ type: 'workorder.status_changed', subject: row.id, companyId: row.companyId, siteId: row.siteId, payload: { workOrderId: row.id, number: row.number, partyId: row.partyId, from: row.status, to: 'ON_HOLD' } })
  }
  return { hold, workOrder: { id: row.id, number: row.number, status: 'ON_HOLD' }, held: move === 'HOLD' }
}

export interface PlaceBody {
  readonly reasonCode: string
  readonly note?: string | null | undefined
  readonly brandWords?: string | null | undefined
  readonly version?: number | undefined
}

/** POST /production/work-orders/:workOrderId/holds (workorders.hold): a PRODUCTION hold on one work order. */
export async function placeWorkOrderHold(caller: CommandCaller, workOrderId: string, body: PlaceBody, idempotencyKey?: string) {
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_HOLD)
  const problems = placeProblems(body)
  if (problems.length > 0) refuse(problems, said('The hold is not valid.', 'Il blocco non è valido.'))
  const { result } = await command(caller, { name: 'workorders.placeHold', idempotencyKey, input: { workOrderId, ...body } }, async (tools) => {
    const [placed] = await placeWorkOrderHoldsInCommand(tools, { workOrderIds: [workOrder.id], kind: 'PRODUCTION', reasonCode: body.reasonCode, note: body.note, brandWords: body.brandWords, version: body.version })
    const [hold] = await holdViews(tools.tx, [placed!.hold])
    return { hold: hold!, workOrder: await heldWorkOrderOf(tools.tx, workOrder.id), held: placed!.held }
  })
  return result
}

export interface PlaceManyBody {
  readonly workOrderIds: readonly string[]
  readonly reasonCode: string
  readonly note?: string | null | undefined
  readonly brandWords?: string | null | undefined
  /** B-OO-005: each work order's version read (optional: Production's list sends none yet; the order page always does). */
  readonly versions?: Readonly<Record<string, number>> | undefined
}

// ---- B-OO-005 (order overview N6, F16): the bulk hold checks each version sent -------------------------------------------------
/** One or more work orders changed since they were read: 409 naming each by its number, at `body/versions/<id>`. */
function staleWorkOrders(stale: readonly Header[], asked: readonly string[]): DomainError {
  // In the order the body named them (the rows were locked in id order).
  const rows = [...stale].sort((x, y) => asked.indexOf(x.id) - asked.indexOf(y.id))
  const message =
    rows.length === 1
      ? `Work order ${rows[0]!.number} changed since you read it (now version ${rows[0]!.version}): reload it and hold again. Nothing was held.`
      : `${rows.length} of these work orders changed since you read them: ${rows.map((row) => row.number).join(', ')}. Reload them and hold again. Nothing was held.`
  return new DomainError('conflict', message, rows.map((row) => ({ path: `body/versions/${row.id}`, ...inWords(`Work order ${row.number} is now at version ${row.version}.`, `L’ordine di lavoro ${row.number} ora è alla versione ${row.version}.`) })))
}

/** A version may only name a work order of this hold. */
function versionProblems(body: Pick<PlaceManyBody, 'workOrderIds' | 'versions'>): Issue[] {
  const asked = new Set(body.workOrderIds)
  return Object.keys(body.versions ?? {})
    .filter((id) => !asked.has(id))
    .map((id) => ({ path: `versions/${id}`, ...inWords('A version only for a work order of this hold.', 'Una versione solo per un ordine di lavoro di questo blocco.') }))
}
// ---- end B-OO-005

/**
 * POST /production/work-orders/holds (workorders.hold): the list's Hold N with a production reason — one PRODUCTION hold per work
 * order, all or none. A work order the caller does not see (another customer's, another company's or site's, an unknown id) is
 * "Work order not found." at its place in the list, in the same words for each; one seen but not held by the caller's right is
 * forbidden.
 */
export async function placeWorkOrderHolds(caller: CommandCaller, body: PlaceManyBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const problems = placeProblems(body)
  const seen = new Set<string>()
  body.workOrderIds.forEach((id, index) => {
    if (seen.has(id)) problems.push({ path: `workOrderIds/${index}`, ...inWords('Name each work order once.', 'Indica ogni ordine di lavoro una volta sola.') })
    seen.add(id)
  })
  problems.push(...versionProblems(body)) // B-OO-005
  if (problems.length > 0) refuse(problems, said('The hold is not valid.', 'Il blocco non è valido.'))
  const rows = await caller.withClient(async (client) => Promise.all(body.workOrderIds.map((id) => (isUuid(id) ? readWorkOrder(client, id) : null))))
  const missing = body.workOrderIds.flatMap((_, index) => {
    const row = rows[index]
    return row && mayOn(context, WORKORDERS_VIEW, row) ? [] : [{ path: `workOrderIds/${index}`, ...inWords('Work order not found.', 'Ordine di lavoro non trovato.') }]
  })
  if (missing.length > 0) refuse(missing, said('Some of these work orders are not found.', 'Alcuni di questi ordini di lavoro non sono stati trovati.'))
  if (rows.some((row) => !mayOn(context, WORKORDERS_HOLD, row!))) throw new ForbiddenError('You put work orders on hold only where your role reaches.', 'Metti in sospeso gli ordini di lavoro solo dove arriva il tuo ruolo.')
  const { result } = await command(caller, { name: 'workorders.placeHolds', idempotencyKey, input: body }, async (tools) => {
    const placed = await placeWorkOrderHoldsInCommand(tools, { workOrderIds: body.workOrderIds, kind: 'PRODUCTION', reasonCode: body.reasonCode, note: body.note, brandWords: body.brandWords, versions: body.versions /* B-OO-005 */ })
    return {
      holds: await holdViews(tools.tx, placed.map((entry) => entry.hold)),
      workOrders: placed.map((entry) => ({ id: entry.workOrder.id, number: entry.workOrder.number, status: entry.workOrder.status, held: entry.held })),
    }
  })
  return result
}

// ---- lift --------------------------------------------------------------------------------------------------------------

export interface LiftedWorkOrderHold {
  readonly hold: HoldRow
  /** The work order left ON_HOLD now. */
  readonly lifted: boolean
  readonly stillHeldBy: { readonly quality: number; readonly production: number }
}

/**
 * Lifts one ACTIVE plain hold INSIDE the caller's command (the route's, or B-PR-27a's RESUME): the work order's row first, then
 * the quality holds being placed on it finish, then the hold row at the version read (none: as it is now); the work order leaves
 * ON_HOLD only when no hold names it any more, else it stays held under the oldest one still standing.
 */
export async function liftWorkOrderHoldInCommand(tools: CommandTools, input: { readonly workOrderId: string; readonly holdId: string; readonly reason: string; readonly version?: number | undefined }): Promise<LiftedWorkOrderHold> {
  const { tx, now, context } = tools
  if (context.audience !== 'office') throw new ForbiddenError('Holds are lifted in the office.', 'I blocchi si tolgono dall’ufficio.')
  const tenantId = tenantOf(tools)
  const problems = liftProblems(input)
  if (problems.length > 0) refuse(problems, said('Say why the hold is lifted.', 'Scrivi perché togli il blocco.'))
  const reason = input.reason.trim()
  await lockWorkOrderRow(tx, input.workOrderId)
  await waitForHolds(tx, tenantId, [input.workOrderId])
  const [locked] = await tx.$queryRaw<{ version: number; status: string; workOrderId: string }[]>`SELECT "version", "status"::text AS "status", "workOrderId" FROM "WorkOrderHold" WHERE "id" = ${input.holdId}::uuid FOR UPDATE`
  if (!locked || locked.workOrderId !== input.workOrderId) throw new NotFoundError('Hold not found.')
  if (locked.status !== 'ACTIVE') throw new InvalidStateError('This hold is lifted already: a lifted hold never changes.', 'Questo blocco è già stato tolto: un blocco tolto non cambia più.')
  if (input.version !== undefined && locked.version !== input.version) throw new StaleVersionError('WorkOrderHold', input.holdId, locked.version, input.version)
  const actorId = (context as OfficeContext).actorId
  // The hold FIRST (WorkOrder_production_holds counts the ACTIVE ones when the work order leaves ON_HOLD), then the work order.
  const hold = (await tx.workOrderHold.update({
    where: { id: input.holdId },
    data: { status: 'LIFTED', liftedAt: now, liftedById: actorId, liftReason: reason, version: { increment: 1 }, updatedAt: now },
    select: HOLD_COLUMNS,
  })) as HoldRow
  const row = (await readWorkOrder(tx, input.workOrderId))!
  const standing = await standingHoldsOf(tx, row.id)
  const next = afterHoldEnds({ workOrder: row, ended: { recordType: 'WorkOrderHold', id: hold.id }, standing })
  await bumpVersion(tx, row.id, undefined)
  if (next.action === 'REPOINT') {
    await tx.workOrder.update({ where: { id: row.id }, data: { holdRecordType: next.to.recordType, holdRecordId: next.to.id, holdReason: next.to.reason }, select: { id: true } })
  }
  if (next.action === 'LIFT') {
    const back = row.heldFromStatus as DbWorkOrderStatus
    await tx.workOrder.update({ where: { id: row.id }, data: { status: back, heldFromStatus: null, heldAt: null, heldById: null, holdReason: null, holdRecordType: null, holdRecordId: null }, select: { id: true } })
    tools.emit({ type: 'workorder.status_changed', subject: row.id, companyId: row.companyId, siteId: row.siteId, payload: { workOrderId: row.id, number: row.number, partyId: row.partyId, from: 'ON_HOLD', to: back } })
  }
  tools.audit({
    action: 'production.liftHold',
    recordType: 'WorkOrder',
    recordId: row.id,
    companyId: row.companyId,
    siteId: row.siteId,
    before: { holdId: hold.id, kind: hold.kind, status: row.status, holdRecordType: row.holdRecordType, holdRecordId: row.holdRecordId },
    after:
      next.action === 'LIFT'
        ? { status: row.heldFromStatus }
        : next.action === 'REPOINT'
          ? { status: 'ON_HOLD', holdRecordType: next.to.recordType, holdRecordId: next.to.id, holdReason: next.to.reason }
          : { status: row.status },
    reason,
  })
  tools.emit({
    type: 'work_order_hold.lifted',
    subject: hold.id,
    companyId: hold.companyId,
    siteId: hold.siteId,
    payload: { holdId: hold.id, workOrderId: row.id, number: row.number, siteId: row.siteId, partyId: hold.partyId, kind: hold.kind, requestId: hold.requestId },
  })
  const left = standing.filter((entry) => !(entry.recordType === 'WorkOrderHold' && entry.id === hold.id))
  return {
    hold,
    lifted: next.action === 'LIFT',
    stillHeldBy: { quality: left.filter((entry) => entry.recordType === 'QualityHold').length, production: left.filter((entry) => entry.recordType === 'WorkOrderHold').length },
  }
}

/** POST /production/work-orders/:workOrderId/holds/:holdId/lift (workorders.hold). */
export async function liftWorkOrderHold(caller: CommandCaller, workOrderId: string, holdId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_HOLD)
  const problems = liftProblems(body)
  if (problems.length > 0) refuse(problems, said('Say why the hold is lifted.', 'Scrivi perché togli il blocco.'))
  // A hold of another work order (another customer's among them) is as unknown as a made-up id.
  const known = await caller.withClient((client) => client.workOrderHold.findFirst({ where: { id: holdId, workOrderId: workOrder.id }, select: { id: true } }))
  if (!known) throw new NotFoundError('Hold not found.')
  const { result } = await command(caller, { name: 'workorders.liftHold', idempotencyKey, input: { workOrderId, holdId, ...body } }, async (tools) => {
    const lifted = await liftWorkOrderHoldInCommand(tools, { workOrderId: workOrder.id, holdId, reason: body.reason, version: body.version })
    const [hold] = await holdViews(tools.tx, [lifted.hold])
    return { hold: hold!, workOrder: await heldWorkOrderOf(tools.tx, workOrder.id), lifted: lifted.lifted, stillHeldBy: lifted.stillHeldBy }
  })
  return result
}

// ---- B-OO-006 (order overview N5, 13-backend §5): ONE Lift for a pause on N work orders -----------------------------------------

export interface LiftManyBody {
  readonly holds: readonly { readonly workOrderId: string; readonly holdId: string; readonly version: number }[]
  readonly reason: string
}

type LiftEntry = LiftManyBody['holds'][number]

/** Work order by work order, then hold by hold, in id order (as the customer's RESUME lifts them). */
const byWorkOrderThenHold = (x: LiftEntry, y: LiftEntry): number => (x.workOrderId < y.workOrderId ? -1 : x.workOrderId > y.workOrderId ? 1 : x.holdId < y.holdId ? -1 : x.holdId > y.holdId ? 1 : 0)

/** Holds lifted meanwhile: 409 naming each one's work order, nothing lifted. */
function liftedAlready(numbers: readonly string[]): InvalidStateError {
  return new InvalidStateError(
    numbers.length === 1
      ? `The hold on work order ${numbers[0]} is lifted already: reload it and lift again. Nothing was lifted.`
      : `${numbers.length} of these holds are lifted already: ${numbers.join(', ')}. Reload them and lift again. Nothing was lifted.`, numbers.length === 1 ? `Il blocco dell’ordine di lavoro ${numbers[0]} è già stato tolto: ricaricalo e riprova. Non è stato tolto nulla.` : `${numbers.length} di questi blocchi sono già stati tolti: ${numbers.join(', ')}. Ricaricali e riprova. Non è stato tolto nulla.`,
  )
}

/** Holds changed since they were read: 409 naming each one's work order (at `body/holds/<n>/version`), nothing lifted. */
function liftStale(stale: readonly { readonly index: number; readonly number: string; readonly version: number | null }[]): DomainError {
  const message =
    stale.length === 1
      ? `The hold on work order ${stale[0]!.number} changed since you read it: reload it and lift again. Nothing was lifted.`
      : `${stale.length} of these holds changed since you read them: ${stale.map((entry) => entry.number).join(', ')}. Reload them and lift again. Nothing was lifted.`
  return new DomainError('conflict', message, stale.map((entry) => ({ path: `body/holds/${entry.index}/version`, ...inWords(entry.version === null ? 'Read the hold again.' : `The current version is ${entry.version}.`, entry.version === null ? 'Leggi di nuovo il blocco.' : `La versione attuale è la ${entry.version}.`) })))
}

/**
 * POST /production/work-orders/holds/lift (workorders.hold over each work order): one Lift for a pause on N work orders (the order
 * page's strip "on N work orders", the one hold dialog). Each plain hold — ours or the customer's own pause (BRAND: "Lift the hold"
 * is the factory's own act, 08-backend §4.6; the customer is told "resumed" without being asked, which the dialog says) — is lifted
 * at its version read through the one lift rule (`liftWorkOrderHoldInCommand`), work order by work order in id order, in ONE
 * command: all or none. A work order the caller does not see is "Work order not found." at its place (the words of an unknown id),
 * a hold not of that work order "Hold not found." (as an unknown one); one seen but not the caller's to lift is forbidden. A hold
 * lifted meanwhile, or changed since it was read → 409 naming its work order, nothing lifted. Each work order leaves ON_HOLD only
 * when no hold names it any more; the customer reads "resumed" once, when its order is free (the keeper reads the order after the
 * act; one notice per act and order, B-OO-005).
 */
export async function liftWorkOrderHolds(caller: CommandCaller, body: LiftManyBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const problems = liftProblems(body)
  const seen = new Set<string>()
  body.holds.forEach((entry, index) => {
    if (seen.has(entry.holdId)) problems.push({ path: `holds/${index}/holdId`, ...inWords('Name each hold once.', 'Indica ogni blocco una volta sola.') })
    seen.add(entry.holdId)
  })
  if (problems.length > 0) refuse(problems, said('The lift is not valid.', 'La richiesta di togliere il blocco non è valida.'))
  const rows = await caller.withClient(async (client) => Promise.all(body.holds.map((entry) => readWorkOrder(client, entry.workOrderId))))
  const missing = body.holds.flatMap((_, index) => {
    const row = rows[index]
    return row && mayOn(context, WORKORDERS_VIEW, row) ? [] : [{ path: `holds/${index}/workOrderId`, ...inWords('Work order not found.', 'Ordine di lavoro non trovato.') }]
  })
  if (missing.length > 0) refuse(missing, said('Some of these work orders are not found.', 'Alcuni di questi ordini di lavoro non sono stati trovati.'))
  if (rows.some((row) => !mayOn(context, WORKORDERS_HOLD, row!))) throw new ForbiddenError('You lift holds only where your role reaches.', 'Togli i blocchi solo dove arriva il tuo ruolo.')
  // A hold of another work order (another customer's among them) is as unknown as a made-up id.
  const known = await caller.withClient((client) => client.workOrderHold.findMany({ where: { id: { in: body.holds.map((entry) => entry.holdId) } }, select: { id: true, workOrderId: true } }))
  const workOrderOfHold = new Map(known.map((hold) => [hold.id, hold.workOrderId]))
  const unknown = body.holds.flatMap((entry, index) => (workOrderOfHold.get(entry.holdId) === entry.workOrderId ? [] : [{ path: `holds/${index}/holdId`, ...inWords('Hold not found.', 'Blocco non trovato.') }]))
  if (unknown.length > 0) refuse(unknown, said('Some of these holds are not found.', 'Alcuni di questi blocchi non sono stati trovati.'))
  const numberOf = new Map(rows.map((row) => [row!.id, row!.number]))

  const { result } = await command(caller, { name: 'workorders.liftHolds', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    // Every hold as it is now, before any lift: one that cannot be lifted any more is named, and nothing is lifted.
    const now = new Map((await tx.workOrderHold.findMany({ where: { id: { in: body.holds.map((entry) => entry.holdId) } }, select: { id: true, status: true, version: true } })).map((hold) => [hold.id, hold]))
    const lifted = body.holds.filter((entry) => now.get(entry.holdId)?.status !== 'ACTIVE').map((entry) => numberOf.get(entry.workOrderId)!)
    if (lifted.length > 0) throw liftedAlready(lifted)
    const stale = body.holds.flatMap((entry, index) => (now.get(entry.holdId)!.version === entry.version ? [] : [{ index, number: numberOf.get(entry.workOrderId)!, version: now.get(entry.holdId)!.version }]))
    if (stale.length > 0) throw liftStale(stale)
    // Then each, under its locks (the work order's row, the quality holds being placed on it, the hold's row): checked again there.
    const done = new Map<string, LiftedWorkOrderHold>()
    for (const entry of [...body.holds].sort(byWorkOrderThenHold)) {
      const number = numberOf.get(entry.workOrderId)!
      try {
        done.set(entry.holdId, await liftWorkOrderHoldInCommand(tools, { workOrderId: entry.workOrderId, holdId: entry.holdId, reason: body.reason, version: entry.version }))
      } catch (error) {
        // Lifted or changed between the read above and its lock: named the same way (the command rolls every lift back).
        if (error instanceof StaleVersionError) throw liftStale([{ index: body.holds.indexOf(entry), number, version: null }])
        if (error instanceof InvalidStateError) throw liftedAlready([number])
        throw error
      }
    }
    const workOrderIds = [...new Set(body.holds.map((entry) => entry.workOrderId))]
    const after = new Map((await tx.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: { id: true, status: true } })).map((row) => [row.id, row.status as WorkOrderStatus]))
    return {
      holds: await holdViews(tx, body.holds.map((entry) => done.get(entry.holdId)!.hold)),
      workOrders: workOrderIds.map((id) => ({ id, number: numberOf.get(id)!, status: after.get(id)!, lifted: body.holds.some((entry) => entry.workOrderId === id && done.get(entry.holdId)!.lifted) })),
    }
  })
  return result
}
// ---- end B-OO-006
