import './core/light-schemas'
import { fileURLToPath } from 'node:url'
import { openFactoryDatabase, type FactoryDatabase } from '@nexus/factory-db'
import { setTokenProofKey } from '@nexus/factory-domain/auth/token-proof'
import { checkTestDatabaseUrl, readWorktree, worktreeDatabaseNames } from '@nexus/factory-db/test-database'
import { keepHolidaysCron } from './platform/calendars/keep-holidays'
import { startCrons, type CronJob } from './core/cron'
import { redact } from './core/logger'
import { openQueues, queueConnection, type Log } from './core/queue'
import { endOnUncaught } from './core/uncaught'
import { DATABASE_POOL, insideTransactionOn, loadFactoryEnv } from './env'
import { certificateExpiryCron } from './modules/compliance/certificates/expiry'
// B-W2a-21: the work-order cost ledger after each stock move, scan and rework of a work order.
import { costingHandlers } from './modules/costing/actual/handlers'
import { startOnIssueHandler } from './modules/inventory/issue/start'
import { floorMoveValuationHandler } from './modules/inventory/ledger/valuation'
import { invoiceFilesHandler } from './modules/invoicing/invoice-files'
import { tellBuyerHandler } from './modules/purchasing/confirm/handler'
// B-W2b-305: purchase_order.approved → the order sent with its yes, as the person who asked.
import { approvedSendHandler } from './modules/purchasing/po-approvals/approved-send'
import { orderGoesHandler } from './modules/purchasing/order-now/going'
import { goodsValueHandler } from './modules/purchasing/price-after/value'
import { pricesGoHandler } from './modules/purchasing/price-after/write'
import { deliveryTellsHandler } from './modules/inventory/deliveries/tell'
import { afterAcceptanceHandler } from './modules/sales/quotes/after-acceptance'
import { orderHandlers } from './modules/sales/orders/handlers'
import { repairFollowsHandler } from './modules/sales/repairs/follow-work'
import { structureHandlers } from './modules/production/structures/handlers'
import { nightlyPlanCron } from './modules/planning/nightly'
import { sdiArchiveHandler } from './modules/invoicing/sdi/archive'
import { sdiCourtesyCopyHandler } from './modules/invoicing/sdi/copy'
import { pressHandlers } from './modules/invoicing/presses/go'
import { sdiPollCron, sdiPollHandler } from './modules/invoicing/sdi/poll'
import { releasedReceiptsCron } from './modules/inventory/receiving/released'
import { completeOrdersCron } from './modules/purchasing/complete-orders'
import { moneySweepCron } from './modules/invoicing/presses/sweep'
import { shipDocumentsHandler } from './modules/shipping/documents/handler'
import { trackingPollCron, trackingPollHandler } from './modules/shipping/labels/poll'
import { emailInHandlers } from './platform/email-in/handlers'
import { chatWaitHandler } from './platform/threads/chat/waiting'
import { chatWaitSweepCron } from './platform/threads/chat/waiting-sweep'
import { emailSendHandler } from './platform/email-out/outbound'
import { digestCron } from './platform/email-out/digest/digest'
import { alarmsAgainCron } from './platform/notifications/preferences/alarms'
import { instantMailHandler, notificationsHandler } from './platform/notifications/fan-out'
// B-W2b-385: the followed saved views, counted as their people every quarter of an hour (their last ids in Redis).
import { redisIdMemory, viewFollowCron } from './platform/notifications/view-follow/evaluate'
// B-W2b-388: reminders come back (every minute).
import { remindersCron } from './platform/tasks/reminders/reminders'
import { exportExpiryCron } from './platform/exports/expire'
import { keptAnswersCron } from './platform/kept-answers/away'
import { exportHandlers } from './platform/exports/worker'
import { assertNoFakeAccountsInProduction } from './platform/gateway/boot'
import { importHandlers } from './platform/imports/worker'
import { inboundHandler } from './platform/inbound/process'
import { startEventWorkers, type EventHandler } from './platform/outbox/dispatch'
import { outboxLagCron } from './platform/outbox/lag'
import { queuePublisher, startRelay } from './platform/outbox/relay'
import { printDispatchHandler } from './platform/print/handler'
import { rolesSyncCron, syncAllTenants } from './platform/auth/roles/sync'
// B-W2a-18: a new tenant's empty reason lists get the standard reasons.
import { standardReasonsCron, standardReasonsForNewTenants } from './platform/reasons/standard'
// B-W2a-32: the search index, one indexer per record type in platform/search/indexers/ (found by folder).
import { indexNewTenants, searchHandlers } from './platform/search/indexing'
import { loadIndexers } from './platform/search/registry'
// B-W2a-33: the exception rules (evaluated every 5 minutes, and again for one record after its events) and the date timers.
import { alertsEvaluateCron, alertsRecheckHandler } from './platform/alerts/engine'
import { timersFireCron } from './platform/timers/fire'
// B-W2a-38: the daily production report e-mailed to the people subscribed.
import { dailyReportCron } from './modules/production/reports/mail'
// B-W2a-42: uploads held for their virus scan are scanned again; this process's error reports say worker or scheduler.
import { processScanner } from './platform/files/scan/service'
import { scanSweepCron } from './platform/files/scan/sweep'
import { watchScanner } from './platform/files/scan/watch'
import { setReportSource } from './observability/tracker'
// B-W2a-52: the daily purchase order confirmation reminders (sends nothing while a company's switch is off: the default).
import { confirmationRemindersCron } from './modules/purchasing/reminders/daily'
// B-W2b-377: a receipt released by its last yes posted for its receiver; the daily chase reminders (behind the Owner's switch).
import { releasedReceiptHandler } from './modules/inventory/receiving/tolerance-hold'
// B-W2b-386: the system's shipment holds (the balance before shipping, the account on hold, over the credit limit).
import { systemHoldsCron, systemHoldsHandler } from './modules/shipping/holds/system'
// B-W2b-393: the suggested matches of the bank lines, looked at again when payments, invoices or deposit requests change.
import { suggestionHandlers } from './modules/payments/matching/suggest'
// B-W2b-F48: the TD02 of a deposit paid through an accepted bank line.
// B-W2b-F55: + the TD02 of a deposit request money was placed on by any other command (typed by hand, the office without it, an online late success).
import { allocatedDepositInvoiceHandler, bankDepositInvoiceHandler } from './modules/payments/deposit-invoice'
// B-W2b-407
import { ppvHandlers } from './modules/costing/ppv/handlers'
import { costOfSalesHandlers } from './modules/costing/cost-of-sales/handlers'
import { chaseRemindersCron } from './modules/purchasing/reminders/chase'
// B-W2a-55: the payment reminder ladder (prepares reminders on its timers; a person approves and sends each one).
import { ladderCron, ladderHandlers } from './modules/receivables/ladder'
// B-W2a-61: a customer return's decided credit drafts its credit notes (a person issues them).
import { creditNoteHandlers } from './modules/invoicing/credit-note/handlers'
import { payablesHandlers, sdiPickupCron } from './modules/payables/sdi'
// B-W2a-66: the certificate renewal stages.
import { renewalStagesCron } from './modules/compliance/renewals/stages'
// B-W2b-15
import { releaseOnWorkOrderDoneHandler, reservationCleanupCron } from './modules/inventory/reservations/system-release'
// B-W2b-26: the leaver steps the system settles on its own (badge off after the last day, the case closed when done).
import { leaverStepsCron } from './modules/people/leavers/automatic'
// B-W2b-33: the automatic clock-out at the shift end (MES-227).
import { autoClockOutCron } from './modules/people/clock/auto'
// B-W2b-37: attendance days (the handler computes a person's day after a clock event; the cron as time passes).
import { attendanceDaysCron, attendanceHandlers } from './modules/people/attendance/jobs'
// B-W2b-42: overtime computed from an attendance day (the handler after attendance.day_changed).
import { overtimeHandlers } from './modules/people/overtime/jobs'
// B-W2b-43: earnings (a scan pays or is held; a late clock event releases a held scan).
import { earningsHandlers } from './modules/people/earnings/jobs'
// B-W2b-24: the W2b data catch-ups (two-factor since, lifted blocks, first-load steps from their W2a audit rows).
import { fillTwoFactorSinceAll, twoFactorSinceCron } from './platform/auth/roles/two-factor-since'
import { liftCatchUpCron, moveLiftsAll } from './platform/email-out/delivery/lift-catch-up'
// The factory's own mailbox: what waits goes when the day has room, and a new company gets its sender.
import { mailboxQueueCron } from './platform/email-out/mailbox/queue'
import { returnedMailsCron } from './platform/email-out/mailbox/returned'
import { firstLoadCatchUpCron, writeStepsAll } from './platform/imports/guided/catch-up'
// B-W2b-22: the cost ledger's nightly catch-up (what waited for a value or a rate).
import { costCatchUpCron } from './modules/costing/actual/catch-up'
// B-W2b-408: the nightly integrity checks (FIN-157).
import { integrityNightlyCron } from './modules/accounting/integrity/jobs'
// B-W2b-11: the report pack, so the worker can export a report (platform/exports/sources/reports.ts).
import { loadReports } from './modules/insights/reports/registry'
// B-W2b-120: the safety calendar's sources, so the worker can export the calendar (platform/exports/sources/safety-calendar.ts).
import { loadSources as loadCalendarSources } from './modules/safety/calendar/registry'
// B-W2b-41: stuck bundles told once per wait; the scan-pattern checks (only at sites whose checks are ON).
import { scanFindingsCron, stuckBundlesCron } from './modules/production/bundles/jobs'
// B-W2b-40: a clock-out pauses the person's running work (MES-117).
import { pauseAtClockOutHandler } from './modules/production/terminal/clock-out'
// B-W2b-101: inspections opened by rule at goods receipt, a finished operation and a bundle scan (QHS-010, QHS-011).
import { inspectionTriggerHandlers } from './modules/quality/triggers/handler'
// B-W2b-225: a routing step's quality checkpoint opens its check at a bundle's first report (PRD-119).
import { routingCheckpointHandlers } from './modules/product/routing-depth/checkpoints'
// B-W2b-96: machine requests nobody acknowledged escalate by their routing rule.
import { escalationCron } from './modules/plant/requests/escalation'
import { callEscalationCron } from './modules/production/calls/escalation'
// A call for help on the phones that sleep: the first ring (worker), and again until somebody comes (scheduler).
import { callerRingHandler, callRingHandler } from './modules/production/calls/phone-ring/handler'
import { ringAgainClock } from './modules/production/calls/phone-ring/again'
import { forgetRingsCron } from './modules/production/calls/phone-ring/forget'
import { watchPushKeys } from './platform/notifications/push/key-print'
// B-W2b-108: CAPA actions reminded before their due day and escalated when overdue (tasks).
import { capaRemindersCron } from './modules/quality/capa/reminders'
// B-W2b-124: the reminders of statutory machine checks whose window opened.
import { checkRemindersCron } from './modules/plant/statutory/reminders'
// B-W2b-118: quality alert rules fire at once on a hold, a critical NCR, a safety complaint, and by the cron after a wait or before a date.
import { alertRulesCron, alertRulesHandler } from './modules/quality/rules/firing'
// B-W2b-125: a machine locked as unsafe opens a hazard report in Plant › Incidents when the site asks for one.
import { incidentHandlers } from './modules/safety/incidents/handlers'
import { healthDueListCron, healthHandlers } from './modules/safety/health/jobs'
// B-W2b-159: the dead portal sign-in codes are purged (a day after they expired).
import { portalCodePurgeCron } from './platform/auth/portal/purge'
// B-W2b-163: the drafts of link forms are purged 7 days after their link expired.
import { linkDraftPurgeCron } from './platform/links/drafts'
// B-W2b-160: a picture's stripped copy after its scan (file.available); uploads in parts given up after seven days.
import { stripPicturesHandler } from './platform/files/thumbs/handler'
import { largeUploadExpiryCron } from './platform/files/multipart/expiry'
import { sweepDeletedCron } from './platform/files/gone'
// B-W2b-162: partner people whose access ends within 7 days are told once (PLT-022).
import { accessEndingCron } from './platform/auth/partners/access-ending'
// B-W2b-167: partner notifications (fan-out + instant mails), the partner summaries, the partner task reminders.
import { paperMailNotGoneHandler, partnerInstantMailHandler, partnerNotificationsHandler } from './platform/portal/notifications/fan-out'
// B-W2b-185: paying online (the PAY_INVOICE requests; after a payment ended: TD02, receipt, cancel at the provider).
import { onlinePaymentHandlers } from './modules/payments/online/follow-up'
// B-W2b-170: the tracking page's link mailed when the goods leave.
import { trackingLinkHandler } from './modules/shipping/tracking-link/handler'
// B-W2b-171: the body photos sent with measurements by link (their deletion day once the garment ships; deleted when it passes).
import { measurementPhotosCron } from './modules/sales/measure-link/retention'
// B-W2b-200: "E-mail me" of a partner invited to a record (thread.message_posted → the invited people's mails).
import { sharesNotifyHandler } from './platform/shares/notify'
import { partnerDigestCron } from './platform/portal/notifications/digest'
import { partnerTaskRemindersCron } from './platform/portal/tasks/reminders'
// B-W2b-177: document expiry reminders (30 and 7 days before; the partner asked for a new version).
import { expiryRemindersCron } from './platform/files/expiry/remind'
// B-W2b-184: approval requests to partners expire past their due time (and an answer's settle is caught up); office approvals by e-mail.
import { approvalsSweepCron } from './platform/approvals-out/sweep'
import { quietAskMailHandler } from './platform/approvals-out/quiet-mail'
import { heldAnswerHandler } from './platform/approvals-out/hold-give'
import { tellReversalHandler } from './platform/approvals-out/tell-reversal'
import { discardHeldHandler } from './modules/sales/portal-ordering/discard-held'
import { heldYesHandler } from './modules/pricing/held-yes'
import { officeApprovalsMailCron } from './modules/insights/sources/approvals-mail'
// B-W2b-215: an approved SMV version takes effect on its day (hourly).
import { smvTakeEffectCron } from './modules/product/minutes/take-effect'
// B-W2b-251: technical_file.pack_requested → the evidence pack built (its PDF, ZIP and fingerprint) or failed in words.
import { buildPackHandlers } from './modules/compliance/techfiles/build'
// B-W2b-260: a distributor's reply on its notice's thread is the notice's answer; a bounced or failed mail fails the notice.
import { distributorHandlers } from './modules/compliance/recall/distributors'
// B-W2b-256: supplier declarations (a portal upload answers its request; overdue and reminders hourly) and material profiles evaluated again.
import { declarationHandlers, declarationsCron } from './modules/compliance/declarations-asked/jobs'
import { profilesNightlyCron, reevaluateHandlers } from './modules/compliance/material-profiles/reevaluate'
// B-W2b-263: pre-production gates passed by their events (a sample round approved, the order's leather released).
import { gateHandlers } from './modules/planning/milestones/follow'
// B-W2b-313: the lot lifecycle moved by its stock moves and quality decisions.
import { lotLifecycleHandler } from './modules/inventory/lots-depth/lifecycle'
// B-W2b-304: a payment checks the customer's orders held for credit again.
import { creditHandlers } from './modules/sales/credit/handlers'
// B-W2b-317 (PLN-200): a supplier's date that moves is checked against what it feeds at once (Supply too late).
import { supplyLateHandler } from './modules/planning/exceptions/supply-late'
import { afterConfirmHandler } from './modules/planning/after-confirm'
// B-W2b-264: the claims' evidence check (daily 00:25 Europe/Rome; claim.evidence_expired once per claim and cause).
import { claimEvidenceExpiryCron } from './modules/compliance/claims/expiry'
// B-W2b-292: the warehouse task sources (a receipt, a released lot or hold, a hold that asks quarantine, a pick list; due counts).
import { warehouseTaskCron, warehouseTaskHandlers } from './modules/inventory/tasks/handlers'
// B-W2b-294: a sent quote's validity (EXPIRED after its last day, the customer reminded before it); the schedule of an order
// confirmed by its yes.
import { quoteValidityCron } from './modules/sales/quote-terms/validity'
import { orderScheduleHandler } from './modules/sales/quote-terms/carry'
// B-W2b-360: the rider's reminder of a fitting, a showroom visit or a measuring session (hourly, the day before; FAKE mail locally).
import { fittingRemindersCron } from './modules/sales/fittings/reminders'
// B-W2b-340: an order that waited for a yes takes its quote lines' options once it is CONFIRMED.
import { orderOptionsHandler } from './modules/sales/configurator/copy'
// B-W2b-389: the daily ECB reference rates (16:30 and 18:30 Europe/Rome, Monday to Friday; only where switched on; FAKE locally).
import { ecbDailyCron } from './platform/currency/feed'
// B-W2b-394: mail in depth (the capture address's match and the team inboxes' routing, inquiries from an inquiry address, a
// bounce's task; the team inboxes' follow-ups that came).
import { mailRouteHandler } from './platform/email-in/team-inbox/route'
import { followUpsCron } from './platform/email-in/team-inbox/follow-ups'
import { inquiryFromAddressHandler } from './modules/sales/inquiries/from-mail'
import { requestReceiptHandler } from './modules/sales/inquiries/receipt' // th-backend-g step 2: the receipt of a request made from a customer's mail
// B-TH-013: the customer's answer takes a request waiting for it up again.
import { resumeOnReplyHandler } from './modules/sales/inquiries/resume-on-reply'
import { remittanceAgainHandler } from './modules/payables/proposal/remittance'
import { bounceTaskHandler, notSentTaskHandler } from './platform/email-out/delivery-status/tasks'
import { confirmationMailHandler } from './modules/sales/orders-depth/confirmation-mail'
// B-W2b-398: delivery and return labels (the customer notice, tracking problems, the carrier's proof, used return labels).
import { customerNoticeHandler } from './modules/shipping/notices/handler'
import { takenBackNoticeHandler } from './modules/shipping/notices/taken-back'
import { paperCameHandler } from './modules/shipping/papers-needed/came'
import { fullBoxHandler } from './modules/shipping/papers-needed/full-box'
import { deliveryCheckCron, trackingProblemsHandler } from './modules/shipping/exceptions/check'
import { packageHandlers, packageRemindersCron } from './modules/shipping/packages/handlers'
import { carrierPodHandler } from './modules/shipping/pod/handler'
import { returnLabelsUsedHandler } from './modules/shipping/return-labels/used'
// B-W2b-428: the metric layer's facts (rebuilt after the events that change them, by the hour and by night).
import { factsHandler, factsHourlyCron, factsNightlyCron } from './modules/insights/facts/jobs'
// B-W2b-401: e-invoicing in depth (a simulated send's answer in test mode; our own copy of every send and its notifications).
import { sdiTestAnswerHandler } from './modules/invoicing/test-mode/answer'
import { sdiArchiveCopyHandler } from './modules/invoicing/archive-copy/copy'
// B-W2b-402: collections (a trusted reminder approved and sent by its level; the payment received notice to the customer).
import { trustedRemindersHandler } from './modules/receivables/reminders/approval'
import { paymentNoticeHandler } from './modules/receivables/notices/customer'
// B-W2b-405: a person's data package collected (privacy.request_collect_asked); the nightly retention sweep (reports until switched on).
import { collectPackageHandlers } from './platform/privacy/requests/package'
import { retentionSweepCron } from './platform/privacy/retention/sweep'
// B-W2b-GF1 (G274): a person's data package deleted on its date (hourly).
import { purgePackagesCron } from './platform/privacy/requests/purge'
import { purgeBoxPhotosCron } from './modules/shipping/packing-phone/photo-term'
// B-W2b-395: pickups and the day's close (the customer's collection delivered when it leaves; the day closed by the system).
import { collectionDeliveredHandler } from './modules/shipping/collection/delivered'
// B-W2b-GB02 (G148): an order's settlement announced after a shipment moved or the order was amended, split or closed short.
import { settleAfterChangesHandler } from './modules/invoicing/from-shipment/settle-handler'
// B-W2b-GB02 (G088): a NONE deposit carried onto its order's invoice when it is issued (the company's switch on).
import { autoCarryHandler } from './modules/payments/auto-carry'
import { closeDaysCron } from './modules/shipping/manifest/close-days'
// B-W2b-435: the owner digest (the morning e-mail) and "E-mail me this" for any report.
import { ownerDigestCron } from './modules/insights/digest/mail'
import { reportMailCron } from './modules/insights/reports/subscriptions'
// B-W2b-415: every cron writes its run (and Run now, once in the cluster, for one tenant); the error queue's collector.
import { heard, recordedCrons } from './core/cron-runs'
import { jobsWatchClock } from './platform/admin/jobs/watch'
import { errorCollectorCron } from './platform/admin/errors/collect'
// B-PR-17: the customer's stage, health and waiting-on of each order kept (its events; nightly for lateness by date).
import { brandKeeperCron, brandKeeperHandler } from './modules/production/brand/keeper'
// B-PR-42b: the production supervisor follows the open orders' threads and their work orders' (a change, a new order, a new work order).
import { supervisorFollowsHandler } from './modules/production/supervisor/follows'
// B-PR-43b: an issue answered (an office issue by its task done, a customer's by our first shared reply in its order's thread).
import { issueAnsweredHandler } from './modules/production/issues/answered'
// B-SA-052: the ONE writer of an order change's system line, floor notes and workshop notices.
import { orderChangeNotesHandler } from './modules/sales/orders/change-notes'
// B-OP-030 (order page plan N5): a typed tracking number's office line on the order's thread.
import { trackingNotesHandler } from './modules/shipping/own-transport/tracking-notes'
import { shipmentOrderNotesHandler } from './modules/shipping/shipments/order-notes' // B-CW-040
// B-PR-45: an issue nobody answered goes up (1 working day → the backup or the production managers; 2 → the Owner and Admin).
import { issueEscalationCron } from './modules/production/issues/escalate'

