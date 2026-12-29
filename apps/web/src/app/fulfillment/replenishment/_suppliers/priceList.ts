/** Suppliers — a price list (a sheet with a head) to rows, and what it changes for one supplier. Pure. */
import { typedWhole } from '@/lib/typed-money'
import { readCsv } from '../_buying/sheetFile'
import type { SupplierProductRow } from './supplierTypes'

export interface PriceListRow {
  supplierName?: string
  sku?: string
  supplierSku?: string
  costEur?: string
  costCents?: string
  currencyCode?: string
  moq?: string
  casePack?: string
  leadTimeDaysOverride?: string
  productionTimeDaysOverride?: string
  productionUnitsPerDayOverride?: string
  shippingTimeDaysOverride?: string
  isPrimary?: boolean
}
/** Heads as people write them, without spaces and in small letters. `costEur` is the price in the supplier's own currency. */
const HEADS: Record<string, keyof PriceListRow> = {
  sku: 'sku', oursku: 'sku', codice: 'sku', article: 'sku', articolo: 'sku', item: 'sku', 'suppliersku': 'supplierSku', theirnumber: 'supplierSku', suppliercode: 'supplierSku', codicefornitore: 'supplierSku', styleno: 'supplierSku',
  suppliername: 'supplierName', supplier: 'supplierName', fornitore: 'supplierName', cost: 'costEur', costeur: 'costEur', price: 'costEur', unitprice: 'costEur', unitcost: 'costEur', prezzo: 'costEur', costo: 'costEur', costcents: 'costCents',
  currency: 'currencyCode', currencycode: 'currencyCode', valuta: 'currencyCode', moq: 'moq', minimum: 'moq', minimo: 'moq', casepack: 'casePack', carton: 'casePack', pcscarton: 'casePack', leadtime: 'leadTimeDaysOverride', leadtimedaysoverride: 'leadTimeDaysOverride', days: 'leadTimeDaysOverride',
  productiontime: 'productionTimeDaysOverride', productiondays: 'productionTimeDaysOverride', productionrate: 'productionUnitsPerDayOverride', unitsperday: 'productionUnitsPerDayOverride', shippingtime: 'shippingTimeDaysOverride', shippingdays: 'shippingTimeDaysOverride', primary: 'isPrimary', isprimary: 'isPrimary', main: 'isPrimary',
}
const key = (h: string): keyof PriceListRow | undefined => HEADS[h.toLowerCase().replace(/[^a-z]/g, '')]

/** The rows of a sheet. The head may stand under a title. `supplierName` names the supplier of a row: the server gives the row to them. */
export function rowsOfSheet(sheet: ReadonlyArray<ReadonlyArray<string>>): PriceListRow[] {
  const at = sheet.slice(0, 20).findIndex((r) => { const keys = r.map(key); return keys.includes('sku') || (keys.includes('supplierSku') && (keys.includes('costEur') || keys.includes('costCents'))) })
  if (at < 0) return []
  const keys = sheet[at].map(key)
  return sheet.slice(at + 1).flatMap((cells) => {
    const row: PriceListRow = {}
    keys.forEach((k, i) => { if (!k) return; const v = (cells[i] ?? '').trim(); if (k === 'isPrimary') row.isPrimary = /^(1|true|yes|y|si|sì)$/i.test(v); else row[k] ??= v })
    return row.sku || row.supplierSku ? [row] : []
  })
}
export const parsePriceList = (text: string): PriceListRow[] => rowsOfSheet(readCsv(text))

