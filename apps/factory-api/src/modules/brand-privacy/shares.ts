import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { PORTAL_DESIGNER_SHARES_MANAGE } from '@nexus/factory-domain/brand-privacy/permissions'
import { PRIVACY_WORDS, type DesignerShareRecord, type DesignerShareWhat, type PrivacyWords } from '@nexus/factory-domain/brand-privacy/rules'
import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { DESIGNERS_SHARE_ACTION, DESIGNERS_STOP_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { StaleVersionError } from '../../core/command'
import { actorOf, requireContext } from '../../core/context'
import { portalSessionOf } from '../../platform/auth/portal/authenticator'
import { commandOn } from '../../platform/portal/tasks/clock'
import { indexOrders, namesOfPeople } from '../brand-book/views'
import { recordRefsOf } from './facts'

/**
 * What the designers see: the brand's switches (N22, owner round 2026-12-17, session 6). Everything runs in the partner scope (the
 * party's rows only: another brand's share or order is as unknown as a wrong id).
 *
 *   read    what is open always and on one order, and the history: every person of the brand
 *   share   one of the three things, always or on one order: the Admin. Already open there (or on the request the order came from): no
 *           second row. An order's share and stop are audit rows ON the order, so both order histories say them.
 *   stop    once (an ended share: 409); from that moment the designers do not see it any more
 * A preview of the portal by the office reads, and never shares or stops.
 */

type Client = FactoryClient | Prisma.TransactionClient

/** Rows of the history one answer carries. */
const HISTORY_MAX = 50

const COLUMNS = { id: true, version: true, what: true, recordType: true, recordId: true, createdAt: true, createdById: true, endedAt: true, endedById: true } as const satisfies Prisma.DesignerShareSelect

export interface RecordOfOne {
  readonly recordType?: DesignerShareRecord | undefined
  readonly recordId?: string | undefined
}

function readerOf(request: FastifyRequest) {
  const session = portalSessionOf(request)
  const scope = { companyId: session.company.id, partyId: session.partyId }
  const locale = partnerLocaleOf(session.person.locale)
  return {
    session,
    scope,
    mayManage: !session.preview && can(actorOf(requireContext(request)), PORTAL_DESIGNER_SHARES_MANAGE, scope),
    say: (words: PrivacyWords) => words[locale],
  }
}
type Reader = ReturnType<typeof readerOf>

/** The order or order request of the brand in this portal's company (else 404 in words). */
async function assertOrder(client: Client, reader: Reader, record: { readonly recordType: DesignerShareRecord; readonly recordId: string }): Promise<void> {
  const where = { id: record.recordId, partyId: reader.scope.partyId, companyId: reader.scope.companyId }
  const found = !isUuid(record.recordId)
    ? null
    : record.recordType === 'SalesOrder'
      ? await client.salesOrder.findFirst({ where, select: { id: true } })
      : await client.portalOrderRequest.findFirst({ where, select: { id: true } })
  if (!found) throw new NotFoundError(reader.say(PRIVACY_WORDS.orderNotFound))
}

const idsOf = (record: { readonly recordType: DesignerShareRecord; readonly recordId: string }) => (record.recordType === 'SalesOrder' ? { salesOrderId: record.recordId } : { requestId: record.recordId })

async function answerOf(client: Client, reader: Reader, record: RecordOfOne) {
  const asked = record.recordType && record.recordId ? { recordType: record.recordType, recordId: record.recordId } : null
  if (asked) await assertOrder(client, reader, asked)
  const refs = asked ? await recordRefsOf(client, idsOf(asked)) : []
  const { partyId } = reader.scope
  // The rows this answer speaks of: the "always" ones, with those of the order asked for (none asked: every order's).
  const where: Prisma.DesignerShareWhereInput = asked ? { partyId, OR: [{ recordId: null }, ...refs.map((ref) => ({ recordType: ref.recordType, recordId: ref.recordId }))] } : { partyId }
  const open = await client.designerShare.findMany({ where: { AND: [where, { endedAt: null }] }, select: COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const history = await client.designerShare.findMany({ where, select: COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: HISTORY_MAX })
  const rows = [...open, ...history]
  const orders = await indexOrders(client, rows.flatMap((row) => (row.recordType && row.recordId ? [{ recordType: row.recordType, recordId: row.recordId }] : [])))
  const names = await namesOfPeople(client, rows.flatMap((row) => [row.createdById, ...(row.endedById ? [row.endedById] : [])]))
  const view = (row: (typeof rows)[number]) => {
    const recordType = row.recordType as DesignerShareRecord | null
    const order = recordType && row.recordId ? orders.of(recordType, row.recordId) : null
    return {
      id: row.id,
      version: row.version,
      what: row.what,
      order: recordType && row.recordId ? { recordType, recordId: row.recordId, yourNumber: order?.yourNumber?.seq ?? null, subject: order?.subject ?? null, customerRef: order?.customerRef ?? null } : null,
      sharedAt: toUtcIso(row.createdAt),
      sharedByName: names.get(row.createdById) ?? null,
      endedAt: row.endedAt ? toUtcIso(row.endedAt) : null,
      endedByName: row.endedById ? (names.get(row.endedById) ?? null) : null,
    }
  }
  return {
    mayManage: reader.mayManage,
    always: open.filter((row) => row.recordId === null).map(view),
    onOrder: asked ? open.filter((row) => row.recordId !== null).map(view) : [],
    history: history.map(view),
  }
}

/** GET /portal/designer-shares[?recordType&recordId]. */
export async function readShares(request: FastifyRequest, query: RecordOfOne) {
  const reader = readerOf(request)
  return request.withClient((client) => answerOf(client, reader, query))
}

/** The person who may share and stop: the brand's Admin, never a preview (the manifest checked the right; checked again here). */
function adminOf(request: FastifyRequest): Reader {
  const reader = readerOf(request)
  if (reader.session.preview) throw new ForbiddenError(reader.say(PRIVACY_WORDS.preview))
  if (!reader.mayManage) throw new ForbiddenError(reader.say(PRIVACY_WORDS.onlyAdmin))
  return reader
}

/** The record an audit row of a share stands on: its order or order request, else the brand. */
const auditedOn = (reader: Reader, row: { readonly recordType: string | null; readonly recordId: string | null }) =>
  row.recordType && row.recordId ? { recordType: row.recordType, recordId: row.recordId } : { recordType: 'Party', recordId: reader.scope.partyId }

/** POST /portal/designer-shares {what, recordType?, recordId?}. */
/** The database refused a second row where one may be open (Prisma P2002; PostgreSQL 23505, also inside a driver's error). */
const isUniqueViolation = (error: unknown): boolean => {
  const code = (value: unknown) => (value as { code?: unknown } | null)?.code
  const cause = (error as { cause?: unknown } | null)?.cause
  return code(error) === 'P2002' || code(error) === '23505' || code(cause) === '23505' || (cause as { originalCode?: unknown } | null)?.originalCode === '23505'
}

export async function share(app: FastifyInstance, request: FastifyRequest, body: RecordOfOne & { readonly what: DesignerShareWhat }, idempotencyKey: string | undefined) {
  const reader = adminOf(request)
  const asked = body.recordType && body.recordId ? { recordType: body.recordType, recordId: body.recordId } : null
  const { partyId, companyId } = reader.scope
  const already = await request.withClient(async (client) => {
    if (asked) await assertOrder(client, reader, asked)
    const refs = asked ? await recordRefsOf(client, idsOf(asked)) : []
    const on: Prisma.DesignerShareWhereInput = asked ? { OR: refs.map((ref) => ({ recordType: ref.recordType, recordId: ref.recordId })) } : { recordId: null }
    return client.designerShare.findFirst({ where: { AND: [{ partyId, what: body.what, endedAt: null }, on] }, select: { id: true } })
  })
  if (!already) {
    try {
      await commandOn(app, request, { name: DESIGNERS_SHARE_ACTION, idempotencyKey, input: body }, async ({ tx, now, audit }) => {
        const id = newId()
        const record = { recordType: asked?.recordType ?? null, recordId: asked?.recordId ?? null }
        await tx.designerShare.create({ data: { id, partyId, what: body.what, ...record, createdAt: now, updatedAt: now, createdById: reader.session.userId }, select: { id: true } })
        audit({ ...auditedOn(reader, record), companyId, after: { shareId: id, what: body.what } })
        return { id }
      })
    } catch (error) {
      // Two presses at once: the guards' one-open index refused the second. The share is open: the answer says so.
      if (!isUniqueViolation(error)) throw error
    }
  }
  return request.withClient((client) => answerOf(client, reader, asked ?? {}))
}

/** POST /portal/designer-shares/:id/end {version}. */
export async function endShare(app: FastifyInstance, request: FastifyRequest, shareId: string, body: { readonly version: number }, idempotencyKey: string | undefined) {
  const reader = adminOf(request)
  const row = await request.withClient((client) => client.designerShare.findFirst({ where: { id: shareId, partyId: reader.scope.partyId }, select: COLUMNS }))
  if (!row) throw new NotFoundError(reader.say(PRIVACY_WORDS.notFound))
  const outcome = await commandOn(app, request, { name: DESIGNERS_STOP_ACTION, idempotencyKey, input: { shareId, ...body } }, async ({ tx, now, audit }) => {
    const { count } = await tx.designerShare.updateMany({ where: { id: row.id, version: body.version, endedAt: null }, data: { endedAt: now, endedById: reader.session.userId, version: body.version + 1, updatedAt: now } })
    if (count !== 1) {
      const current = await tx.designerShare.findUniqueOrThrow({ where: { id: row.id }, select: { version: true, endedAt: true } })
      if (current.endedAt) throw new ConflictError(reader.say(PRIVACY_WORDS.alreadyEnded))
      throw new StaleVersionError('DesignerShare', row.id, current.version, body.version)
    }
    audit({ ...auditedOn(reader, row), companyId: reader.scope.companyId, before: { what: row.what }, after: { shareId: row.id } })
    return { recordType: row.recordType, recordId: row.recordId }
  })
  const { recordType, recordId } = outcome.result
  return request.withClient((client) => answerOf(client, reader, recordType && recordId ? { recordType: recordType as DesignerShareRecord, recordId } : {}))
}
