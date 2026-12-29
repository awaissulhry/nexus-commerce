import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { creditNoteHandlers } from '../../../modules/invoicing/credit-note/handlers'
// B-W2b-GB02 (G148)
import { settleAfterChangesHandler } from '../../../modules/invoicing/from-shipment/settle-handler'
import { autoCarryHandler } from '../../../modules/payments/auto-carry'
import { payablesHandlers } from '../../../modules/payables/sdi'
// B-W2b-15: a done work order's reservations released by the system.
import { releaseOnWorkOrderDoneHandler } from '../../../modules/inventory/reservations/system-release'
// B-W2b-40: a clock-out pauses the person's running work.
import { pauseAtClockOutHandler } from '../../../modules/production/terminal/clock-out'
// B-W2b-37: attendance.clock_event → that person's attendance day computed again.
import { attendanceHandlers } from '../../../modules/people/attendance/jobs'
import { overtimeHandlers } from '../../../modules/people/overtime/jobs'
import { earningsHandlers } from '../../../modules/people/earnings/jobs'
import { inspectionTriggerHandlers } from '../../../modules/quality/triggers/handler'
// B-W2b-118: a hold placed, a critical NCR, a safety complaint → the quality alert rules with no wait fire.
import { alertRulesHandler } from '../../../modules/quality/rules/firing'
// B-W2b-125
import { incidentHandlers } from '../../../modules/safety/incidents/handlers'
import { healthHandlers } from '../../../modules/safety/health/jobs'
// B-W2b-160: a picture's stripped copy after file.available.
import { stripPicturesHandler } from '../../../platform/files/thumbs/handler'
// B-W2b-167: partner notifications (no reader while every seeded portal is off: nothing is made).
import { paperMailNotGoneHandler, partnerInstantMailHandler, partnerNotificationsHandler } from '../../../platform/portal/notifications/fan-out'
import { onlinePaymentHandlers } from '../../../modules/payments/online/follow-up'
// B-W2b-170
import { trackingLinkHandler } from '../../../modules/shipping/tracking-link/handler'
// B-W2b-200
import { sharesNotifyHandler } from '../../../platform/shares/notify'
// s2 (customer's yes after a price): a quiet ask's mail.
import { quietAskMailHandler } from '../../../platform/approvals-out/quiet-mail'
// A customer's answer that waited its seconds becomes the answer.
import { heldAnswerHandler } from '../../../platform/approvals-out/hold-give'
import { tellReversalHandler } from '../../../platform/approvals-out/tell-reversal'
import { discardHeldHandler } from '../../../modules/sales/portal-ordering/discard-held'
import { heldYesHandler } from '../../../modules/pricing/held-yes'
// B-W2b-225: a routing step's checkpoint opens its check.
import { routingCheckpointHandlers } from '../../../modules/product/routing-depth/checkpoints'
// B-W2b-251: an evidence pack asked for is built.
import { buildPackHandlers } from '../../../modules/compliance/techfiles/build'
// B-W2b-260: a distributor's reply or bounce moves its notice.
import { distributorHandlers } from '../../../modules/compliance/recall/distributors'
// B-W2b-256: a portal upload answers its declaration request; material profiles evaluated again.
import { declarationHandlers } from '../../../modules/compliance/declarations-asked/jobs'
import { reevaluateHandlers } from '../../../modules/compliance/material-profiles/reevaluate'
import { gateHandlers } from '../../../modules/planning/milestones/follow'
// B-W2b-313: the lot lifecycle moved by its stock moves and quality decisions.
import { lotLifecycleHandler } from '../../../modules/inventory/lots-depth/lifecycle'
// B-W2b-292: the warehouse task sources (a receipt, a released lot or hold, a hold asking quarantine, a pick list).
import { warehouseTaskHandlers } from '../../../modules/inventory/tasks/handlers'
// B-W2b-305: purchase_order.approved → the order sent with its yes.
import { approvedSendHandler } from '../../../modules/purchasing/po-approvals/approved-send'
import { orderGoesHandler } from '../../../modules/purchasing/order-now/going'
import { goodsValueHandler } from '../../../modules/purchasing/price-after/value'
import { pricesGoHandler } from '../../../modules/purchasing/price-after/write'
import { deliveryTellsHandler } from '../../../modules/inventory/deliveries/tell'
import { releasedReceiptHandler } from '../../../modules/inventory/receiving/tolerance-hold'
// B-W2b-304: a payment checks the customer's orders held for credit again.
import { creditHandlers } from '../../../modules/sales/credit/handlers'
// B-W2b-317: a supplier's date that moves is checked against what it feeds (Supply too late).
import { supplyLateHandler } from '../../../modules/planning/exceptions/supply-late'
// B-W2b-386: the system's shipment holds.
import { systemHoldsHandler } from '../../../modules/shipping/holds/system'
import { suggestionHandlers } from '../../../modules/payments/matching/suggest'
// B-W2b-F48: the TD02 of a deposit paid through an accepted bank line.
// B-W2b-F55: + the TD02 of a deposit request money was placed on by any other command.
import { allocatedDepositInvoiceHandler, bankDepositInvoiceHandler } from '../../../modules/payments/deposit-invoice'
// B-W2b-394
import { mailRouteHandler } from '../../../platform/email-in/team-inbox/route'
import { inquiryFromAddressHandler } from '../../../modules/sales/inquiries/from-mail'
import { requestReceiptHandler } from '../../../modules/sales/inquiries/receipt' // th-backend-g step 2
// B-TH-013
import { resumeOnReplyHandler } from '../../../modules/sales/inquiries/resume-on-reply'
import { remittanceAgainHandler } from '../../../modules/payables/proposal/remittance'
import { bounceTaskHandler, notSentTaskHandler } from '../../../platform/email-out/delivery-status/tasks'
import { confirmationMailHandler } from '../../../modules/sales/orders-depth/confirmation-mail'
// B-W2b-398: the customer notice, tracking problems, the carrier's proof of delivery, used return labels.
import { customerNoticeHandler } from '../../../modules/shipping/notices/handler'
import { takenBackNoticeHandler } from '../../../modules/shipping/notices/taken-back'
import { paperCameHandler } from '../../../modules/shipping/papers-needed/came'
import { fullBoxHandler } from '../../../modules/shipping/papers-needed/full-box'
// B-W2b-407: purchase price variance and cost of goods sold (GATE-ACCOUNTANT: only while the company's switch is on).
import { ppvHandlers } from '../../../modules/costing/ppv/handlers'
import { costOfSalesHandlers } from '../../../modules/costing/cost-of-sales/handlers'
// B-W2b-428
import { factsHandler } from '../../../modules/insights/facts/jobs'
// B-W2b-401: a send simulated in test mode answered; our own copy of every send.
import { sdiTestAnswerHandler } from '../../../modules/invoicing/test-mode/answer'
import { sdiArchiveCopyHandler } from '../../../modules/invoicing/archive-copy/copy'
// B-W2b-402: the trusted reminders and the payment received notice to the customer.
import { trustedRemindersHandler } from '../../../modules/receivables/reminders/approval'
import { paymentNoticeHandler } from '../../../modules/receivables/notices/customer'
// B-W2b-405: a person's data package collected.
import { collectPackageHandlers } from '../../../platform/privacy/requests/package'
import { trackingProblemsHandler } from '../../../modules/shipping/exceptions/check'
import { carrierPodHandler } from '../../../modules/shipping/pod/handler'
import { returnLabelsUsedHandler } from '../../../modules/shipping/return-labels/used'
// B-W2b-395
import { collectionDeliveredHandler } from '../../../modules/shipping/collection/delivered'
// B-W2b-294: the schedule of an order confirmed by its yes.
import { orderScheduleHandler } from '../../../modules/sales/quote-terms/carry'
// B-W2b-340: the options of an order confirmed by its yes.
import { orderOptionsHandler } from '../../../modules/sales/configurator/copy'
// B-PR-17: the customer's stage, health and waiting-on of each order kept.
import { brandKeeperHandler } from '../../../modules/production/brand/keeper'
// B-PR-42b
import { supervisorFollowsHandler } from '../../../modules/production/supervisor/follows'
// B-PR-43b
import { issueAnsweredHandler } from '../../../modules/production/issues/answered'
// B-SA-052: an order change's system line, floor notes and workshop notices.
import { orderChangeNotesHandler } from '../../../modules/sales/orders/change-notes'
import { trackingNotesHandler } from '../../../modules/shipping/own-transport/tracking-notes' // B-OP-030
import { shipmentOrderNotesHandler } from '../../../modules/shipping/shipments/order-notes' // B-CW-040
import { packageHandlers } from '../../../modules/shipping/packages/handlers'
import { callerRingHandler, callRingHandler } from '../../../modules/production/calls/phone-ring/handler'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { ladderHandlers } from '../../../modules/receivables/ladder'
import { pressHandlers } from '../../../modules/invoicing/presses/go'
import { alertsRecheckHandler } from '../../../platform/alerts/engine'
import { instantMailHandler, notificationsHandler } from '../../../platform/notifications/fan-out'
import type { EventHandler } from '../../../platform/outbox/dispatch'
import { searchHandlers } from '../../../platform/search/indexing'
import { loadIndexers } from '../../../platform/search/registry'
import type { SearchIndexer } from '../../../platform/search/indexer'
import { assertWorkerHandlers, drain, workerHandlers, type World } from '../../testing/world'

