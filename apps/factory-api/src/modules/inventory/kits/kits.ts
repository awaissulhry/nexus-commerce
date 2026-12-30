import { ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { INVENTORY_ISSUE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { kitActions, kitHeldWords, stagingProblem, type KitAction, type KitChange } from '@nexus/factory-domain/inventory/kits/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { officeContextOf, stockContextOf } from '../ledger/access'
import { lockWorkOrderIssues, type Reader } from '../issue/store'
import { asTenantSystem } from '../../production/bundles/codes'
import { uncountedItems } from '../../planning/counted'
import { picksOf, readKits } from './store'
import { mayPick } from '../issue/picking' // B-PR-10

/**
 * Kit staging (B-W2b-15; SCM-213; follow-up Z2:04 of B-W2a-58; design warehouse.picking pk-grid "kit location", pop:pk-list
 * "Kit complete check" and "Mark kit complete (held while lines are short)"). ONE kit record per work order (WorkOrderKit,
 * its id the work order's, made by its first write): where the picked material waits, and whether a person checked it
 * complete. Office routes; a floor screen comes with the floor's kit section (W2b-5: the grants are there already).
 * B-W2b-310: stage and complete also from a floor device at the work order's site (inventory.issue; the floor holds no
 * inventory.stock.view): the work order is held by its issue lock there (the floor runtime may not lock its row), so a check
 * never races an issue; the database's WorkOrderKit_guard keeps the last word on the work order's state.
 *
 *   GET  /inventory/kits/:workOrderId            inventory.stock.view  the kit: the picks' state, place, check, actions
 *   POST /inventory/kits/:workOrderId/stage      inventory.issue       put it at a place of the site, or take it off
 *   POST /inventory/kits/:workOrderId/complete   inventory.issue       checked complete (held while a line is short)
 *   POST /inventory/kits/:workOrderId/reopen     inventory.issue       open again, with the reason (kept in the history)
 *
 * Each write is ONE command() with the version read (0 before the first write): the picks are read in it, the actions
 * judged by factory-domain inventory/kits (a held action is a 409 `kit/<CODE>` in words), the work order's audit row and
 * `inventory.kit_changed`. The database (WorkOrderKit_guard) keeps the last word: an open work order at the first write,
 * when and by whom both or neither, a place in use that is not a workshop's.
 */

const RECORD = 'WorkOrder'

interface Header {
  readonly id: string
  readonly number: string
  readonly status: string
  readonly companyId: string
  readonly siteId: string
  /** B-PR-10: its one customer (the brand wall: another customer's kit is not found). */
  readonly partyId: string | null
}

async function headerOf(db: Reader, workOrderId: string): Promise<Header | null> {
  return isUuid(workOrderId) ? db.workOrder.findUnique({ where: { id: workOrderId }, select: { id: true, number: true, status: true, companyId: true, siteId: true, partyId: true } }) : null
}

const uncountedIn = async (db: Reader, header: Pick<Header, 'id' | 'siteId'>): Promise<ReadonlySet<string>> =>
  uncountedItems(db, header.siteId, (await db.workOrderMaterial.findMany({ where: { workOrderId: header.id }, select: { itemId: true }, distinct: ['itemId'] })).map((row) => row.itemId))

/** The kit record view: the picks' state, its place and check, and what may be done now. */
async function kitRecordOf(db: Reader, header: Header, uncounted: ReadonlySet<string>) {
  const picks = await picksOf(db, header.id, uncounted)
  const fields = (await readKits(db, [header.id])).get(header.id)!
  const actions = kitActions({ workOrderStatus: header.status, lines: picks.all, short: picks.short, checked: fields.checkedAt !== null })
  return {
    workOrderId: header.id,
    number: header.number,
    workOrderStatus: header.status,
    siteId: header.siteId,
    status: picks.status,
    lines: { all: picks.all, picked: picks.picked, short: picks.short },
    location: fields.location,
    checkedAt: fields.checkedAt,
    note: fields.note,
    version: fields.version,
    actions,
  }
}

/** GET /inventory/kits/:workOrderId. */
export async function getKit(caller: CommandCaller, workOrderId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const header = await headerOf(db, workOrderId)
    if (!header || !mayPick(context, INVENTORY_STOCK_VIEW, header)) throw new NotFoundError('Work order not found.') // B-PR-10
    return { kit: await kitRecordOf(db, header, await uncountedIn(db, header)) }
  })
}

class KitHeldError extends ConflictError {
  override name = 'KitHeldError'
  override readonly issues: readonly { path: string; message: string }[]
  constructor(message: string, code: string) {
    super(message)
    this.issues = [{ path: `kit/${code}`, message }]
  }
}

interface KitWrite {
  readonly action: KitAction
  readonly change: (current: { checked: boolean; locationId: string | null }) => KitChange
  readonly version: number
  readonly data: (tools: CommandTools) => { stagingLocationId?: string | null; completedAt?: Date | null; completedById?: string | null; note?: string | null }
  readonly reason?: string
  readonly locationId?: string | null
}

