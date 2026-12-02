import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { WORK_ROLE } from '@nexus/factory-domain/people/by-customer/rules'
import { command, type CommandCaller } from '../../../core/command'
import { liveAssignmentsOf } from '../../../platform/auth/roles/assignments'
import { assertSees, officeContextOf } from './access'
import { putPeopleOnOrder, putPeopleOnRequest } from './people-writer'

/**
 * owb-of1 (order workflow, plan.md § 5f "Give the graphics to the designer"; lead S2 ask 2026-11-28 for web A's bulk act):
 * POST /sales/orders/designer { orderIds (1–100 orders), userId (an active office person) } → { added } — puts one person (the
 * designer) on each order through the ONE people writer (people-writer.ts putPeopleOnOrder: a follow row, reason ADDED, kept not
 * doubled), so the designer sees them (on-the-order.ts) and is told their news. orders.manage over EVERY order, all or nothing:
 * an order the caller may not see is 404 ("Sales order not found."), one it sees but may not manage is 403 — checked before
 * anything is written. ONE command, one audit row per order (`orders.designer.give`: who was given it, and whether they were new).
 * `added` = how many orders the person is new on.
 * owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02; prototype sheet.js:152 / core.js:644 — the bulk act on draft and sent rows
 * too): + `requestIds` (Draft and Sent orders, PortalOrderRequest) — the same checks (404 unseen, 403 not managed, before any write), the
 * same writer (people-writer.ts putPeopleOnRequest), one audit row each; 1–100 records in all.
 */

export const GIVE_DESIGNER_MAX = 100

export const NOT_AN_OFFICE_PERSON = Object.freeze({
  en: 'Give the orders to an active person of the office.',
  it: 'Affida gli ordini a una persona attiva dell’ufficio.',
})

export const giveToDesignerContract = defineContract({
  body: input({ orderIds: z.array(id()).max(GIVE_DESIGNER_MAX).default([]), requestIds: z.array(id()).max(GIVE_DESIGNER_MAX).default([]), userId: id() }),
  response: { 200: output({ added: z.number().int() }) },
})

/** POST /sales/orders/designer (see the file's head). */
export async function giveToDesigner(caller: CommandCaller, body: { readonly orderIds?: readonly string[]; readonly requestIds?: readonly string[]; readonly userId: string }, idempotencyKey?: string): Promise<{ added: number }> {
  const context = officeContextOf(caller)
  const ids = [...new Set(body.orderIds ?? [])]
  const requestIds = [...new Set(body.requestIds ?? [])]
  if (ids.length + requestIds.length === 0 || ids.length + requestIds.length > GIVE_DESIGNER_MAX) {
    const words = `Pick 1 to ${GIVE_DESIGNER_MAX} orders.`
    throw new ValidationError(words, [{ path: 'body/orderIds', message: words }])
  }
  const { orders, requests } = await caller.withClient(async (client) => {
    const rows = ids.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true } }) : []
    for (const orderId of ids) await assertSees(client, context, ORDERS_MANAGE, rows.find((row) => row.id === orderId) ?? null, { salesOrderId: orderId })
    const asked = requestIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, companyId: true, partyId: true } }) : []
    for (const requestId of requestIds) await assertSees(client, context, ORDERS_MANAGE, asked.find((row) => row.id === requestId) ?? null, { requestId }, 'Order request')
    return { orders: rows, requests: asked }
  })
  const outcome = await command(caller, { name: 'orders.designer.give', idempotencyKey, input: { orderIds: ids, requestIds, userId: body.userId } }, async (tools) => {
    const person = await tools.tx.user.findFirst({ where: { id: body.userId, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
    if (!person) throw new ValidationError(NOT_AN_OFFICE_PERSON.en, [{ path: 'body/userId', message: NOT_AN_OFFICE_PERSON.en }])
    let added = 0
    for (const order of orders) {
      const isNew = (await putPeopleOnOrder(tools, { salesOrderId: order.id, userIds: [person.id], byUserId: context.actorId })) > 0
      if (isNew) added += 1
      tools.audit({ action: 'orders.designer.give', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { userId: person.id, added: isNew } })
    }
    for (const request of requests) {
      const isNew = (await putPeopleOnRequest(tools, { requestId: request.id, userIds: [person.id], byUserId: context.actorId })) > 0
      if (isNew) added += 1
      tools.audit({ action: 'orders.designer.give', recordType: 'PortalOrderRequest', recordId: request.id, companyId: request.companyId, after: { userId: person.id, added: isNew } })
    }
    return added
  })
  return { added: outcome.result }
}

// ---- owr-s2-24 (look W-14c): who "Give the graphics to the designer" lists — the designers, not every office person ----------------

/** One person the window may give the orders to: the name, and whether it is the reader. */
export interface DesignerPerson {
  readonly id: string
  readonly name: string
  readonly me: boolean
}

export const designerPeopleContract = defineContract({
  response: { 200: output({ people: z.array(output({ id: id(), name: z.string(), me: z.boolean() })) }) },
})

/**
 * The designers among the active office people: who holds the role template "designer" (`WORK_ROLE.DESIGNER`, factory-domain
 * auth/roles/templates.ts) in a live assignment — the people the design calls the designer (prototype core.js OFFICE_STAFF's
 * designers; `sheet.js:152` "Give the graphics to the designer"). Pure: the people in their order (by name), `me` for the reader.
 */
export function designersOf(users: readonly { readonly id: string; readonly displayName: string }[], roles: ReadonlyMap<string, readonly { readonly roleKey: string }[]>, actorId: string): DesignerPerson[] {
  return users.filter((user) => (roles.get(user.id) ?? []).some((role) => role.roleKey === WORK_ROLE.DESIGNER)).map((user) => ({ id: user.id, name: user.displayName, me: user.id === actorId }))
}

/**
 * GET /sales/orders/designer/people → { people } — the designers (`designersOf`) by name, for the window "Give n orders to the
 * designer" (before: every office person a task may be given to, GET /tasks/assignees). orders.manage (the manifest: the act's own
 * right, held in any grant); names only — no role words, no customer, no price. `now`: the role assignment's clock (the office auth's).
 */
export async function designerPeople(caller: CommandCaller, now: Date): Promise<{ people: DesignerPerson[] }> {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const users = await client.user.findMany({ where: { audience: 'OFFICE', status: 'ACTIVE' }, select: { id: true, displayName: true }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }] })
    const roles = await liveAssignmentsOf(client, users.map((user) => user.id), now)
    return { people: designersOf(users, roles, context.actorId) }
  })
}
