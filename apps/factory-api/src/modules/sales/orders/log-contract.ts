import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { orderLogAnswerSchema, orderLogQuery, orderLogRowSchema, pictureSetAnswer, pictureSetBody } from '@nexus/factory-domain/sales/order-log/contract'

/**
 * owb- (order workflow, b3.1 + b3.2): the contracts of the order log and the order picture, office and portal — ONE answer shape
 * each (factory-domain sales/order-log/contract: the Shapes the web builders code against).
 */
export const officeOrderLogContract = defineContract({ params: input({ orderId: id() }), querystring: orderLogQuery, response: { 200: orderLogAnswerSchema } })
/** `lineId` (session 2 PR 4): the history of ONE line of the request — every row that names it, a row that names several lines too. */
export const officeRequestLogContract = defineContract({ params: input({ requestId: id() }), querystring: orderLogQuery.extend({ lineId: id().optional() }), response: { 200: orderLogAnswerSchema } })
export const portalOrderLogContract = defineContract({ params: input({ orderId: id() }), querystring: orderLogQuery, response: { 200: orderLogAnswerSchema } })
export const portalRequestLogContract = defineContract({ params: input({ requestId: id() }), querystring: orderLogQuery, response: { 200: orderLogAnswerSchema } })

export const orderPictureContract = defineContract({ params: input({ orderId: id() }), body: pictureSetBody, response: { 200: pictureSetAnswer } })
export const requestPictureContract = defineContract({ params: input({ requestId: id() }), body: pictureSetBody, response: { 200: pictureSetAnswer } })

// ---- owr-s2-1 O5b (Today › "Last changes"; prototype office.js:51): the newest order-log lines ACROSS the orders the reader sees ----
export const LATEST_CHANGES_MAX = 7

/**
 * GET /sales/orders/latest-changes?limit=1–7 (default 7): each row the ONE order log's office row (orderLogRowSchema: who, action,
 * icon, subject, from → to) plus the order it belongs to — `order.kind` ORDER (its SO- number) or REQUEST (a Draft or Sent order:
 * its RQ- number, null while never sent) and its id (the web's link). Only orders the reader may see (orders.view, or
 * orders.view.own while on it: on-the-order.ts); a floor worker never by name here (the department); newest first.
 */
export const latestChangesContract = defineContract({
  querystring: input({ limit: z.coerce.number().int().min(1).max(LATEST_CHANGES_MAX).default(LATEST_CHANGES_MAX) }),
  response: {
    200: output({
      rows: z.array(orderLogRowSchema.extend({ order: output({ kind: z.enum(['ORDER', 'REQUEST']), id: id(), number: z.string().nullable() }) })),
    }),
  },
})
// ---- end owr-s2-1 O5b
