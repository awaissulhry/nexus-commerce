import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { DECLARATIONS_GENERATE } from '@nexus/factory-domain/compliance/declarations/permissions'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds, type Permission, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { SHIPPING_CUSTOMS_MANAGE } from '@nexus/factory-domain/shipping/customs/permissions'
import { askWords, type NeededPaper } from '@nexus/factory-domain/shipping/papers-needed/rules'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { heldRolesOf } from '../../../platform/auth/roles/access'
import { mayBeAssigned } from '../../../platform/tasks/tasks'
import { followInCommand } from '../../../platform/threads/followers'
import { assertMay, officeContextOf } from '../access'
import { tenantOf } from '../cells'
import { officeShipment } from '../shipments/shipments'
import { readShipment } from '../store'
import { pieceOnItsWay } from '../warehouse-parts/store'
import { askedOn, openAskOf, titlesOf } from './read'

/**
 * "Ask Quality…": who packs may not make a paper of the law, and need not know who does. One press gives ONE task (platform/tasks) to the
 * person whose work it is (the narrowest role that may make it), on the product for a paper of the law (it is made there), on the shipment for a customs paper; their bell
 * rings. Asked again while it waits: the same task, nobody is asked twice. Nobody may make it: the task waits on the record with no name.
 */

const [taskCreated, taskAssigned] = taskEvents

export interface AskBody {
  readonly paper: Exclude<NeededPaper, 'NOTE'>
  readonly styleId?: string | undefined
  readonly shipmentId?: string | undefined
  readonly partId?: string | undefined
  readonly salesOrderId?: string | undefined
}

/**
 * Who makes which paper: one of these ways, with every right of it; the first way first (who may only generate a declaration does not upload the
 * signed one). A customs paper says what the goods cost: only who sees prices makes it.
 */
const PRICE = 'money.price' as Permission
const MAKERS: Readonly<Record<AskBody['paper'], readonly (readonly Permission[])[]>> = {
  DECLARATION: [[DECLARATIONS_MANAGE], [DECLARATIONS_GENERATE]],
  LEAFLET: [[DECLARATIONS_MANAGE]],
  CUSTOMS_INVOICE: [[SHIPPING_CUSTOMS_MANAGE, PRICE]],
  POSTAL_FORM: [[SHIPPING_CUSTOMS_MANAGE, PRICE]],
  EXPORT_ENTRY: [[SHIPPING_CUSTOMS_MANAGE]],
}

/** Whose work it is: an active person who may make it and may keep a task on that record, the one with the narrowest role first; never who asks. */
async function makerOf(tools: CommandTools, ways: readonly (readonly Permission[])[], scope: ScopedRecord, recordType: string, asker: string): Promise<{ readonly id: string; readonly name: string; readonly locale: string | null } | null> {
  const { tx, now } = tools
  const tenantId = tenantOf(tools.context)
  // Only who holds a role with one of the rights is read: every one of them, however many people there are.
  const people = await tx.user.findMany({
    where: { status: 'ACTIVE', id: { not: asker }, roleAssignments: { some: { role: { audience: 'OFFICE', permissions: { hasSome: [...new Set(ways.flat())] } } } } },
    orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    select: { id: true, displayName: true, locale: true },
  })
  const roles = await heldRolesOf(tx, people.map((person) => person.id), now)
  const makers = people.flatMap((person) => {
    const held = roles.get(person.id) ?? []
    const actor = { audience: 'office' as const, tenantId, grants: sessionGrants({ requireMfa: false }, held, true) }
    const way = ways.findIndex((rights) => rights.every((right) => (right === PRICE ? holds(actor, right) : can(actor, right, scope))))
    return way < 0 ? [] : [{ person, way, holds: new Set(held.flatMap((entry) => entry.role.permissions)).size }]
  })
  // The better way first; then whose work it is before who may do everything: the narrower role, then by name.
  for (const { person } of makers.sort((a, b) => a.way - b.way || a.holds - b.holds)) if (await mayBeAssigned(tx, tenantId, person.id, scope, true, now, recordType)) return { id: person.id, name: person.displayName, locale: person.locale }
  return null
}