/**
 * The W2a day's worker (B-W2a-82): every handler list of background.ts, not only W1's HANDLERS. The W1 world
 * (../../testing/world.ts) runs W1's list; the day runs that list plus each `W2A_<step>_HANDLERS` list the worker starts,
 * built from the same factories, so a handler a W2a step added (notifications, search, alert rechecks, the reminder ladder,
 * credit-note drafts, supplier-invoice pickup and rematch) follows the day's events as the real worker would.
 */

const BACKGROUND = fileURLToPath(new URL('../../../background.ts', import.meta.url))
const SRC = fileURLToPath(new URL('../../../', import.meta.url))

/** The W2a lists of background.ts, in its order, each with the factories that build it. */
const W2A_LISTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['W2A_20_HANDLERS', ['notificationsHandler']],
  ['W2A_32_HANDLERS', ['searchHandlers']],
  ['W2A_33_HANDLERS', ['alertsRecheckHandler']],
  ['W2A_55_HANDLERS', ['ladderHandlers']],
  // Money acts whose seconds on the server are over.
  ['MONEY_PRESS_HANDLERS', ['pressHandlers']],
  ['W2A_61_HANDLERS', ['creditNoteHandlers']],
  ['W2A_62_HANDLERS', ['payablesHandlers']],
  ['W2B_15_HANDLERS', ['releaseOnWorkOrderDoneHandler']],
  ['W2B_40_HANDLERS', ['pauseAtClockOutHandler']],
  ['W2B_37_HANDLERS', ['attendanceHandlers']],
  ['W2B_42_HANDLERS', ['overtimeHandlers']],
  ['W2B_43_HANDLERS', ['earningsHandlers']],
  ['W2B_101_HANDLERS', ['inspectionTriggerHandlers']],
  ['W2B_118_HANDLERS', ['alertRulesHandler']],
  ['W2B_125_HANDLERS', ['incidentHandlers']],
  ['W2B_135_HANDLERS', ['healthHandlers']],
  ['W2B_160_HANDLERS', ['stripPicturesHandler']],
  ['W2B_167_HANDLERS', ['partnerNotificationsHandler', 'partnerInstantMailHandler', 'paperMailNotGoneHandler']],
  ['W2B_185_HANDLERS', ['onlinePaymentHandlers']],
  // B-W2b-170: the tracking page's link mailed when the goods leave.
  ['W2B_170_HANDLERS', ['trackingLinkHandler']],
  // B-W2b-200: the "E-mail me" mails of a shared record's new messages.
  ['W2B_200_HANDLERS', ['sharesNotifyHandler']],
  // s2 (customer's yes after a price): a quiet ask's mail, ten minutes later.
  ['W2B_184_HANDLERS', ['quietAskMailHandler', 'heldAnswerHandler', 'discardHeldHandler', 'heldYesHandler', 'tellReversalHandler']],
  // B-W2b-225: the routing checkpoints.
  ['W2B_225_HANDLERS', ['routingCheckpointHandlers']],
  // B-W2b-251: the evidence pack's build.
  ['W2B_251_HANDLERS', ['buildPackHandlers']],
  // B-W2b-260: the distributor notices' reply and bounce.
  ['W2B_260_HANDLERS', ['distributorHandlers']],
  // B-W2b-256: declarations and the material profiles' re-evaluation.
  ['W2B_256_HANDLERS', ['declarationHandlers', 'reevaluateHandlers']],
  // B-W2b-263: pre-production gates passed by a sample round's approval or the order's leather released.
  ['W2B_263_HANDLERS', ['gateHandlers']],
  // B-W2b-313: the lot lifecycle moved by its stock moves and quality decisions.
  ['W2B_313_HANDLERS', ['lotLifecycleHandler']],
  // B-W2b-292: the warehouse tasks their sources ask (put-aways, quarantine moves, picks).
  ['W2B_292_HANDLERS', ['warehouseTaskHandlers']],
  ['W2B_305_HANDLERS', ['approvedSendHandler', 'orderGoesHandler', 'deliveryTellsHandler', 'pricesGoHandler', 'goodsValueHandler']],
  // B-W2b-304: the customer's orders held for credit checked again on a payment.
  ['W2B_304_HANDLERS', ['creditHandlers']],
  // B-W2b-317: a supplier's later date opens or clears Supply too late at once.
  ['W2B_317_HANDLERS', ['supplyLateHandler', 'afterConfirmHandler']],
  // B-W2b-294: an order that waited for a yes takes its quote's delivery schedule once it is CONFIRMED.
  ['W2B_294_HANDLERS', ['orderScheduleHandler']],
  // B-W2b-340: an order that waited for a yes takes its quote lines' options once it is CONFIRMED.
  ['W2B_340_HANDLERS', ['orderOptionsHandler']],
  // B-W2b-377: a receipt released by its last yes, posted for its receiver.
  ['W2B_377_HANDLERS', ['releasedReceiptHandler']],
  // B-W2b-386: the system's shipment holds placed and lifted with their causes.
  ['W2B_386_HANDLERS', ['systemHoldsHandler']],
  // B-W2b-393: the bank lines' suggested matches looked at again after payments, invoices and deposit requests change.
  // B-W2b-F48: + the deposit invoice (TD02) of a deposit request a bank line's accepted match paid.
  // B-W2b-F55: + the deposit invoice (TD02) of a deposit request money was placed on by any other command (typed by hand, …).
  ['W2B_393_HANDLERS', ['suggestionHandlers', 'bankDepositInvoiceHandler', 'allocatedDepositInvoiceHandler']],
  // B-W2b-394: the capture address's match and the team inboxes' routing, inquiries from an inquiry address, a bounce's task.
  ['W2B_394_HANDLERS', ['mailRouteHandler', 'inquiryFromAddressHandler', 'bounceTaskHandler', 'notSentTaskHandler', 'remittanceAgainHandler', 'confirmationMailHandler', 'instantMailHandler', 'resumeOnReplyHandler', /* th-backend-g step 2 */ 'requestReceiptHandler']],
  // B-W2b-398: the customer notice (its site switch), tracking problems, the carrier's proof of delivery, used return labels.
  ['W2B_398_HANDLERS', ['customerNoticeHandler', 'takenBackNoticeHandler', 'trackingProblemsHandler', 'carrierPodHandler', 'returnLabelsUsedHandler', 'paperCameHandler', 'fullBoxHandler']],
  // B-W2b-407: a receipt posted or reversed, a supplier invoice approved or voided → its purchase price variances; a shipment left or came back → its cost of goods sold.
  ['W2B_407_HANDLERS', ['ppvHandlers', 'costOfSalesHandlers']],
  // B-W2b-428: an order, a shipment, a scan, a cost entry or a receipt → that company's facts of the day rebuilt (quiet 5 minutes).
  ['W2B_428_HANDLERS', ['factsHandler']],
  ['W2B_401_HANDLERS', ['sdiTestAnswerHandler', 'sdiArchiveCopyHandler']],
  // B-W2b-402: a trusted reminder approved and sent by its level; a bank transfer's notice to the customer (both behind switches).
  ['W2B_402_HANDLERS', ['trustedRemindersHandler', 'paymentNoticeHandler']],
  // B-W2b-405: privacy.request_collect_asked → the person's records and files collected into their package.
  ['W2B_405_HANDLERS', ['collectPackageHandlers']],
  // B-W2b-395: a shipment the customer's own carrier collects is delivered when it leaves.
  ['W2B_395_HANDLERS', ['collectionDeliveredHandler']],
  // B-W2b-GB02 (G148): an order's settlement announced after a shipment moved or the order changed outside the money module.
  // B-W2b-GB02 (G088): + a NONE deposit carried onto its order's invoice when it is issued (the company's switch on).
  ['W2B_GB02_HANDLERS', ['settleAfterChangesHandler', 'autoCarryHandler']],
  // B-PR-17: the customer's stage, health and waiting-on of each order its events name (production/brand/keeper.ts).
  ['W2B_PR17_HANDLERS', ['brandKeeperHandler']],
  // B-PR-42b: the production supervisor follows.
  ['W2B_PR42B_HANDLERS', ['supervisorFollowsHandler']],
  // B-PR-43b: an issue answered.
  ['W2B_PR43B_HANDLERS', ['issueAnsweredHandler']],
  // B-SA-052: an order change's system line, floor notes and workshop notices (review F-3).
  ['W2B_SA52_HANDLERS', ['orderChangeNotesHandler']],
  // B-OP-030: a typed tracking number's office line on the order's thread.
  // B-CW-040: + the office line of each order that went on a shipment, came off it or whose shipment was cancelled.
  ['W2B_OP30_HANDLERS', ['trackingNotesHandler', 'shipmentOrderNotesHandler']],
  // A customer's packages: a released piece joins, a shipment that left or was cancelled is followed.
  ['PACKAGE_HANDLERS', ['packageHandlers']],
  // The alarm of a call for help on the phones that sleep.
  ['CALL_RING_HANDLERS', ['callRingHandler', 'callerRingHandler']],
]

