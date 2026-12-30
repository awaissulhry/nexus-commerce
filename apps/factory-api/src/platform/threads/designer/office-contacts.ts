import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import { contactChoiceProblems, contactStepFor, isFactoryDesigner, type ContactStep, type ContactUntil } from '@nexus/factory-domain/threads/designer/contact'
import { contactLine, PASS_WORDS } from '@nexus/factory-domain/threads/designer/passes'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { designersAmong } from '../chat/known-people'
import { recordLabelOf } from '../labels'
import { contextOf, ensureThread, writeMessage } from '../threads'
import { contactsOf, DAY_OF, inForceWhere } from './contacts'
import type { ContactView } from './contract'

/**
 * The office opens, changes and stops the contact of a factory designer with a customer (factory-domain threads/designer/contact, THE rule).
 * Who may: whoever may add people to a chat of that customer (threads.groups.manageOwn, or .manage) over the order's company and customer.
 *
 *   set     one press: a step for ONE order or for ALL orders of the customer, until the design is approved, a day, or no end. The contact it
 *           replaces ends (never changes); "No contact" on an order while all orders are open is a row of its own; "No contact" for all ends
 *           every contact of the two. A wish to write that waits is answered by it; words that wait do not go once the way is closed.
 *   stop    every open contact (of a customer, of a designer, or all the reader may change), at once.
 *   undo    what one press ended is open again and what it opened is ended — unless somebody changed it since (409).
 *   ended   by itself: the last day is over (read, never written), or the design of the order was approved (`endOnApproval`, in the answer's
 *           own settle).
 *
 * Each change of an order's contact is one line in its conversation that only the office and the designer read, one row in the log, and one
 * live event: the designer hears it (platform/notifications/rules/designer.ts).
 */

type Client = FactoryClient | CommandTx
export type OrderType = 'SalesOrder' | 'PortalOrderRequest'

/** Whether this person may open and stop contacts with this customer, and pass on what waits: the office's people — never a factory designer here, whatever other right they hold. */
export const mayContact = (actor: Actor, at: ScopedRecord): boolean => !isFactoryDesigner(actor, at) && (can(actor, THREADS_GROUPS_MANAGE_OWN, at) || can(actor, THREADS_GROUPS_MANAGE, at))

const officeOf = (caller: CommandCaller): { readonly context: OfficeContext; readonly actor: Actor } => {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return { context: context as OfficeContext, actor: actorOf(context) }
}

/** The order or sent order a contact is about, with its customer and company; null: none. */
export async function orderPlaceOf(client: Client, recordType: OrderType, recordId: string): Promise<{ readonly companyId: string; readonly partyId: string } | null> {
  const select = { companyId: true, partyId: true } as const
  return recordType === 'SalesOrder' ? client.salesOrder.findUnique({ where: { id: recordId }, select }) : client.portalOrderRequest.findUnique({ where: { id: recordId }, select })
}

/** The customer this person may open contacts with, by its id or by one of its orders; else not found. */
async function placeOf(client: FactoryClient, actor: Actor, query: { readonly partyId?: string | undefined; readonly recordType?: OrderType | undefined; readonly recordId?: string | undefined }) {
  const order = query.recordType && query.recordId ? await orderPlaceOf(client, query.recordType, query.recordId) : null
  if (query.recordId && (!order || (query.partyId && order.partyId !== query.partyId))) throw new NotFoundError('Order not found.', 'L’ordine non si trova.')
  const partyId = order?.partyId ?? query.partyId
  if (!partyId) throw new ValidationError('Name a customer or an order.', [{ path: 'querystring/partyId', ...inWords('Name a customer or an order.', 'Serve un cliente o un ordine.') }])
  const party = await client.party.findFirst({ where: { id: partyId, roles: { hasSome: ['CUSTOMER', 'BRAND'] } }, select: { id: true, code: true, legalName: true, tradeName: true, companyId: true } })
  if (!party || !mayContact(actor, { companyId: order?.companyId ?? party.companyId, partyId: party.id })) throw new NotFoundError('Customer not found.', 'Il cliente non si trova.')
  return { party: { id: party.id, code: party.code, name: party.tradeName ?? party.legalName }, companyId: order?.companyId ?? party.companyId, order: order && query.recordType && query.recordId ? { type: query.recordType, id: query.recordId } : null }
}

