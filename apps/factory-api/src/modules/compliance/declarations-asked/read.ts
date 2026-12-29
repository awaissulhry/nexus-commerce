import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { SUPPLIER_DECLARATIONS_MANAGE, SUPPLIER_DECLARATIONS_VIEW } from '@nexus/factory-domain/compliance/declarations-asked/permissions'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { OPEN, SHOWN_STATUSES, type ShownStatus } from '@nexus/factory-domain/compliance/declarations-asked/rules'
import type { DeclarationKind } from '@nexus/factory-domain/compliance/substances/rules'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ASKED_DECLARATION_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { actorOf } from '../../../core/context'
import { groupToday, type GroupToday, onItsDay } from '../../../core/today'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { officeOf } from '../register-of-rules/common'
import { substancesClock } from '../substances/common'
import { mayManage, readRequest } from './common'
import { dayOf, dayValue, newestListVersion, REQUEST_SELECT, requestDetail, requestViews } from './store'

/**
 * The office's reads of the declarations asked (B-W2b-256; design compliance.tests › Supplier declarations, its tiles and
 * the Supplier declaration record). compliance.certificates.view: the requests of the companies the person reads.
 */

export const LIST_LIMIT = 500

export interface ListQuery {
  readonly status?: string | undefined
  readonly shown?: ShownStatus | undefined
  readonly kind?: DeclarationKind | undefined
  readonly partyId?: string | undefined
  readonly itemId?: string | undefined
  readonly q?: string | undefined
  readonly f?: string | undefined
}

type Where = Prisma.SupplierDeclarationRequestWhereInput

/** N33: the requests the person reads: the wall of the list, its tiles and the bar's choices. fix-pr-8 (the brand wall): only the parties the person is given (a customer that also supplies is a customer).
 * A request always has a company: the reach that also asks for "no company" is refused by the database here, so a person of one company saw no list at all. */
export const requestWall = (actor: Actor): Where => scopeWhere(actor, SUPPLIER_DECLARATIONS_VIEW, { company: 'companyId', party: 'partyId' }) as Where

/** N33: a status as the list shows it (the domain's `shownStatus`), asked of the database: before, it was picked from the newest 500 read. */
export function shownWhere(shown: ShownStatus, today: string, newestListId: string | null): Where {
  const standing: Where = { status: 'ACCEPTED', OR: [{ validTo: null }, { validTo: { gte: dayValue(today) } }] }
  const grown: Where = { kind: 'REACH_SVHC', OR: [{ answeredListVersionId: { not: null }, NOT: { answeredListVersionId: newestListId } }, { answeredListVersionId: null, OR: [{ svhcListVersionId: null }, { NOT: { svhcListVersionId: newestListId } }] }] }
  switch (shown) {
    case 'REQUESTED':
      return { status: 'SENT' }
    case 'REJECTED':
      return { status: 'REFUSED' }
    case 'OVERDUE':
    case 'ANSWERED':
    case 'CANCELLED':
      return { status: shown }
    case 'EXPIRED':
      return { status: 'ACCEPTED', validTo: { lt: dayValue(today) } }
    case 'REREQUEST_NEEDED':
      return newestListId === null ? { id: { in: [] } } : { AND: [standing, grown] } // no Candidate List recorded: nothing to ask again
    case 'ACCEPTED':
      return newestListId === null ? standing : { AND: [standing, { NOT: grown }] }
  }
}

/** N33: the bar of the list. */
function barWhere(actor: Actor, f: string | undefined, days: GroupToday, newestListId: string | null): Where {
  return filterWhere<typeof ASKED_DECLARATION_FILTERS, Where>(ASKED_DECLARATION_FILTERS, asksOf(actor, ASKED_DECLARATION_FILTERS, f), {
    supplier: (ask) => ({ partyId: { in: [...ask.values] } }),
    material: (ask) => ({ lines: { some: { itemId: { in: [...ask.values] } } } }),
    kind: (ask) => ({ kind: { in: [...ask.values] as never } }),
    status: (ask) => onItsDay<Where>(days, (today) => ({ OR: SHOWN_STATUSES.filter((shown) => ask.values.includes(shown)).map((shown) => shownWhere(shown, today, newestListId)) })),
    due: (ask) => onItsDay<Where>(days, (today) => dayWhere<Where>(ask, { today, column: (dueOn) => ({ dueOn: dueOn as never }), open: { status: { in: ['SENT', 'OVERDUE'] } } })),
  })
}

