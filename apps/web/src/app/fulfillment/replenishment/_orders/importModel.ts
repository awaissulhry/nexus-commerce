/**
 * Purchase orders — a file with several orders: plain heads ("Order, Supplier, SKU, Quantity") to the ones the server reads. Pure.
 *
 * Days go to the server one way only ("2027-04-03"). The file says itself whether the day or the month stands first: by a dot
 * ("3.4.2027"), or by one date that reads only one way ("15/03/2027"). When no date tells, the page asks. Pieces are whole numbers.
 * (Until 2026-12-25 "03/04/2027" was 4 March without a word, "1.200" pieces were 1, and no currency was euro.)
 */
import { amountError, typedWhole } from '@/lib/typed-money'

export interface ImportLine { sku: string; quantityOrdered: number; unitCostCents: number; error?: string }
export interface ImportGroup { groupKey: string; supplierName: string | null; supplierId: string | null; expectedDeliveryDate: string | null; /** null: the file has none and the supplier is not known. */ currencyCode: string | null; lines: ImportLine[]; groupErrors: string[]; /** Why no order can be made of it. */ blocked?: string }
export interface ImportPreview { groups: ImportGroup[]; totalRows: number; rejectedRows: number }

const HEADS: Array<[string, RegExp]> = [
  ['groupKey', /^(group ?key|order|order ?(no|number)|purchase ?order|po|po ?number|ordine)$/i], ['supplierName', /^(supplier|supplier ?name|fornitore)$/i], ['supplierId', /^supplier ?id$/i], ['warehouseCode', /^(warehouse|warehouse ?code|magazzino)$/i],
  ['expectedDeliveryDate', /^(expected ?delivery ?date|date|day|due|we want it by|consegna)$/i], ['currencyCode', /^(currency|currency ?code|valuta)$/i], ['sku', /^(sku|item|article|codice|articolo)$/i], ['supplierSku', /^(supplier ?sku|their ?number)$/i],
  ['quantityOrdered', /^(quantity ?ordered|quantity|qty|pieces|pezzi|quantit[aà])$/i], ['unitCostCents', /^unit ?cost ?cents$/i], ['cost', /^(cost|cost ?each|unit ?cost|price|prezzo|costo)$/i], ['lineNote', /^(line ?note|note|nota)$/i],
]
const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export type DayOrder = 'day' | 'month'
const MONTHS = ['jan|gen', 'feb', 'mar', 'apr', 'may|mag', 'jun|giu', 'jul|lug', 'aug|ago', 'sep|set', 'oct|ott', 'nov', 'dec|dic'].map((m) => new RegExp(`^(${m})`, 'i'))
const iso = (y: number, m: number, d: number): string | null => { const year = y < 100 ? 2000 + y : y; const at = new Date(Date.UTC(year, m - 1, d)); return m >= 1 && m <= 12 && at.getUTCDate() === d && at.getUTCMonth() === m - 1 ? at.toISOString().slice(0, 10) : null }
/** A day as the file has it: one reading, or two ("03/04/2027": by the day first, and by the month first). null: no day. */
export function readDay(text: string): { one: string } | { day: string; month: string } | null {
  const t = text.trim()
  const y = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(t)
  if (y) { const at = iso(+y[1], +y[2], +y[3]); return at ? { one: at } : null }
  const named = /^(\d{1,2})[ .-]+([A-Za-z]{3,})\.?[ .,-]+(\d{4}|\d{2})$/.exec(t)
  if (named) { const m = MONTHS.findIndex((re) => re.test(named[2])); const at = m < 0 ? null : iso(+named[3], m + 1, +named[1]); return at ? { one: at } : null }
  const p = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(t)
  if (!p) return null
  const [byDay, byMonth] = [iso(+p[4], +p[3], +p[1]), iso(+p[4], +p[1], +p[3])]
  if (p[2] === '.') return byDay ? { one: byDay } : null
  if (byDay && byMonth && byDay !== byMonth) return { day: byDay, month: byMonth }
  const at = byDay ?? byMonth
  return at ? { one: at } : null
}
/** What the file says itself: a date that reads one way only tells it for the others. null: no date tells, or they tell both. */
export function dayOrderOf(texts: readonly string[]): DayOrder | null {
  const said = new Set<DayOrder>()
  for (const text of texts) {
    if (/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(text.trim())) { said.add('day'); continue }
    const p = /^(\d{1,2})[-/](\d{1,2})[-/]\d{2,4}$/.exec(text.trim())
    if (p && +p[1] > 12 && +p[2] <= 12) said.add('day'); else if (p && +p[2] > 12 && +p[1] <= 12) said.add('month')
  }
  return said.size === 1 ? [...said][0] : null
}

