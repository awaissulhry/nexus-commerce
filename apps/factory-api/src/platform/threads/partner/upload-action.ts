/**
 * The audit action of a portal upload (its actor is the person who sent it). It stands alone and imports nothing: modules/sales/file-acts reads it
 * while it loads, and the chat's service, which writes it, reaches that module by its own imports.
 */
export const UPLOAD_ACTION = 'portal.attachFile'
