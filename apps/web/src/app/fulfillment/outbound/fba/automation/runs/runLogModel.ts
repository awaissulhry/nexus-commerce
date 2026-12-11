/**
 * Outbound › FBA automation › Run log (`…/fba/automation/runs`, plan U12 PR 3; board F06FbaRunLog) — the page's words.
 * Today half only (plan D4): no FBA rule runs yet, so there is no run to log and no run log backend. The page says so in
 * the board's words, links to where a person's sends are (FBA shipments) and to FBA stock, and holds Export CSV.
 * Nothing is read and nothing is written. Framework-free (Node tests).
 */
import { comingLater } from '../../../_lib/heldWords'
import { LINKS } from '../fbaAutoModel'

export const RUNS_COPY = {
  title: 'Run log',
  subtitle: 'Every run, what it decided per SKU, and why. OBSERVE runs will log what they would have done.',
  rules: 'Rules',
  exportCsv: 'Export CSV',
  todayTitle: 'Today: there are no FBA runs',
  todayText: 'Nothing runs on a schedule. What a person sent is in FBA shipments; Amazon’s FBA stock, as Nexus last read it, is in Stock › Amazon FBA.',
  count: 'No runs',
  foot: 'Runs will be kept 90 days.',
  emptyTitle: 'No runs yet',
  emptyText: 'FBA rules come later; until then no run is made. FBA shipments shows what a person sent.',
  fbaShipments: 'FBA shipments',
  fbaStock: 'FBA stock',
} as const

export const RUNS_HELD = {
  exportCsv: comingLater('the run log is built with the FBA rules; there is no run to export yet'),
} as const

export const RUNS_LINKS = {
  rules: LINKS.home,
  fbaShipments: LINKS.fbaShipments,
  fbaStock: LINKS.stockFba,
} as const
