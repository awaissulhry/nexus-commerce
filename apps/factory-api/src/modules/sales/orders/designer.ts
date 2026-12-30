import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { WORK_ROLE } from '@nexus/factory-domain/people/by-customer/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import type { FactoryClient } from '@nexus/factory-db'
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
 * owr-s2-f1 (finish audit OFFICE-ORDERS row 3; prototype rec.js:104 + core.js:746 `designHelp`: ONE press gives the graphics): `userId`
 * optional — left out, each record goes to ITS customer's Factory designer (PortalSettings.factoryDesignerId, else the backup), an
 * active office person; a record whose customer has none refuses the whole act (409, NO_FACTORY_DESIGNER), before anything is written.
 * The order page's one press sends no userId; the sheet's bulk window still names the person.
 */

export const NO_FACTORY_DESIGNER = Object.freeze({
  en: 'This customer has no factory designer yet. Choose one in the customer’s portal settings, or give the order to a person.',
  it: 'Questo cliente non ha ancora un designer della fabbrica. Sceglilo nelle impostazioni del portale del cliente, o affida l’ordine a una persona.',
})

export const GIVE_DESIGNER_MAX = 100

export const NOT_AN_OFFICE_PERSON = Object.freeze({
  en: 'Give the orders to an active person of the office.',
  it: 'Affida gli ordini a una persona attiva dell’ufficio.',
})

export const giveToDesignerContract = defineContract({
  body: input({ orderIds: z.array(id()).max(GIVE_DESIGNER_MAX).default([]), requestIds: z.array(id()).max(GIVE_DESIGNER_MAX).default([]), userId: id().optional() }),
  response: { 200: output({ added: z.number().int() }) },
})

/** POST /sales/orders/designer (see the file's head). */
export async function giveToDesigner(caller: CommandCaller, body: { readonly orderIds?: readonly string[]; readonly requestIds?: readonly string[]; readonly userId?: string | undefined }, idempotencyKey?: string): Promise<{ added: number }> {
  const context = officeContextOf(caller)
  const ids = [...new Set(body.orderIds ?? [])]
  const requestIds = [...new Set(body.requestIds ?? [])]
  if (ids.length + requestIds.length === 0 || ids.length + requestIds.length > GIVE_DESIGNER_MAX) {
    const words = `Pick 1 to ${GIVE_DESIGNER_MAX} orders.`
    const it = `Scegli da 1 a ${GIVE_DESIGNER_MAX} ordini.`
    throw new ValidationError(words, [{ path: 'body/orderIds', ...inWords(words, it) }], it)
  }
  const { orders, requests } = await caller.withClient(async (client) => {
    const rows = ids.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true } }) : []
    for (const orderId of ids) await assertSees(client, context, ORDERS_MANAGE, rows.find((row) => row.id === orderId) ?? null, { salesOrderId: orderId })
    const asked = requestIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, companyId: true, partyId: true } }) : []
    for (const requestId of requestIds) await assertSees(client, context, ORDERS_MANAGE, asked.find((row) => row.id === requestId) ?? null, { requestId }, 'Order request')
    return { orders: rows, requests: asked }
  })
  const outcome = await command(caller, { name: 'orders.designer.give', idempotencyKey, input: { orderIds: ids, requestIds, ...(body.userId ? { userId: body.userId } : {}) } }, async (tools) => {
    // The person of each record: the one named, or (one press) the record's customer's Factory designer — all known before any write.
    const named = body.userId ? await tools.tx.user.findFirst({ where: { id: body.userId, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } }) : null
    if (body.userId && !named) throw new ValidationError(NOT_AN_OFFICE_PERSON.en, [{ path: 'body/userId', ...inWords(NOT_AN_OFFICE_PERSON.en, NOT_AN_OFFICE_PERSON.it) }], NOT_AN_OFFICE_PERSON.it)
    const designerOf = named ? null : await customersDesigners(tools.tx, [...orders, ...requests].map((record) => record.partyId))
    const personOf = (partyId: string): string => {
      const person = named?.id ?? designerOf?.get(partyId)
      // gh-s1-words-2 (glitch hunt 12-07, A13): the path lets the order page say it in the reader's words (the message is the log line).
      if (!person) throw new DomainError('invalid_state', NO_FACTORY_DESIGNER.en, [{ path: 'designer/NONE', ...inWords(NO_FACTORY_DESIGNER.en, NO_FACTORY_DESIGNER.it) }], { en: NO_FACTORY_DESIGNER.en, it: NO_FACTORY_DESIGNER.it })
      return person
    }
    for (const record of [...orders, ...requests]) personOf(record.partyId)
    let added = 0
    for (const order of orders) {
      const person = personOf(order.partyId)
      const isNew = (await putPeopleOnOrder(tools, { salesOrderId: order.id, userIds: [person], byUserId: context.actorId })) > 0
      if (isNew) added += 1
      tools.audit({ action: 'orders.designer.give', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { userId: person, added: isNew } })
    }
    for (const request of requests) {
      const person = personOf(request.partyId)
      const isNew = (await putPeopleOnRequest(tools, { requestId: request.id, userIds: [person], byUserId: context.actorId })) > 0
      if (isNew) added += 1
      tools.audit({ action: 'orders.designer.give', recordType: 'PortalOrderRequest', recordId: request.id, companyId: request.companyId, after: { userId: person, added: isNew } })
    }
    return added
  })
  return { added: outcome.result }
}

/**
 * owr-s2-f1: each customer's Factory designer — PortalSettings.factoryDesignerId when that person is an active office person, else its
 * backup (factoryDesignerBackupId) when active; a customer with neither has no entry.
 */
export async function customersDesigners(tx: CommandTx | FactoryClient, partyIds: readonly string[]): Promise<Map<string, string>> {
  const parties = [...new Set(partyIds)]
  const slots = parties.length > 0 ? await tx.portalSettings.findMany({ where: { partyId: { in: parties } }, select: { partyId: true, factoryDesignerId: true, factoryDesignerBackupId: true } }) : []
  const wanted = [...new Set(slots.flatMap((slot) => [slot.factoryDesignerId, slot.factoryDesignerBackupId]).filter((value): value is string => value !== null))]
  const active = new Set((wanted.length > 0 ? await tx.user.findMany({ where: { id: { in: wanted }, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } }) : []).map((user) => user.id))
  const out = new Map<string, string>()
  for (const slot of slots) {
    const person = [slot.factoryDesignerId, slot.factoryDesignerBackupId].find((value): value is string => value !== null && active.has(value))
    if (person) out.set(slot.partyId, person)
  }
  return out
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