const ROW = { id: true, partyId: true, userId: true, step: true, recordType: true, recordId: true, until: true, untilDay: true, createdAt: true, createdById: true } as const satisfies Prisma.DesignerContactSelect
type Row = Prisma.DesignerContactGetPayload<{ select: typeof ROW }>

/** The rows as the office reads them (names of its own people, the customer's, the order's label). */
async function viewsOf(client: Client, rows: readonly Row[]): Promise<ContactView[]> {
  if (rows.length === 0) return []
  const people = new Map((await client.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => [row.userId, row.createdById]))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const parties = new Map((await client.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, party]))
  const out: ContactView[] = []
  for (const row of rows) {
    const party = parties.get(row.partyId)
    const type = row.recordType as OrderType | null
    out.push({
      contactId: row.id,
      user: { id: row.userId, name: people.get(row.userId) ?? '' },
      party: { id: row.partyId, code: party?.code ?? '', name: party?.tradeName ?? party?.legalName ?? '' },
      step: row.step as ContactStep,
      record: type && row.recordId ? { type, id: row.recordId, label: (await recordLabelOf(client, type, row.recordId)) ?? '' } : null,
      until: row.until as ContactUntil,
      untilDay: row.untilDay ? row.untilDay.toISOString().slice(0, 10) : null,
      since: toUtcIso(row.createdAt),
      by: people.get(row.createdById) ?? null,
    })
  }
  return out
}

/** GET /designer-contacts */
export async function contactsHere(caller: CommandCaller, query: { readonly partyId?: string | undefined; readonly recordType?: OrderType | undefined; readonly recordId?: string | undefined }) {
  const { actor } = officeOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const { party, companyId, order } = await placeOf(client, actor, query)
    const linked = order === null ? [] : await linkedOrders(client, order)
    const rows = await client.designerContact.findMany({ where: { AND: [inForceWhere(now), { partyId: party.id }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: ROW })
    // Who: the designers on the order (or given to the customer), its named designer, and whoever has a contact here.
    const slot = await client.portalSettings.findFirst({ where: { partyId: party.id }, select: { factoryDesignerId: true, factoryDesignerBackupId: true } })
    const given = order
      ? (await client.recordFollower.findMany({ where: { OR: linked.map((record) => ({ recordType: record.type, recordId: record.id })) }, select: { userId: true } })).map((row) => row.userId)
      : (await client.partyOfficePerson.findMany({ where: { partyId: party.id, endedAt: null }, select: { userId: true } })).map((row) => row.userId)
    const here = rows.filter((row) => row.recordId === null || linked.some((record) => record.id === row.recordId))
    const asked = [...new Set([...given, slot?.factoryDesignerId, slot?.factoryDesignerBackupId, ...(order ? here : rows).map((row) => row.userId)].filter((userId): userId is string => typeof userId === 'string'))]
    const designers = await designersAmong(client, asked, { companyId, partyId: party.id }, now)
    const users = await client.user.findMany({ where: { id: { in: [...designers] }, status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true, displayName: true } })
    const facts = await contactsOf(client, users.map((user) => user.id), now, party.id)
    const views = new Map((await viewsOf(client, here)).map((view) => [view.contactId, view]))
    const designApproved = order !== null && (await designIsApproved(client, linked))
    return {
      party,
      designApproved,
      designers: users.map((user) => {
        const mine = here.filter((row) => row.userId === user.id)
        const own = mine.find((row) => row.recordId !== null)
        const all = mine.find((row) => row.recordId === null)
        return { user: { id: user.id, name: user.displayName }, works: given.includes(user.id), step: contactStepFor({ contacts: facts.get(user.id) ?? [] }, party.id, order?.id), here: own ? views.get(own.id)! : null, all: all ? views.get(all.id)! : null }
      }),
      mayChange: true,
    }
  })
}