async function writeKit(caller: CommandCaller, workOrderId: string, name: `inventory.${string}`, input: unknown, spec: KitWrite, idempotencyKey?: string) {
  // B-W2b-310: the office, or a floor device for stage and complete (the routes' audiences say which).
  const context = spec.action === 'reopen' ? officeContextOf(caller) : stockContextOf(caller)
  if (context.audience === 'system') throw new NotFoundError('Work order not found.')
  const floor = context.audience === 'floor'
  const seen = await caller.withClient((db) => headerOf(db, workOrderId))
  // B-PR-10: another customer's work order is not found (its site AND its customer), for the read and the write.
  if (!seen || !mayPick(context, floor ? INVENTORY_ISSUE : INVENTORY_STOCK_VIEW, seen)) throw new NotFoundError('Work order not found.')
  if (!mayPick(context, INVENTORY_ISSUE, seen)) throw new NotFoundError('Work order not found.')
  // The planning rules are not the floor's to read: the system says which materials no kit waits for.
  const uncounted = await asTenantSystem(caller, context).withClient((db) => uncountedIn(db, seen))
  const { result } = await command(caller, { name, idempotencyKey, input }, async (tools) => {
    const { tx } = tools
    // The work order's row, locked: its state cannot move under the kit's check. B-W2b-310: a floor session may not lock the
    // row (SELECT only); it takes the work order's issue lock, so the picks it reads cannot move under the check.
    if (floor) await lockWorkOrderIssues(tx, context.tenantId, seen.id)
    else await tx.$queryRaw`SELECT 1 FROM "WorkOrder" WHERE id = ${seen.id}::uuid FOR UPDATE`
    const header = (await headerOf(tx, seen.id))!
    const picks = await picksOf(tx, header.id, uncounted)
    const current = await tx.workOrderKit.findUnique({ where: { id: header.id }, select: { id: true, version: true, completedAt: true, stagingLocationId: true } })
    if ((current?.version ?? 0) !== spec.version) throw new ConflictError('The kit changed since you read it: read it again.', 'Il kit è cambiato da quando lo hai letto: rileggilo.')
    const checked = Boolean(current?.completedAt)
    const state = kitActions({ workOrderStatus: header.status, lines: picks.all, short: picks.short, checked })[spec.action]
    if (!state.allowed) throw new KitHeldError(kitHeldWords(state.held!, { number: header.number, status: header.status, ...(state.count === undefined ? {} : { count: state.count }) }), state.held!)
    if (spec.locationId) {
      const place = await tx.location.findUnique({ where: { id: spec.locationId }, select: { siteId: true, status: true, kind: true } })
      const problem = stagingProblem(place, header.siteId)
      if (problem) throw new ValidationError(problem, [{ path: 'body/locationId', message: problem }])
    }
    const data = spec.data(tools)
    if (current) {
      const changed = await tx.workOrderKit.updateMany({ where: { id: current.id, version: current.version }, data: { ...data, version: { increment: 1 }, updatedAt: tools.now } })
      if (changed.count !== 1) throw new ConflictError('The kit changed while it was saved: read it again.', 'Il kit è cambiato mentre lo salvavi: rileggilo.')
    } else {
      await tx.workOrderKit.create({ data: { id: header.id, siteId: header.siteId, workOrderId: header.id, ...data, createdAt: tools.now, updatedAt: tools.now, createdById: context.actorId }, select: { id: true } })
    }
    const after = await tx.workOrderKit.findUniqueOrThrow({ where: { id: header.id }, select: { stagingLocationId: true, completedAt: true } })
    const change = spec.change({ checked, locationId: current?.stagingLocationId ?? null })
    tools.audit({
      action: `inventory.kit${change[0]}${change.slice(1).toLowerCase()}`,
      recordType: RECORD,
      recordId: header.id,
      companyId: header.companyId,
      siteId: header.siteId,
      before: { kitPlace: current?.stagingLocationId ?? null, kitChecked: checked },
      after: { kitPlace: after.stagingLocationId, kitChecked: after.completedAt !== null },
      ...(spec.reason ? { reason: spec.reason } : {}),
    })
    tools.emit({
      type: 'inventory.kit_changed',
      subject: header.id,
      companyId: header.companyId,
      siteId: header.siteId,
      payload: { workOrderId: header.id, number: header.number, change, stagingLocationId: after.stagingLocationId, checked: after.completedAt !== null },
    })
    return { kit: await kitRecordOf(tx, header, uncounted) }
  })
  return result
}

/** POST /inventory/kits/:workOrderId/stage: the kit waits at a place of the site (or, with null, at none). */
export async function stageKit(caller: CommandCaller, workOrderId: string, body: { readonly version: number; readonly locationId: string | null }, idempotencyKey?: string) {
  return writeKit(caller, workOrderId, 'inventory.stageKit', { workOrderId, ...body }, {
    action: 'stage',
    version: body.version,
    locationId: body.locationId,
    change: () => (body.locationId ? 'STAGED' : 'UNSTAGED'),
    data: () => ({ stagingLocationId: body.locationId }),
  }, idempotencyKey)
}

/** POST /inventory/kits/:workOrderId/complete: a person checked the kit complete (every line picked in full). */
export async function completeKit(caller: CommandCaller, workOrderId: string, body: { readonly version: number; readonly note?: string | undefined }, idempotencyKey?: string) {
  // B-W2b-310: by an office user or a floor worker (the record keeps who; no answer names them).
  const context = stockContextOf(caller)
  if (context.audience === 'system') throw new NotFoundError('Work order not found.')
  return writeKit(caller, workOrderId, 'inventory.completeKit', { workOrderId, ...body }, {
    action: 'complete',
    version: body.version,
    change: () => 'COMPLETED',
    data: (tools) => ({ completedAt: tools.now, completedById: context.actorId, ...(body.note ? { note: body.note.trim() } : {}) }),
    ...(body.note ? { reason: body.note.trim() } : {}),
  }, idempotencyKey)
}

/** POST /inventory/kits/:workOrderId/reopen: a kit checked complete is open again, with the reason. */
export async function reopenKit(caller: CommandCaller, workOrderId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  return writeKit(caller, workOrderId, 'inventory.reopenKit', { workOrderId, ...body }, {
    action: 'reopen',
    version: body.version,
    change: () => 'REOPENED',
    data: () => ({ completedAt: null, completedById: null }),
    reason: body.reason.trim(),
  }, idempotencyKey)
}
