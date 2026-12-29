/**
 * Outbound › Analytics — the numbers of the page as one file (Export CSV). Pure: the Node tests read it.
 *
 * One row for each thing the page shows, the column "Part" says from which card it is: all shipments, a day, a time to ship, a
 * carrier, a channel, a market, a source of label costs, a person who packed. The names are the page's own words; the numbers are
 * the server's, plain (12.50, not "€12.50"), so a spreadsheet can add them. A number that is not known is an empty cell, never 0.
 *
 * What labels cost has three columns of its own. A person who may not see that gets a file without them.
 */
import type { CsvColumn } from '@/design-system/grid'
import {
  busiestFirst, bucketRows, carrierRows, channelWords, costView, labelCostsHidden, onTimeView, packerRows, type AnalyticsAnswer,
} from './analyticsModel'

export interface CsvRow {
  part: string
  name: string
  shipped: number
  onTime?: number
  late?: number
  /** Total label cost, in cents. */
  cost?: number | null
  /** The shipments that carry one: the average is over these. */
  withCost?: number
  medianHours?: number | null
  averageHours?: number | null
  packMinutes?: number | null
}

export function csvRows(a: AnalyticsAnswer): CsvRow[] {
  const byId = <T,>(rows: readonly T[], id: (row: T) => string) => new Map(rows.map((row) => [id(row), row]))
  const carriers = byId(a.byCarrier, (c) => c.carrierCode)
  const markets = byId(a.byMarketplaceSLA, (m) => `${m.channel}:${m.marketplace ?? '?'}`)
  const sources = byId(a.cost.bySource, (c) => c.source)
  const packers = byId(a.byPicker, (p) => p.operator)
  return [
    { part: 'All', name: `${a.trend.length} days`, shipped: a.totals.shipped, onTime: a.sla.onTime, late: a.sla.late, cost: a.totals.totalCostCents, withCost: a.cost.coverage.withCost, medianHours: a.timeToShipHours.median },
    ...a.trend.map((d) => ({ part: 'Day', name: d.date, shipped: d.ships, onTime: d.onTime, late: d.late, cost: d.costCents, withCost: d.costCount, medianHours: d.medianHours })),
    ...bucketRows(a).map((b) => ({ part: 'Time to ship', name: b.label, shipped: b.value })),
    ...carrierRows(a).map((r) => { const c = carriers.get(r.id)!; return { part: 'Carrier', name: r.name, shipped: c.count, onTime: c.onTimeCount, late: c.lateCount, cost: c.totalCostCents, withCost: c.costCount } }),
    ...busiestFirst(a.byChannelSLA, (c) => c.count, (c) => c.channel).map((c) => ({ part: 'Channel', name: channelWords(c.channel), shipped: c.count, onTime: c.onTimeCount, late: c.lateCount, averageHours: c.avgTimeToShipHours })),
    ...onTimeView(a).markets.map((r) => { const m = markets.get(r.id)!; return { part: 'Market', name: r.name, shipped: m.count, onTime: m.onTimeCount, late: m.lateCount } }),
    ...costView(a).rows.map((r) => { const c = sources.get(r.id)!; return { part: 'Label cost by source', name: `${r.word}${r.estimated ? ' (estimated)' : ''}`, shipped: c.count, cost: c.totalCostCents, withCost: c.count } }),
    ...packerRows(a).map((r) => { const p = packers.get(r.id)!; return { part: 'Packed by', name: r.name, shipped: p.count, packMinutes: p.medianCycleMinutes } }),
  ]
}

const money = (cents: number) => (cents / 100).toFixed(2)
/** Why the button waits; null: the file can be made. */
export function exportHeld(a: AnalyticsAnswer | null, failed: boolean): string | null {
  if (!a) return failed ? 'The numbers could not be read' : 'Reading the numbers…'
  return a.totals.shipped === 0 ? 'Nothing shipped in this window' : null
}

const tenth = (n: number | null | undefined) => (n == null ? '' : n.toFixed(1))

export function csvColumns(a: AnalyticsAnswer): CsvColumn<CsvRow>[] {
  return [
    { header: 'Part', value: (r) => r.part },
    { header: 'Name', value: (r) => r.name },
    { header: 'Shipped', value: (r) => r.shipped },
    { header: 'On time', value: (r) => r.onTime ?? '' },
    { header: 'Late', value: (r) => r.late ?? '' },
    { header: 'Late rate (%)', value: (r) => { const n = (r.onTime ?? 0) + (r.late ?? 0); return n > 0 ? (((r.late ?? 0) / n) * 100).toFixed(1) : '' } },
    { header: 'Time to ship, median (hours)', value: (r) => tenth(r.medianHours) },
    { header: 'Time to ship, average (hours)', value: (r) => tenth(r.averageHours) },
    { header: 'Created to packed, median (minutes)', value: (r) => (r.packMinutes == null ? '' : Math.round(r.packMinutes)) },
    ...(labelCostsHidden(a) ? [] : [
      { header: 'Shipments with a label cost', value: (r: CsvRow) => r.withCost ?? '' },
      { header: 'Label cost (EUR)', value: (r: CsvRow) => (r.cost != null && r.withCost ? money(r.cost) : '') },
      { header: 'Average label cost (EUR)', value: (r: CsvRow) => (r.cost != null && r.withCost ? money(r.cost / r.withCost) : '') },
    ]),
  ]
}