/** The search indexers the worker loads from the registry folder (background.ts SEARCH_INDEXERS). */
export async function searchIndexers(): Promise<readonly SearchIndexer[]> {
  return loadIndexers(SRC)
}

/**
 * Every handler the worker runs: W1's HANDLERS, then the W2a lists, as background.ts hands them to startEventWorkers. One is left out: the
 * plan counted again after each Confirm (planning/after-confirm), because the day runs the plan itself and reads what each of its runs found.
 */
export function everyHandler(indexers: readonly SearchIndexer[]): readonly EventHandler[] {
  return [...workerHandlers(), notificationsHandler(), ...searchHandlers(indexers), alertsRecheckHandler(), ...ladderHandlers(), ...pressHandlers(), ...creditNoteHandlers(), ...payablesHandlers(), releaseOnWorkOrderDoneHandler(), pauseAtClockOutHandler(), ...attendanceHandlers(), ...overtimeHandlers(), ...earningsHandlers(), ...inspectionTriggerHandlers(), alertRulesHandler(), ...incidentHandlers(), ...healthHandlers(), stripPicturesHandler(), partnerNotificationsHandler({ cookieSecret: () => LOCAL_COOKIE_SECRET }), partnerInstantMailHandler({ cookieSecret: () => LOCAL_COOKIE_SECRET }), paperMailNotGoneHandler({ cookieSecret: () => LOCAL_COOKIE_SECRET }), ...onlinePaymentHandlers(), trackingLinkHandler(), sharesNotifyHandler(), quietAskMailHandler(), heldAnswerHandler(), discardHeldHandler(), ...routingCheckpointHandlers(), ...buildPackHandlers(), ...distributorHandlers(), ...declarationHandlers(), ...reevaluateHandlers(), ...gateHandlers(), lotLifecycleHandler(), ...warehouseTaskHandlers(), approvedSendHandler(), orderGoesHandler(), deliveryTellsHandler(), pricesGoHandler(), goodsValueHandler(), ...creditHandlers(), supplyLateHandler(), orderScheduleHandler(), /* B-W2b-340 */ orderOptionsHandler(), /* B-W2b-377 */ releasedReceiptHandler(), /* B-W2b-386 */ systemHoldsHandler(), /* B-W2b-393 */ ...suggestionHandlers(), /* B-W2b-F48 */ bankDepositInvoiceHandler(), /* B-W2b-F55 */ allocatedDepositInvoiceHandler(), /* B-W2b-394 */ mailRouteHandler(), inquiryFromAddressHandler(), bounceTaskHandler(), notSentTaskHandler(), remittanceAgainHandler(), confirmationMailHandler(), instantMailHandler(), /* B-TH-013 */ resumeOnReplyHandler(), /* th-backend-g step 2 */ requestReceiptHandler(), /* B-W2b-398 */ customerNoticeHandler(), takenBackNoticeHandler(), trackingProblemsHandler(), carrierPodHandler(), returnLabelsUsedHandler(), paperCameHandler(), fullBoxHandler(), /* B-W2b-407 */ ...ppvHandlers(), ...costOfSalesHandlers(), /* B-W2b-428 */ factsHandler(), /* B-W2b-401 */ sdiTestAnswerHandler(), sdiArchiveCopyHandler(), /* B-W2b-402 */ trustedRemindersHandler(), paymentNoticeHandler(), /* B-W2b-405 */ ...collectPackageHandlers(), /* B-W2b-395 */ collectionDeliveredHandler(), /* B-W2b-GB02 */ settleAfterChangesHandler(), autoCarryHandler(), /* B-PR-17 */ brandKeeperHandler(), /* B-PR-42b */ supervisorFollowsHandler(), /* B-PR-43b */ issueAnsweredHandler(), /* B-SA-052 */ orderChangeNotesHandler(), /* B-OP-030 */ trackingNotesHandler(), /* B-CW-040 */ shipmentOrderNotesHandler(), ...packageHandlers(), callRingHandler(), callerRingHandler(), heldYesHandler(), tellReversalHandler()]
}

