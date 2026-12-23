import type { FactoryClient } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { PRODUCTION_STRUCTURES_RULES } from '@nexus/factory-domain/production/structures/permissions'
import { STRUCTURE_REFUSALS, structureOf, type StructureFrom } from '@nexus/factory-domain/production/structures/rules'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { refuse } from '../../people/employees/access'
import { teamFaces } from '../../people/teams/faces'
import { mayOn, officeContextOf } from '../../sales/orders/access'
import { readOrder, type OrderRow } from '../order-teams/read'
import { KEPT_STANDS, isOpenStatus, isPrinted, madeLinesOf, namesFor, openOverridesOf, partyNames, readsAt, rulesOfCompany, structuresByIds, userNames } from './facts'
import { linePicturesOf } from './pictures'
import { replanInCommand } from './replan'

/**
 * One order's structure (owb-ss6 step 6.3; build/briefs/owb-ss6.md § Shape; design § 5zj C structSec, oplanModal): each made line
 * takes its own structure — chosen by hand for the order, else the first rule that fits, else the normal way — and keeps it at the
 * order's FIRST print (OrderLineStructureKept, written by the print command). From then on nothing changes it.
 *
 *   GET    /production/orders/:orderId/structure   each line: structure, rule, from, why, kept and what it kept (owb-ss-lm4c: the
 *                                                  snapshot's name, rule when, teams, people), its garment picture (owb-ss-lm4e,
 *                                                  ./pictures.ts); the order's head with its subject; the order's open structure by hand;
 *                                                  read by whoever sees the order (orders.view) or holds production.structures
 *                                                  .rules / .manage over its company and customer
 *   PUT    /production/orders/:orderId/structure   { structureId | null (the normal way), why }: the open one by hand is ended and
 *                                                  the new one written (an ended row never changes)
 *   DELETE /production/orders/:orderId/structure   back to the rules: the open one by hand is ended (none: nothing to do)
 *
 * PUT and DELETE need production.structures.rules over the order's company and customer, and only before the order's FIRST print
 * while it is not started (PENDING_APPROVAL, CONFIRMED). One audit row on the order (recordType SalesOrder). Refusals are 409s
 * with `refusal/<CODE>`: PRINTED, ORDER_STARTED, ORDER_STRUCTURE_NOT_OPEN. Both re-plan the order's teams when a rule gave them or
 * it has none (./replan.ts: a confirmed order that is not printed follows its structure live).
 */

const NOT_FOUND = 'Sales order not found.'
const NOT_CHANGER = 'You may see this order’s structure but not change it: the owner and sales choose it.'

/** Who reads an order's structure. */
const seesOrderStructure = (context: OfficeContext, order: OrderRow): boolean => mayOn(context, ORDERS_VIEW, order) || readsAt(context, order)

/** The words of a line kept at the first print. */
const KEPT_WORDS: Readonly<Record<StructureFrom, string>> = Object.freeze({
  RULE: 'Kept at the first print: a rule gave it.',
  ORDER: 'Kept at the first print: chosen by hand for this order.',
  NORMAL: 'Kept at the first print: the normal way.',
})
const STARTED_WORDS = 'The work on this order started before it kept a structure: the normal way.'

/** What a line kept at the first print, as its snapshot holds it (keep.ts); a part it does not hold reads empty. */
interface KeptSnapshot {
  readonly name: string | null
  readonly when: { readonly partyId: string | null; readonly category: string | null } | null
  readonly teams: readonly { readonly id: string; readonly name: string }[]
  readonly people: readonly { readonly id: string; readonly name: string }[]
  /** owr-s3-fin1 (prototype rules.js:85 planKeptHTML `snap.steps`): the route's steps it kept (keep.ts `route`, since owr-s3-4), in order; none: as the product says. */
  readonly steps: readonly { readonly departmentId: string }[]
}

const recordOf = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(recordOf) : [])
const namedOf = (value: unknown) => listOf(value).flatMap((entry) => (textOf(entry.id) ? [{ id: textOf(entry.id)!, name: textOf(entry.name) ?? '' }] : []))
/** The kept route's steps in their order (`route.steps`: seq, departmentId); a snapshot from before owr-s3-4, or a product's route, keeps none. */
const keptStepsOf = (route: unknown) =>
  listOf(recordOf(route).steps)
    .flatMap((step) => (textOf(step.departmentId) && typeof step.seq === 'number' ? [{ seq: step.seq, departmentId: textOf(step.departmentId)! }] : []))
    .sort((a, b) => a.seq - b.seq)
    .map((step) => ({ departmentId: step.departmentId }))

function keptSnapshotOf(snapshot: unknown): KeptSnapshot {
  const kept = recordOf(snapshot)
  const when = kept.when === null || kept.when === undefined ? null : recordOf(kept.when)
  return {
    name: textOf(kept.name),
    when: when ? { partyId: textOf(when.partyId), category: textOf(when.category) } : null,
    teams: namedOf(kept.teams),
    people: namedOf(kept.people),
    steps: keptStepsOf(kept.route),
  }
}

