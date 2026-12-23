import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import type { RouteManifestEntry } from '../../../core/manifest'
import { serverClock } from '../../../core/time'
import { paperMailContract } from '../../../platform/email-out/mailbox/contract'
import { paperMailOf } from '../../../platform/email-out/mailbox/paper-mail'
import { manifest as mailManifest } from '../../../platform/email-out/manifest'
import { officeDeliverToContract } from '../../brand-book/contract'
import { manifest as brandBookManifest } from '../../brand-book/manifest'
import { officeDeliverTo } from '../../brand-book/orders'
import { labelsOwedContract } from '../../production/serials/contract'
import { manifest as serialsManifest } from '../../production/serials/manifest'
import { readLabelsOwed } from '../../production/serials/owed'
import { sourceContract } from '../inquiries/contract'
import { manifest as inquiriesManifest } from '../inquiries/manifest'
import { inquirySource } from '../inquiries/quote'
import { orderDepthContract } from '../orders-depth/contract'
import { orderDepth } from '../orders-depth/depth'
import { manifest as depthManifest } from '../orders-depth/manifest'
import { ordersReader } from '../orders/access'
import { orderFloorAsks } from '../orders/floor-asks'
import { manifest as ordersManifest } from '../orders/manifest'
import { orderPaymentNotices, paymentNoticesContract } from '../orders/notices'
import { orderLinks, recordLinksContract } from '../orders/record-links'
import { toldChanges, toldChangesContract } from '../orders/told'
import { floorAsksContract } from '../orders/walk-gaps-contract'

/**
 * The small facts that stand on an order's page when it opens. Each one is a question of its own (its route stays, and is asked again when that fact
 * moves); the page's first look asks them in one. A fact here IS its route: the same function, the same contract, and the same entry of the rights'
 * list, so who may not ask a question does not get its answer here either (first-look.pg.vitest.test.ts compares both for every order and role).
 */
interface Fact<Schema extends z.ZodType> {
  readonly entry: RouteManifestEntry
  readonly view: Schema
  readonly read: (request: FastifyRequest, orderId: string) => Promise<z.input<Schema>>
}
const fact = <Schema extends z.ZodType>(entry: RouteManifestEntry, view: Schema, read: Fact<Schema>['read']): Fact<Schema> => ({ entry, view, read })

export const FACTS = {
  deliverTo: fact(brandBookManifest['GET /sales/orders/:orderId/deliver-to'], officeDeliverToContract.response[200], (request, orderId) => officeDeliverTo(request, orderId)),
  links: fact(ordersManifest['GET /sales/orders/:orderId/links'], recordLinksContract.response[200], (request, orderId) => orderLinks(ordersReader(request), orderId)),
  depth: fact(depthManifest['GET /sales/orders/:orderId/depth'], orderDepthContract.response[200], (request, orderId) => orderDepth(request, orderId)),
  source: fact(inquiriesManifest['GET /sales/inquiries/source'], sourceContract.response[200], (request, orderId) => inquirySource(request, { salesOrderId: orderId })),
  floorAsks: fact(ordersManifest['GET /sales/orders/:orderId/floor-asks'], floorAsksContract.response[200], (request, orderId) => orderFloorAsks(ordersReader(request), orderId)),
  paymentNotices: fact(ordersManifest['GET /sales/orders/:orderId/payment-notices'], paymentNoticesContract.response[200], (request, orderId) => orderPaymentNotices(request, orderId)),
  told: fact(ordersManifest['GET /sales/orders/:orderId/told/changes'], toldChangesContract.response[200], (request, orderId) => toldChanges(ordersReader(request), orderId)),
  paperMail: fact(mailManifest['GET /email/paper-mail/:recordType/:recordId'], paperMailContract.response[200], async (request, orderId) => ({ mail: await paperMailOf(request, { type: 'SalesOrder', id: orderId }) })),
  labelsOwed: fact(serialsManifest['GET /production/serials/owed'], labelsOwedContract.response[200], (request, orderId) => readLabelsOwed(request, { orderId }, serverClock.now())),
} as const
export type FactName = keyof typeof FACTS
export const FACT_NAMES = Object.keys(FACTS) as FactName[]