/** Numbers as the grids read them, before a line goes to the server: "1.200" for a price reads two ways, so that line stays here and is named. */
export function readyRows(rows: readonly PriceListRow[], cents: (text: string) => number | null | undefined): { rows: PriceListRow[]; notRead: string[] } {
  const notRead: string[] = []
  const ready = rows.flatMap((r) => {
    const { costEur, ...row } = r
    const text = (costEur ?? '').replace(/[^\d.,-]/g, '')
    const cost = row.costCents ? undefined : cents(text)
    if (text && !row.costCents && cost === undefined) { notRead.push(`${r.sku || r.supplierSku}: "${(costEur ?? '').trim()}" is not read as a price`); return [] }
    const whole = Object.fromEntries((['moq', 'casePack'] as const).flatMap((k) => { const n = typedWhole(row[k] ?? ''); return typeof n === 'number' ? [[k, String(n)]] : [] }))
    return [{ ...row, ...whole, ...(cost ? { costCents: String(cost) } : {}) }]
  })
  return { rows: ready, notRead }
}

export interface PriceListMatch {
  /** Rows of our table whose cost is another one in the list, by the key of the row (or of the size). */
  changes: Array<{ productIds: string[]; label: string; fromCents: number | null; toCents: number }>
  found: number
  lines: number
  /** SKUs in the list that this supplier does not make for us yet. */
  unknown: PriceListRow[]
  /** Lines of theirs whose price was not taken, and why. */
  notRead: string[]
}
/** The list beside what stands on the page: which costs differ, which lines are new. `currency`: the supplier's; a price in another one is never compared with it. */
export function compareList(list: readonly PriceListRow[], rows: readonly SupplierProductRow[], cents: (text: string) => number | null | undefined, currency?: string): PriceListMatch {
  const sizes = rows.flatMap((r) => r.each.map((e) => ({ r, e })))
  const [bySku, byTheirs] = [new Map(sizes.map((x) => [x.e.sku.toLowerCase(), x])), new Map(sizes.filter((x) => x.e.supplierSku).map((x) => [x.e.supplierSku!.toLowerCase(), x]))]
  // One number of theirs for a whole colour: the price counts for every size of it.
  const rowByTheirs = new Map(rows.filter((r) => r.theirNumber).map((r) => [r.theirNumber!.toLowerCase(), r]))
  const wanted = new Map<string, { label: string; from: number | null; to: number }>()
  const seen = new Set<string>(); const unknown: PriceListRow[] = []; const notRead: string[] = []; let found = 0
  for (const line of list) {
    const code = (line.sku ?? '').toLowerCase(); const theirs = (line.supplierSku ?? '').toLowerCase()
    const whole = rowByTheirs.get(theirs) ?? rowByTheirs.get(code)
    const one = bySku.get(code) ?? (whole ? undefined : byTheirs.get(theirs) ?? byTheirs.get(code))
    const mine = one ? [one] : whole ? whole.each.map((e) => ({ r: whole, e })) : []
    if (!mine.length) { unknown.push(line); continue }
    found += 1
    for (const m of mine) seen.add(m.r.key)
    const written = (line.costCents || line.costEur || '').trim(); const name = line.sku || line.supplierSku || ''
    if (!written) continue
    const money = line.currencyCode?.trim().toUpperCase()
    if (money && currency && money !== currency) { notRead.push(`${name}: the price is in ${money}, they sell in ${currency}`); continue }
    const to = line.costCents ? Math.round(Number(line.costCents)) : cents(written.replace(/[^\d.,-]/g, ''))
    if (typeof to !== 'number' || !Number.isFinite(to) || to <= 0) { notRead.push(`${name}: "${written}" is not read as a price`); continue }
    for (const m of mine) if (m.e.costCents !== to) wanted.set(m.e.productId, { label: [m.r.name, m.r.colour].filter(Boolean).join(', '), from: m.e.costCents ?? null, to })
  }
  // Sizes of one product with the same new price are one change.
  const changes: PriceListMatch['changes'] = []
  for (const [productId, w] of wanted) { const same = changes.find((c) => c.label === w.label && c.toCents === w.to && c.fromCents === w.from); if (same) same.productIds.push(productId); else changes.push({ productIds: [productId], label: w.label, fromCents: w.from, toCents: w.to }) }
  return { changes, found: seen.size, lines: found, unknown, notRead }
}
