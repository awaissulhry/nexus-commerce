import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Batch or serial at the final operation and the garment labels behind the certificate gate (B-W1-44; MES-076,
 * PRD-348, QHS-051, PRD-331; A2 SCR-096 floor.labels, SCR-072): a work order's label state and a scanned code for a
 * floor device (its own site only: can() pins it, row-level security too) and the office with production.serials; the
 * floor's print (with an Idempotency-Key); the reprint (a BATCH cell, or one serial) and the void of a serial for the
 * floor and the office; the office's serials and label log of a work order (workorders.view). Handlers check each work
 * order with can() (`record`).
 */
export const manifest = defineManifest({
  // Labels still to print (./owed.ts): read by who checks, prints, packs, ships or follows the work order (the handler asks each right);
  // printed by who prints or releases; "from elsewhere" and its undo by who may release.
  'GET /production/serials/owed': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/serials/owed/print': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // The labels a press made as a PDF (./garment-pdf.ts): by who may print them (the handler asks, as for owed/print).
  'POST /production/serials/labels/pdf': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // "Print without them": who may print these labels (print.labels, and the garments' release or their serials: the handler asks it over the work order).
  'POST /production/serials/work-orders/:workOrderId/without-fibres': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/serials/owed/elsewhere': { audiences: ['office', 'floor'], permission: 'quality.garments.release', scope: 'record' },
  'POST /production/serials/owed/elsewhere/:noteId/undo': { audiences: ['office', 'floor'], permission: 'quality.garments.release', scope: 'record' },
  'POST /production/serials/owed/looked': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/serials/owed/not-good': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/serials/owed/looked/undo': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'GET /production/serials/work-orders/:workOrderId': { audiences: ['office', 'floor'], permission: 'production.serials', scope: 'record' },
  'GET /production/serials/scan': { audiences: ['office', 'floor'], permission: 'production.serials', scope: 'record' },
  'POST /production/serials/work-orders/:workOrderId/labels': { audiences: ['floor'], permission: 'production.serials', scope: 'record' },
  'POST /production/serials/work-orders/:workOrderId/reprint': { audiences: ['office', 'floor'], permission: 'production.serials', scope: 'record' },
  'POST /production/serials/:serialId/reprint': { audiences: ['office', 'floor'], permission: 'production.serials', scope: 'record' },
  'POST /production/serials/:serialId/void': { audiences: ['office', 'floor'], permission: 'production.serials', scope: 'record' },
  'GET /production/serials/work-orders/:workOrderId/serials': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
})