/**
 * The factory's background processes (plan A1 §3.1), one codebase with the API, two Railway services:
 *
 *   node dist/background.js worker      the outbox relay (relay.ts), the events dispatcher and the handler runner
 *                                       (dispatch.ts), after syncing every active tenant's system roles with their
 *                                       templates (platform/auth/roles/sync.ts); npm run dev:worker -w @nexus/factory-api
 *   node dist/background.js scheduler   the clustered crons (core/cron.ts): each tick runs on one replica only;
 *                                       npm run dev:scheduler -w @nexus/factory-api
 *
 * Commerce hard rule 2, for the factory: a local worker or scheduler starts every consumer and every cron, so before
 * anything connects it refuses
 *   - a wrong environment (env.ts: local and test only on loopback, staging and production only on Railway);
 *   - with FACTORY_ENV local or test, a database that is not this worktree's own (factory_<branch>, factory_<step>) or a
 *     throwaway factory_test…: never a shared one;
 *   - with FACTORY_ENV local or test, a missing FACTORY_QUEUE_PREFIX (env.ts): the local Redis is shared by every
 *     worktree.
 * Then the database login is audited (openFactoryDatabase) and, with FACTORY_ENV=production, no integration account may be
 * in FAKE mode, as at the API's boot.
 */

const MODES = ['worker', 'scheduler'] as const
type Mode = (typeof MODES)[number]

