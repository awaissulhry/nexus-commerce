import type { FastifyRequest } from 'fastify'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { goesWithAYes, HOLDABLE_STATUSES, holdRefusalPath, inForce, type HoldRefusalCode } from '@nexus/factory-domain/shipping/holds/holds'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { approveTask } from '../../../platform/approvals/tasks'
import { asContext } from '../../../platform/branding/branding'
import { systemContext } from '../../../platform/outbox/system'
import { askCreditForInCommand, holdCreditAgainInCommand, standingYes } from '../../sales/credit/check'
import { standingYesOf, type StandingYes } from '../../sales/credit/yes'
import { assertMay, officeContextOf } from '../access'
import { creditOf } from '../shipments/credit-of'
import { readShipment } from '../store'
import { lockShipmentRow, readHolds } from './store'
import { syncSystemHolds } from './system'

/**
 * "Yes, let it go": one press where the app's own hold for credit stands. It is the yes to the credit itself (the request of Home › Approvals, by
 * the person the approval rules name, never by the one who asked), and the hold goes with it: the goods can be packed and leave, and nobody is
 * asked again at the door. When nobody asked yet, or somebody said no before, the app asks first, in the name of whoever asked last or planned the
 * goods. The credit that lets the goods go by itself meanwhile (a payment, a higher limit) needs no yes: the hold just goes.
 * Undo (`takeYesBack`, whoever said it, while the goods are here): the credit is checked anew, the app holds them again, and a new yes is a new
 * press.
 */

type Shipment = { readonly id: string; readonly number: string; readonly status: string; readonly companyId: string; readonly siteId: string; readonly partyId: string }

/** The goods have not left, and nobody cancelled them. */
export const isHere = (status: string): boolean => (HOLDABLE_STATUSES as readonly string[]).includes(status)

const refused = (code: HoldRefusalCode, message: string): DomainError => new DomainError(code === 'NOT_YOUR_YES' ? 'forbidden' : 'conflict', message, [{ path: holdRefusalPath(code), message }])

/** Who says yes to these goods now, for the page and for the press. */
export async function standingYesFor(caller: CommandCaller, context: OfficeContext, shipment: Shipment): Promise<StandingYes> {
  return caller.withClient(async (db) => {
    const planned = await db.shipment.findUnique({ where: { id: shipment.id }, select: { createdById: true } })
    return standingYesOf(db, context, { ...creditOf(shipment), siteId: shipment.siteId, plannedById: planned?.createdById ?? null }, serverClock.now())
  })
}

/** Whose yes lets the goods go now (null: nobody's). `mine`: the reader's own, which they may take back. */
export interface SaidYes {
  readonly by: string | null
  readonly mine: boolean
}
const saidYes = (caller: CommandCaller, context: OfficeContext, shipment: Shipment): Promise<SaidYes | null> =>
  caller.withClient(async (db) => {
    const yes = await standingYes(db, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId })
    if (!yes) return null
    const check = yes.checkId ? await db.creditCheck.findUnique({ where: { id: yes.checkId }, select: { overrideTaskId: true } }) : null
    const task = check?.overrideTaskId ? await db.approvalTask.findUnique({ where: { id: check.overrideTaskId }, select: { decidedById: true } }) : null
    const who = task?.decidedById ? await db.user.findUnique({ where: { id: task.decidedById }, select: { displayName: true } }) : null
    return { by: who?.displayName ?? yes.by, mine: task?.decidedById === context.actorId }
  })