/** background.ts starts exactly W1's HANDLERS and the W2a lists above: a list or factory a step adds fails the day until it runs here too. */
export function assertEveryHandler(): void {
  assertWorkerHandlers()
  const source = readFileSync(BACKGROUND, 'utf8')
  const lists = [...source.matchAll(/^const ([A-Z0-9_]+_HANDLERS): readonly EventHandler\[\] = (.+)$/gm)].map((match) => [match[1], [...match[2]!.matchAll(/(\w+)\(/g)].map((call) => call[1])] as const)
  // By name: where a list is declared says nothing. The order they are started in is held below.
  expect(Object.fromEntries(lists)).toEqual(Object.fromEntries(W2A_LISTS))
  // Each of them is built for the day too (`everyHandler`), but for the one its words leave out.
  const built = new Set([...(/return \[\.\.\.workerHandlers\(\).*/.exec(readFileSync(fileURLToPath(import.meta.url), 'utf8'))?.[0] ?? '').matchAll(/(\w+)\(/g)].map((call) => call[1]))
  expect(W2A_LISTS.flatMap(([, factories]) => factories).filter((factory) => !built.has(factory))).toEqual(['afterConfirmHandler'])
  const started = /startEventWorkers\(\{ kit, handlers: \[([^\]]*)\]/.exec(source)?.[1] ?? ''
  expect([...started.matchAll(/\.\.\.(\w+)/g)].map((match) => match[1])).toEqual(['HANDLERS', ...W2A_LISTS.map(([name]) => name)])
}

/** The worker's job after a step: the real relay hands every pending event to every handler (../../testing/world.ts drain). */
export function settler(world: World, handlers: readonly EventHandler[]): () => Promise<string[]> {
  return () => drain(world, handlers)
}
