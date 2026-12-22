import { defineManifest } from '../../../core/manifest'

/**
 * The papers missing for what people ordered (office; compliance.certificates.view), and "Ask…" for whoever meets one in their work: who
 * may make tasks and sees the product in compliance, orders or shipping (the handler asks).
 */
export const manifest = defineManifest({
  'GET /compliance/missing': { audiences: ['office'], permission: 'compliance.certificates.view', scope: 'tenant' },
  'POST /compliance/missing/ask': { audiences: ['office'], permission: 'tasks.manage', scope: 'record' },
})
