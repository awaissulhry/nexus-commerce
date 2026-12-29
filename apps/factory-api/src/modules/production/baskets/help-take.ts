import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, parseInstant } from '@nexus/factory-domain/core/time'
import type { CallRefusal } from '@nexus/factory-domain/production/calls/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { hereDepartmentOf } from '@nexus/factory-domain/production/baskets/steps'
import { standingWithBasket } from '../bundles/flow'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { assertPersonDecides } from '../../people/privacy/decide'
import { refuse } from '../calls/access'
import { assertNameable, checkPerson, emitChange } from '../dispatch/assignments'
import { giveDays, givesToday } from '../dispatch/gives'
import { dayColumn, lockDay, workerOf } from '../dispatch/store'
import { floorOf, scanWorkOrder, systemView } from '../scans/access'
// S5 N26: who had which basket (the office's history), written in the take's own command.
import { trackActs } from '../history/track'
import { readBundleScans, readOperations, siteTimeZone, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { HELP_TAKE_ACTION, HELP_TAKE_NOTE, type HelpTakeAnswer, type HelpTakeBody } from './help-take-contract'
import { auditUnchanged } from './moves'
import { routeAndPlace } from './read'
// owr-s5-41: basketTeamOf lives in ./store now (the terminal's take over reads it too).
import { asUnknownBasket, basketTeamOf, departmentLooks, hereOfDevice, NOT_A_BASKET_WORDS, orderFactsOf, readEdits, readMoves, stepDepartments, teamOfWorker } from './store'

/**
 * POST /production/baskets/:bundleId/help-take (owr-s5-6 step 1, F2; design R44 (a), 11-26: "the baskets of the own team (and those
 * with no team); another team's basket opens with one button and a logged line"; P/floor.js floorBasket `other` → `bring`).
 *
 *   who      a floor device with floor.work at its own site (the worker on it), who may scan the basket's work order (the brand wall:
 *            another site's or customer's basket answers as an unknown one)
 *   what     the basket stands at a step of the device's department, its order has an open team that is NOT the worker's team (the
 *            basket read's OTHER_TEAM), and its order is not restricted on the floor (a RESTRICTED basket keeps "Ask the team
 *            leader": need to know). The worker is given the basket at its step — a DispatchAssignment naming the worker and the
 *            basket, as "Give to…" and "given by name" do (the read's `given` fact), so the basket opens for them — with the note
 *            HELP_TAKE_NOTE: the basket's history reads it as "Helped another team"
 *   logged   ONE line: the assignment's audit row and the order's log line (action production.baskets.helpTake; no price, no
 *            customer name); the dispatch boards hear `dispatch.assignment_changed`
 *   once     keyed `<device>.<clientEventId>`; a basket given to this worker already (by the team leader or an earlier take) writes
 *            nothing new (`already`); one given to someone else at its step is refused in words
 *
 * The site must name workers (a site whose floor records name the station names no worker: refused as Give to… is). The person
 * check of the step runs as for a give (people/skills/check): a hold refuses in its words; owr-s5-ov-c1 (BLOCKS.md C47, BUG) a mere
 * WARNING takes the worker's reason, as Give to… does (`overrideReason`; without one: 409 `refusal/OVERRIDE_REASON_NEEDED`, and the
 * phone's Help: take it window asks it), kept on the assignment with who decided (overrideReason, overrideById) and in its audit row
 * (the reason, the warning's codes). An authorisation is never overridden (KEEP). Refusals are 409 `refusal/<CODE>` with the fix.
 */

const FLOOR_WORK = 'floor.work'
const DISPATCHED: readonly string[] = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD']

const refusal = (code: string, message: string, fix: string): CallRefusal => Object.freeze({ code, message, fix })

/** The take's refusals, in the floor's words (never another worker's name). */
export const HELP_TAKE_REFUSALS = Object.freeze({
  RESTRICTED: refusal('RESTRICTED', 'Only a named worker opens this basket.', 'Ask the team leader.'),
  READY: refusal('READY', 'This basket is ready to ship: nothing is left to take.', 'Leave it for the warehouse.'),
  NO_DEPARTMENT: refusal('NO_DEPARTMENT', 'Pick your department first.', 'Tap your department at the top of the screen.'),
  OTHER_DEPARTMENT: refusal('OTHER_DEPARTMENT', 'This basket is in another department.', 'Take it in its own department.'),
  NOT_OTHER_TEAM: refusal('NOT_OTHER_TEAM', 'This basket is not with another team.', 'Open the basket and start it.'),
  NAMES_NO_WORKERS: refusal('NAMES_NO_WORKERS', "This site's floor records name the station, not the worker: no basket is given to a person here.", 'Work it at its station.'),
  NOT_RELEASED: refusal('NOT_RELEASED', 'This basket is not in production now.', 'Ask the team leader.'),
  TAKEN: refusal('TAKEN', 'Someone of the team has this basket now.', 'Ask the team leader.'),
})

/** Another team's basket in this department, that this worker may help with: the facts of the take, or its refusal in words. */
export async function otherTeamsBasket(caller: CommandCaller, bundleId: string) {
  const context = floorOf(caller)
  if (!holds(actorOf(context), FLOOR_WORK)) throw new ForbiddenError('Taking a basket is done on a floor device signed in to work.', 'Un cesto si prende da un dispositivo di reparto, dopo l’accesso.')
  const bundle = await caller.withClient((db: Reader) => db.bundle.findUnique({ where: { id: bundleId }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, siteId: true, status: true } }))
  if (!bundle || bundle.siteId !== context.siteId || bundle.status !== 'ACTIVE') throw new NotFoundError(NOT_A_BASKET_WORDS)
  // Another customer's or site's basket: the same words as an unknown one (the brand wall).
  const workOrder = await asUnknownBasket(NOT_A_BASKET_WORDS, () => scanWorkOrder(caller, bundle.workOrderId, PRODUCTION_SCAN))
  const now = serverClock.now()

  const facts = await caller.withClient(async (db: Reader) => {
    const departments = await departmentLooks(db)
    const here = await hereOfDevice(db, context.deviceId, departments)
    const operations = await readOperations(db, workOrder.id)
    const moves = (await readMoves(db, [bundle.id])).get(bundle.id) ?? []
    const edits = (await readEdits(db, [bundle.id])).get(bundle.id) ?? []
    const { place } = routeAndPlace(operations, await standingWithBasket(db, [bundle], new Map([[workOrder.id, operations]]), standingScans(await readBundleScans(db, bundle.id))), bundle.id, moves, edits)
    const stepDepartment = await stepDepartments(db, workOrder.id, operations, departments)
    const day = businessDate(now, await siteTimeZone(db, workOrder.siteId))
    const step = operations.find((operation) => operation.id === place.operationId)
    const departmentId = step ? (stepDepartment.get(step.id)?.id ?? null) : null
    return {
      hereDepartmentId: hereDepartmentOf(here, step ? { departmentId, workCentreKind: step.workCentreKind } : null),
      operationId: place.operationId,
      departmentId,
      day,
      workerTeam: await teamOfWorker(db, context.actorId, new Date(`${day}T00:00:00.000Z`)),
      scanSubject: await scanSubjectFor(db, workOrder.siteId),
    }
  })
  // What the floor role may not read (the order: restricted? its teams), through the tenant's system view after the checks above.
  const order = await systemView(caller).withClient((db: Reader) => orderFactsOf(db, { workOrderId: workOrder.id, workOrderSizeId: bundle.workOrderSizeId }))
  const basketTeam = basketTeamOf(order.teams, bundle.id)

  if (order.floorRestricted) refuse(HELP_TAKE_REFUSALS.RESTRICTED)
  if (!DISPATCHED.includes(workOrder.status)) refuse(HELP_TAKE_REFUSALS.NOT_RELEASED)
  if (facts.operationId === null) refuse(HELP_TAKE_REFUSALS.READY)
  if (facts.hereDepartmentId === null) refuse(HELP_TAKE_REFUSALS.NO_DEPARTMENT)
  if (facts.departmentId !== facts.hereDepartmentId) refuse(HELP_TAKE_REFUSALS.OTHER_DEPARTMENT)
  if (!facts.workerTeam || !basketTeam || facts.workerTeam === basketTeam) refuse(HELP_TAKE_REFUSALS.NOT_OTHER_TEAM)
  if (facts.scanSubject !== 'WORKER') refuse(HELP_TAKE_REFUSALS.NAMES_NO_WORKERS)
  return { context, bundle, workOrder, order, now, basketTeam: basketTeam!, facts: { ...facts, operationId: facts.operationId } }
}

