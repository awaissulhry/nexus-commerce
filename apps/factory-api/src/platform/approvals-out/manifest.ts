import { defineManifest, SIGNED_IN } from '../../core/manifest'

/**
 * Approval requests to partners (B-W2b-184; COL-064, SAL-222, SAL-294, PLT-089). Office routes check each request and record
 * with can() (partners.approvals.* AND the record's own permission, ./records.ts); the link routes serve the APPROVAL link's
 * own request; the portal routes the session's party (row-level security), an answer also portal.approve (handler).
 */
export const manifest = defineManifest({
  'POST /approvals-out': { audiences: ['office'], permission: 'partners.approvals.ask', scope: 'record' },
  // owb-b8: partners.approvals.view, OR the office designer's order-scoped read (partners.approvals.ask + orders.view.own, on the
  // order: ./office.ts recordRequests). A manifest names ONE permission, so `signed-in`; the handler refuses a caller with neither.
  'GET /approvals-out': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  'GET /approvals-out/:requestId': { audiences: ['office'], permission: 'partners.approvals.view', scope: 'record' },
  'POST /approvals-out/:requestId/withdraw': { audiences: ['office'], permission: 'partners.approvals.ask', scope: 'record' },
  'POST /approvals-out/:requestId/take-files-back': { audiences: ['office'], permission: 'partners.approvals.ask', scope: 'record' },
  // B-PR-30a/30b: decide for the customer, put its answer back (over the request's company and customer, step-up: ./override.ts).
  'POST /approvals-out/:requestId/decide-for-party': { audiences: ['office'], permission: 'production.brand.override', scope: 'record' },
  'POST /approvals-out/:requestId/reverse': { audiences: ['office'], permission: 'production.brand.override', scope: 'record' },
  'GET /approvals-out/:requestId/reverse': { audiences: ['office'], permission: 'production.brand.override', scope: 'record' },
  'POST /approvals-out/:requestId/reverse/undo': { audiences: ['office'], permission: 'production.brand.override', scope: 'record' },
  'GET /link/approval': { audiences: ['link'], permission: 'links.open', scope: 'record' },
  'POST /link/approval/approve': { audiences: ['link'], permission: 'links.approve', scope: 'record' },
  'POST /link/approval/refuse': { audiences: ['link'], permission: 'links.refuse', scope: 'record' },
  'GET /portal/approvals': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  // An answer the customer can take back for some seconds (+ portal.approve: ./hold.ts).
  'POST /portal/approvals/hold': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  'POST /portal/approvals/:requestId/ask-colleague': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  'GET /portal/approvals/holds': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  'POST /portal/approvals/holds/undo': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  'GET /portal/approvals/:requestId': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  'POST /portal/approvals/:requestId/answer': { audiences: ['partner'], permission: 'portal.approvals.view', scope: 'party' },
  // PLT-089: approve from e-mail (the person's own switch, and the mailed link opened after the office sign-in).
  'GET /approvals/mail-me': { audiences: ['office'], permission: 'home.view', scope: 'record' },
  'PUT /approvals/mail-me': { audiences: ['office'], permission: 'home.view', scope: 'record' },
  'POST /approvals/mail-open': { audiences: ['office'], permission: 'home.view', scope: 'record' },
})
