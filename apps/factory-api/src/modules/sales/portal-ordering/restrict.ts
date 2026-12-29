import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTools } from '../../../core/command'
import { getRequestContract } from './contract'
import { editableRequest, onEdit, requestView } from './requests'
import { officeAddLineWriter } from './writer'

/**
 * owr-s2-fl4 (the full list row 10, the Owner's yes 2026-12-02; design prototype rec.js:117 "Restrict on the floor" / "Open it to the
 * department" on every office order, any stage; sheet.js:152 the bulk act; core.js:649 the log "Who sees it on the floor"):
 * POST /sales/order-requests/:requestId/restrict { version, restricted } — a DRAFT or SENT order restricted on the floor, or opened to its
 * departments again, before Confirm. The office's ONE writer of a request (portal-ordering/writer.ts officeAddLineWriter: a DRAFT,
 * orders.manage over it; a SENT order, the confirmed order's right exactly) through its ONE edit path (requests.ts editableRequest +
 * onEdit: at the version read, a SENT one still SENT inside the command); the three columns with when and by whom (the database's
 * request guard lets only the office change them, while DRAFT or SENT); one audit row `orders.restrict` on the request (the order's
 * action, its record the request). Confirm copies the three into the order it makes (office.ts carryRestriction; orders/make.ts for an
 * order made from the quote it became), so the baskets are restricted from the first print. The customer never reads them (hidden from
 * the partner role). Asked as it already is: nothing is written, the request is answered as it is.
 */
export const restrictRequestContract = defineContract({
  params: input({ requestId: id() }),
  body: input({ version: z.number().int().min(1), restricted: z.boolean() }),
  response: { 200: getRequestContract.response[200].extend({ changed: z.boolean() }) }, // false: it was so already, and not by this press
})

export async function officeRestrictRequest(app: FastifyInstance, request: FastifyRequest, requestId: string, body: { readonly version: number; readonly restricted: boolean }, idempotencyKey?: string) {
  const { writer } = await officeAddLineWriter(app, request, requestId)
  const row = await editableRequest(writer, requestId)
  const now = await writer.scoped((client) => client.portalOrderRequest.findUnique({ where: { id: row.id }, select: { floorRestricted: true } }))
  if (now?.floorRestricted === body.restricted) return { ...(await requestView(writer, row)), changed: false }
  await onEdit(writer, { draft: 'orders.restrictRequest', sent: 'orders.restrictRequest' }, row, body.version, { requestId: row.id, ...body }, idempotencyKey, (tools) => restrictInCommand(tools, row, body.restricted, writer.userId))
  return { ...(await requestView(writer, await editableRequest(writer, requestId))), changed: true }
}

async function restrictInCommand(tools: CommandTools, row: { readonly id: string; readonly companyId: string }, restricted: boolean, actorId: string | null) {
  const before = await tools.tx.portalOrderRequest.findUniqueOrThrow({ where: { id: row.id }, select: { floorRestricted: true } })
  await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { floorRestricted: restricted, floorRestrictedAt: tools.now, floorRestrictedById: actorId }, select: { id: true } })
  tools.audit({ action: 'orders.restrict', recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { floorRestricted: before.floorRestricted }, after: { floorRestricted: restricted, at: toUtcIso(tools.now) } })
  return { requestId: row.id, restricted }
}