export interface ServerCsv { csv: string; problem: string | null; /** A date that reads two ways, and nothing in the file tells which: the page asks. */ ask: { text: string; day: string; month: string } | null; /** Prices that were not taken: "SKU-1: 1.200 can be 1200 or 1,2." */ notRead: string[] }
/** The file as the server's CSV. A price becomes cents; an order without a number of its own is one for each supplier. `dayOrder`: what the person answered. */
export function toServerCsv(sheet: ReadonlyArray<ReadonlyArray<string>>, cents: (text: string) => number | null | undefined, dayOrder: DayOrder | null = null): ServerCsv {
  const none = (problem: string): ServerCsv => ({ csv: '', problem, ask: null, notRead: [] })
  const at = sheet.slice(0, 20).findIndex((r) => { const names = r.map((c) => HEADS.find(([, re]) => re.test(c.trim()))?.[0]); return names.includes('sku') && names.includes('quantityOrdered') })
  if (at < 0) return none('The file needs a head with "SKU" and "Quantity". Add "Supplier" and "Order" to make several orders.')
  const names = sheet[at].map((c) => HEADS.find(([, re]) => re.test(c.trim()))?.[0] ?? null)
  const keep = names.flatMap((n, i) => (n && n !== 'cost' && names.indexOf(n) === i ? [{ n, i }] : []))
  const cost = names.includes('unitCostCents') ? -1 : names.indexOf('cost')
  const group = names.indexOf('groupKey'); const supplier = names.indexOf('supplierName')
  const head = [...(group < 0 ? ['groupKey'] : []), ...keep.map((k) => k.n), ...(cost >= 0 ? ['unitCostCents'] : [])]
  const body = sheet.slice(at + 1).filter((r) => r.some((c) => c.trim()))
  if (!body.length) return none('The file has a head, but no lines.')
  const day = names.indexOf('expectedDeliveryDate')
  const days = day < 0 ? [] : body.map((r) => (r[day] ?? '').trim()).filter(Boolean)
  const order = dayOrder ?? dayOrderOf(days)
  const open = order ? undefined : days.find((t) => { const d = readDay(t); return d && 'day' in d })
  if (open) { const d = readDay(open) as { day: string; month: string }; return { csv: '', problem: null, ask: { text: open, ...d }, notRead: [] } }
  const notRead: string[] = []
  const value = (name: string, text: string) => {
    if (name === 'quantityOrdered') return String(typedWhole(text) ?? text)
    // What is no day goes as it stands: the server says so beside the order.
    if (name === 'expectedDeliveryDate') { const d = readDay(text); return !d ? text : 'one' in d ? d.one : d[order!] }
    return text
  }
  const priceOf = (r: ReadonlyArray<string>) => {
    const text = (r[cost] ?? '').replace(/[^\d.,-]/g, ''); const price = cents(text)
    if (price === undefined) notRead.push(`${(r[names.indexOf('sku')] ?? '').trim()}: ${amountError(text)}`)
    return String(price ?? 0)
  }
  const rows = body.map((r) => [
    ...(group < 0 ? [supplier >= 0 ? (r[supplier] ?? '').trim() || 'Order 1' : 'Order 1'] : []), ...keep.map((k) => value(k.n, (r[k.i] ?? '').trim())), ...(cost >= 0 ? [priceOf(r)] : []),
  ])
  return { csv: [head, ...rows].map((r) => r.map(cell).join(',')).join('\n'), problem: null, ask: null, notRead }
}
export const goodLines = (g: ImportGroup) => g.lines.filter((l) => !l.error)
export const canMake = (p: ImportPreview) => p.groups.filter((g) => !g.blocked && goodLines(g).length > 0)
/** The server's words, in plain ones. */
export const problemWords = (text: string) => text.replace(/PO will be created without a supplier\./, 'the order is made without a supplier.').replace('sku required', 'no SKU').replace('quantityOrdered must be ≥ 1', 'no whole number of pieces').replace(/Invalid expectedDeliveryDate/, 'This is not a day:').replace(/Unknown warehouse code/, 'Warehouse not known:').replace(/Unknown supplier/, 'Supplier not known:')
export const SAMPLE = 'Order,Supplier,SKU,Quantity,Cost,Currency,Date,Note\n1,Supplier A,SKU-001,50,12.00,EUR,2027-03-15,One size per carton\n1,Supplier A,SKU-002,30,15.00,EUR,2027-03-15,\n2,Supplier B,SKU-010,100,22.00,USD,2027-04-01,'