/** An order with the sent orders it came from, or a sent order with the order made from it: one conversation's life, one contact. */
async function linkedOrders(client: Client, order: { readonly type: OrderType; readonly id: string }): Promise<{ readonly type: OrderType; readonly id: string }[]> {
  if (order.type === 'SalesOrder') return [order, ...(await client.portalOrderRequest.findMany({ where: { salesOrderId: order.id }, select: { id: true } })).map((row) => ({ type: 'PortalOrderRequest' as const, id: row.id }))]
  const made = (await client.portalOrderRequest.findUnique({ where: { id: order.id }, select: { salesOrderId: true } }))?.salesOrderId
  return made ? [order, { type: 'SalesOrder', id: made }] : [order]
}

const DESIGN_KINDS = ['ARTWORK', 'PROOF'] as const
/**
 * Whether the design of an order is approved: something was asked, the newest ask of each design (the order's, each line's) is a yes, and no
 * finished design waits to go. One yes of several is not the end of the work.
 */
async function designIsApproved(client: Client, linked: readonly { readonly type: OrderType; readonly id: string }[]): Promise<boolean> {
  const orderIds = linked.filter((record) => record.type === 'SalesOrder').map((record) => record.id)
  const lines = orderIds.length === 0 ? [] : await client.salesOrderLine.findMany({ where: { orderId: { in: orderIds }, takenOut: false }, select: { id: true } })
  const records = linked.map((record) => ({ recordType: record.type, recordId: record.id }))
  const asks = await client.approvalRequest.findMany({ where: { kind: { in: [...DESIGN_KINDS] }, status: { not: 'WITHDRAWN' }, OR: [...records, { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { recordType: true, recordId: true, kind: true, status: true, reversedAt: true } })
  const newest = new Map<string, string>()
  for (const ask of asks) {
    const design = `${ask.recordType === 'SalesOrderLine' ? ask.recordId : 'order'}:${ask.kind}` // an order and the sent order it came from have one design
    if (!newest.has(design)) newest.set(design, ask.reversedAt === null ? ask.status : 'BACK')
  }
  if (newest.size === 0 || [...newest.values()].some((status) => status !== 'APPROVED')) return false
  return (await client.designerPass.findFirst({ where: { kind: 'DESIGN', state: 'WAITS', OR: records }, select: { id: true } })) === null
}

/** The most contacts one list or one "Stop all…" takes. */
export const OPEN_CONTACTS_MAX = 500

/** The open contacts this person may change (of one customer, of one designer), newest first. */
async function openRows(client: Client, actor: Actor, only: { readonly partyId?: string | undefined; readonly userId?: string | undefined }, now: Date): Promise<Row[]> {
  const rows = await client.designerContact.findMany({ where: { AND: [inForceWhere(now), { step: { not: 'NONE' }, ...(only.partyId ? { partyId: only.partyId } : {}), ...(only.userId ? { userId: only.userId } : {}) }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: OPEN_CONTACTS_MAX, select: ROW })
  const parties = new Map((await client.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, companyId: true } })).map((party) => [party.id, party.companyId]))
  return rows.filter((row) => mayContact(actor, { companyId: parties.get(row.partyId) ?? null, partyId: row.partyId }))
}

/** GET /designer-contacts/open */
export async function openContacts(caller: CommandCaller): Promise<{ contacts: ContactView[]; capped: boolean }> {
  const { actor } = officeOf(caller)
  return caller.withClient(async (client) => {
    const rows = await openRows(client, actor, {}, serverClock.now())
    return { contacts: await viewsOf(client, rows), capped: rows.length >= OPEN_CONTACTS_MAX }
  })
}

export interface SetContactInput {
  readonly userId: string
  readonly partyId: string
  readonly recordType?: OrderType | undefined
  readonly recordId?: string | undefined
  readonly step: ContactStep
  readonly until: ContactUntil
  readonly untilDay: string | null
  /** The contact this pick moves: the one for all orders, or one order's (./contract.ts). */
  readonly replaces?: 'ALL' | { readonly recordType: OrderType; readonly recordId: string } | undefined
}

const dayOf = (day: string | null): Date | null => (day === null ? null : new Date(`${day}T00:00:00.000Z`))
const sameDay = (a: Date | null, b: string | null): boolean => (a === null ? null : a.toISOString().slice(0, 10)) === b

/** Ends one open row, once. */
async function endRow(tools: CommandTools, row: Pick<Row, 'id'>, reason: 'CHANGED' | 'STOPPED' | 'UNDONE' | 'DESIGN_APPROVED', byId: string | null, actId: string | null): Promise<void> {
  const ended = await tools.tx.designerContact.updateMany({ where: { id: row.id, endedAt: null }, data: { endedAt: tools.now, endReason: reason, endedById: byId, endActId: actId, version: { increment: 1 }, updatedAt: tools.now } })
  if (ended.count === 0) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
}

/** The act on one designer and one customer told: the line in the order's conversation, the log's row, the live event. */
async function tell(tools: CommandTools, input: { readonly actId: string; readonly byId: string | null; readonly name: string; readonly userId: string; readonly partyId: string; readonly companyId: string | null; readonly order: { readonly type: OrderType; readonly id: string } | null; readonly step: ContactStep; readonly until: ContactUntil; readonly untilDay: string | null }): Promise<void> {
  const { order } = input
  if (order) {
    const { thread } = await ensureThread(tools, { type: order.type, id: order.id }, null)
    const by = input.byId ? ((await tools.tx.user.findUnique({ where: { id: input.byId }, select: { displayName: true } }))?.displayName ?? null) : null
    if (thread.status === 'OPEN') await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: contactLine(by, input.name, input), alreadyTold: [input.userId, ...(input.byId ? [input.byId] : [])] })
  }
  tools.audit({ action: DESIGNER_CONTACT_ACTION, recordType: order?.type ?? 'Party', recordId: order?.id ?? input.partyId, companyId: input.companyId, after: { userId: input.userId, step: input.step, until: input.until, untilDay: input.untilDay, actId: input.actId } })
  tools.emit({ type: 'thread.designer_contact', subject: order?.id ?? input.partyId, companyId: input.companyId, payload: { actId: input.actId, step: input.step, recordType: order?.type ?? null, recordId: order?.id ?? null, userId: input.userId, byId: input.byId, partyId: input.partyId } })
}
export const DESIGNER_CONTACT_ACTION = 'orders.designer.contact'

