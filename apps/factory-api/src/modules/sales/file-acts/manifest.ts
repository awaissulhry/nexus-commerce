import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31): files like Gmail on an order's files. The office: Remove and Put back
 * with the order's files right (files.delete; the handler checks it over the order's company and customer, after the brand wall). The
 * portal: the customer's OWN files of its orders and Draft/Sent orders — Remove, Put back, Rename, a new version and its confirm — with
 * portal.upload over its party (the handler checks it again over the order, refuses a preview and the factory's own files). A file is
 * found by its id only through its record: another company's or customer's is "File not found." (404).
 */
export const manifest = defineManifest({
  'POST /files/:fileId/remove': { audiences: ['office'], permission: 'files.delete', scope: 'record' },
  'POST /files/:fileId/put-back': { audiences: ['office'], permission: 'files.delete', scope: 'record' },
  'POST /portal/files/:fileId/remove': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/files/:fileId/put-back': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/files/:fileId/rename': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/files/:fileId/versions': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/files/:fileId/complete': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  // The office saw the customer's file change after the print (orders.view or orders.view.own over the order: the handler, as the order read).
  'POST /sales/orders/:orderId/file-change-seen': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
