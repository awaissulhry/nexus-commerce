/**
 * Amazon's two lists about our pieces, as pure functions.
 *
 *   GET_LEDGER_SUMMARY_VIEW_DATA (aggregateByLocation = FC, aggregatedByTimePeriod = DAILY)
 *       one line per day, SKU, condition and centre: the balance at the start, what came and went, the balance at the end
 *   GET_FBA_INVENTORY_PLANNING_DATA
 *       one line per SKU: pieces by days at Amazon
 *
 * The ledger is summed line by line (a big account's file is never held twice). A file whose columns Nexus does not know is
 * refused with their names: a wrong column would be a wrong number.
 */

export interface LedgerRow {
  month: string
  sku: string
  fnsku: string
  asin: string | null
  disposition: string
  centre: string
  startBalance: number; endBalance: number; inTransit: number
  receipts: number; customerShipments: number; customerReturns: number; vendorReturns: number; transfers: number
  found: number; lost: number; damaged: number; disposed: number; otherEvents: number; unknownEvents: number
  /** YYYY-MM-DD of the last line in the sum; `endBalance` and `inTransit` are of that day. */
  throughDay: string
}

/** Our field → Amazon's column. */
const SUMS = {
  receipts: 'receipts', customerShipments: 'customer shipments', customerReturns: 'customer returns', vendorReturns: 'vendor returns',
  transfers: 'warehouse transfer in/out', found: 'found', lost: 'lost', damaged: 'damaged', disposed: 'disposed',
  otherEvents: 'other events', unknownEvents: 'unknown events',
} as const
type Sum = keyof typeof SUMS
/** Without these a number would be missing in silence. */
const NEEDED = ['date', 'msku', 'disposition', 'starting warehouse balance', 'ending warehouse balance', 'receipts', 'customer shipments', 'found', 'lost', 'damaged']

