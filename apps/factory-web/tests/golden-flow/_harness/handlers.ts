import { costingHandlers } from '../../../../factory-api/src/modules/costing/actual/handlers'
import { startOnIssueHandler } from '../../../../factory-api/src/modules/inventory/issue/start'
import { floorMoveValuationHandler } from '../../../../factory-api/src/modules/inventory/ledger/valuation'
import { invoiceFilesHandler } from '../../../../factory-api/src/modules/invoicing/invoice-files'
import { pressHandlers } from '../../../../factory-api/src/modules/invoicing/presses/go'
import { sdiArchiveHandler } from '../../../../factory-api/src/modules/invoicing/sdi/archive'
import { sdiCourtesyCopyHandler } from '../../../../factory-api/src/modules/invoicing/sdi/copy'
import { sdiPollHandler } from '../../../../factory-api/src/modules/invoicing/sdi/poll'
import { structureHandlers } from '../../../../factory-api/src/modules/production/structures/handlers'
import { tellBuyerHandler } from '../../../../factory-api/src/modules/purchasing/confirm/handler'
import { orderHandlers } from '../../../../factory-api/src/modules/sales/orders/handlers'
import { pagesFollowHandler } from '../../../../factory-api/src/modules/production/print-start/pages'
import { repairFollowsHandler } from '../../../../factory-api/src/modules/sales/repairs/follow-work'
import { afterAcceptanceHandler } from '../../../../factory-api/src/modules/sales/quotes/after-acceptance'
import { shipDocumentsHandler } from '../../../../factory-api/src/modules/shipping/documents/handler'
import { trackingPollHandler } from '../../../../factory-api/src/modules/shipping/labels/poll'
import { emailInHandlers } from '../../../../factory-api/src/platform/email-in/handlers'
import { emailSendHandler } from '../../../../factory-api/src/platform/email-out/outbound'
import { exportHandlers } from '../../../../factory-api/src/platform/exports/worker'
import { importHandlers } from '../../../../factory-api/src/platform/imports/worker'
import { inboundHandler } from '../../../../factory-api/src/platform/inbound/process'
import type { EventHandler } from '../../../../factory-api/src/platform/outbox/dispatch'
import { printDispatchHandler } from '../../../../factory-api/src/platform/print/handler'
import { chatWaitHandler } from '../../../../factory-api/src/platform/threads/chat/waiting'

/**
 * The worker's handlers for the stack (stack.ts), built from the same factories as src/background.ts HANDLERS, in the
 * same order. The stack compares HANDLER_FACTORIES with background.ts at start: a handler the worker gains stops the
 * browser golden flow until it is added here too. `pressHandlers` (background.ts MONEY_PRESS_HANDLERS) carries out "Invoice and send" when
 * its seconds are over.
 */
export function handlers(): readonly EventHandler[] {
  return [inboundHandler(), ...importHandlers(), printDispatchHandler(), emailSendHandler(), ...emailInHandlers(), floorMoveValuationHandler(), startOnIssueHandler(), chatWaitHandler(), invoiceFilesHandler(), sdiPollHandler(), sdiArchiveHandler(), sdiCourtesyCopyHandler(), trackingPollHandler(), afterAcceptanceHandler(), shipDocumentsHandler(), ...orderHandlers(), repairFollowsHandler(), pagesFollowHandler(), ...structureHandlers(), tellBuyerHandler(), ...costingHandlers(), ...exportHandlers(), ...pressHandlers()]
}

export const HANDLER_FACTORIES = ['inboundHandler', 'importHandlers', 'printDispatchHandler', 'emailSendHandler', 'emailInHandlers', 'floorMoveValuationHandler', 'startOnIssueHandler', 'chatWaitHandler', 'invoiceFilesHandler', 'sdiPollHandler', 'sdiArchiveHandler', 'sdiCourtesyCopyHandler', 'trackingPollHandler', 'afterAcceptanceHandler', 'shipDocumentsHandler', 'orderHandlers', 'repairFollowsHandler', 'pagesFollowHandler', 'structureHandlers', 'tellBuyerHandler', 'costingHandlers', 'exportHandlers']
