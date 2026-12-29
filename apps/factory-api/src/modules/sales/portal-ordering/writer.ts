import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { actorOf, type OfficeContext } from '../../../core/context'
import { assertMay, assertSees, assertSeesPage, officeContextOf, type OrderScope } from '../orders/access' // FR-10: + assertSeesPage
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions' // owb- po2.4; owb-of-wf3: + ORDERS_MANAGE
import { portalReader } from '../portal-orders/access'
import { readRequest, type RequestRow } from './store'
import { companyDay } from '../../../core/zones'
import { appClock } from '../../../platform/portal/tasks/clock'

/**
 * od-s s.2 (order start, 13-backend § 2; Owner yes 1a): who writes a draft order. ONE draft (PortalOrderRequest) is filled from two
 * doors through the SAME draft commands (./requests.ts, ./draft-files.ts); each command takes the writer instead of reading the
 * portal session itself.
 *
 *   portal   the customer's portal session (portalWriter): reads and commands in the partner scope (its party's rows only, row-level
 *            security), the portal's company; the tenant's rows (the catalogue, made to measure, names) in the office scope as the
 *            person. Exactly today's reader: nothing changes for the portal.
 *   office   an office person with orders.manage (orders.view to read) over the draft's company AND its customer (officeWriter:
 *            can() first — a customer out of reach is not found). Reads and commands in the tenant's office scope, so every
 *            party read of a draft command names the writer's party itself (W1: the delivery addresses, the default ship-to, the
 *            20-draft cap, the header's address check), and a draft of another customer is not found even by its id.
 *
 * Money: `seesPrices` (the person's price grain) shapes only the ANSWER (the grain filter drops every marked field anyway);
 * `stampsPrices` says whether a new catalogue line takes the customer's list price today as the price it was shown (W4: the
 * portal stamps only for a person who sees prices — today's rule; the office always stamps, so a Buyer who reads prices is never
 * asked to confirm a price the office's line left empty; a no-price reader never sees it).
 */

export interface DraftWriter {
  readonly door: 'portal' | 'office'
  readonly app: FastifyInstance
  /** The caller every read and command of the draft runs as: portal — the partner scope; office — the tenant's office scope. */
  readonly request: FastifyRequest
  readonly tenantId: string
  /** The draft's company (portal: the portal's; office: the draft's, or the one the office starts it in). */
  readonly companyId: string
  /** The draft's customer (portal: the session's party; office: the customer can() was checked over). */
  readonly partyId: string
  /** The person who saves (portal: the portal person; office: the office person). */
  readonly userId: string
  readonly actor: Actor
  /** The person's price grain: what the answer may show. */
  readonly seesPrices: boolean
  /** Whether a new catalogue line takes the list price today as its price shown (portal: = seesPrices; office: always). */
  readonly stampsPrices: boolean
  /** The words of a refusal said to this person (the portal person's language; the office: English, its words are the web's). */
  readonly locale: 'it' | 'en'
  /** An office preview of the portal (it writes nothing). Always false for the office. */
  readonly preview: boolean
  /** A read in the writer's own scope (portal: its party's rows; office: the tenant's). */
  scoped<T>(work: (client: FactoryClient) => Promise<T>): Promise<T>
  /** A read of the tenant's rows (portal: the office scope as the portal person; office: its own scope). */
  inTenant<T>(work: (client: FactoryClient) => Promise<T>): Promise<T>
}

/** Today at the draft's company: its prices, and the first day it may be wanted. */
export const draftDay = (writer: DraftWriter): Promise<BusinessDate> => writer.inTenant((db) => companyDay(db, writer.companyId, appClock(writer.app).now()))

/** The portal's writer: today's reader (the session, its party, its company, its price grain), nothing else. */
export function portalWriter(app: FastifyInstance, request: FastifyRequest): DraftWriter {
  const reader = portalReader(app, request)
  const { session } = reader
  return {
    door: 'portal',
    app,
    request,
    tenantId: session.tenantId,
    companyId: session.company.id,
    partyId: session.partyId,
    userId: session.userId,
    actor: reader.actor,
    seesPrices: reader.seesPrices,
    stampsPrices: reader.seesPrices,
    locale: partnerLocaleOf(session.person.locale),
    preview: session.preview,
    scoped: (work) => request.withClient(work),
    inTenant: (work) => reader.inTenant(work),
  }
}

/**
 * The office's writer over a draft's company and customer: `permission` (orders.manage to write, orders.view to read) checked with
 * can() first — out of reach is "Order request not found." (404), in reach without the permission is 403.
 */
export function officeWriter(app: FastifyInstance, request: FastifyRequest, scope: OrderScope, permission: Permission): DraftWriter {
  const context = officeContextOf(request)
  assertMay(context, permission, scope, 'Order request')
  return officeWriterOf(app, request, context, scope)
}