/** POST /production/baskets/:bundleId/help-take (see the file's head). */
export async function helpTake(caller: CommandCaller, bundleId: string, body: HelpTakeBody, key?: string): Promise<HelpTakeAnswer & { readonly replayed: boolean }> {
  const { context, bundle, workOrder, order, now, basketTeam, facts } = await otherTeamsBasket(caller, bundleId)
  const operationId = facts.operationId
  // After midnight in a night shift what was given in its evening still stands (dispatch/gives.ts giveDays).
  const days = await giveDays(caller, workOrder.siteId, now)

  const deviceTime = body.occurredAt ? parseInstant(body.occurredAt) : null
  const place = { id: bundle.id, companyId: workOrder.companyId, siteId: workOrder.siteId }
  const { result, replayed } = await command(
    caller,
    { name: HELP_TAKE_ACTION, idempotencyKey: key ?? `${context.deviceId}.${body.clientEventId}`, input: { bundleId: bundle.id, ...body }, ...(deviceTime ? { deviceTime } : {}) },
    async (tools): Promise<HelpTakeAnswer> => {
      const { tx } = tools
      const decidedBy = assertPersonDecides(tools.context, 'DISPATCH_ASSIGNMENT')
      for (const one of days) await lockDay(tx, context.tenantId, workOrder.siteId, one)
      // Given to this worker today already (the read's `given` fact): nothing new, the act still records that it ran. S5 N25: a give of
      // another day opens nothing now (dispatch/gives.ts), so it is taken anew today.
      const given = await tx.dispatchAssignment.findFirst({ where: { workerId: context.actorId, workDate: { in: days.map((one) => dayColumn(one)) }, bundleIds: { has: bundle.id } }, select: { id: true } })
      if (given) {
        auditUnchanged(tools, HELP_TAKE_ACTION, [place], { bundleId: bundle.id, already: true })
        return { bundleId: bundle.id, code: bundle.code, already: true }
      }
      const worker = await workerOf(tx, context.actorId)
      assertNameable(worker, workOrder.siteId)
      const rows = await givesToday(tx as unknown as Reader, workOrder.siteId, days)
      if (rows.some((row) => row.workOrderOperationId === operationId && row.bundleIds.includes(bundle.id) && row.workerId !== null && row.workerId !== worker.id)) refuse(HELP_TAKE_REFUSALS.TAKEN)
      // The person check of the step, as a give runs it: a hold refuses in its words; owr-s5-ov-c1 (C47): a warning takes the reason sent
      // (none: OVERRIDE_REASON_NEEDED, the phone asks it), as Give to… — before, `null` here refused every warning.
      const override = await checkPerson(tx, worker.id, { workOrderOperationId: operationId }, body.overrideReason, tools.now)
      const id = newId()
      const created = await tx.dispatchAssignment.create({
        data: {
          id,
          siteId: workOrder.siteId,
          workDate: dayColumn(facts.day),
          lineId: null,
          stationId: null,
          workOrderId: workOrder.id,
          workOrderOperationId: operationId,
          bundleIds: [bundle.id],
          workerId: worker.id,
          employeeId: worker.employeeId,
          overrideReason: override?.reason ?? null,
          overrideById: override ? decidedBy : null,
          note: HELP_TAKE_NOTE,
          createdAt: tools.now,
          updatedAt: tools.now,
          createdById: context.actorId,
        },
        select: { id: true, lineId: true, stationId: true },
      })
      // ONE logged line: the assignment's own row, and the order's log line the office reads (never the customer: not in the log's
      // customer ALLOW-list). No price, no customer name.
      const after = { bundleId: bundle.id, code: bundle.code, workOrderOperationId: operationId, workerId: worker.id, teamId: basketTeam, helperTeamId: facts.workerTeam, help: true }
      // owr-s5-ov-c1 (C47): the assignment's row records the warning taken anyway (its codes, the reason), as Give to…'s does.
      tools.audit({ action: HELP_TAKE_ACTION, recordType: 'DispatchAssignment', recordId: id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { ...after, override: override ? { codes: override.codes } : null }, ...(override ? { reason: override.reason } : {}) })
      if (order.salesOrderId) tools.audit({ action: HELP_TAKE_ACTION, recordType: 'SalesOrder', recordId: order.salesOrderId, companyId: workOrder.companyId, siteId: workOrder.siteId, after })
      emitChange(tools, { id: workOrder.siteId, companyId: workOrder.companyId }, facts.day, 'ASSIGNED', [created], { workOrderId: workOrder.id, workOrderOperationId: operationId })
      // The order and the basket's team were read above through the system view (the floor role reads no order): the prefetch is them.
      await trackActs(
        tools,
        [{ act: 'HELP_TAKEN', siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: bundle.id, salesOrderId: order.salesOrderId, teamId: basketTeam, operationId, departmentId: facts.departmentId, toWorkerId: worker.id, source: { type: 'DispatchAssignment', id }, deviceTime }],
        { prefetch: { orders: new Map([[bundle.id, order.salesOrderId]]), open: [] } },
      )
      return { bundleId: bundle.id, code: bundle.code, already: false }
    },
  )
  return { ...result, replayed }
}