const cells = (line: string) => line.split('\t').map((c) => c.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"').trim())
const whole = (v: string | undefined) => { const n = Number((v ?? '').replace(/[^\d-]/g, '')); return Number.isFinite(n) ? n : 0 }
const two = (n: number) => String(n).padStart(2, '0')

type DayOf = (raw: string) => string | null
const iso: DayOf = (raw) => /^(\d{4})-(\d{2})-(\d{2})/.exec(raw)?.[0] ?? null
const slashed = (monthFirst: boolean): DayOf => (raw) => {
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(raw)
  if (!m) return null
  const [month, day] = monthFirst ? [Number(m[1]), Number(m[2])] : [Number(m[2]), Number(m[1])]
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${m[3]}-${two(month)}-${two(day)}` : null
}

function* linesIn(text: string): Generator<string> {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (at < text.length) {
    const end = text.indexOf('\n', at)
    const line = text.slice(at, end < 0 ? text.length : end).replace(/\r$/, '')
    if (line.trim()) yield line
    if (end < 0) return
    at = end + 1
  }
}

/** Does the month stand first (12/27/2026)? The first line whose day can be read in one way only says it; none: Amazon's usual way. */
function wayOf(text: string, dateCol: number, inside: (day: string | null) => boolean): DayOf {
  const lines = linesIn(text)
  lines.next()
  for (const line of lines) {
    const raw = cells(line)[dateCol] ?? ''
    if (iso(raw)) return iso
    const usual = inside(slashed(true)(raw))
    if (usual !== inside(slashed(false)(raw))) return slashed(usual)
  }
  return slashed(true)
}

/**
 * The ledger summed per month. `window`: the days that were asked for (YYYY-MM-DD). Amazon writes 12/27/2026; whether the month
 * stands first is read from the file itself: the way in which its days fall into the window.
 */
export function parseLedger(text: string, window: { from: string; to: string }): LedgerRow[] {
  const lines = linesIn(text)
  const first = lines.next()
  if (first.done) return []
  const head = cells(first.value).map((c) => c.toLowerCase())
  const missing = NEEDED.filter((c) => !head.includes(c))
  if (missing.length) throw new Error(`Amazon's ledger has columns that Nexus does not know (missing: ${missing.join(', ')}). Nothing was read.`)
  const col = (name: string) => head.indexOf(name)
  const at = { date: col('date'), sku: col('msku'), fnsku: col('fnsku'), asin: col('asin'), disposition: col('disposition'), centre: col('location'), start: col('starting warehouse balance'), end: col('ending warehouse balance'), transit: col('in transit between warehouses') }
  const sums = (Object.entries(SUMS) as Array<[Sum, string]>).map(([key, name]) => [key, col(name)] as const).filter(([, i]) => i >= 0)

  const inside = (day: string | null) => day !== null && day >= window.from && day <= window.to
  const dayOf = wayOf(text, at.date, inside)
  const rows = new Map<string, LedgerRow & { firstDay: string }>()
  for (const line of lines) {
    const c = cells(line)
    const day = dayOf(c[at.date] ?? '')
    const sku = c[at.sku] ?? ''
    if (!day || !inside(day) || !sku) continue
    const month = day.slice(0, 7)
    const disposition = (c[at.disposition] ?? '').toUpperCase().replace(/[\s-]+/g, '_') || 'SELLABLE'
    const fnsku = at.fnsku >= 0 ? c[at.fnsku] ?? '' : ''
    const centre = at.centre >= 0 ? c[at.centre] ?? '' : ''
    const key = [month, sku, fnsku, disposition, centre].join('\u0000')
    let row = rows.get(key)
    if (!row) {
      row = {
        month, sku, fnsku, asin: (at.asin >= 0 && c[at.asin]) || null, disposition, centre, startBalance: whole(c[at.start]), endBalance: 0, inTransit: 0,
        receipts: 0, customerShipments: 0, customerReturns: 0, vendorReturns: 0, transfers: 0, found: 0, lost: 0, damaged: 0, disposed: 0, otherEvents: 0, unknownEvents: 0,
        throughDay: '', firstDay: day,
      }
      rows.set(key, row)
    }
    for (const [name, i] of sums) row[name] += whole(c[i])
    if (day < row.firstDay) { row.firstDay = day; row.startBalance = whole(c[at.start]) }
    if (day >= row.throughDay) { row.throughDay = day; row.endBalance = whole(c[at.end]); row.inTransit = at.transit >= 0 ? whole(c[at.transit]) : 0 }
  }
  return [...rows.values()].map(({ firstDay: _firstDay, ...r }) => r)
}

export interface AgedRow { sku: string; asin: string | null; days0to90: number; days91to180: number; days181to270: number; days271to365: number; days365plus: number }

/** Pieces by days at Amazon, one row per SKU (a SKU with two conditions is summed). */
export function parseAged(text: string): AgedRow[] {
  const lines = linesIn(text)
  const first = lines.next()
  if (first.done) return []
  const head = cells(first.value).map((c) => c.toLowerCase())
  const need = ['sku', 'inv-age-0-to-90-days', 'inv-age-91-to-180-days', 'inv-age-181-to-270-days', 'inv-age-271-to-365-days']
  const old = ['inv-age-365-plus-days'], split = ['inv-age-366-to-455-days', 'inv-age-456-plus-days']
  const over = old.every((c) => head.includes(c)) ? old : split
  const missing = [...need, ...over].filter((c) => !head.includes(c))
  if (missing.length) throw new Error(`Amazon's list of ages has columns that Nexus does not know (missing: ${missing.join(', ')}). Nothing was read.`)
  const value = (c: string[], name: string) => Math.max(0, whole(c[head.indexOf(name)]))
  const rows = new Map<string, AgedRow>()
  for (const line of lines) {
    const c = cells(line)
    const sku = c[head.indexOf('sku')] ?? ''
    if (!sku) continue
    const row = rows.get(sku) ?? { sku, asin: c[head.indexOf('asin')] || null, days0to90: 0, days91to180: 0, days181to270: 0, days271to365: 0, days365plus: 0 }
    row.days0to90 += value(c, need[1]!)
    row.days91to180 += value(c, need[2]!)
    row.days181to270 += value(c, need[3]!)
    row.days271to365 += value(c, need[4]!)
    row.days365plus += over.reduce((n, name) => n + value(c, name), 0)
    rows.set(sku, row)
  }
  return [...rows.values()]
}
