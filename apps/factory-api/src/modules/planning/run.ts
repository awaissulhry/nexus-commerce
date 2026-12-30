import type { Prisma } from '@nexus/factory-db'
import { said, ConflictError, ForbiddenError, isDomainError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { detectExceptions } from '@nexus/factory-domain/planning/exceptions/detect'
// B-W2b-293 (MR1:01): the run on the multi-level explosion, its parts we make netted level by level.
import { planLevelled } from '@nexus/factory-domain/planning/planned-orders/multilevel'
import { peggingRowsOf } from '@nexus/factory-domain/planning/pegging/pegging'
import { PLANNING_RUN } from '@nexus/factory-domain/planning/permissions'
import { command, COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../core/command'
import { everyPartySiteFor, officeContextOf } from './access'
import type { RunView, Trigger } from './contract'
import { detectInputs, refreshExceptions } from './exceptions/refresh'
import { latestDoneRun, readPlanInputs } from './inputs'
import { unitsOf, type SiteRow } from './store'
import { fromBase, QUANTITY_SCALE, type Uom } from '@nexus/factory-domain/product/units/units'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { RUN_COLUMNS, runViewOf } from './views'
import { planWork } from './planned-orders/pass'
// B-W2b-306 (PLN-073, PLN-083, PLN-095): action messages, nothing planned in the past, the run log.
import { lateWarnings } from '@nexus/factory-domain/planning/actions/late'
import { raiseActionMessages } from './actions/messages'
import { runInputsOf } from './run-log/snapshot'
import { dropMaterialMemo } from '../production/dispatch/material-memo'

/**
 * Run the plan for a site (PLN-062; A2 SCR-055 "Run plan now"): ONE command reads the site's open orders, BOMs, work
 * orders, stock and open purchase orders in its own transaction, plans (factory-domain planning/explode), and writes
 * the run with its lines: the run is inserted RUNNING, its lines added, the site's previous DONE run SUPERSEDED and the
 * run DONE, all or nothing, with its audit rows and the event planning.run_finished. An Idempotency-Key makes a resent
 * request answer the same run.
 *
 * Two runs of one site never overlap: the command first takes the site's planning lock without waiting (a transaction
 * advisory lock): a second run while one goes is refused at once (409), never queued; a RUNNING row of the site (a run
 * the lock does not cover) refuses it too, and the …_supply_guards partial unique index ("one RUNNING run per site") is
 * the backstop. A run that fails for any other reason than a refusal is recorded as a FAILED run in a command of its
 * own (planning.run_failed), with a message that names the request, never the error: the previous plan stays.
 *
 * On demand in W1 (SCOPE PLN-062: "one MRP run on demand for open orders").
 *
 * B-W2a-22 (MRP every day): the run also reads the site's ACTIVE reservations, item parameters and approved sources
 * (./inputs), carries the firm planned orders of the run it supersedes (PLN-075: a firm OPEN line becomes a line of this
 * run with the same firm columns, its quantity netted as planned supply by its date), writes the pegging of every line
 * (PLN-071: RequirementPegging, append-only, createMany in this transaction) and refreshes the site's exception list
 * (PLN-193: ./exceptions/refresh). The scheduler runs it every night at the site's PlanningSettings.scheduledRunTime
 * (./nightly, trigger SCHEDULED, as the tenant's system).
 *
 * B-W2b-306 (MRP you can trust): a line planned for one order line alone carries its hard peg (PLN-072); the planned work
 * pass runs before the run is DONE and keeps a planner's protected fields, rewriting the rest (PLN-076), never dating
 * anything before today (PLN-083: late demand starts today, with a LATE warning per order line); the run raises its action
 * messages on existing orders (PLN-073: ./actions/messages) and writes its log with it (PLN-095: PlanningRun.inputs, what
 * it read and the plan's value of every protected field; ./run-log).
 */

/** A run may take longer than an everyday command (it reads the whole site); still bounded. */
let runTimeoutMs = 60_000

/** Tests only: a shorter limit, to see a run fail. `undefined` restores the default. */
export function usePlanningRunTimeout(ms: number | undefined): void {
  runTimeoutMs = ms ?? 60_000
}

/** The site's planning lock, without waiting: true when taken (held until the transaction ends). */
const lockSite = async (tools: CommandTools, tenantId: string, siteId: string): Promise<boolean> => {
  const rows = await tools.tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.planning-run', ${tenantId}::uuid, ${siteId}::uuid), 0)) AS locked`
  return rows[0]?.locked === true
}

const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'
const dateOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

async function work(tools: CommandTools, site: SiteRow, note: string | null, trigger: Trigger): Promise<{ run: RunView }> {
  /** A carried firm quantity said in the line's unit (half up; never 0). */
  const firmIn = (baseQuantity: string, line: { itemId: string; suggestedUom: Uom }): string => {
    const item = inputs.items.find((entry) => entry.id === line.itemId)!
    const value = fromBase(baseQuantity, line.suggestedUom, unitsOf(item), { scale: QUANTITY_SCALE, rounding: 'HALF_UP' })
    return (value.gt(0) ? value : new Dec('0.0001')).toFixed(QUANTITY_SCALE)
  }
  const { tx, now, context } = tools
  if (context.audience !== 'office' && !(context.audience === 'system' && trigger !== 'MANUAL')) throw new ForbiddenError()
  const actorId = context.audience === 'office' ? context.actorId : null
  if (!(await lockSite(tools, context.tenantId, site.id))) throw new ConflictError('A planning run of this site is going; two runs never overlap. Look at its plan when it is done.', 'È già in corso una pianificazione di questo stabilimento, e due insieme non vanno. Guarda il suo piano quando è finita.')
  const running = await tx.planningRun.findFirst({ where: { siteId: site.id, status: 'RUNNING' }, select: { startedAt: true } })
  if (running) throw new ConflictError(`A planning run of this site is going since ${toUtcIso(running.startedAt)}; two runs never overlap.`, `È già in corso una pianificazione di questo stabilimento, dalle ${toUtcIso(running.startedAt)}: due insieme non vanno.`)
  // The plan this run supersedes: its firm planned orders are carried.
  const previous = await latestDoneRun(tx, site.id)

  const runId = newId()
  try {
    await tx.planningRun.create({
      data: { id: runId, companyId: site.companyId, siteId: site.id, trigger, status: 'RUNNING', startedAt: now, note, createdById: actorId },
      select: { id: true },
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError('A planning run of this site is going; two runs never overlap.', 'È già in corso una pianificazione di questo stabilimento: due insieme non vanno.')
    throw error
  }

  // ---- the inputs, in this transaction -------------------------------------------------------------------------------
  const runDate = businessDate(now, site.timezone)
  const inputs = await readPlanInputs(tx, site, runDate, previous?.id ?? null)
  const plan = planLevelled(inputs.input, inputs.garments)

  // ---- the run's lines (a carried firm planned order with its firm columns), their pegging ----------------------------
  const idOf = new Map(plan.requirements.map((line) => [line.seq, newId()]))
  if (plan.requirements.length > 0) {
    await tx.materialRequirement.createMany({
      data: plan.requirements.map((line, index) => {
        const carried = plan.netting[index]!.carried
        return {
          id: idOf.get(line.seq)!,
          siteId: site.id,
          runId,
          seq: line.seq,
          itemId: line.itemId,
          itemColourId: line.itemColourId,
          action: line.action,
          uom: line.uom,
          grossQuantity: line.grossQuantity,
          usableStock: line.usableStock,
          heldStock: line.heldStock,
          onOrder: line.onOrder,
          netQuantity: line.netQuantity,
          suggestedQuantity: line.suggestedQuantity,
          suggestedUom: line.suggestedUom,
          needDate: dateOf(line.needDate),
          supplierId: line.supplierId,
          sources: line.sources as unknown as Prisma.InputJsonValue,
          // B-W2b-306 (PLN-072): a line planned for one order line alone (its hard peg, carried).
          ...(line.reservedFor?.partyId ? { orderSpecific: true, reservedForLineId: line.reservedFor.orderLineId, reservedForPartyId: line.reservedFor.partyId } : {}),
          ...(carried
            ? {
                // In the line's unit (the firm order's own, unless the material no longer converts it).
                firmQuantity: carried.uom === line.suggestedUom ? carried.quantity : firmIn(carried.baseQuantity, line),
                firmBaseQuantity: carried.baseQuantity,
                firmDate: dateOf(carried.date),
                firmSupplierId: line.action === 'BUY' ? carried.supplierId : null,
                firmedAt: carried.firmedAt,
                firmedById: carried.firmedById,
                // B-W2b-20: the line it carries (the DB keeps a carried line firm at insert; it may be made planned
                // again later, keeping this as its history). Only of the same action: when the site's parameters
                // switched make or buy since, the DB's rule (same material, colour and action) does not hold.
                ...(carried.action === line.action ? { firmCarriedFromId: carried.requirementId } : {}),
              }
            : {}),
          createdAt: now,
          updatedAt: now,
          createdById: actorId,
        }
      }),
    })
    const pegging = plan.requirements.flatMap((line, index) =>
      peggingRowsOf(plan.netting[index]!.pegging, line.needDate).map((row) => ({
        id: newId(),
        siteId: site.id,
        runId,
        requirementId: idOf.get(line.seq)!,
        seq: row.seq,
        demandKind: row.demandKind,
        salesOrderLineId: row.salesOrderLineId,
        partyId: row.partyId,
        size: row.size,
        workOrderId: row.workOrderId,
        demandDate: dateOf(row.demandDate),
        quantity: row.quantity,
        supplyKind: row.supplyKind,
        reservationId: row.reservationId,
        purchaseOrderLineId: row.purchaseOrderLineId,
        supplyDate: row.supplyDate ? dateOf(row.supplyDate) : null,
        createdAt: now,
        createdById: actorId,
      })),
    )
    if (pegging.length > 0) await tx.requirementPegging.createMany({ data: pegging })
  }
  const older = await tx.planningRun.findMany({ where: { siteId: site.id, status: 'DONE' }, select: { id: true, companyId: true } })
  for (const run of older) {
    await tx.planningRun.update({ where: { id: run.id }, data: { status: 'SUPERSEDED', version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'planning.run', recordType: 'PlanningRun', recordId: run.id, companyId: run.companyId, siteId: site.id, before: { status: 'DONE' }, after: { status: 'SUPERSEDED', supersededBy: runId } })
  }
  // ---- B-W2b-293: the make and subcontract pass (planned work orders and planned subcontract orders) ----------------------
  // B-W2b-306: before the run is DONE, so its log (PlanningRun.inputs, frozen with the run) keeps the plan's values of the
  // protected fields, and the action messages read the pass.
  const planned = await planWork(tools, site, runId, inputs, runDate)
  const detected = await detectInputs(tools, site, inputs, plan, runDate)
  // ---- B-W2b-306 (PLN-073): the action messages on existing orders ---------------------------------------------------------
  const actions = await raiseActionMessages(tools, site, runId, runDate, { inputs, materials: detected.materials, requirementIdOf: (seq) => idOf.get(seq)!, protectedRows: planned.protectedRows })
  // ---- B-W2b-306 (PLN-083): late demand starts today; one LATE warning per order line ----------------------------------------
  const readyOf = new Map<string, string>()
  for (const entry of planned.late) if (!readyOf.has(entry.orderLineId) || readyOf.get(entry.orderLineId)! < entry.readyDate) readyOf.set(entry.orderLineId, entry.readyDate)
  const late = lateWarnings(inputs.input.orderLines.map((line) => ({ line, readyDate: readyOf.get(line.orderLineId) ?? null })), runDate)
  const warnings = [...inputs.demand.unplaced, ...plan.warnings, ...late]
  // ---- B-W2b-306 (PLN-095): the run log --------------------------------------------------------------------------------------
  const logged = await runInputsOf(tools, site, { runDate, inputs, orderLinesPlanned: plan.orderLines, passes: plan.passes, lateOrderLines: late.length, pass: planned, protectedPlan: planned.protectedPlan })
  const done = await tx.planningRun.update({
    where: { id: runId },
    data: { status: 'DONE', finishedAt: now, orderLines: plan.orderLines, warnings: warnings as unknown as Prisma.InputJsonValue, inputs: logged as unknown as Prisma.InputJsonValue },
    select: RUN_COLUMNS,
  })

  // ---- the exception list of this run (PLN-193) -----------------------------------------------------------------------
  const conditions = detectExceptions({
    runDate,
    ...detected,
    purchaseOf: (lineId) => {
      const line = inputs.purchases.find((purchase) => purchase.purchaseOrderLineId === lineId)
      return line ? { purchaseOrderId: line.purchaseOrderId, purchaseOrderNumber: line.purchaseOrderNumber } : undefined
    },
  })
  const exceptions = await refreshExceptions(tools, site, runId, conditions, (seq) => (seq === null ? null : (idOf.get(seq) ?? null)))

  const short = plan.requirements.filter((line) => line.netQuantity !== '0.0000').length
  const carried = plan.netting.flatMap((entry) => (entry.carried ? [{ from: entry.carried.requirementId, to: idOf.get(entry.seq)! }] : []))
  tools.audit({
    recordType: 'PlanningRun',
    recordId: runId,
    companyId: site.companyId,
    siteId: site.id,
    after: {
      status: 'DONE',
      trigger,
      orderLines: plan.orderLines,
      requirements: plan.requirements.length,
      short,
      warnings: warnings.length,
      superseded: older.map((run) => run.id),
      carried,
      exceptions,
      // B-W2b-293: the planned work and subcontract orders the run wrote.
      plannedWorkOrders: { added: planned.added, moved: planned.moved, removed: planned.removed, kept: planned.kept, sizeRunRule: planned.sizeRunRule, followed: planned.followed, unclaimed: planned.unclaimed, levelled: planned.levelled /* B-W2b-GB29 (G219) */ },
      // B-W2b-306 (PLN-073): the action messages it raised.
      actionMessages: actions,
    },
  })
  tools.emit({
    type: 'planning.run_finished',
    subject: runId,
    companyId: site.companyId,
    siteId: site.id,
    payload: { runId, siteId: site.id, trigger, orderLines: plan.orderLines, requirements: plan.requirements.length, short, warnings: warnings.length, supersededRunId: older[0]?.id ?? null },
  })
  tools.emit({ type: 'planning.exceptions_found', subject: runId, companyId: site.companyId, siteId: site.id, payload: { runId, siteId: site.id, ...exceptions } })
  return { run: runViewOf(done, { requirements: plan.requirements.length, short }) }
}

/** planning.run: a new plan of the site (POST /planning/runs). */
export async function runPlan(caller: CommandCaller, body: { readonly siteId: string; readonly note?: string | undefined }, idempotencyKey?: string): Promise<{ run: RunView; replayed: boolean }> {
  const { tenantId } = officeContextOf(caller)
  const site = await everyPartySiteFor(caller, body.siteId, PLANNING_RUN) // B-PR-10: a run plans every customer's work
  const note = body.note?.trim() ? body.note.trim() : null
  try {
    const { result, replayed } = await runCommand(
      caller,
      { name: 'planning.run', idempotencyKey, input: { siteId: site.id, note } },
      (tools) => work(tools, site, note, 'MANUAL'),
      { ...COMMAND_SETTINGS, timeoutMs: runTimeoutMs },
    )
    dropMaterialMemo({ tenantId, companyId: site.companyId, siteId: site.id }) // gh-s4-speed-material-memo: the floor's flags read the new plan
    return { ...result, replayed }
  } catch (error) {
    if (!isDomainError(error)) await recordFailure(caller, site, 'MANUAL').catch(() => undefined)
    throw error
  }
}

/**
 * The nightly run (./nightly): the site's plan as the tenant's system (trigger SCHEDULED, no person), its key fixed per
 * site and day so a tick that runs twice answers from the first one's receipt. A run that is going is not waited for.
 */
export async function runScheduledPlan(caller: CommandCaller, site: SiteRow, day: string): Promise<{ run: RunView; replayed: boolean }> {
  const context = caller.factoryContext
  if (context?.audience !== 'system') throw new UnauthenticatedError()
  try {
    const { result, replayed } = await runCommand(
      caller,
      { name: 'planning.run', idempotencyKey: `planning-nightly:${site.id}:${day}`, input: { siteId: site.id, scheduled: day } },
      (tools) => work(tools, site, null, 'SCHEDULED'),
      { ...COMMAND_SETTINGS, timeoutMs: runTimeoutMs },
    )
    dropMaterialMemo({ tenantId: context.tenantId, companyId: site.companyId, siteId: site.id }) // gh-s4-speed-material-memo (this process's memo)
    return { ...result, replayed }
  } catch (error) {
    if (!isDomainError(error)) await recordFailure(caller, site, 'SCHEDULED').catch(() => undefined)
    throw error
  }
}

/**
 * The plan counted again because an order was confirmed (./after-confirm): as the nightly one, the tenant's system, trigger ORDER, one key
 * for the event and site, so a repeated job answers from the first one's receipt.
 */
export async function runPlanAfterOrder(caller: CommandCaller, site: SiteRow, eventId: string): Promise<{ run: RunView; replayed: boolean }> {
  const context = caller.factoryContext
  if (context?.audience !== 'system') throw new UnauthenticatedError()
  try {
    const { result, replayed } = await runCommand(caller, { name: 'planning.run', idempotencyKey: `planning-order:${site.id}:${eventId}`, input: { siteId: site.id, orderEvent: eventId } }, (tools) => work(tools, site, null, 'ORDER'), { ...COMMAND_SETTINGS, timeoutMs: runTimeoutMs })
    dropMaterialMemo({ tenantId: context.tenantId, companyId: site.companyId, siteId: site.id })
    return { ...result, replayed }
  } catch (error) {
    if (!isDomainError(error)) await recordFailure(caller, site, 'ORDER').catch(() => undefined)
    throw error
  }
}

/** A run that could not be finished: a FAILED run of its own, so the run history says so (the previous plan stays). */
async function recordFailure(caller: CommandCaller, site: SiteRow, trigger: Trigger): Promise<void> {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  await command(caller, { name: 'planning.recordFailure', input: { siteId: site.id } }, async (tools) => {
    const runId = newId()
    const error = said(`The plan could not be finished (request ${context.requestId}). The previous plan stays; run it again, and if it fails again, give this request to support.`, `La pianificazione non è finita (richiesta ${context.requestId}). Resta quella di prima; rifalla, e se non va ancora manda questo numero all’assistenza.`)
    await tools.tx.planningRun.create({
      data: { id: runId, companyId: site.companyId, siteId: site.id, trigger, status: 'FAILED', startedAt: tools.now, finishedAt: tools.now, error, createdById: context.audience === 'office' ? context.actorId : null },
      select: { id: true },
    })
    tools.audit({ recordType: 'PlanningRun', recordId: runId, companyId: site.companyId, siteId: site.id, after: { status: 'FAILED' } })
    tools.emit({ type: 'planning.run_failed', subject: runId, companyId: site.companyId, siteId: site.id, payload: { runId, siteId: site.id } })
    return { runId }
  })
}
