/** Buying — the Order window without its drawing: what is typed, why a button is grey, what goes to the server. Pure. */
import { amount, currencyName, plural, shortDay, toEuro } from './buyingWords'
import { piecesOf, totalOf } from './sizeModel'
import type { Cents, Plan, PlanBlock, Rate } from './types'

/** Another place than the warehouse, as it stands on the order (the old form's fields). */
export interface OtherPlace { company?: string; contactName?: string; addressLines?: string[]; postalCode?: string; city?: string; country?: string; phone?: string; instructions?: string }
export interface OrderBlock extends Omit<PlanBlock, 'shipToAddress'> { place: OtherPlace | null; again?: boolean }
export type OrderSource = 'SUGGESTIONS' | 'SUPPLIER' | 'REPEAT' | 'HAND'

const placeIn = (v: unknown): OtherPlace | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as OtherPlace) : null)
export const blockOf = ({ shipToAddress, ...b }: PlanBlock): OrderBlock => ({ ...b, place: placeIn(shipToAddress) })

export const blockTotal = (b: OrderBlock): Cents => {
  const table = totalOf(b.rows)
  let sum = table
  for (const l of b.loose) sum = sum === undefined || l.unitCostCents === undefined ? undefined : sum === null || l.unitCostCents === null ? null : sum + l.quantity * l.unitCostCents
  return sum
}
export const blockPieces = (b: OrderBlock) => piecesOf(b.rows) + b.loose.reduce((n, l) => n + l.quantity, 0)
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The approval limit, the way the server counts it: no rate for the currency also needs the yes. */
export function needsYes(b: OrderBlock, limit: Plan['limit'], rates: readonly Rate[]): boolean {
  if (limit.mayApprove) return false
  if (limit.always) return true
  if (limit.euroCents == null) return false
  const euro = toEuro(blockTotal(b), b.currency, rates)
  return euro == null || euro > limit.euroCents
}
export const personWords = (address: string | null) => address || 'a person with that right'

/** Why nothing can be ordered yet; null: go. */
export function whyNot(blocks: readonly OrderBlock[], action: 'send' | 'draft'): string | null {
  if (!blocks.length) return 'Pick a supplier and a product first'
  const empty = blocks.find((b) => !blockPieces(b))
  if (empty) return blocks.length === 1 ? 'Type how many pieces first' : `${empty.supplier.name} has no pieces: type them, or leave it out`
  const mail = blocks.find((b) => b.emailTo && !EMAIL.test(b.emailTo.trim()))
  if (mail) return `Look at the e-mail address for ${mail.supplier.name}`
  if (action === 'draft') return null
  const date = blocks.find((b) => !b.date)
  if (date) return blocks.length === 1 ? 'Set the day first' : `Set the day for ${date.supplier.name} first`
  return null
}

const clean = (p: OtherPlace): Record<string, unknown> | null => {
  const out: Record<string, unknown> = {}
  for (const [field, v] of Object.entries(p)) {
    if (Array.isArray(v)) { const lines = v.map((l) => l.trim()).filter(Boolean); if (lines.length) out[field] = lines } else if (typeof v === 'string' && v.trim()) out[field] = v.trim()
  }
  return Object.keys(out).length ? out : null
}
/** What `/place` takes. A hidden or unknown price is not sent: the server puts the supplier's price. */
export function placeBody(blocks: readonly OrderBlock[], action: 'send' | 'draft', source: OrderSource) {
  return {
    action, source,
    blocks: blocks.map((b) => ({
      key: b.key, supplierId: b.supplier.id, ...(b.order ? { orderId: b.order.id, version: b.order.version } : {}), ...(b.again ? { again: true } : {}),
      warehouseId: b.warehouseId, date: b.date, emailTo: b.emailTo?.trim() || null, language: b.language, notes: b.notes?.trim() || null, shipToAddress: b.place ? clean(b.place) : null,
      lines: b.rows.flatMap((r) => r.cells.filter((c) => c.quantity > 0).map((c) => {
        const cost = r.costPerSize ? c.unitCostCents : r.unitCostCents ?? c.unitCostCents
        return { productId: c.productId, sku: c.sku, quantity: c.quantity, ...(cost == null ? {} : { unitCostCents: cost }), ...(c.note === undefined ? {} : { note: c.note }) }
      })),
    })),
  }
}
/** "€1 = $1.08 · rate of 24 Dec": the rates of the currencies on screen. */
export function rateWords(rates: readonly Rate[], ratesOf: string | null, currencies: readonly string[], now?: Date): string {
  const used = [...new Set(currencies)].filter((c) => c !== 'EUR')
  const known = used.flatMap((c) => { const rate = rates.find((r) => r.currency === c)?.perEuro; return rate ? [`€1 = ${amount(Math.round(rate * 100), c)}`] : [] })
  const missing = used.filter((c) => !rates.find((r) => r.currency === c)?.perEuro)
  return [...known, ...(known.length && ratesOf ? [`rate of ${shortDay(ratesOf, now)}`] : []), ...(missing.length ? [`no rate for ${missing.map(currencyName).join(', ')}`] : [])].join(' · ')
}
export const togetherWords = (blocks: readonly OrderBlock[], rates: readonly Rate[]): Cents => {
  let sum = 0
  for (const b of blocks) { const e = toEuro(blockTotal(b), b.currency, rates); if (e === undefined) return undefined; if (e === null) return null; sum += e }
  return sum
}
export const suppliersWords = (n: number) => plural(n, 'supplier')

/** "Lines from a file": a sheet whose head names the product and the pieces (one word of these in any language we see). */
const HEADS = { sku: /^(sku|supplier ?sku|item|article|art\.?|codice|cod\.?|articolo|reference|ref\.?|product ?code|编号|货号)$/i, quantity: /^(quantity|qty|pieces|pcs|q\.?t[aà]'?|quantit[aà]|pezzi|数量)$/i, cost: /^(unit ?cost|cost|price|unit ?price|prezzo|costo|单价|价格)$/i }
export function linesOfSheet(sheet: ReadonlyArray<ReadonlyArray<string>>, cents: (text: string) => number | null | undefined): { lines: Array<{ sku: string; quantity: number; unitCostCents?: number | null }>; problem: string | null } {
  const at = sheet.slice(0, 20).findIndex((r) => r.some((c) => HEADS.sku.test(c.trim())) && r.some((c) => HEADS.quantity.test(c.trim())))
  if (at < 0) return { lines: [], problem: 'The file needs a head with "SKU" and "Quantity".' }
  const col = (re: RegExp) => sheet[at].findIndex((c) => re.test(c.trim()))
  const [sku, quantity, cost] = [col(HEADS.sku), col(HEADS.quantity), col(HEADS.cost)]
  const lines = sheet.slice(at + 1).flatMap((r) => {
    const code = (r[sku] ?? '').trim(); const pieces = Number((r[quantity] ?? '').trim().replace(/[\s,.](?=\d{3}\b)/g, ''))
    if (!code || !Number.isFinite(pieces) || pieces <= 0) return []
    const price = cost >= 0 ? cents((r[cost] ?? '').replace(/[^\d.,-]/g, '')) : null
    return [{ sku: code, quantity: Math.floor(pieces), ...(typeof price === 'number' ? { unitCostCents: price } : {}) }]
  })
  return { lines, problem: lines.length ? null : 'No line with a SKU and a number of pieces was found.' }
}