/** GET /compliance/declarations-asked — the list (newest first), the tiles' counts and `mayAsk`. */
export async function listRequests(request: FastifyRequest, query: ListQuery) {
  const actor = actorOf(officeOf(request))
  const now = substancesClock().now()
  return request.withClient(async (db) => {
    const days = await groupToday(db, now)
    const reach = requestWall(actor)
    const newest = await newestListVersion(db)
    const statuses = query.status ? query.status.split(',').filter(Boolean) : null
    const where: Prisma.SupplierDeclarationRequestWhereInput = {
      AND: [
        reach,
        ...(statuses ? [{ status: { in: statuses as never } }] : []),
        ...(query.shown ? [onItsDay<Prisma.SupplierDeclarationRequestWhereInput>(days, (today) => shownWhere(query.shown!, today, newest?.id ?? null))] : []),
        barWhere(actor, query.f, days, newest?.id ?? null),
        ...(query.kind ? [{ kind: query.kind }] : []),
        ...(query.partyId ? [{ partyId: query.partyId }] : []),
        ...(query.itemId ? [{ lines: { some: { itemId: query.itemId } } }] : []),
        ...(query.q ? [{ OR: [{ number: { contains: query.q, mode: 'insensitive' as const } }, { party: { code: { contains: query.q, mode: 'insensitive' as const } } }, { party: { legalName: { contains: query.q, mode: 'insensitive' as const } } }, { lines: { some: { articleLabel: { contains: query.q, mode: 'insensitive' as const } } } }] }] : []),
      ],
    }
    const rows = await db.supplierDeclarationRequest.findMany({ where, select: REQUEST_SELECT, orderBy: [{ sentAt: 'desc' }, { number: 'desc' }], take: LIST_LIMIT + 1 })
    const views = await requestViews(db, rows.slice(0, LIST_LIMIT), now)
    // The tiles (design ts-metrics): overdue, to decide, to ask again because the Candidate List grew, expired.
    const overdue = await db.supplierDeclarationRequest.count({ where: { AND: [reach, onItsDay<Prisma.SupplierDeclarationRequestWhereInput>(days, (today) => ({ OR: [{ status: 'OVERDUE' }, { status: 'SENT', dueOn: { lt: dayValue(today) } }] }))] } })
    const answered = await db.supplierDeclarationRequest.count({ where: { AND: [reach, { status: 'ANSWERED' }] } })
    const accepted = await db.supplierDeclarationRequest.findMany({ where: { AND: [reach, { status: 'ACCEPTED' }] }, select: { companyId: true, kind: true, validTo: true, svhcListVersionId: true, answeredListVersionId: true } })
    const expired = accepted.filter((row) => row.validTo !== null && dayOf(row.validTo) < days.of(row.companyId)).length
    const rerequest = accepted.filter((row) => row.kind === 'REACH_SVHC' && newest !== null && (row.answeredListVersionId ?? row.svhcListVersionId) !== newest.id && (row.validTo === null || dayOf(row.validTo) >= days.of(row.companyId))).length
    const open = await db.supplierDeclarationRequest.count({ where: { AND: [reach, { status: { in: [...OPEN] } }] } })
    return {
      requests: views,
      more: rows.length > LIST_LIMIT,
      counts: { open, overdue, answered, rerequest, expired },
      newestListVersion: newest,
      mayAsk: holds(actor, SUPPLIER_DECLARATIONS_MANAGE),
      asOf: toUtcIso(now),
    }
  })
}

/** GET /compliance/declarations-asked/:requestId — the record: Request, Answer, Decision. */
export async function getRequest(request: FastifyRequest, requestId: string) {
  const actor = actorOf(officeOf(request))
  const now = substancesClock().now()
  return request.withClient(async (db) => {
    const row = await readRequest(db, actor, requestId)
    return { request: await requestDetail(db, row, now), mayManage: mayManage(actor, row.companyId), asOf: toUtcIso(now) }
  })
}