/** The handlers of published events, one list for the worker. Modules add theirs here (dispatch.ts defineHandler). */
const HANDLERS: readonly EventHandler[] = [inboundHandler(), ...importHandlers(), printDispatchHandler(), emailSendHandler(), ...emailInHandlers(), floorMoveValuationHandler(), startOnIssueHandler(), chatWaitHandler(), invoiceFilesHandler(), sdiPollHandler(), sdiArchiveHandler(), sdiCourtesyCopyHandler(), trackingPollHandler(), afterAcceptanceHandler(), shipDocumentsHandler(), ...orderHandlers(), repairFollowsHandler(), ...structureHandlers(), tellBuyerHandler(), ...costingHandlers(), ...exportHandlers()]
// B-W2a-20: the notification centre's fan-out (mentions, followed records, assignments, approvals).
const W2A_20_HANDLERS: readonly EventHandler[] = [notificationsHandler()]
// B-W2a-32: the search index follows the record events its indexers name (platform/search/indexing.ts).
const SEARCH_INDEXERS = await loadIndexers(fileURLToPath(new URL('.', import.meta.url)))
const W2A_32_HANDLERS: readonly EventHandler[] = searchHandlers(SEARCH_INDEXERS)
// B-W2a-33: one record's exception rules again right after an event that changes it.
const W2A_33_HANDLERS: readonly EventHandler[] = [alertsRecheckHandler()]
// B-W2a-55: a ladder timer fired (prepare the customer's due reminders); a customer's money changed (re-plan its timers).
/** Money acts whose seconds on the server are over ("Invoice and send", "Send the reminder"). */
const MONEY_PRESS_HANDLERS: readonly EventHandler[] = pressHandlers()
const W2A_55_HANDLERS: readonly EventHandler[] = ladderHandlers()
// B-W2a-61: return.credit_due → the return's credit note drafts.
const W2A_61_HANDLERS: readonly EventHandler[] = creditNoteHandlers()
// B-W2a-62: a company's SDI pickup came due (the supplier invoices SDI delivered); goods arrived for an invoice (match again).
const W2A_62_HANDLERS: readonly EventHandler[] = payablesHandlers()
// B-W2b-15: a work order completed, closed or cancelled → the rest of its reservations released by the system.
const W2B_15_HANDLERS: readonly EventHandler[] = [releaseOnWorkOrderDoneHandler()]
// B-W2b-40: clock.out → the person's running operations paused (MES-117).
const W2B_40_HANDLERS: readonly EventHandler[] = [pauseAtClockOutHandler()]
// B-W2b-37: attendance.clock_event → that person's attendance day computed again.
const W2B_37_HANDLERS: readonly EventHandler[] = attendanceHandlers()
// B-W2b-42: attendance.day_changed → that day's overtime entries in step.
const W2B_42_HANDLERS: readonly EventHandler[] = overtimeHandlers()
// B-W2b-43: production.scan_recorded → the earnings ledger; attendance.day_changed → held scans looked at again.
const W2B_43_HANDLERS: readonly EventHandler[] = earningsHandlers()
// B-W2b-101: a receipt posted, a workshop's goods back, a scan → the company's inspection rules open what they pick.
const W2B_101_HANDLERS: readonly EventHandler[] = inspectionTriggerHandlers()
// B-W2b-118: a hold placed, a critical NCR raised, a safety complaint → the quality alert rules with no wait fire.
const W2B_118_HANDLERS: readonly EventHandler[] = [alertRulesHandler()]
// B-W2b-125: maintenance_request.locked (hazardReport) → a hazard report in Plant › Incidents.
const W2B_125_HANDLERS: readonly EventHandler[] = incidentHandlers()
// B-W2b-135: employee.role_changed → a change-of-task (or before-task) visit; leaver.started/ended → the end-of-employment visit.
const W2B_135_HANDLERS: readonly EventHandler[] = healthHandlers()
const W2B_160_HANDLERS: readonly EventHandler[] = [stripPicturesHandler()]
// B-W2b-167: an event that concerns a partner → its people's notifications (and the mails they get as it happens).
const W2B_167_HANDLERS: readonly EventHandler[] = [partnerNotificationsHandler({ cookieSecret: () => env.FACTORY_COOKIE_SECRET }), /* its mails, in their own queue */ partnerInstantMailHandler({ cookieSecret: () => env.FACTORY_COOKIE_SECRET }), /* an invoice's own mail that did not go: its news by mail after all */ paperMailNotGoneHandler({ cookieSecret: () => env.FACTORY_COOKIE_SECRET })]
// B-W2b-185: paying online.
const W2B_185_HANDLERS: readonly EventHandler[] = onlinePaymentHandlers()
// B-W2b-170: shipment.status_changed → SHIPPED mails the customer's orders contacts the branded tracking page.
const W2B_170_HANDLERS: readonly EventHandler[] = [trackingLinkHandler()]
// B-W2b-200: a shared message on a record a partner is invited to → that person's mail when they asked for it.
const W2B_200_HANDLERS: readonly EventHandler[] = [sharesNotifyHandler()]
// s2 (customer's yes after a price): approval_request.asked, quiet → its link's mail ten minutes later, while it still waits.
// + approval_request.answer_held → the answer a customer could take back for some seconds becomes the answer.
// + portal_order_request.discard_held → a draft its customer deleted, and did not bring back, is deleted.
const W2B_184_HANDLERS: readonly EventHandler[] = [quietAskMailHandler(), heldAnswerHandler(), discardHeldHandler(), heldYesHandler(), tellReversalHandler()]
// B-W2b-225: production.scan_recorded REPORT → the step's checkpoint opens its in-process check.
const W2B_225_HANDLERS: readonly EventHandler[] = routingCheckpointHandlers()
// B-W2b-251: an evidence pack asked for → its build job.
const W2B_251_HANDLERS: readonly EventHandler[] = buildPackHandlers()
// B-W2b-260: distributor notices: replies recorded as answers, bounces as failures.
const W2B_260_HANDLERS: readonly EventHandler[] = distributorHandlers()
// B-W2b-256: a supplier's portal upload answers its declaration request; profiles evaluated again on a rule, a substance, a list version, a lab result, a file.
const W2B_256_HANDLERS: readonly EventHandler[] = [...declarationHandlers(), ...reevaluateHandlers()]
// B-W2b-263: sample_round.decided (approved) → the sample gates naming the round pass; lot.released (leather) → the order's leather gate when all its leather is released.
const W2B_263_HANDLERS: readonly EventHandler[] = gateHandlers()
// B-W2b-313: a lot's lifecycle follows its ledger (IN_USE at the first issue, DEPLETED when the last unit leaves, RETURNED).
const W2B_313_HANDLERS: readonly EventHandler[] = [lotLifecycleHandler()]
// B-W2b-292: a receipt posted or reversed, a lot or hold released, a hold asking quarantine, a pick list made or picked → the warehouse tasks they ask.
const W2B_292_HANDLERS: readonly EventHandler[] = warehouseTaskHandlers()
// B-W2b-305: purchase_order.approved → the purchase order sent with its yes (held in words when it cannot go).
const W2B_305_HANDLERS: readonly EventHandler[] = [approvedSendHandler(), /* an order pressed with "Send the order" goes when its Undo is over */ orderGoesHandler(), /* what was wrong with a delivery is told when its Undo is over */ deliveryTellsHandler(), /* a price that comes after the goods: written when its Undo is over, then what waited is valued */ pricesGoHandler(), goodsValueHandler()]
// B-W2b-304
const W2B_304_HANDLERS: readonly EventHandler[] = creditHandlers()
// B-W2b-317
const W2B_317_HANDLERS: readonly EventHandler[] = [supplyLateHandler(), /* an order confirmed: what to buy is counted again */ afterConfirmHandler()]
// B-W2b-294: an order that waited for a yes takes its quote's delivery schedule once it is CONFIRMED.
const W2B_294_HANDLERS: readonly EventHandler[] = [orderScheduleHandler()]
// B-W2b-340
const W2B_340_HANDLERS: readonly EventHandler[] = [orderOptionsHandler()]
// B-W2b-377: a receipt whose lines beyond their tolerance all got their yes, posted for the person who recorded it.
const W2B_377_HANDLERS: readonly EventHandler[] = [releasedReceiptHandler()]
// B-W2b-386: a shipment made, an order's payment schedule changed, an account hold placed or released, a credit check or limit → the system's shipment holds placed or lifted.
const W2B_386_HANDLERS: readonly EventHandler[] = [systemHoldsHandler()]
// B-W2b-393: a payment recorded, placed, taken back or voided, an invoice issued, a deposit request made or waived → the company's bank line suggestions.
// B-W2b-F48: + a bank line's acceptance that recorded its payment → the deposit invoice (TD02) of each deposit request it paid before the goods left.
// B-W2b-F55: + money placed on a deposit request by any other command (payments.record, payments.allocate, deposit received without it, an online late success) → its deposit invoice (TD02), the same rule.
const W2B_393_HANDLERS: readonly EventHandler[] = [...suggestionHandlers(), bankDepositInvoiceHandler(), allocatedDepositInvoiceHandler()]
// B-W2b-394: a sorted mail → the capture address's match and its team inbox; a mail to an inquiry address → its inquiry; a bounce → the sender's task.
const W2B_394_HANDLERS: readonly EventHandler[] = [mailRouteHandler(), inquiryFromAddressHandler(), bounceTaskHandler(), notSentTaskHandler(), /* a mail about a payment to a supplier that found nobody goes once they have a contact */ remittanceAgainHandler(), /* a confirmation whose mail did not go is not "sent" */ confirmationMailHandler(), instantMailHandler(), /* B-TH-013 */ resumeOnReplyHandler(), /* th-backend-g step 2 */ requestReceiptHandler()]
// B-W2b-398
const W2B_398_HANDLERS: readonly EventHandler[] = [customerNoticeHandler(), takenBackNoticeHandler(), trackingProblemsHandler(), carrierPodHandler(), returnLabelsUsedHandler(), paperCameHandler(), fullBoxHandler()]
/** A customer's packages: a piece that quality released joins, a shipment that left or was cancelled is followed. */
const PACKAGE_HANDLERS: readonly EventHandler[] = packageHandlers()
const CALL_RING_HANDLERS: readonly EventHandler[] = [callRingHandler(), callerRingHandler()]
// B-W2b-407: a receipt posted or reversed, a supplier invoice approved or voided → its purchase price variances; a shipment left or came back from the carrier → its cost of goods sold (GATE-ACCOUNTANT: only while the company's switch is on).
const W2B_407_HANDLERS: readonly EventHandler[] = [...ppvHandlers(), ...costOfSalesHandlers()]
// B-W2b-428: an order, a shipment, a scan, a cost entry or a receipt → that company's facts of the day rebuilt (quiet 5 minutes).
const W2B_428_HANDLERS: readonly EventHandler[] = [factsHandler()]
// B-W2b-401: a send simulated in test mode → its simulated answer; a send past SENDING or a notification → our own copy.
const W2B_401_HANDLERS: readonly EventHandler[] = [sdiTestAnswerHandler(), sdiArchiveCopyHandler()]
// B-W2b-402: a ladder reminder prepared, a stop lifted, a trusted level changed → the customer's trusted reminders that nothing holds approved by their level and sent (the company's reminders on); a bank transfer recorded → its notice to the customer (the company's switch on).
const W2B_402_HANDLERS: readonly EventHandler[] = [trustedRemindersHandler(), paymentNoticeHandler()]
// B-W2b-405: privacy.request_collect_asked → the person's records and files collected into their package.
const W2B_405_HANDLERS: readonly EventHandler[] = collectPackageHandlers()
// B-W2b-395: a shipment the customer's own carrier collects left → DELIVERED at that time (the collection is the delivery, EXW / FCA).
const W2B_395_HANDLERS: readonly EventHandler[] = [collectionDeliveredHandler()]
// B-W2b-GB02 (G148): a shipment shipped, delivered, returned or cancelled, an order amended, split or with lines closed → its settlement announced (order.fully_settled / order.unsettled) when it changed.
// B-W2b-GB02 (G088): an invoice issued → its orders' PAID deposits that issue no deposit invoice carried onto it (the company's switch on).
const W2B_GB02_HANDLERS: readonly EventHandler[] = [settleAfterChangesHandler(), autoCarryHandler()]
// B-PR-17 (production plan; the W2B_ name keeps golden-flow/daily/testing/day.ts's list check): work order, cut, bundle, first
// sewing scan, quality release, hold, shipment, promise, gate, request and approval events → each named order's customer stage,
// health and waiting-on (production/brand/keeper.ts; never on brand_production.urgency_changed, R-69).
const W2B_PR17_HANDLERS: readonly EventHandler[] = [brandKeeperHandler()]
// B-PR-42b (production plan R-58, R-60; the W2B_ name keeps golden-flow/daily/testing/day.ts's list check): supervisor_changed, a new
// open order, a new work order → the supervisor follows each record's thread, the one replaced stops (production/supervisor/follows.ts).
const W2B_PR42B_HANDLERS: readonly EventHandler[] = [supervisorFollowsHandler()]
// B-PR-43b (production plan R-42, R-43): task.completed / task.changed / thread.message_posted / email.status_changed → the issues answered, reopened or
// cancelled, and every task of an answered issue closed (production/issues/answered.ts).
const W2B_PR43B_HANDLERS: readonly EventHandler[] = [issueAnsweredHandler()]
// B-SA-052 / B-SA-053 / B-SA-054 (sales page plan R9; the W2B_ name keeps golden-flow/daily/testing/day.ts's list check, review F-3):
// an accepted, refused or withdrawn request, an amendment, lines closed or reopened, a cancel, a new promise, a work-order change
// applied or left as is, a pause placed or lifted, an ECO released → ONE system line per change and order, the floor notes of its
// open work orders and the workshops told (modules/sales/orders/change-notes.ts).
const W2B_SA52_HANDLERS: readonly EventHandler[] = [orderChangeNotesHandler()]
// B-OP-030 (order page plan N5; review R-15: no customer e-mail): shipment.tracking_changed → ONE office-only line on the thread of each
// order the shipment carries (modules/shipping/own-transport/tracking-notes.ts).
// B-CW-040 (customer Work tab plan §4): shipment.created, shipment.orders_changed, shipment.status_changed → ONE office-only line on the
// thread of each order that went on a shipment, came off it or whose shipment was cancelled (modules/shipping/shipments/order-notes.ts).
const W2B_OP30_HANDLERS: readonly EventHandler[] = [trackingNotesHandler(), shipmentOrderNotesHandler()]
// B-W2b-11: the reports (one file each in modules/insights/reports/defs/), read by an export of a report.
await loadReports(fileURLToPath(new URL('.', import.meta.url)))
// B-W2b-120: the safety calendar's sources (one file each in modules/safety/calendar/sources/), read by an export of the calendar.
await loadCalendarSources(fileURLToPath(new URL('.', import.meta.url)))