/** The answer of GET (and of PUT and DELETE) for one order the caller sees. */
export async function orderStructureAnswer(client: FactoryClient | CommandTx, context: OfficeContext, order: OrderRow) {
  const printed = await isPrinted(client, order.id)
  const started = printed || !isOpenStatus(order.status)
  const lines = await madeLinesOf(client, [order.id])
  const override = (await openOverridesOf(client, [order.id])).get(order.id) ?? null
  const kept = new Map((await client.orderLineStructureKept.findMany({ where: { salesOrderId: order.id, ...KEPT_STANDS }, select: { salesOrderLineId: true, structureId: true, ruleId: true, keptFrom: true, snapshot: true } })).map((row) => [row.salesOrderLineId, row]))
  const rules = started ? [] : await rulesOfCompany(client, order.companyId)
  const structures = await structuresByIds(client, [...rules.map((rule) => rule.structureId), override?.structureId ?? null, ...[...kept.values()].map((row) => row.structureId)])
  const names = namesFor(context, order.companyId, await partyNames(client, rules.map((rule) => rule.partyId)))
  const by = override?.createdById ? ((await userNames(client, [override.createdById])).get(override.createdById) ?? 'Office') : 'Office'
  const customer = (await partyNames(client, [order.partyId])).get(order.partyId) ?? ''
  // owb-ss-lm4e (prototype oplanModal head "SEED-SO-0107 · Race suits 2027"): the order's subject — its request's, else the customer's reference.
  const request = await client.portalOrderRequest.findFirst({ where: { salesOrderId: order.id, subject: { not: null } }, orderBy: [{ createdAt: 'asc' }], select: { subject: true } })
  const subject = request?.subject?.trim() || order.customerRef?.trim() || null
  // owb-ss-lm4c (prototype planKeptHTML): what each kept line kept, its teams with today's picture when the team still exists.
  const snapshots = new Map([...kept.values()].map((row) => [row.salesOrderLineId, keptSnapshotOf(row.snapshot)]))
  const faces = await teamFaces(client, [...snapshots.values()].flatMap((snapshot) => snapshot.teams.map((team) => team.id)))
  // A kept rule names the order's own customer or any (the reader sees the order, so its customer's name).
  const keptAs = (snapshot: KeptSnapshot) => ({
    name: snapshot.name,
    when: snapshot.when ? { party: snapshot.when.partyId === null ? null : { id: snapshot.when.partyId, name: snapshot.when.partyId === order.partyId ? customer : '' }, category: snapshot.when.category } : null,
    teams: snapshot.teams.map((team) => ({ id: team.id, name: team.name, picture: faces.get(team.id)?.picture ?? null })),
    people: [...snapshot.people],
    steps: [...snapshot.steps],
  })
  const structureOut = (structureId: string | null, name: string | null = null) => (structureId === null ? null : { id: structureId, name: name ?? structures.get(structureId)?.name ?? '' })
  return {
    orderId: order.id,
    /** The order's head in the window (owb-ss-lm4b; prototype oplanModal): its number, status and customer (who sees the order sees it). */
    order: { number: order.number, subject, status: order.status, party: { id: order.partyId, name: customer } },
    printed,
    started,
    byHand: override ? { structureId: override.structureId, why: override.why, by, at: override.createdAt.toISOString() } : null,
    lines: lines.map((line) => {
      const keep = kept.get(line.id)
      if (keep) {
        const from = keep.keptFrom as StructureFrom
        const snapshot = snapshots.get(line.id)!
        return { salesOrderLineId: line.id, label: line.label, category: line.category, structure: structureOut(keep.structureId, snapshot.name), rule: keep.ruleId === null ? null : { id: keep.ruleId }, from, why: KEPT_WORDS[from], kept: true, keptAs: keptAs(snapshot) }
      }
      if (started) return { salesOrderLineId: line.id, label: line.label, category: line.category, structure: null, rule: null, from: 'NORMAL' as StructureFrom, why: STARTED_WORDS, kept: false, keptAs: null }
      const taken = structureOf({ partyId: order.partyId, category: line.category }, rules, override, names)
      return { salesOrderLineId: line.id, label: line.label, category: line.category, structure: structureOut(taken.structureId), rule: taken.ruleId === null ? null : { id: taken.ruleId }, from: taken.from, why: taken.why, kept: false, keptAs: null }
    }),
    may: { change: mayOn(context, PRODUCTION_STRUCTURES_RULES, order) && !started },
  }
}

/** The answer with each line's garment picture (./pictures.ts), presigned outside every read and transaction (a command's stored answer never holds an address). */
async function withPictures(caller: CommandCaller, order: Pick<OrderRow, 'id' | 'partyId'>, answer: Awaited<ReturnType<typeof orderStructureAnswer>>) {
  const pictures = await linePicturesOf(caller, order)
  const { lines, ...head } = answer
  return { ...head, lines: lines.map((line) => ({ ...line, picture: pictures.get(line.salesOrderLineId) ?? null })) }
}

