import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PORTAL_ASK_WORDS, PORTAL_ASKS_SHOWN, portalAskHeld, portalAskStateOf, type PortalAskHeld } from '@nexus/factory-domain/product/changes/portal-asks'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { command } from '../../../core/command'
import { systemCallerOf } from '../../../platform/files/files'
import { appClock } from '../../../platform/portal/tasks/clock'
import { portalReader, type PortalReader } from '../../sales/portal-orders/access'
import { readCatalogue } from '../../sales/portal-ordering/catalogue'
import { raiseCustomerRequestInCommand } from '../changes/requests'
import type { AskChangeBody, PortalChangeAsksView } from './contract'
import { portalDay } from '../../../platform/portal/clock'

/**
 * owr-s4-34 (full list row 12, design/full-list-2026-12-02/plan.md; the Owner's 3A of 2026-12-02; prototype prod.js:133-138 `prodChanges`,
 * door portal: the customer's asks with "You", the time and Open / Done, then "What must change?" → "Ask for the change"; :181 `prodChange`):
 *
 *   GET  /portal/catalogue/:styleId/change-asks   this party's asks of the product, newest first, and whether this person may ask now
 *   POST /portal/catalogue/:styleId/change-asks   {words} → a product CHANGE REQUEST of source CUSTOMER (the customer as partyId), numbered
 *                                                 in the style's company (or the portal's, for a style for every company), title and
 *                                                 reason = the words; `change_request.raised` tells the office, whose "Changes asked"
 *                                                 shows it from "the customer" and marks it done there
 *
 * Reach: only a style the customer's catalogue offers today (readCatalogue, the catalogue's own check: any other is the same 404 as a style
 * that does not exist). Asking: only on the customer's OWN design (Style.brandPartyId = the session's party — the Owner's 3A), with the right
 * to ask for changes (portal.salesOrders.ask; the manifest checks it too), never in an office preview. The ask is written by the tenant's
 * system after these checks (the partner role reads and writes nothing of change control: ownership/changes.json), so it has no office
 * creator. WALL (what the customer reads): `portalAskWhere` — only its own party's CUSTOMER asks of this product made here (no creator, no
 * order's design change), only the words, the time and the state; never the number, a person, the decision note, a change order, an office
 * or floor request, or another customer's ask.
 */

/**
 * The asks this party made from the portal's product page (raised by the system: no office creator; never an order's design change) — in
 * THIS portal's company only (the lead's narrowing, D 12: a customer two companies share reads in company A's portal none of its asks made
 * in company B's portal, nor B's decisions on them — the brand wall: a portal shows one company). An ask is numbered in that company
 * (`reachOf`: the style's company, which a portal offers only when it is its own, else the portal's), so its companyId is the portal's.
 */
export const portalAskWhere = (partyId: string, styleId: string, companyId: string): Prisma.ChangeRequestWhereInput => ({ styleId, partyId, companyId, source: 'CUSTOMER', orderChangeRequestId: null, createdById: null })

interface Reach {
  readonly companyId: string
  readonly ownDesign: boolean
}

/** The product as this customer's catalogue offers it today (else 404), whose company numbers the ask, and whether it is their own design. */
async function reachOf(app: FastifyInstance, request: FastifyRequest, reader: PortalReader, styleId: string): Promise<Reach> {
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.')
  const day = await portalDay(request, appClock(app).now())
  return reader.inTenant(async (db) => {
    const catalogue = await readCatalogue(db, { companyId: reader.session.company.id, partyId: reader.session.partyId, day, styleIds: [styleId] })
    if (!catalogue.styles.has(styleId)) throw new NotFoundError('Style not found.')
    const style = await db.style.findUnique({ where: { id: styleId }, select: { companyId: true, brandPartyId: true } })
    if (!style) throw new NotFoundError('Style not found.')
    return { companyId: style.companyId ?? reader.session.company.id, ownDesign: style.brandPartyId === reader.session.partyId }
  })
}

function heldOf(reader: PortalReader, reach: Reach): PortalAskHeld | null {
  const mayAsk = can(reader.actor, PORTAL_SALES_ORDERS_ASK, { companyId: reader.session.company.id, partyId: reader.session.partyId })
  return portalAskHeld({ ownDesign: reach.ownDesign, mayAsk, preview: reader.session.preview === true })
}

async function answerOf(reader: PortalReader, reach: Reach, styleId: string): Promise<PortalChangeAsksView> {
  const rows = await reader.inTenant((db) =>
    db.changeRequest.findMany({ where: portalAskWhere(reader.session.partyId, styleId, reader.session.company.id), select: { id: true, title: true, status: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: PORTAL_ASKS_SHOWN }),
  )
  const held = heldOf(reader, reach)
  return { asks: rows.map((row) => ({ id: row.id, words: row.title, state: portalAskStateOf(row.status), at: toUtcIso(row.createdAt) })), may: { ask: held === null, held } }
}

/** GET /portal/catalogue/:styleId/change-asks */
export async function portalChangeAsks(app: FastifyInstance, request: FastifyRequest, styleId: string): Promise<PortalChangeAsksView> {
  const reader = portalReader(app, request)
  const reach = await reachOf(app, request, reader, styleId)
  return answerOf(reader, reach, styleId)
}

/** POST /portal/catalogue/:styleId/change-asks */
export async function askChange(app: FastifyInstance, request: FastifyRequest, styleId: string, body: AskChangeBody, idempotencyKey: string | undefined): Promise<PortalChangeAsksView> {
  const reader = portalReader(app, request)
  const reach = await reachOf(app, request, reader, styleId)
  const held = heldOf(reader, reach)
  if (held !== null) throw new ForbiddenError(PORTAL_ASK_WORDS[held][reader.session.person.locale === 'it' ? 'it' : 'en'])
  const words = body.words.trim()
  await command(
    systemCallerOf(request)(reader.session.tenantId),
    { name: 'portal.product.askChange', idempotencyKey, input: { styleId, partyId: reader.session.partyId, personId: reader.session.userId, words } },
    async (tools) => {
      const raised = await raiseCustomerRequestInCommand(tools, { companyId: reach.companyId, partyId: reader.session.partyId, styleId, title: words, reason: words, orderChangeRequestId: null, by: 'portal.product.askChange' })
      return { id: raised.id }
    },
  )
  return answerOf(reader, reach, styleId)
}
