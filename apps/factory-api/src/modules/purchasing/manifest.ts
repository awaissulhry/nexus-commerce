import { defineManifest, PUBLIC, SIGNED_IN } from '../../core/manifest'

/**
 * Purchase orders (B-W1-30; SCM-050, SCM-053, SCM-054, SCM-055, SCM-075; A2 SCR-058, SCR-059, SCR-037, SCR-055 "Draft PO"):
 * office only (a floor, portal or link session is refused by audience; the supplier's confirm link is B-W1-31's, receiving
 * B-W1-32's). An order belongs to a company, a delivery site and a supplier, so the handlers check each order with can()
 * and filter the list with scopeWhere() (`record`). Sending (PDF, confirm link, mail) is its own permission; cancelling an
 * order the supplier already holds also needs it (checked in the handler).
 *
 * The supplier's confirm link (B-W1-31): the `link` audience of a PO_CONFIRM link, its action's permission, scope `record`
 * (the link's one order; command() refuses any other record). "Ask for a new link" is public: a dead link has no session,
 * and the answer is the same whatever the token (rate limited per address like the link routes).
 */
export const manifest = defineManifest({
  'GET /purchasing/orders': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'PATCH /purchasing/orders/:purchaseOrderId': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/lines': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'PATCH /purchasing/orders/:purchaseOrderId/lines/:lineId': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'DELETE /purchasing/orders/:purchaseOrderId/lines/:lineId': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/from-plan': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/from-plan/undo': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/preview': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/send-check': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/send': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/send-link': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/cancel': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/documents': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/supplier-view': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  // B-W1-31: the supplier's answer on the order, and its confirm link.
  'GET /purchasing/orders/:purchaseOrderId/answer': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/proposal/accept': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/proposal/refuse': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  // owr-ov-f1 (BLOCKS F15): the supplier's confirmation by e-mail, PDF or phone, recorded by the office (channel OFFICE).
  'POST /purchasing/orders/:purchaseOrderId/confirmation': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  // B-W2a-52: changes after the send (a revision, a counter-proposal, cancel or close short lines and what they reach), the
  // confirm-by deadline and reminders, the expected deliveries, Send n. A change the supplier is told of also needs
  // purchasing.send (checked in the handler).
  'POST /purchasing/orders/:purchaseOrderId/proposal/counter': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/change': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/revisions': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/lines/cancel': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/lines/close-short': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/reach': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/confirm-by': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/remind': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/reminders': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/reminders/due': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/expected': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/send-checks': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/send-many': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'GET /link/purchase-order': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/purchase-order/confirm': { audiences: ['link'], permission: 'links.confirm', scope: 'record' },
  'POST /link/purchase-order/decline': { audiences: ['link'], permission: 'links.decline', scope: 'record' },
  // B-W1-33 (SCR-100): the supplier's confirmation PDF, uploaded before it answers.
  'POST /link/purchase-order/confirmation': { audiences: ['link'], permission: 'links.confirm', scope: 'record' },
  'POST /link/purchase-order/confirmation/:fileId/complete': { audiences: ['link'], permission: 'links.confirm', scope: 'record' },
  'POST /link/purchase-order/renew': { audiences: PUBLIC, permission: PUBLIC, scope: 'none' },
  // B-W2a-10 (SCM-005): approved sources; read with purchasing.view, kept with purchasing.sources.manage (./supplier-items).
  'GET /purchasing/supplier-items': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/supplier-items/:supplierItemId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/supplier-items': { audiences: ['office'], permission: 'purchasing.sources.manage', scope: 'record' },
  'PATCH /purchasing/supplier-items/:supplierItemId': { audiences: ['office'], permission: 'purchasing.sources.manage', scope: 'record' },
  'POST /purchasing/supplier-items/:supplierItemId/archive': { audiences: ['office'], permission: 'purchasing.sources.manage', scope: 'record' },
  'POST /purchasing/supplier-items/:supplierItemId/restore': { audiences: ['office'], permission: 'purchasing.sources.manage', scope: 'record' },
  // B-W2a-10 (SCM-034, SCM-036): requests to buy, the queue and "Draft POs for n" (./requests).
  'GET /purchasing/requests': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/requests/not-counted': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/requests/counts': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/requests/:kind/:refId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/requests/preview': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/requests/convert': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  // B-W2a-25 (SCM-138, SCM-140, SCM-141, SCM-142): subcontract orders; read with purchasing.view, prepared with
  // purchasing.subcontract.manage, the kit out with purchasing.subcontract.kit (its DDT also needs shipping.ddt.issue,
  // checked in the handler), goods back with purchasing.subcontract.receive (./subcontracting).
  'GET /purchasing/subcontracting/orders': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/orders/counts': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/work-orders/:workOrderId/outside-operations': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/stock': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  // B-W2a-56: the released and running work orders a new subcontract order may be made for.
  'GET /purchasing/subcontracting/work-orders': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/subcontracting/orders': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'PATCH /purchasing/subcontracting/orders/:subcontractOrderId': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/operations': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'PATCH /purchasing/subcontracting/orders/:subcontractOrderId/operations/:operationId': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'DELETE /purchasing/subcontracting/orders/:subcontractOrderId/operations/:operationId': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/kit': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/kit/from-work-order': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'PATCH /purchasing/subcontracting/orders/:subcontractOrderId/kit/:lineId': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'DELETE /purchasing/subcontracting/orders/:subcontractOrderId/kit/:lineId': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/issue': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/reopen': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/cancel': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/close': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/kit/send': { audiences: ['office'], permission: 'purchasing.subcontract.kit', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/kit/:lineId/return': { audiences: ['office'], permission: 'purchasing.subcontract.kit', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/receive': { audiences: ['office'], permission: 'purchasing.subcontract.receive', scope: 'record' },
  // B-W2a-76: the warehouse tablet's subcontract kits, at the device's own site (floor only; the reads and the PDF need kit
  // or receive, the handler asks which; send needs kit, receive needs receive). Never a fee.
  'GET /purchasing/subcontracting/kits': { audiences: ['floor'], permission: SIGNED_IN, scope: 'record' },
  'GET /purchasing/subcontracting/kits/:subcontractOrderId': { audiences: ['floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /purchasing/subcontracting/kits/:subcontractOrderId/send': { audiences: ['floor'], permission: 'purchasing.subcontract.kit', scope: 'record' },
  'POST /purchasing/subcontracting/kits/:subcontractOrderId/receive': { audiences: ['floor'], permission: 'purchasing.subcontract.receive', scope: 'record' },
  'GET /purchasing/subcontracting/kits/:subcontractOrderId/ddts/:ddtId/pdf': { audiences: ['floor'], permission: SIGNED_IN, scope: 'record' },
  // B-W2b-176 (SCM-154 to SCM-157): subcontractor jobs. The workshop's portal (its party; acts also check the capability in the
  // handler: approve, comment, upload; an office preview never acts), its JOB_ACCEPT link (the link's one order), and the
  // office's view of what the workshop said, the job link, the date answer and its acts for a workshop without e-mail (C3).
  'GET /portal/jobs': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'GET /portal/jobs/:subcontractOrderId': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/accept': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/decline': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/kit': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/kit/photos': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/kit/photos/:fileId/complete': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/progress': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'POST /portal/jobs/:subcontractOrderId/returns': { audiences: ['partner'], permission: 'portal.jobs.view', scope: 'party' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId/workshop': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/job-link': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/date': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/accept': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/decline': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/kit': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/progress': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/returns': { audiences: ['office'], permission: 'purchasing.subcontract.manage', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/workshop/returns/:returnNoticeId/cancel': { audiences: ['office'], permission: 'purchasing.subcontract.receive', scope: 'record' },
  'GET /link/job': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/job/accept': { audiences: ['link'], permission: 'links.accept', scope: 'record' },
  'POST /link/job/move-date': { audiences: ['link'], permission: 'links.moveDate', scope: 'record' },
  'POST /link/job/decline': { audiences: ['link'], permission: 'links.decline', scope: 'record' },
  // B-W2b-331 (SCM-049, SCM-143 to SCM-146, SCM-150): subcontracting in depth, office only (./subcontract-depth). Read with
  // purchasing.view (prices and amounts with the cost grain); the written terms kept with purchasing.subcontract.terms, the
  // material balance booked with .balance, the workshop's charges with .cost (can() over the order's or the agreement's
  // company, site and workshop in the handler).
  'GET /purchasing/subcontracting/agreements': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/agreements/:agreementId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/subcontracting/agreements': { audiences: ['office'], permission: 'purchasing.subcontract.terms', scope: 'record' },
  'PATCH /purchasing/subcontracting/agreements/:agreementId': { audiences: ['office'], permission: 'purchasing.subcontract.terms', scope: 'record' },
  'DELETE /purchasing/subcontracting/agreements/:agreementId': { audiences: ['office'], permission: 'purchasing.subcontract.terms', scope: 'record' },
  'POST /purchasing/subcontracting/agreements/:agreementId/sign': { audiences: ['office'], permission: 'purchasing.subcontract.terms', scope: 'record' },
  'POST /purchasing/subcontracting/agreements/:agreementId/terminate': { audiences: ['office'], permission: 'purchasing.subcontract.terms', scope: 'record' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId/terms': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId/balance': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/balance/declare': { audiences: ['office'], permission: 'purchasing.subcontract.balance', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/balance/adjust': { audiences: ['office'], permission: 'purchasing.subcontract.balance', scope: 'record' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId/bundles': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/orders/:subcontractOrderId/cost': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/costs': { audiences: ['office'], permission: 'purchasing.subcontract.cost', scope: 'record' },
  'POST /purchasing/subcontracting/orders/:subcontractOrderId/costs/:entryId/reverse': { audiences: ['office'], permission: 'purchasing.subcontract.cost', scope: 'record' },
  'GET /purchasing/subcontracting/ageing': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/subcontracting/balances': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  // B-W2a-44 (SCM-134): supplier claims and returns to the supplier; read with purchasing.view, kept with
  // purchasing.claims.manage, the goods back with purchasing.claims.return (the return DDT also needs shipping.ddt.issue,
  // and "Return to supplier" in one go claims.manage too: both checked in the handler) (./claims).
  'GET /purchasing/claims': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/claims/counts': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/claims/:claimId': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/claims': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'PATCH /purchasing/claims/:claimId': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/lines': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'PATCH /purchasing/claims/:claimId/lines/:lineId': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'DELETE /purchasing/claims/:claimId/lines/:lineId': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'GET /purchasing/claims/:claimId/send-check': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/send': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/answer': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/close': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/cancel': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/return': { audiences: ['office'], permission: 'purchasing.claims.return', scope: 'record' },
  'POST /purchasing/claims/returns': { audiences: ['office'], permission: 'purchasing.claims.return', scope: 'record' },
  // B-W2b-14 (SCM-135; Z1:08): the claim's photos (files.upload / files.delete too, checked by the handler) and its letter.
  'POST /purchasing/claims/:claimId/photos': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'POST /purchasing/claims/:claimId/photos/:fileId/complete': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'DELETE /purchasing/claims/:claimId/photos/:fileId': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  'GET /purchasing/claims/:claimId/letter': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/claims/:claimId/letter': { audiences: ['office'], permission: 'purchasing.claims.manage', scope: 'record' },
  // B-W2b-14 (Z1:09): where the Owner's reminder switch stands (purchasing.view) and the switch itself (the owner's, step-up).
  'GET /purchasing/reminders/settings': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'PUT /purchasing/reminders/settings/switch': { audiences: ['office'], permission: 'purchasing.reminders.switch', scope: 'record' },
  // B-W2b-377: how soon suppliers are asked to confirm and how often they are reminded (the Owner's, as the switch).
  'PUT /purchasing/reminders/settings/timing': { audiences: ['office'], permission: 'purchasing.reminders.switch', scope: 'record' },
  // B-W2b-219: the leather area tolerance where a PO line names none.
  'GET /purchasing/settings/leather-tolerance': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'PUT /purchasing/settings/leather-tolerance': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  // B-W2b-174 (SCM-094, SCM-086): the supplier's purchase orders in the portal, the session's party (row-level security), no
  // grain. Answering also needs the person's capability portal.approve (checked in the handler; an office preview never).
  'GET /portal/purchase-orders': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  'GET /portal/purchase-orders/:purchaseOrderId': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  'GET /portal/purchase-orders/:purchaseOrderId/revisions': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  'GET /portal/purchase-orders/:purchaseOrderId/copy': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  'POST /portal/purchase-orders/:purchaseOrderId/confirm': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  'POST /portal/purchase-orders/:purchaseOrderId/decline': { audiences: ['partner'], permission: 'portal.purchaseOrders.view', scope: 'party' },
  // Our claims on the supplier, the session's party, no grain. The handler asks one of two rights to read (portal.purchaseOrders.view or
  // portal.supplierDocuments.view: factory-domain purchasing/claims/portal) and portal.approve to answer; a preview never answers.
  'GET /portal/claims': { audiences: ['partner'], permission: 'portal.home.view', scope: 'party' },
  'GET /portal/claims/:claimId': { audiences: ['partner'], permission: 'portal.home.view', scope: 'party' },
  'POST /portal/claims/:claimId/answer': { audiences: ['partner'], permission: 'portal.home.view', scope: 'party' },
  // B-W2b-182 (SCM-106, SCM-107): the supplier's ship notices, the session's party, no grain. Announcing, the packing list,
  // sending and cancelling also need the person's capability portal.upload (checked in the handler; an office preview never).
  'GET /portal/ship-notices': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'GET /portal/ship-notices/shippable': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'GET /portal/ship-notices/template': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'GET /portal/ship-notices/:shipNoticeId': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'POST /portal/ship-notices': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'PATCH /portal/ship-notices/:shipNoticeId': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'PUT /portal/ship-notices/:shipNoticeId/packing-list': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'POST /portal/ship-notices/:shipNoticeId/packing-list/sheet': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'POST /portal/ship-notices/:shipNoticeId/send': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  'POST /portal/ship-notices/:shipNoticeId/cancel': { audiences: ['partner'], permission: 'portal.shipNotices.view', scope: 'party' },
  // B-W2b-189 (SCM-096, SCM-097): the supplier's documents and profile, the session's party (row-level security), no grain.
  // Sending a document also needs the person's capability portal.upload (checked in the handler; an office preview never).
  'GET /portal/supplier-documents': { audiences: ['partner'], permission: 'portal.supplierDocuments.view', scope: 'party' },
  'POST /portal/supplier-documents': { audiences: ['partner'], permission: 'portal.supplierDocuments.view', scope: 'party' },
  'POST /portal/supplier-documents/:fileId/complete': { audiences: ['partner'], permission: 'portal.supplierDocuments.view', scope: 'party' },
  'GET /portal/supplier-profile': { audiences: ['partner'], permission: 'portal.supplierProfile.view', scope: 'party' },
  'POST /portal/supplier-profile/changes': { audiences: ['partner'], permission: 'portal.supplierProfile.change', scope: 'party' },
  'POST /portal/supplier-profile/changes/:requestId/withdraw': { audiences: ['partner'], permission: 'portal.supplierProfile.change', scope: 'party' },
  // B-W2b-189: the office's check (can() over each upload's or request's company and supplier in the handler).
  'GET /purchasing/supplier-documents': { audiences: ['office'], permission: 'purchasing.supplierDocuments.review', scope: 'record' },
  'POST /purchasing/supplier-documents/:fileId/accept': { audiences: ['office'], permission: 'purchasing.supplierDocuments.review', scope: 'record' },
  'POST /purchasing/supplier-documents/:fileId/refuse': { audiences: ['office'], permission: 'purchasing.supplierDocuments.review', scope: 'record' },
  'GET /purchasing/supplier-changes': { audiences: ['office'], permission: 'purchasing.supplierChanges.decide', scope: 'record' },
  'POST /purchasing/supplier-changes/:requestId/approve': { audiences: ['office'], permission: 'purchasing.supplierChanges.decide', scope: 'record' },
  'POST /purchasing/supplier-changes/:requestId/refuse': { audiences: ['office'], permission: 'purchasing.supplierChanges.decide', scope: 'record' },
  // B-W2b-172 (SCM-023): the supplier questionnaire. The office (can() over the company and the supplier in the handler):
  // versions read with purchasing.questionnaire.view, kept with .manage; the link sent with .send; the answer reviewed with
  // .review. The supplier's SUPPLIER_ONBOARD link: reading and the VAT check links.open, documents and the answer links.submit.
  'GET /purchasing/questionnaires': { audiences: ['office'], permission: 'purchasing.questionnaire.view', scope: 'record' },
  'POST /purchasing/questionnaires': { audiences: ['office'], permission: 'purchasing.questionnaire.manage', scope: 'record' },
  'PATCH /purchasing/questionnaires/:questionnaireId': { audiences: ['office'], permission: 'purchasing.questionnaire.manage', scope: 'record' },
  'POST /purchasing/questionnaires/:questionnaireId/publish': { audiences: ['office'], permission: 'purchasing.questionnaire.manage', scope: 'record' },
  'GET /purchasing/suppliers/:partyId/questionnaire': { audiences: ['office'], permission: 'purchasing.questionnaire.view', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/questionnaire-link': { audiences: ['office'], permission: 'purchasing.questionnaire.send', scope: 'record' },
  'POST /purchasing/questionnaire-answers/:responseId/review': { audiences: ['office'], permission: 'purchasing.questionnaire.review', scope: 'record' },
  'GET /link/supplier-questionnaire': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/supplier-questionnaire': { audiences: ['link'], permission: 'links.submit', scope: 'record' },
  'POST /link/supplier-questionnaire/vat-check': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/supplier-questionnaire/documents': { audiences: ['link'], permission: 'links.submit', scope: 'record' },
  'POST /link/supplier-questionnaire/documents/:fileId/complete': { audiences: ['link'], permission: 'links.submit', scope: 'record' },
  'GET /link/supplier-questionnaire/code-of-conduct': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  // B-W2b-296 (po-depth/): purchase orders in depth, office only (a receipt reads the tolerances inside its own command). An
  // order's depth is checked with can() over the order's company, site and supplier, as every order route; a delivery
  // tolerance over its company (every company's: a role over every company).
  'GET /purchasing/orders/:purchaseOrderId/depth': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'PUT /purchasing/orders/:purchaseOrderId/lines/:lineId/deliveries': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'DELETE /purchasing/orders/:purchaseOrderId/lines/:lineId/deliveries': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/lines/:lineId/supplier-date': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'PUT /purchasing/orders/:purchaseOrderId/rate': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'PUT /purchasing/orders/:purchaseOrderId/ship-to': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/tolerances': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/tolerances': { audiences: ['office'], permission: 'purchasing.tolerances.manage', scope: 'record' },
  'PATCH /purchasing/tolerances/:toleranceId': { audiences: ['office'], permission: 'purchasing.tolerances.manage', scope: 'record' },
  'POST /purchasing/tolerances/:toleranceId/archive': { audiences: ['office'], permission: 'purchasing.tolerances.manage', scope: 'record' },
  'POST /purchasing/tolerances/:toleranceId/reactivate': { audiences: ['office'], permission: 'purchasing.tolerances.manage', scope: 'record' },
  // B-W2b-332 (SCM-035, SCM-037): ask to buy (./ask-to-buy): anyone in the office asks; from a shortage also needs
  // planning.view (and "Draft a purchase order now" purchasing.manage), refusing purchasing.manage, checked in the handler.
  'GET /purchasing/ask-to-buy/options': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'GET /purchasing/ask-to-buy': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'GET /purchasing/ask-to-buy/:requestId': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'POST /purchasing/ask-to-buy': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'POST /purchasing/ask-to-buy/from-shortage': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'POST /purchasing/ask-to-buy/cancel': { audiences: ['office'], permission: 'purchasing.requests.ask', scope: 'record' },
  'POST /purchasing/ask-to-buy/reject': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/ask-to-buy/:requestId/material': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  // B-W2b-328 (SCM-076, SCM-077, SCM-186): purchase lines by kind (./line-kinds), office only; the order checked with can() over
  // its company, site and supplier, as every order route.
  'GET /purchasing/orders/:purchaseOrderId/line-kinds': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'PUT /purchasing/orders/:purchaseOrderId/lines/:lineId/kind': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  // B-W2b-311: suppliers in depth. Office only, can() over the supplier's company AND the supplier in the handler: reads
  // parties.view (the supplier record is the party record); kinds, lead time, origin and what each contact receives
  // parties.manage; where it stands with us purchasing.suppliers.status.
  'GET /purchasing/suppliers': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'GET /purchasing/suppliers/counts': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'GET /purchasing/suppliers/:partyId/profile': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'PATCH /purchasing/suppliers/:partyId/profile': { audiences: ['office'], permission: 'parties.manage', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/status': { audiences: ['office'], permission: 'purchasing.suppliers.status', scope: 'record' },
  'GET /purchasing/suppliers/:partyId/status-reach': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'PUT /purchasing/suppliers/:partyId/contacts/:contactId/receives': { audiences: ['office'], permission: 'parties.manage', scope: 'record' },
  // B-W2b-347 (SCM-043): sample and development orders (./sample-orders): purchase orders of kind SAMPLE, can() over the
  // order's (or the body's) company, site and supplier in the handler, as every order route; the PDF also asks the cost grain.
  'GET /purchasing/sample-orders': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/sample-orders/choices': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/sample-orders': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/sample-orders/:purchaseOrderId/pdf': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  // B-W2b-305 (po-approvals/, expediting/): an order's approval (read; take a waiting request back: whoever may send it),
  // duplicate or reorder (a new draft: purchasing.manage over the order's company, site and supplier), the demand of each
  // line and the expediting worklist (read), the chase (a mail to the supplier: purchasing.send). Each checked with can()
  // over the order's company, site and supplier in the handler; the list filtered with scopeWhere().
  'GET /purchasing/orders/:purchaseOrderId/approval': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/approval/withdraw': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/duplicate': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/demand': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/expediting': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/chase': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/chase': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  // B-W2b-315 (SCM-007): a supplier's bank details, changed only with a call-back and a second check (./bank). Office only,
  // can() over the supplier's company AND the supplier in the handler (parties.view too); propose, verify and reveal ask a
  // fresh step-up. The supplier's portal proposes only (./portal-profile/bank.ts), with an e-mail step-up.
  'GET /purchasing/suppliers/:partyId/bank': { audiences: ['office'], permission: 'purchasing.bank.view', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank': { audiences: ['office'], permission: 'purchasing.bank.propose', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank/:accountId/call-back': { audiences: ['office'], permission: 'purchasing.bank.callBack', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank/:accountId/verify': { audiences: ['office'], permission: 'purchasing.bank.verify', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank/:accountId/refuse': { audiences: ['office'], permission: 'purchasing.bank.verify', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank/:accountId/retire': { audiences: ['office'], permission: 'purchasing.bank.verify', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/bank/:accountId/reveal': { audiences: ['office'], permission: 'purchasing.bank.reveal', scope: 'record' },
  'GET /portal/supplier-bank': { audiences: ['partner'], permission: 'portal.supplierBank.view', scope: 'party' },
  'POST /portal/supplier-bank': { audiences: ['partner'], permission: 'portal.supplierBank.propose', scope: 'party' },
  // B-W2b-315 (SCM-020, SCM-027): the document vault and the qualifications (./qualification); reads parties.view, writes
  // purchasing.qualification.manage, over the supplier's company AND the supplier.
  'GET /purchasing/suppliers/documents-summary': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'GET /purchasing/suppliers/:partyId/documents': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'GET /purchasing/suppliers/:partyId/qualifications': { audiences: ['office'], permission: 'parties.view', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/qualifications': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  'PATCH /purchasing/suppliers/:partyId/qualifications/:qualificationId': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/qualifications/:qualificationId/decide': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/qualifications/:qualificationId/suspend': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/qualifications/:qualificationId/lift': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  'POST /purchasing/suppliers/:partyId/qualifications/:qualificationId/withdraw': { audiences: ['office'], permission: 'purchasing.qualification.manage', scope: 'record' },
  // B-W2b-315 (SCM-022): the compliance gate on a PO; asking to send without a document is purchasing.send, the yes or no
  // purchasing.compliance.override (a yes with a fresh step-up; never one's own request).
  // B-W2b-377 (SCM-020): what a supplier's document is (files.upload over its company; parties.view over the supplier).
  'PUT /purchasing/suppliers/:partyId/documents/:fileId/type': { audiences: ['office'], permission: 'files.upload', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/compliance': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/compliance-override': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/compliance-override/decide': { audiences: ['office'], permission: 'purchasing.compliance.override', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/compliance-override/withdraw': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'GET /purchasing/compliance-overrides': { audiences: ['office'], permission: 'purchasing.compliance.override', scope: 'record' },
  'GET /purchasing/compliance-overrides/:purchaseOrderId': { audiences: ['office'], permission: 'purchasing.compliance.override', scope: 'record' },
  // B-W2b-350 (./reports): purchasing reports, office only, read only: purchasing.reports.view over the screen's company with
  // can() in the handler; the figures count only the orders the caller reaches with purchasing.view (scopeWhere), amounts the cost grain.
  'GET /purchasing/reports/spend': { audiences: ['office'], permission: 'purchasing.reports.view', scope: 'record' },
  'GET /purchasing/reports/spend/lines': { audiences: ['office'], permission: 'purchasing.reports.view', scope: 'record' },
  // Buying in one press (./order-now): the window and the order need purchasing.manage over the company, site and supplier; letting it go
  // also purchasing.send (checked in the handler: "Save for later" sends nothing). The Undo is the draft's own keeper's (manage).
  'POST /purchasing/order-now/window': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/order-now/things': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'POST /purchasing/order-now': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/orders/:purchaseOrderId/chat': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/go': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/orders/:purchaseOrderId/back': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  'GET /purchasing/ordered': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  'GET /purchasing/buying/counts': { audiences: ['office'], permission: 'purchasing.view', scope: 'record' },
  // The price of goods that are here (./price-after): who buys, sends orders and sees costs, over the delivery's or the order's company, site and
  // supplier (all three checked in the handler).
  'GET /purchasing/price-after': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'GET /purchasing/price-after/window': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/price-after': { audiences: ['office'], permission: 'purchasing.send', scope: 'record' },
  'POST /purchasing/price-after/back': { audiences: ['office'], permission: 'purchasing.manage', scope: 'record' },
  // Names of the colleagues who may buy or may move a promise, for a person who asks one of them with a task.
  'GET /purchasing/who-may': { audiences: ['office'], permission: 'tasks.manage', scope: 'record' },
})
