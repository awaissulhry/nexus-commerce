import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDER_CHANGE_ACTIONS, structureChangesOf, type ChangeWhen } from '@nexus/factory-domain/production/structures/changes'
import { PRODUCTION_STRUCTURES_MANAGE, PRODUCTION_STRUCTURES_RULES } from '@nexus/factory-domain/production/structures/permissions'
import { whoFaceOf, type LogAudience } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf } from '../../sales/orders/access'
import { companyOf, partyNames, readsAt, rulesOfCompany, structuresWhere, userNames } from './facts'
import { assertReader } from './rules'

/**
 * "Changes" of Production › Order structures (owb-ss-lm4c; prototype rules.js rulesPage: the section "Changes", "Who changed a rule or
 * a structure, and when."):
 *
 *   GET /production/order-structures/changes   the screen's company: the AuditLog rows of its OrderStructure and OrderStructureRule
 *                                              records and the by-hand rows of its orders (OrderStructureOverride's commands write
 *                                              them on the order: production.setOrderStructure / endOrderStructure), newest first,
 *                                              ONE change per request (factory-domain production/structures/changes), the last
 *                                              CHANGES_SHOWN with their facts named; `count` = the changes of the rows read
 *
 * Read by holders of production.structures.manage OR .rules (the page's readers). Who: through the base's ONE set of faces
 * (sales/order-log/faces whoFaceOf, office door: an office person by name, the system as SYSTEM). The wall: a rule change that names
 * a customer the reader does not reach (its customer now, before or after) is never counted nor shown; an order's by-hand row only
 * for an order of a customer the reader reaches. Facts are typed (places, the rule's when, structure and order names), never a raw
 * audit value: no price, no person's field.
 */

/** The most audit rows one read takes (the newest), and the changes it names. */
const CHANGES_READ = 400
const CHANGES_SHOWN = 6
/** The most orders of the company with a structure by hand whose rows are read. */
const ORDERS_READ = 2000

export async function structureChanges(caller: CommandCaller) {
  const context = officeContextOf(caller)
  assertReader(context)
  return caller.withClient(async (client) => {
    const companyId = await companyOf(client, context, [PRODUCTION_STRUCTURES_RULES, PRODUCTION_STRUCTURES_MANAGE], null)
    if (!readsAt(context, { companyId })) throw new ForbiddenError()
    const reaches = (partyId: string | null | undefined): boolean => !partyId || readsAt(context, { companyId, partyId })
    const rules = await rulesOfCompany(client, companyId)
    const structures = await structuresWhere(client, { companyId })
    const handled = await client.orderStructureOverride.findMany({ where: { companyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: ORDERS_READ, select: { salesOrderId: true, partyId: true } })
    const orderIds = [...new Set(handled.filter((row) => reaches(row.partyId)).map((row) => row.salesOrderId))]
    const which = [
      ...(rules.length > 0 ? [{ recordType: 'OrderStructureRule', recordId: { in: rules.map((rule) => rule.id) } }] : []),
      ...(structures.length > 0 ? [{ recordType: 'OrderStructure', recordId: { in: structures.map((structure) => structure.id) } }] : []),
      ...(orderIds.length > 0 ? [{ recordType: 'SalesOrder', recordId: { in: orderIds }, action: { in: [...ORDER_CHANGE_ACTIONS] } }] : []),
    ]
    if (which.length === 0) return { changes: [], count: 0 }
    const rows = await client.auditLog.findMany({
      where: { OR: which },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: CHANGES_READ,
      select: { id: true, at: true, requestId: true, audience: true, actorId: true, action: true, recordType: true, recordId: true, before: true, after: true },
    })
    const ruleById = new Map(rules.map((rule) => [rule.id, rule]))
    const seen = structureChangesOf(rows.map((row) => ({ ...row, at: toUtcIso(row.at), audience: String(row.audience) }))).filter((change) => {
      const rule = change.ruleId ? ruleById.get(change.ruleId) : undefined
      return reaches(rule?.partyId) && reaches(change.when?.partyId) && reaches(change.wasWhen?.partyId)
    })
    const shown = seen.slice(0, CHANGES_SHOWN)

    // ---- the names of what the shown changes name ----
    const whenOf = (change: (typeof shown)[number]): ChangeWhen | null => {
      if (change.when) return change.when
      const rule = change.ruleId ? ruleById.get(change.ruleId) : undefined
      return rule ? { partyId: rule.partyId, category: rule.category } : null
    }
    const parties = await partyNames(client, shown.flatMap((change) => [whenOf(change)?.partyId ?? null, change.wasWhen?.partyId ?? null]))
    const structureNames = new Map(structures.map((structure) => [structure.id, structure.name]))
    const ruleStructure = (change: (typeof shown)[number]): string | null => change.structureId ?? (change.ruleId ? (ruleById.get(change.ruleId)?.structureId ?? null) : null)
    const orders = new Map((await client.salesOrder.findMany({ where: { id: { in: shown.flatMap((change) => (change.orderId ? [change.orderId] : [])) } }, select: { id: true, number: true } })).map((order) => [order.id, order.number]))
    const people = await userNames(client, shown.filter((change) => change.audience === 'OFFICE').map((change) => change.actorId))
    const whenOut = (when: ChangeWhen | null) => (when ? { party: when.partyId ? { id: when.partyId, name: parties.get(when.partyId) ?? '' } : null, category: when.category } : null)
    const named = (structureId: string | null, name: string | null = null) => (structureId ? { id: structureId, name: name ?? structureNames.get(structureId) ?? '' } : null)

    return {
      changes: shown.map((change) => {
        const who = whoFaceOf({ audience: change.audience as LogAudience, actorId: change.actorId, actorName: people.get(change.actorId) ?? null }, 'office', { workerNamesOpen: false })
        const rule = change.ruleId ? ruleById.get(change.ruleId) : undefined
        // A changed or switched rule says its number now (an open rule's place); a closed one none.
        const place = change.place ?? (rule && !rule.closed && (change.kind === 'RULE_CHANGED' || change.kind === 'RULE_ON' || change.kind === 'RULE_OFF') ? rule.sortOrder : null)
        return {
          id: change.id,
          at: change.at,
          who: { face: who.face, name: who.name },
          kind: change.kind,
          place,
          when: change.ruleId ? whenOut(whenOf(change)) : null,
          wasWhen: whenOut(change.wasWhen),
          structure: change.kind === 'ORDER_BACK' ? null : named(change.kind === 'ORDER_BY_HAND' ? change.structureId : ruleStructure(change), change.structureName),
          wasStructure: named(change.wasStructureId),
          order: change.orderId ? { id: change.orderId, number: orders.get(change.orderId) ?? '' } : null,
        }
      }),
      count: seen.length,
    }
  })
}
