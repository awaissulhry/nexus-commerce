/**
 * RunwayChart (Outbound visual pass D5) — an entry point of its own (no charts barrel). Import this folder
 * (`@/design-system/charts/runway` in the web).
 */
export { RunwayChart, type RunwayChartProps } from './RunwayChart'
export { RUNWAY_LABELS, type RunwayLabels } from './RunwayLabels'
export {
  bandAt, coverDay, drawdown, moveCursor, runwayView, unitsFor, xPct, yPct,
  type RunwayBand, type RunwayInput, type RunwayTone, type RunwayView,
} from './runwayModel'
