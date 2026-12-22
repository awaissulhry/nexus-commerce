import { defineManifest } from '../../core/manifest'

/**
 * The documents routes (plan A1 §3.9): the letterhead preview, and how the papers look. The preview is checked with can() against the company it shows (`record`).
 * Issued documents have no route here: the issuing module prints them in its own flow (storeDocumentPdf), and they
 * are downloaded as files.
 */
export const manifest = defineManifest({
  'GET /documents/sample': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  // How the papers look (./looks): the handlers check the company, and the customer a look is for, with can(). A draft for one
  // invoice also belongs to who may write that invoice's draft (invoices.manage): its save and its throwing away ask for less here.
  'GET /documents/looks': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'GET /documents/looks/versions': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'GET /documents/looks/:lookId': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'GET /documents/looks/:lookId/preview': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'GET /documents/looks/pictures/:companyId/:fileId': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'POST /documents/looks/:lookId/pictures': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'POST /documents/looks/:lookId/pictures/:fileId/complete': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'POST /documents/looks': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'PUT /documents/looks/:lookId': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'DELETE /documents/looks/:lookId': { audiences: ['office'], permission: 'documents.view', scope: 'record' },
  'POST /documents/looks/:lookId/use': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'POST /documents/looks/use-ready': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'POST /documents/looks/:lookId/use-again': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'POST /documents/looks/:lookId/take-back': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'POST /documents/looks/stop': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
  'POST /documents/looks/resume': { audiences: ['office'], permission: 'documents.templates.manage', scope: 'record' },
})