/** The office writer's own shape over a scope already checked (officeWriter, officeDraftReader). */
function officeWriterOf(app: FastifyInstance, request: FastifyRequest, context: OfficeContext, scope: OrderScope): DraftWriter {
  const actor = actorOf(context)
  return {
    door: 'office',
    app,
    request,
    tenantId: context.tenantId,
    companyId: scope.companyId,
    partyId: scope.partyId,
    userId: context.actorId,
    actor,
    seesPrices: heldGrains(actor).has('price'),
    stampsPrices: true,
    locale: 'en',
    preview: false,
    scoped: (work) => request.withClient(work),
    inTenant: (work) => request.withClient(work),
  }
}

/**
 * Money wall (13-backend § 2): the customer's own price ("Your price", `brandUnitPrice`) is typed by the customer only — an office
 * body that sends it is refused (400, in words), even from a person with the price grain (without it the grain filter says 403 first).
 */
export function refuseOwnPrice(body: unknown, at: string): void {
  const own = (value: unknown): boolean => typeof value === 'object' && value !== null && (value as { brandUnitPrice?: unknown }).brandUnitPrice !== undefined
  const line = typeof body === 'object' && body !== null ? (body as { line?: unknown }).line : undefined
  if (own(body) || own(line)) {
    const path = own(line) ? `${at}/line/brandUnitPrice` : `${at}/brandUnitPrice`
    throw new ValidationError(OFFICE_DRAFT_WORDS.OWN_PRICE.en, [{ path, ...inWords(OFFICE_DRAFT_WORDS.OWN_PRICE.en, OFFICE_DRAFT_WORDS.OWN_PRICE.it) }], OFFICE_DRAFT_WORDS.OWN_PRICE.it)
  }
}

/**
 * owb- po2.4 (S2's ask; R20): the office's READER of ONE draft (GET /sales/order-requests/:id/draft): orders.view over it, or
 * orders.view.own while the reader is on it (S2's ONE rule, `assertSees`) — else not found. It reads only (no command takes it).
 *
 * FR-10 (fix round 2026-12-21, R2 #2): `page` — the Draft / Sent PAGE's own read (GET …/draft) answers as the band and the order page
 * do (../orders/access.ts assertSeesPage): a caller who reads this customer's orders only while on them (orders.view.own, no
 * orders.view) and is not on this one gets 403 `order/notOnIt` ("This order is with sales.": existence only, no field of it), so
 * the page needs no second read. Everyone else out of reach — another customer's person, an unknown id — keeps the same 404 (the
 * brand wall: a request out of reach is a wrong id). The other reads (the files' previews) keep assertSees' 404.
 */
export async function officeDraftReader(app: FastifyInstance, request: FastifyRequest, requestId: string, options: { readonly page?: boolean } = {}): Promise<{ readonly writer: DraftWriter; readonly row: RequestRow }> {
  const context = officeContextOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readRequest(client, requestId)) : null
  if (!row) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  const scope = { companyId: row.companyId, partyId: row.partyId }
  await request.withClient((client) =>
    options.page ? assertSeesPage(client, context, scope, { requestId: row.id }, 'Order request') : assertSees(client, context, ORDERS_VIEW, scope, { requestId: row.id }, 'Order request'),
  )
  return { writer: officeWriterOf(app, request, context, scope), row }
}

/**
 * owb-of-wf3 (the Owner 2026-11-30 "Follow the design": prototype core.js:496 canEditOrder, the office adds a piece to a draft, a SENT
 * or a confirmed order): the office's writer of a line ADDED to a request. A draft: officeDraftWriter's right, as ever (orders.manage
 * over its company and customer). A SENT request: the confirmed order's right exactly (orders/moves.ts officeOrder(…, ORDERS_MANAGE)
 * → access.ts assertSees: seen with orders.view, or orders.view.own while the caller is on it — else "Order request not found." (404,
 * the brand wall: a customer out of reach is a wrong id); then orders.manage over it — else 403).
 * owb-of-wf5 (canEditOrder again: the office edits a SENT order's cells and takes a line out, as on a confirmed one): the same writer
 * for a line CHANGED or TAKEN OUT and for the subject or wanted day of a request (office-drafts.ts) — the same right on a draft and on
 * a SENT request as for "+".
 */
export async function officeAddLineWriter(app: FastifyInstance, request: FastifyRequest, requestId: string): Promise<{ readonly writer: DraftWriter; readonly row: RequestRow }> {
  const context = officeContextOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readRequest(client, requestId)) : null
  if (!row) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  const scope = { companyId: row.companyId, partyId: row.partyId }
  if (row.status !== 'SENT') return { writer: officeWriter(app, request, scope, ORDERS_MANAGE), row }
  await request.withClient((client) => assertSees(client, context, ORDERS_MANAGE, scope, { requestId: row.id }, 'Order request'))
  return { writer: officeWriterOf(app, request, context, scope), row }
}

/** The office's writer of ONE draft: the request read in the office scope (none: 404), then officeWriter over its company and customer. */
export async function officeDraftWriter(app: FastifyInstance, request: FastifyRequest, requestId: string, permission: Permission): Promise<{ readonly writer: DraftWriter; readonly row: RequestRow }> {
  officeContextOf(request)
  const row = isUuid(requestId) ? await request.withClient((client) => readRequest(client, requestId)) : null
  if (!row) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  return { writer: officeWriter(app, request, { companyId: row.companyId, partyId: row.partyId }, permission), row }
}