/** POST /shipping/papers-needed/ask; `by` APP (./full-box.ts): for a shipment, as the tenant's system. */
export async function askFor(caller: CommandCaller, body: AskBody, idempotencyKey?: string, by: 'PERSON' | 'APP' = 'PERSON'): Promise<{ readonly taskId: string; readonly name: string | null; readonly made: boolean }> {
  const office = by === 'APP' ? null : officeContextOf(caller)
  const context = { actorId: office?.actorId ?? SYSTEM_ACTOR_ID }
  // What is packed, for the words, and the company it leaves: the shipment, or the order of the window.
  const shipment = !body.shipmentId ? null : office ? await officeShipment(caller, body.shipmentId, SHIPPING_VIEW) : await caller.withClient((db) => readShipment(db, body.shipmentId!))
  if (!office && !shipment) throw new NotFoundError('Shipment not found.')
  const order = body.salesOrderId ? await caller.withClient((db) => db.salesOrder.findUnique({ where: { id: body.salesOrderId! }, select: { number: true, companyId: true, partyId: true } })) : null
  if (!shipment) assertMay(office!, SHIPPING_VIEW, SHIPPING_VIEW, order ? { companyId: order.companyId, partyId: order.partyId } : null, 'Order')
  const { companyId, partyId, number: box } = (shipment ?? order)!
  const law = body.paper === 'DECLARATION' || body.paper === 'LEAFLET'
  // Some pieces of it on their own way: asked for by their own number.
  const piece = shipment && body.partId && !law ? await caller.withClient((db) => pieceOnItsWay(db, shipment.id, body.partId!)) : null
  if (body.partId && !law && (!piece || piece.takenBack)) throw new NotFoundError('Not found.')
  if (law && !body.styleId) throw new ValidationError('Say of which product.', [{ path: 'body/styleId', ...inWords('A paper of the law is of one product.', 'Un documento di legge è di un solo prodotto.') }], 'Indica di quale prodotto.')
  // Only a product that is in these goods, or that this customer ordered: any other one is as unknown as one that is not there.
  const style = law
    ? await caller.withClient(async (db) => {
        const styleId = body.styleId!
        const theirs =
          (shipment && (await db.shipmentLine.findFirst({ where: { shipmentId: shipment.id, workOrderSize: { workOrder: { styleId } } }, select: { id: true } }))) ||
          (await db.salesOrderLine.findFirst({ where: { styleId, order: { partyId, companyId } }, select: { id: true } }))
        return theirs ? db.style.findUnique({ where: { id: styleId }, select: { id: true, code: true, name: true } }) : null
      })
    : null
  if (law && !style) throw new NotFoundError('Product not found.')
  const on = askedOn(body.paper, style?.id ?? null, shipment?.id ?? null)
  if (!on) throw new ValidationError('A customs paper is asked for a shipment.', [{ path: 'body/shipmentId', ...inWords('Name the shipment.', 'Indica la spedizione.') }], 'Un documento doganale si chiede per una spedizione.')

  const { result } = await command(caller, { name: 'shipping.askForPaper', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ask-for-paper', ${on.id}::uuid, ${body.paper}::text), 0))`
    const known = await openAskOf(tx, on, titlesOf(body.paper, piece?.number ?? style?.name ?? null))
    if (known) {
      const person = known.assigneeId ? await tx.user.findUnique({ where: { id: known.assigneeId }, select: { displayName: true } }) : null
      tools.audit({ action: 'shipping.askForPaper', recordType: on.type, recordId: on.id, companyId, after: { paper: body.paper, taskId: known.id, again: true } })
      return { taskId: known.id, name: person?.displayName ?? null, made: false }
    }
    // Of the product: every company's; of the shipment: its customer and site.
    const scope: ScopedRecord = on.type === 'Style' ? { companyId, siteId: null, partyId: null } : { companyId, siteId: shipment!.siteId, partyId }
    const person = await makerOf(tools, MAKERS[body.paper], scope, on.type, context.actorId)
    const customer = await tx.party.findUnique({ where: { id: partyId }, select: { tradeName: true, legalName: true } })
    const words = askWords(person?.locale, { paper: body.paper, product: piece?.number ?? style?.name ?? null, box: piece?.number ?? box, customer: customer?.tradeName?.trim() || customer?.legalName || '' })
    const taskId = newId()
    await tx.task.create({
      data: { id: taskId, companyId, siteId: scope.siteId ?? null, partyId: scope.partyId ?? null, title: words.title, description: words.description, recordType: on.type, recordId: on.id, recordLabel: on.type === 'Style' ? style!.code : box, assigneeId: person?.id ?? null, assignedById: person ? context.actorId : null, assignedAt: person ? now : null, checklist: [], createdAt: now, updatedAt: now, createdById: context.actorId },
      select: { id: true },
    })
    const where = { companyId, ...(scope.siteId ? { siteId: scope.siteId } : {}) }
    tools.audit({ action: 'tasks.create', recordType: 'Task', recordId: taskId, ...where, after: { title: words.title, assigneeId: person?.id ?? null, status: 'OPEN', recordType: on.type, recordId: on.id, by: 'shipping.askForPaper' } })
    const about = { taskId, recordType: on.type, recordId: on.id }
    tools.emit(eventFor(taskCreated, { subject: taskId, ...where, payload: { ...about, assigneeId: person?.id ?? null } }))
    if (person) {
      tools.emit(eventFor(taskAssigned, { subject: taskId, ...where, payload: { ...about, assigneeId: person.id, assignedById: context.actorId } }))
      await followInCommand(tools, { ...on, companyId, siteId: scope.siteId ?? null }, person.id, 'ASSIGNEE', context.actorId)
    }
    return { taskId, name: person?.name ?? null, made: true }
  })
  return result
}