const mode = process.argv[2] as Mode
if (!MODES.includes(mode)) {
  console.error(`usage: background.js <${MODES.join('|')}> (got ${JSON.stringify(process.argv[2] ?? '')})`)
  process.exit(2)
}
setReportSource(mode)

/** JSON lines on standard output, every field redacted like the API's log (core/logger.ts). */
function lineLog(name: Mode): Log {
  const write =
    (level: 'info' | 'warn' | 'error') =>
    (fields: Record<string, unknown>, message: string): void => {
      const line = { level, time: new Date().toISOString(), process: name, msg: message, ...(redact(fields) as Record<string, unknown>) }
      process.stdout.write(`${JSON.stringify(line)}\n`)
    }
  return { info: write('info'), warn: write('warn'), error: write('error') }
}
/** What a job says it could not do is also kept for its run (core/cron-runs.ts). */
const log = heard(lineLog(mode))

function refuse(reason: string): never {
  console.error(`factory-${mode}: refused to start: ${reason}`)
  process.exit(1)
}

let env: ReturnType<typeof loadFactoryEnv>
try {
  env = loadFactoryEnv()
} catch (error) {
  refuse((error as Error).message)
}
// The links the worker and the scheduler mail carry the server's proof, as the API's do (platform/auth/token-gate.ts).
setTokenProofKey(env.FACTORY_COOKIE_SECRET)
const prefix = env.FACTORY_QUEUE_PREFIX
if (env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test') {
  const own = checkTestDatabaseUrl(env.FACTORY_DATABASE_URL, worktreeDatabaseNames(readWorktree(fileURLToPath(new URL('.', import.meta.url)))))
  if (!own.ok) refuse(`${own.reason}; a local ${mode} runs only against this worktree's own database`)
}