/** What waits of this designer once the way is open (the wish to write is answered) or closed (words do not go), for these records or all of the customer's. */
async function settleWaiting(tools: CommandTools, input: { readonly userId: string; readonly partyId: string; readonly records: readonly string[] | null; readonly step: ContactStep; readonly byId: string; readonly actId: string }): Promise<void> {
  const where = { userId: input.userId, partyId: input.partyId, state: 'WAITS' as const, ...(input.records === null ? {} : { recordId: { in: [...input.records] } }) }
  const move = async (kinds: ('ASK' | 'MESSAGE')[], state: 'SENT' | 'DECLINED') => {
    for (const pass of await tools.tx.designerPass.findMany({ where: { ...where, kind: { in: kinds } }, select: { id: true, version: true, kind: true, recordType: true, recordId: true } })) {
      await tools.tx.designerPass.update({ where: { id: pass.id }, data: { state, movedById: input.byId, movedAt: tools.now, movedActId: input.actId, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
      tools.emit({ type: 'thread.designer_answered', subject: pass.recordId, payload: { passId: pass.id, kind: pass.kind, state, recordType: pass.recordType, recordId: pass.recordId, userId: input.userId, byId: input.byId, partyId: input.partyId } })
    }
  }
  if (input.step === 'NONE') await move(['ASK', 'MESSAGE'], 'DECLINED')
  else await move(['ASK'], 'SENT')
}

/** PUT /designer-contacts */
export async function setContact(caller: CommandCaller, body: SetContactInput, idempotencyKey?: string): Promise<{ actId: string | null; step: ContactStep; contact: ContactView | null }> {
  const { context, actor } = officeOf(caller)
  const now = serverClock.now()
  const all = body.recordId === undefined
  if (all !== (body.recordType === undefined)) throw new ValidationError('Name the order.', [{ path: 'body/recordId', ...inWords('Name the order, or none for all of them.', 'Scegli l’ordine, oppure nessuno per tutti.') }], 'Serve l’ordine.')
  // On an order the design is the usual end; for all of them there is no one design.
  const choice = { step: body.step, all, until: body.step === 'NONE' ? ('NO_END' as const) : body.until, untilDay: body.step === 'NONE' ? null : body.untilDay }
  const problems = contactChoiceProblems(choice, DAY_OF(now))
  if (problems.length > 0) throw new ValidationError('The contact is not valid.', problems, 'Il contatto non è giusto.')
  const read = await caller.withClient(async (client) => {
    const place = await placeOf(client, actor, body)
    const user = await client.user.findFirst({ where: { id: body.userId, status: 'ACTIVE', audience: 'OFFICE' }, select: { displayName: true } })
    const designer = user !== null && (await designersAmong(client, [body.userId], { companyId: place.companyId, partyId: place.party.id }, now)).has(body.userId)
    if (!designer) throw new ValidationError(PASS_WORDS.NOT_A_DESIGNER.en, [{ path: 'body/userId', message: PASS_WORDS.NOT_A_DESIGNER.en, words: PASS_WORDS.NOT_A_DESIGNER }], PASS_WORDS.NOT_A_DESIGNER.it)
    const linked = place.order ? await linkedOrders(client, place.order) : []
    // An end that came already would never come: the contact would stand for ever.
    if (choice.step !== 'NONE' && choice.until === 'DESIGN_APPROVED' && (await designIsApproved(client, linked))) throw new ValidationError(PASS_WORDS.APPROVED_ALREADY.en, [{ path: 'body/until', message: PASS_WORDS.APPROVED_ALREADY.en, words: PASS_WORDS.APPROVED_ALREADY }], PASS_WORDS.APPROVED_ALREADY.it)
    const { replaces } = body
    const moved = replaces && replaces !== 'ALL' ? (await linkedOrders(client, { type: replaces.recordType, id: replaces.recordId })).map((record) => record.id) : []
    return { ...place, name: user.displayName, linked, moved }
  })
  const partyId = read.party.id
  const { result } = await command(caller, { name: 'threads.designerContact.set', idempotencyKey, input: { ...body } }, async (tools) => {
    await tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.designer-contact', ${partyId}::uuid, ${body.userId}::uuid), 0))`
    const open = await tools.tx.designerContact.findMany({ where: { endedAt: null, partyId, userId: body.userId }, select: ROW })
    const ids = read.linked.map((record) => record.id)
    const forAll = open.find((row) => row.recordId === null)
    const isMoved = (row: (typeof open)[number]) => (row.recordId === null ? body.replaces === 'ALL' : read.moved.includes(row.recordId))
    const mine = open.filter((row) => (all ? row.recordId === null || choice.step === 'NONE' : row.recordId !== null && ids.includes(row.recordId)) || isMoved(row))
    const kept = mine.find((row) => row.step === choice.step && row.until === choice.until && sameDay(row.untilDay, choice.untilDay) && (row.recordId === null) === all)
    // "No contact" where there is none, or the same pick again: nothing to do.
    const needsRow = choice.step !== 'NONE' || (!all && forAll !== undefined && body.replaces !== 'ALL')
    if ((kept && mine.length === 1) || (!needsRow && mine.length === 0)) {
      tools.audit({ action: DESIGNER_CONTACT_ACTION, recordType: read.order?.type ?? 'Party', recordId: read.order?.id ?? partyId, companyId: read.companyId, after: { userId: body.userId, step: choice.step, unchanged: true } })
      return { actId: null, contactId: kept?.id ?? null }
    }
    const actId = newId()
    for (const row of mine) await endRow(tools, row, choice.step === 'NONE' ? 'STOPPED' : 'CHANGED', context.actorId, actId)
    const contactId = needsRow ? newId() : null
    if (contactId) {
      await tools.tx.designerContact.create({ data: { id: contactId, partyId, userId: body.userId, step: choice.step, recordType: read.order?.type ?? null, recordId: read.order?.id ?? null, until: choice.until, untilDay: dayOf(choice.untilDay), actId, createdById: context.actorId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
    }
    await settleWaiting(tools, { userId: body.userId, partyId, records: all ? null : ids, step: choice.step, byId: context.actorId, actId })
    await tell(tools, { actId, byId: context.actorId, name: read.name, userId: body.userId, partyId, companyId: read.companyId, order: read.order, ...choice })
    return { actId, contactId }
  })
  return caller.withClient(async (client) => {
    const row = result.contactId ? await client.designerContact.findUnique({ where: { id: result.contactId }, select: ROW }) : null
    return { actId: result.actId, step: choice.step, contact: row ? (await viewsOf(client, [row]))[0]! : null }
  })
}

/** POST /designer-contacts/stop */
export async function stopContacts(caller: CommandCaller, only: { readonly partyId?: string | undefined; readonly userId?: string | undefined }, idempotencyKey?: string): Promise<{ actId: string | null; stopped: number }> {
  const { context, actor } = officeOf(caller)
  const { result } = await command(caller, { name: 'threads.designerContact.stopAll', idempotencyKey, input: { partyId: only.partyId ?? null, userId: only.userId ?? null } }, async (tools) => {
    const rows = await openRows(tools.tx, actor, only, tools.now)
    if (rows.length === 0) {
      tools.audit({ action: DESIGNER_CONTACT_ACTION, recordType: 'User', recordId: context.actorId, after: { stopped: 0 } })
      return { actId: null, stopped: 0 }
    }
    const actId = newId()
    const names = new Map((await tools.tx.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.userId))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
    for (const row of rows) {
      await endRow(tools, row, 'STOPPED', context.actorId, actId)
      const order = row.recordType && row.recordId ? { type: row.recordType as OrderType, id: row.recordId } : null
      await settleWaiting(tools, { userId: row.userId, partyId: row.partyId, records: order ? (await linkedOrders(tools.tx, order)).map((record) => record.id) : null, step: 'NONE', byId: context.actorId, actId })
      await tell(tools, { actId, byId: context.actorId, name: names.get(row.userId) ?? '', userId: row.userId, partyId: row.partyId, companyId: order ? ((await orderPlaceOf(tools.tx, order.type, order.id))?.companyId ?? null) : null, order, step: 'NONE', until: 'NO_END', untilDay: null })
    }
    return { actId, stopped: rows.length }
  })
  return result
}

/** POST /designer-contacts/acts/:actId/undo */
export async function undoContact(caller: CommandCaller, actId: string, idempotencyKey?: string): Promise<{ undone: number }> {
  const { context, actor } = officeOf(caller)
  const { result } = await command(caller, { name: 'threads.designerContact.undo', idempotencyKey, input: { actId } }, async (tools) => {
    const { tx } = tools
    const made = await tx.designerContact.findMany({ where: { actId }, select: { ...ROW, endedAt: true } })
    const ended = await tx.designerContact.findMany({ where: { endActId: actId }, select: ROW })
    const touched = [...made, ...ended]
    const parties = new Map((await tx.party.findMany({ where: { id: { in: [...new Set(touched.map((row) => row.partyId))] } }, select: { id: true, companyId: true } })).map((party) => [party.id, party.companyId]))
    if (touched.length === 0 || touched.some((row) => !mayContact(actor, { companyId: parties.get(row.partyId) ?? null, partyId: row.partyId }))) throw new NotFoundError('Not found.')
    if (made.some((row) => row.endedAt !== null)) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
    const undoId = newId()
    for (const row of made) await endRow(tools, row, 'UNDONE', context.actorId, undoId)
    const names = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(touched.map((row) => row.userId))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
    const today = DAY_OF(tools.now)
    const told = new Set<string>()
    for (const row of ended) {
      if (row.untilDay && row.untilDay.toISOString().slice(0, 10) < today) continue // its last day is over meanwhile
      if (row.until === 'DESIGN_APPROVED' && row.recordType && row.recordId && (await designIsApproved(tx, await linkedOrders(tx, { type: row.recordType as OrderType, id: row.recordId })))) continue // so is its design
      // Somebody opened another one since: theirs stands.
      if (await tx.designerContact.findFirst({ where: { endedAt: null, partyId: row.partyId, userId: row.userId, recordId: row.recordId }, select: { id: true } })) throw new ConflictError(PASS_WORDS.CHANGED.en, PASS_WORDS.CHANGED.it)
      await tx.designerContact.create({ data: { id: newId(), partyId: row.partyId, userId: row.userId, step: row.step, recordType: row.recordType, recordId: row.recordId, until: row.until, untilDay: row.untilDay, actId: undoId, createdById: context.actorId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
      const order = row.recordType && row.recordId ? { type: row.recordType as OrderType, id: row.recordId } : null
      told.add(`${row.userId}:${row.recordId ?? row.partyId}`)
      await tell(tools, { actId: undoId, byId: context.actorId, name: names.get(row.userId) ?? '', userId: row.userId, partyId: row.partyId, companyId: parties.get(row.partyId) ?? null, order, step: row.step as ContactStep, until: row.until as ContactUntil, untilDay: row.untilDay ? row.untilDay.toISOString().slice(0, 10) : null })
    }
    for (const row of made) {
      if (told.has(`${row.userId}:${row.recordId ?? row.partyId}`)) continue
      await tell(tools, { actId: undoId, byId: context.actorId, name: names.get(row.userId) ?? '', userId: row.userId, partyId: row.partyId, companyId: parties.get(row.partyId) ?? null, order: row.recordType && row.recordId ? { type: row.recordType as OrderType, id: row.recordId } : null, step: 'NONE', until: 'NO_END', untilDay: null })
    }
    // What the press answered or held waits again — but for a wish to write that was asked anew meanwhile: the new one waits already.
    const back = await tx.designerPass.findMany({ where: { movedActId: actId, state: { in: ['SENT', 'DECLINED'] } }, select: { id: true, kind: true, userId: true, recordId: true } })
    const asked = await tx.designerPass.findMany({ where: { kind: 'ASK', state: 'WAITS', userId: { in: back.map((pass) => pass.userId) }, recordId: { in: back.map((pass) => pass.recordId) } }, select: { userId: true, recordId: true } })
    const again = new Set(asked.map((pass) => `${pass.userId}:${pass.recordId}`))
    await tx.designerPass.updateMany({ where: { id: { in: back.filter((pass) => pass.kind !== 'ASK' || !again.has(`${pass.userId}:${pass.recordId}`)).map((pass) => pass.id) } }, data: { state: 'WAITS', movedActId: undoId, movedById: context.actorId, movedAt: tools.now, version: { increment: 1 }, updatedAt: tools.now } })
    return { undone: touched.length }
  })
  return result
}

/** A design of an order was approved: with the last of them the contacts that stand until then end by themselves (in the answer's own settle: ../../approvals-out/settle.ts). */
export async function endOnApproval(tools: CommandTools, order: { readonly type: OrderType; readonly id: string }): Promise<number> {
  const linked = await linkedOrders(tools.tx, order)
  if (!(await designIsApproved(tools.tx, linked))) return 0
  const rows = await tools.tx.designerContact.findMany({ where: { endedAt: null, until: 'DESIGN_APPROVED', recordId: { in: linked.map((record) => record.id) } }, select: ROW })
  const names = new Map((await tools.tx.user.findMany({ where: { id: { in: rows.map((row) => row.userId) } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  for (const row of rows) {
    await endRow(tools, row, 'DESIGN_APPROVED', null, null)
    const at = { type: row.recordType as OrderType, id: row.recordId! }
    await tell(tools, { actId: newId(), byId: null, name: names.get(row.userId) ?? '', userId: row.userId, partyId: row.partyId, companyId: (await orderPlaceOf(tools.tx, at.type, at.id))?.companyId ?? null, order: at, step: 'NONE', until: 'NO_END', untilDay: null })
  }
  return rows.length
}