/** GET /production/orders/:orderId/structure. */
export async function orderStructure(caller: CommandCaller, orderId: string) {
  const context = officeContextOf(caller)
  const { order, answer } = await caller.withClient(async (client) => {
    const order = await readOrder(client, orderId)
    if (!order || !seesOrderStructure(context, order)) throw new NotFoundError(NOT_FOUND)
    return { order, answer: await orderStructureAnswer(client, context, order) }
  })
  return withPictures(caller, order, answer)
}

/** The order the caller sees (else 404) and may choose the structure of (else 403). */
async function changeableOrder(caller: CommandCaller, context: OfficeContext, orderId: string): Promise<OrderRow> {
  const order = await caller.withClient((client) => readOrder(client, orderId))
  if (!order || !seesOrderStructure(context, order)) throw new NotFoundError(NOT_FOUND)
  if (!mayOn(context, PRODUCTION_STRUCTURES_RULES, order)) throw new ForbiddenError(NOT_CHANGER)
  return order
}

/** Under the order's lock: the order again, refused once printed or started. */
async function stillOpen(tx: CommandTx, orderId: string): Promise<OrderRow> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`factory.order-structure|${orderId}`}::text, 0))`
  const order = (await readOrder(tx, orderId))!
  if (await isPrinted(tx, orderId)) refuse('PRINTED', STRUCTURE_REFUSALS.PRINTED)
  if (!isOpenStatus(order.status)) refuse('ORDER_STARTED', STRUCTURE_REFUSALS.ORDER_STARTED)
  return order
}

/** PUT /production/orders/:orderId/structure. */
export async function putOrderStructure(caller: CommandCaller, orderId: string, body: { readonly structureId: string | null; readonly why: string }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await changeableOrder(caller, context, orderId)
  const { result } = await command(caller, { name: 'production.setOrderStructure', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const order = await stillOpen(tx, orderId)
    if (body.structureId !== null) {
      const structure = (await structuresByIds(tx, [body.structureId])).get(body.structureId)
      if (!structure || structure.companyId !== order.companyId || structure.closed) refuse('ORDER_STRUCTURE_NOT_OPEN', STRUCTURE_REFUSALS.ORDER_STRUCTURE_NOT_OPEN, 'structureId')
    }
    const current = (await openOverridesOf(tx, [orderId])).get(orderId) ?? null
    // The open one ends first (one open row per order: OrderStructureOverride_one_open).
    if (current) await tx.orderStructureOverride.update({ where: { id: current.id }, data: { endedAt: now, endedById: context.actorId }, select: { id: true } })
    const why = body.why.trim()
    await tx.orderStructureOverride.create({
      data: { id: newId(), companyId: order.companyId, partyId: order.partyId, salesOrderId: orderId, structureId: body.structureId, normalWay: body.structureId === null, why, createdAt: now, createdById: context.actorId },
      select: { id: true },
    })
    tools.audit({
      action: 'production.setOrderStructure',
      recordType: 'SalesOrder',
      recordId: orderId,
      companyId: order.companyId,
      before: current ? { byHand: { structureId: current.structureId, why: current.why } } : { byHand: null },
      after: { byHand: { structureId: body.structureId, why } },
    })
    await replanInCommand(tools, { orderId }, context.actorId, 'production.setOrderStructure')
    return orderStructureAnswer(tx, context, order)
  })
  return withPictures(caller, seen, result)
}

/** DELETE /production/orders/:orderId/structure. */
export async function endOrderStructure(caller: CommandCaller, orderId: string, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await changeableOrder(caller, context, orderId)
  const open = await caller.withClient((client) => openOverridesOf(client, [orderId]))
  // Nothing by hand: the order follows the rules already.
  if (!open.has(orderId)) return withPictures(caller, seen, await caller.withClient((client) => orderStructureAnswer(client, context, seen)))
  const { result } = await command(caller, { name: 'production.endOrderStructure', idempotencyKey, input: { orderId } }, async (tools) => {
    const { tx, now } = tools
    const order = await stillOpen(tx, orderId)
    const current = (await openOverridesOf(tx, [orderId])).get(orderId) ?? null
    if (current) await tx.orderStructureOverride.update({ where: { id: current.id }, data: { endedAt: now, endedById: context.actorId }, select: { id: true } })
    tools.audit({
      action: 'production.endOrderStructure',
      recordType: 'SalesOrder',
      recordId: orderId,
      companyId: order.companyId,
      before: { byHand: current ? { structureId: current.structureId, why: current.why } : null },
      after: { byHand: null, backToTheRules: true },
    })
    await replanInCommand(tools, { orderId }, context.actorId, 'production.endOrderStructure')
    return orderStructureAnswer(tx, context, order)
  })
  return withPictures(caller, seen, result)
}
