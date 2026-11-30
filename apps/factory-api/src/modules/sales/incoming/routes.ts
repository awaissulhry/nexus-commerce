import { defineRoutes } from '../../../core/manifest'
import { listIncomingContract } from './contract'
import { listIncoming } from './incoming'
import { manifest } from './manifest'

/**
 * Sales › Incoming (B-TH-039): requests, catalogue orders and change requests in one paged list (./incoming.ts). Each kind keeps
 * its own record routes: an inquiry modules/sales/inquiries, a catalogue order modules/sales/portal-ordering, a change request
 * modules/sales/change-requests (answered in Home › Approvals, agreement T3).
 */
export default defineRoutes('sales.incoming', manifest, async (app) => {
  app.get('/sales/incoming', { schema: listIncomingContract }, async (request) => listIncoming(request, request.query))

  // owr-s2-9b (BASE 04:13: nothing unused may stay): GET /sales/incoming/waiting-count is gone — the office shell reads the same count
  // (incoming.ts waitingCount) in GET /shell/nav-counts 'incoming'.
})