let database: FactoryDatabase
try {
  database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: DATABASE_POOL.background }, clientCapacity: env.FACTORY_DATABASE_CLIENTS, insideTransaction: insideTransactionOn(env.FACTORY_ENV), report: ({ kind, message, stack }) => log.error({ kind, stack }, message) })
} catch (error) {
  refuse(`the database refused the boot: ${(error as Error).message}`)
}
// Plan A1 §4: production never starts while an integration account is FAKE (platform/gateway/boot.ts).
try {
  await assertNoFakeAccountsInProduction(database, env.FACTORY_ENV)
} catch (error) {
  refuse((error as Error).message)
}
const redis = queueConnection(env.FACTORY_REDIS_URL)
redis.on('error', (error) => log.warn({ err: error }, 'redis is unreachable'))
const kit = openQueues({ connection: redis, prefix })
// A phone turns its alarm on at the API; the worker and the scheduler ring it: all three need the same push keys.
watchPushKeys({ redis, prefix, role: mode, log })
// Whether the virus scanner works, as the API knows it (platform/files/scan/watch.ts).
const scanner = processScanner()
if (scanner?.kind === 'clamav') void watchScanner({ scanner, log }).look()

const stops: Array<() => Promise<void>> = []
if (mode === 'worker') {
  // A deploy that changed a role template starts a new worker: the system roles follow it (audited per tenant).
  await syncAllTenants({ database, log }).catch((error) => log.error({ err: error }, 'the system roles could not be synced at start'))
  await standardReasonsForNewTenants({ database, log }).catch((error) => log.error({ err: error }, 'the standard reasons could not be given at start'))
  await indexNewTenants({ database, indexers: SEARCH_INDEXERS, log }).catch((error) => log.error({ err: error }, 'the search index could not be built at start'))
  // B-W2b-24: rows W2a kept in the audit log move to their W2b columns and table at the first start after the deploy.
  await fillTwoFactorSinceAll({ database, log }).catch((error) => log.error({ err: error }, 'the two-factor times could not be filled at start'))
  await moveLiftsAll({ database, log }).catch((error) => log.error({ err: error }, 'the unblocked addresses could not be moved at start'))
  await writeStepsAll({ database, log }).catch((error) => log.error({ err: error }, 'the first-load steps could not be written at start'))
  const relay = startRelay({ database, publish: queuePublisher(kit), log })
  const workers = startEventWorkers({ kit, handlers: [...HANDLERS, ...W2A_20_HANDLERS, ...W2A_32_HANDLERS, ...W2A_33_HANDLERS, ...W2A_55_HANDLERS, ...MONEY_PRESS_HANDLERS, ...W2A_61_HANDLERS, ...W2A_62_HANDLERS, ...W2B_15_HANDLERS, ...W2B_40_HANDLERS, ...W2B_37_HANDLERS, ...W2B_42_HANDLERS, ...W2B_43_HANDLERS, ...W2B_101_HANDLERS, ...W2B_118_HANDLERS, ...W2B_125_HANDLERS, ...W2B_135_HANDLERS, ...W2B_160_HANDLERS, ...W2B_167_HANDLERS, ...W2B_185_HANDLERS, ...W2B_170_HANDLERS, ...W2B_200_HANDLERS, ...W2B_184_HANDLERS, ...W2B_225_HANDLERS, ...W2B_251_HANDLERS, ...W2B_260_HANDLERS, ...W2B_256_HANDLERS, ...W2B_263_HANDLERS, ...W2B_313_HANDLERS, ...W2B_292_HANDLERS, ...W2B_305_HANDLERS, ...W2B_304_HANDLERS, ...W2B_317_HANDLERS, ...W2B_294_HANDLERS, ...W2B_340_HANDLERS, ...W2B_377_HANDLERS, ...W2B_386_HANDLERS, ...W2B_393_HANDLERS, ...W2B_394_HANDLERS, ...W2B_398_HANDLERS, ...W2B_407_HANDLERS, ...W2B_428_HANDLERS, ...W2B_401_HANDLERS, ...W2B_402_HANDLERS, ...W2B_405_HANDLERS, ...W2B_395_HANDLERS, ...W2B_GB02_HANDLERS, ...W2B_PR17_HANDLERS, ...W2B_PR42B_HANDLERS, ...W2B_PR43B_HANDLERS, ...W2B_SA52_HANDLERS, ...W2B_OP30_HANDLERS, ...PACKAGE_HANDLERS, ...CALL_RING_HANDLERS], database, live: redis, log })
  // The jobs are watched from here too: a scheduler that stands still cannot say so itself.
  const watch = startCrons([jobsWatchClock({ database, log })], { redis, prefix, log })
  stops.push(() => watch.stop(), () => relay.stop(), () => workers.close())
} else {
  const crons: CronJob[] = [outboxLagCron({ database, kit, log }), rolesSyncCron({ database, log }), certificateExpiryCron({ database, log }), sdiPollCron({ database, log }), trackingPollCron({ database, log }), nightlyPlanCron({ database, log }), exportExpiryCron({ database, log })]
  crons.push(standardReasonsCron({ database, log }))
  // The holidays of the year, before the year begins.
  crons.push(keepHolidaysCron({ database, log }))
  // What commands answered goes after its thirty days.
  crons.push(keptAnswersCron({ database, log }))
  // B-W2a-20: the daily digests people turned on.
  crons.push(digestCron({ database, log }), /* the bank account's news, until its mail went */ alarmsAgainCron({ database, log }))
  // B-W2a-33: the exception rules' evaluation and the date timers' firing.
  crons.push(alertsEvaluateCron({ database, log }), timersFireCron({ database, log }))
  // B-W2a-38: the daily production report, to the people subscribed (quiet default: none).
  crons.push(dailyReportCron({ database, log }))
  // B-W2a-42: uploads still held for their virus scan (the scanner did not answer at confirm); nothing while scanning is off.
  crons.push(scanSweepCron({ database, log }))
  // B-W2a-52: confirmation reminders to suppliers, only for a company that switched them on (none until a setting exists).
  crons.push(confirmationRemindersCron({ database, log }))
  // B-W2b-377: chase reminders for late lines (mail only for a company whose automatic reminders are on: OFF by default).
  crons.push(chaseRemindersCron({ database, log }))
  // B-W2a-55: the reminder ladder's daily pass (06:00): stale reminders cancelled, the invoices' ladder timers kept in step.
  crons.push(ladderCron({ database, log }))
  // B-W2a-62: every 15 minutes, the supplier invoices SDI delivered (per company whose SDI intermediary is chosen: the FAKE locally).
  crons.push(sdiPickupCron({ database, log }))
  // Every minute: a money press or a deposit's invoice whose job was lost is done all the same.
  crons.push(moneySweepCron({ database, log }))
  // Every five minutes: a goods receipt that has its yes and could not be posted is asked again.
  crons.push(releasedReceiptsCron({ database, log }))
  // Every quarter of an hour: an order that is complete by now (a tolerance changed after its goods came) is received.
  crons.push(completeOrdersCron({ database, log }))
  // B-W2a-66: the certificate renewal stages (the 180- and 90-day CERTIFICATE_EXPIRING rules, made once per tenant).
  crons.push(renewalStagesCron({ database, log }))
  // B-W2b-15: the nightly reservation clean-up (SCM-211): reservations whose demand is done, released by the system.
  crons.push(reservationCleanupCron({ database, log }))
  // B-W2b-26: the open leaver cases, hourly: after the last working day the floor sign-in is switched off, due automatic
  // steps tick, a case with nothing open closes (the person LEFT).
  crons.push(leaverStepsCron({ database, log }))
  // B-W2b-33: every five minutes, an open clock-in past its shift end + the company's tolerance is closed (AUTO).
  crons.push(autoClockOutCron({ database, log }))
  // B-W2b-37: attendance days as time passes (missing clock-outs, planned days nobody clocked in).
  crons.push(attendanceDaysCron({ database, log }))
  // B-W2b-24: the W2b data catch-ups again each night (idle passes write nothing).
  crons.push(twoFactorSinceCron({ database, log }), liftCatchUpCron({ database, log }), mailboxQueueCron({ database, log }), returnedMailsCron({ database, log }), firstLoadCatchUpCron({ database, log }))
  crons.push(costCatchUpCron({ database, log }))
  // B-W2b-408: daily at 04:10, every active company's named integrity checks run and are kept; changed exported documents flagged.
  crons.push(integrityNightlyCron({ database, log }))
  // B-W2b-41: every 15 minutes the stuck bundles (MES-168); hourly the scan-pattern checks about bundles (MES-075).
  crons.push(stuckBundlesCron({ database, log }), scanFindingsCron({ database, log }))
  // B-W2b-96: every minute, the routed machine requests nobody acknowledged in time escalate (QHS-179).
  crons.push(escalationCron({ database, log }))
  // owb-fl3 (S5 floor, R53): a help call nobody came to escalates after its type's minutes (lead 88, shared-asks 09:15)
  crons.push(callEscalationCron({ database, log }))
  // B-W2b-108: every 15 minutes, open CAPA actions are reminded (3 days before and on their day) and overdue ones escalate (QHS-096).
  crons.push(capaRemindersCron({ database, log }))
  // B-W2b-124: hourly, the statutory checks whose reminder window opened, once per due date (QHS-205).
  crons.push(checkRemindersCron({ database, log }))
  // B-W2b-118: every 5 minutes, the quality alert rules whose wait was crossed or whose date step was reached fire (QHS-154).
  crons.push(alertRulesCron({ database, log }))
  // B-W2b-135: daily, the periodic health visits from the plans the doctor set and the return visits after > 60 days' absence.
  crons.push(healthDueListCron({ database, log }))
  // B-W2b-159: hourly, the portal sign-in and step-up codes that expired more than a day ago are deleted (PLT-050).
  crons.push(portalCodePurgeCron({ database, log }))
  // B-W2b-163: hourly, the drafts of link forms (measurements, claims, questionnaires) 7 days after their link expired.
  crons.push(linkDraftPurgeCron({ database, log }))
  // Every night at 03:35: what deleted files left in the store (the file, its stripped copy, its small preview).
  crons.push(largeUploadExpiryCron({ database, log }), sweepDeletedCron({ database, log }))
  // B-W2b-162: daily, the partner people whose end of access is within 7 days are told once per end (PLT-022).
  crons.push(accessEndingCron({ database, log }))
  // B-W2b-167: the partner summaries (every 15 minutes, from 08:00 on working days) and the reminders of partner requests (hourly).
  crons.push(partnerDigestCron({ database, log, cookieSecret: env.FACTORY_COOKIE_SECRET }), partnerTaskRemindersCron({ database, log }))
  // B-W2b-177: document expiry reminders (daily 06:40 Europe/Rome).
  crons.push(expiryRemindersCron({ database, log }))
  // B-W2b-184: approval requests (expiry and settle catch-up, every 10 minutes); Home › Approvals by e-mail (every 5 minutes).
  // Every minute: a chat message whose time is over and that no job is left for goes now.
  crons.push(chatWaitSweepCron({ database, log }))
  crons.push(approvalsSweepCron({ database, log }), officeApprovalsMailCron({ database, log, cookieSecret: env.FACTORY_COOKIE_SECRET }))
  // B-W2b-171: hourly, the body photos' deletion day (90 days after the garment ships) and their deletion when it passes.
  crons.push(measurementPhotosCron({ database, log }))
  // B-W2b-215: hourly at minute 7, approved SMV versions whose day came take effect.
  crons.push(smvTakeEffectCron({ database, log }))
  // B-W2b-386: every 30 minutes, the system's shipment holds kept with their causes (credit moves without an event of its own).
  crons.push(systemHoldsCron({ database, log }))
  // B-W2b-256: hourly at minute 35, declaration requests past their due day move overdue and portal requests are reminded by
  // their own cadence; every night at 03:50, every material profile is evaluated again.
  crons.push(declarationsCron({ database, log }), profilesNightlyCron({ database, log }))
  // B-W2b-264: daily at 00:25, every approved claim whose evidence stopped holding is flagged once (claim.evidence_expired).
  crons.push(claimEvidenceExpiryCron({ database, log }))
  // B-W2b-292: hourly at minute 17, the count schedules that fell due get their COUNT task (and stale ones are cancelled).
  crons.push(warehouseTaskCron({ database, log }))
  // B-W2b-294: daily at 06:15, sent quotes past their last day become EXPIRED and those ending soon remind their customer once.
  crons.push(quoteValidityCron({ database, log }))
  // B-W2b-360: hourly at minute 23, a booked appointment starting within a day reminds its rider once (made-to-measure on only).
  crons.push(fittingRemindersCron({ database, log }))
  // B-W2b-385: every 15 minutes, the followed saved views counted as their people; a change tells them (notification.view_changed).
  crons.push(viewFollowCron({ database, log, memory: redisIdMemory(redis, prefix) }))
  // B-W2b-388: every minute, reminders whose moment came or whose record someone else changed come back to their person's Today.
  crons.push(remindersCron({ database, log }))
  // B-W2b-389
  crons.push(ecbDailyCron({ database, log }))
  // B-W2b-394: every 15 minutes, a team-inbox mail whose follow-up came with no answer is open again (email.inbound_worked FOLLOW_UP_DUE).
  crons.push(followUpsCron({ database, log }))
  // B-W2b-398: daily at 07:10, the travelling shipments checked: no carrier news for 3 days, the expected day passed (a task each).
  crons.push(deliveryCheckCron({ database, log }))
  // Hourly at minute 27: a changed package the customer has not answered for 2 days, reminded once.
  crons.push(packageRemindersCron({ database, log }))
  // B-W2b-428: the facts by the hour (minute 5: today and yesterday) and by night (02:40: the 35 days before).
  crons.push(factsHourlyCron({ database, log }), factsNightlyCron({ database, log }))
  // B-W2b-405: nightly at 02:50, every retention rule that is on is swept: it reports what is due, and applies only where a person
  // switched the rule on (GATE-PRIVACY: OFF by default); the append-only ledgers are never swept.
  crons.push(retentionSweepCron({ database, log }))
  // B-W2b-GF1 (G274): hourly at minute 41, a person's data package whose delete date came is deleted.
  crons.push(purgePackagesCron({ database, log }))
  crons.push(purgeBoxPhotosCron({ database, log }))
  // B-W2b-395: hourly at minute 50, the day sheets nobody closed are closed by the system once the site's day ended (the dock closes every day).
  crons.push(closeDaysCron({ database, log }))
  // B-W2b-435: every 15 minutes, the morning e-mails due (only while the person's AND the company's switches are on: both OFF by
  // default) and the report e-mails people asked for ("E-mail me this"), each read as its person.
  crons.push(ownerDigestCron({ database, log }), reportMailCron({ database, log }))
  // B-W2b-415: every minute, failed messages in and out (dead events, failed webhooks, failed or refused calls, background jobs
  // out of tries) into the error queue, and items whose retry failed back to OPEN.
  crons.push(errorCollectorCron({ database, log, kit }))
  // B-PR-17: nightly at 00:35, every kept order's customer stage, health and waiting-on computed again (a promise that passed
  // shows Late, a raise past its 7 days drops, an order confirmed before the keeper gets its row).
  crons.push(brandKeeperCron({ database, log }))
  // B-PR-45: every 15 minutes, the open issues whose step came (raise + 1 working day → the customer's backup, else the production
  // managers; + 2 → the Owner and Admin; 08:00 company time), one system command per batch and step, each person checked on the order.
  crons.push(issueEscalationCron({ database, log }))
  // Which phone showed which call for help is kept 90 days.
  crons.push(forgetRingsCron({ database, log }))
  // B-W2b-415: every cron's tick writes its run per tenant; the Run-now poller runs a person's request once, for that tenant.
  // The alarm's clock ticks every few seconds and writes no run (./modules/production/calls/phone-ring/again.ts says why).
  const scheduler = startCrons([...recordedCrons(crons, { database, redis, prefix, log }), ringAgainClock({ database, log })], { redis, prefix, log })
  stops.push(() => scheduler.stop())
}
log.info({ prefix, environment: env.FACTORY_ENV }, `factory-${mode} started`)

async function stopAll(): Promise<void> {
  for (const stop of stops) await stop().catch((error) => log.error({ err: error }, 'a part did not stop cleanly'))
  await kit.close()
  redis.disconnect()
  await database.close()
}
let closing = false
async function shutdown(signal: string): Promise<void> {
  if (closing) return
  closing = true
  log.info({ signal }, `factory-${mode} shutting down`)
  await stopAll()
  process.exit(0)
}
endOnUncaught({ log, close: stopAll })
process.once('SIGTERM', () => void shutdown('SIGTERM'))
process.once('SIGINT', () => void shutdown('SIGINT'))
