import { defineManifest } from '../../../core/manifest'

/**
 * Production › Who had what (S5 N26; session-5 plan.md § 2 N26): the history of who had which basket. Office only (no floor read: the
 * floor role inserts the rows and never reads one back; no portal door: a brand never reads it). production.dispatch.view (the Owner,
 * the production manager, the floor supervisor, the planner; read only; no new right), each row in the caller's company, site and
 * customer walls (read.ts, `record`).
 */
export const manifest = defineManifest({
  'GET /production/history': { audiences: ['office'], permission: 'production.dispatch.view', scope: 'record' },
})