/** POST /shipping/shipments/:shipmentId/holds/:holdId/let-go (approvals.decide, and the approval rule's own person): answers the shipment. */
export async function letGo(request: FastifyRequest, shipmentId: string, holdId: string, body: { readonly note?: string | null | undefined }, stepUp: () => Date, idempotencyKey?: string): Promise<{ context: OfficeContext; shipment: Shipment; said: SaidYes | null }> {
  const context = officeContextOf(request)
  const found = await request.withClient((db) => readShipment(db, shipmentId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, found)
  const shipment = found!
  const hold = isUuid(holdId) ? (await request.withClient((db) => readHolds(db, [shipment.id]))).find((row) => row.id === holdId) : undefined
  if (!hold) throw new NotFoundError('Hold not found.')
  if (!goesWithAYes({ reason: hold.reason, bySystem: hold.placedById === null })) throw refused('NOT_FOR_A_YES', `This hold of shipment ${shipment.number} was placed by a person: it is released, with words.`)
  if (!inForce(hold)) {
    // Pressed twice, or somebody else said yes meanwhile: they go, and that is what was asked for.
    const said = await saidYes(request, context, shipment)
    if (said) return { context, shipment, said }
    throw refused('NOT_IN_FORCE', `This hold of shipment ${shipment.number} was released already.`)
  }
  if (!isHere(shipment.status)) throw refused('NOT_OPEN', `Shipment ${shipment.number} is ${shipment.status}: its goods wait for nothing.`)
  const system = asContext(request, systemContext(context.tenantId, context.requestId))
  const standing = await standingYesFor(request, context, shipment)
  if (!standing.view.may) {
    const others = standing.view.people
    throw refused('NOT_YOUR_YES', others.length > 0 ? `${others.join(', ')} can say yes to shipment ${shipment.number}.` : `Nobody else may say yes to shipment ${shipment.number}: an administrator names somebody in the approval rules, the customer pays, or the limit is raised.`)
  }
  if (!standing.free) {
    // The code first: a no is not taken back by a press that could not be a yes.
    if (standing.signed) stepUp()
    const task = standing.task ?? (await askFor(system, shipment, standing.askerId!))
    if (task) await sayYes(request, shipment, task, body.note?.trim() || null, stepUp, idempotencyKey)
  }
  await syncSystemHolds(system, [shipment.id])
  const said = await saidYes(request, context, shipment)
  // Nothing was asked and nothing lets them go: the approval rules changed in this moment.
  if (!said && (await request.withClient((db) => readHolds(db, [shipment.id]))).some((row) => row.id === hold.id && inForce(row))) {
    const message = `Nobody else may say yes to shipment ${shipment.number}: an administrator names somebody in the approval rules.`
    throw new DomainError('conflict', message, [{ path: 'credit/NOBODY', message }])
  }
  return { context, shipment, said }
}

/** POST …/holds/:holdId/let-go/undo: the yes taken back by who said it, before the goods left. */
export async function takeYesBack(request: FastifyRequest, shipmentId: string, holdId: string, idempotencyKey?: string): Promise<{ context: OfficeContext; shipment: Shipment }> {
  const context = officeContextOf(request)
  const found = await request.withClient((db) => readShipment(db, shipmentId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, found)
  const shipment = found!
  await command(request, { name: 'shipping.takeYesBack', idempotencyKey, input: { shipmentId, holdId } }, async (tools) => {
    const now = await lockShipmentRow(tools.tx, shipment.id)
    const hold = isUuid(holdId) ? (await readHolds(tools.tx, [shipment.id])).find((row) => row.id === holdId) : undefined
    if (!hold) throw new NotFoundError('Hold not found.')
    const yes = await standingYes(tools.tx, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId })
    const check = yes?.checkId ? await tools.tx.creditCheck.findUnique({ where: { id: yes.checkId }, select: { overrideTaskId: true } }) : null
    const task = check?.overrideTaskId ? await tools.tx.approvalTask.findUnique({ where: { id: check.overrideTaskId }, select: { decidedById: true } }) : null
    if (!isHere(now.status)) throw refused('NOT_OPEN', `Shipment ${now.number} is ${now.status}: the goods are not here any more.`)
    if (task?.decidedById !== context.actorId) throw refused('NO_YES_TO_TAKE_BACK', `There is no yes of yours to take back on shipment ${now.number}.`)
    if (!(await holdCreditAgainInCommand(tools, creditOf(shipment)))) throw refused('NO_YES_TO_TAKE_BACK', `The credit lets shipment ${now.number} go by itself now: it needs no yes any more. Put it on hold by hand to keep it here.`)
    tools.audit({ action: 'shipping.yesTakenBack', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { holdId, creditCheckId: yes!.checkId }, after: { held: true } })
    return { id: shipment.id }
  })
  await syncSystemHolds(asContext(request, systemContext(context.tenantId, context.requestId)), [shipment.id])
  return { context, shipment }
}

/** The app asks, as a command of its own; null: nothing holds them any more. */
async function askFor(system: CommandCaller, shipment: Shipment, askerId: string): Promise<{ id: string; version: number } | null> {
  const { result } = await command(system, { name: 'shipping.askCreditFor', input: { shipmentId: shipment.id, askerId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT 1 FROM "Shipment" WHERE id = ${shipment.id}::uuid FOR UPDATE`
    const taskId = await askCreditForInCommand(tools, creditOf(shipment), askerId, 'Asked by the app: these goods wait for the credit, and nobody had asked yet or the last answer was no.')
    tools.audit({ action: 'shipping.askCreditFor', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { requestedById: askerId, taskId } })
    return { taskId }
  })
  return result.taskId === null ? null : system.withClient((db) => db.approvalTask.findUniqueOrThrow({ where: { id: result.taskId! }, select: { id: true, version: true } }))
}

async function sayYes(request: FastifyRequest, shipment: Shipment, task: { readonly id: string; readonly version: number }, comment: string | null, stepUp: () => Date, idempotencyKey: string | undefined): Promise<void> {
  try {
    await approveTask(request, task.id, { version: task.version, comment }, stepUp, idempotencyKey)
  } catch (error) {
    // Two people at once: the other one's yes is the same yes.
    if (error instanceof DomainError && error.code === 'conflict' && (await saidYes(request, officeContextOf(request), shipment))) return
    throw error
  }
}
