import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Operation scans (B-W1-42; MES-069, MES-090, MES-095, MES-096, MES-167, MES-308; A2 SCR-090, SCR-072, SCR-073,
 * SCR-023): the floor's reads and writes with production.scan at its own device's site (can() pins it, row-level
 * security too), the offline queue's batch, the office's corrections and refused scans (production.scan.correct) and
 * WIP and a work order's scans (workorders.view: part of the work order record). Handlers check each work order (or
 * request, or refusal) with can() and filter lists with scopeWhere() (`record`).
 */
export const manifest = defineManifest({
  // owr-a-ns6b (no-stops S6, the lead's yes 2026-12-05): the scrap and rework reasons are the factory's reference words (codes, labels,
  // look; no name, count or money) — any office or floor session reads them (the Floor supervisor's "Ask a correction…" picks one;
  // the role holds production.scan.correct, not production.scan). Never a portal or link session (the audiences; views.ts floorOrOffice).
  'GET /production/scans/reasons': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'GET /production/scans/card': { audiences: ['office', 'floor'], permission: 'production.scan', scope: 'record' },
  'GET /production/scans/mine': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/scans': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/scans/:scanId/undo': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/scans/:scanId/corrections': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/scans/batch': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'POST /production/scans/mine/refusals/:refusalId/discard': { audiences: ['floor'], permission: 'production.scan', scope: 'record' },
  'GET /production/scans/corrections': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  // owr-s5-ov-c3b (BLOCKS.md C37): the office asks a correction for the person who took the report (another person decides it).
  'POST /production/scans/corrections': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'GET /production/scans/corrections/:requestId': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'POST /production/scans/corrections/:requestId/approve': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'POST /production/scans/corrections/:requestId/refuse': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  // B-W2b-83 (MES-096): the team leader on the tablet (floor.lead at the device's site); deciding signs with the PIN.
  'GET /production/scans/floor/corrections': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'GET /production/scans/floor/corrections/:requestId': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/scans/floor/corrections/:requestId/approve': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'POST /production/scans/floor/corrections/:requestId/refuse': { audiences: ['floor'], permission: 'floor.lead', scope: 'site' },
  'GET /production/scans/refusals': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'GET /production/scans/refusals/:refusalId': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'POST /production/scans/refusals/:refusalId/discard': { audiences: ['office'], permission: 'production.scan.correct', scope: 'record' },
  'GET /production/scans/wip': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'GET /production/scans/work-orders/:workOrderId/wip': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'GET /production/scans/work-orders/:workOrderId/scans': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  // B-W2b-10: the outside operation of one subcontract receipt line, reported by the office (the one who receives goods back).
  'POST /production/scans/receipt-lines/:lineId/report': { audiences: ['office'], permission: 'purchasing.subcontract.receive', scope: 'record' },
})
