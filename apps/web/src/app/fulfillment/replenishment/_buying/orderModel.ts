/** Buying — the Order window without its drawing: what is typed, why a button is grey, what goes to the server. Pure. */
import { amount, currencyName, daysFromToday, plural, shortDay, toEuro } from './buyingWords'
import { typedCents, typedWhole } from '@/lib/typed-money'
import { costOf, noPriceWords, piecesOf, totalOf, unreadWords } from './sizeModel'
import type { Cents, Plan, PlanBlock, Rate, SizeRow } from './types'

/** Another place than the warehouse, as it stands on the order (the old form's fields). */
export interface OtherPlace { company?: string; contactName?: string; addressLines?: string[]; postalCode?: string; city?: string; country?: string; phone?: string; instructions?: string }
export interface OrderBlock extends Omit<PlanBlock, 'shipToAddress'> { place: OtherPlace | null; again?: boolean; /** The day the draft had when the window opened: an old one may stay on a draft. */ dateWas?: string | null; /** The address the window opened with: only then is an empty field a choice ("no mail"). */ emailWas?: string | null }
export type OrderSource = 'SUGGESTIONS' | 'SUPPLIER' | 'REPEAT' | 'HAND'

const placeIn = (v: unknown): OtherPlace | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as OtherPlace) : null)
export const blockOf = ({ shipToAddress, ...b }: PlanBlock): OrderBlock => ({ ...b, place: placeIn(shipToAddress), emailWas: b.emailTo, dateWas: b.date })

export const blockTotal = (b: OrderBlock): Cents => {
  const table = totalOf(b.rows)
  let sum = table
  for (const l of b.loose) sum = sum === undefined || l.unitCostCents === undefined ? undefined : sum === null || l.unitCostCents === null || l.noPrice ? null : sum + l.quantity * l.unitCostCents
  return sum
}
export const blockPieces = (b: OrderBlock) => piecesOf(b.rows) + b.loose.reduce((n, l) => n + l.quantity, 0)
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The approval limit, the way the server counts it: no rate for the currency, or no price, also needs the yes. Who may approve waits too: a second look, by one more press ("Say yes and send"). */
export function needsYes(b: OrderBlock, limit: Plan['limit'], rates: readonly Rate[]): boolean {
  if (limit.always) return true
  if (limit.euroCents == null) return false
  const euro = toEuro(blockTotal(b), b.currency, rates)
  return euro == null || euro > limit.euroCents
}
/** Why it waits for a second yes, and whose; null: it goes out with this press (or a price is missing, then it cannot go at all). */
export function yesWords(b: OrderBlock, limit: Plan['limit'], rates: readonly Rate[]): string | null {
  const total = blockTotal(b)
  if (!needsYes(b, limit, rates) || total === null) return null
  const who = limit.mayApprove ? 'it gets a second look, by one more press' : `${personWords(limit.askedPerson)} must say yes first`
  const why = limit.always ? 'Every order' : toEuro(total, b.currency, rates) == null ? `No rate for ${currencyName(b.currency)}` : `Over ${amount(limit.euroCents, 'EUR', 'auto')}`
  return `${why}: ${who}`
}
export const personWords = (address: string | null) => address || 'a person with that right'

/** "We want it by" is a day that is over: no supplier can keep it. null: fine, or no day at all. */
export const dayIsOver = (date: string | null | undefined, now = new Date()): string | null => (date && daysFromToday(date, now) < 0 ? `"We want it by" says ${shortDay(date, now)}, and that day is over. Set a new day first` : null)

/** Why nothing can be ordered yet; null: go. */
export function whyNot(blocks: readonly OrderBlock[], action: 'send' | 'draft', now = new Date()): string | null {
  if (!blocks.length) return 'Pick a supplier and a product first'
  const empty = blocks.find((b) => !blockPieces(b))
  if (empty) return blocks.length === 1 ? 'Type how many pieces first' : `${empty.supplier.name} has no pieces: type them, or leave it out`
  const unread = blocks.map((b) => unreadWords(b.rows)).find(Boolean)
  if (unread) return unread
  const mail = blocks.find((b) => b.emailTo && !EMAIL.test(b.emailTo.trim()))
  if (mail) return `Look at the e-mail address for ${mail.supplier.name}`
  // The server makes no new order for them, not even a draft.
  const paused = blocks.find((b) => !b.supplier.active && !b.order)
  if (paused) return `${paused.supplier.name} is paused: set them to Active in Suppliers first`
  // The server saves no new day that is over; a draft that waited too long keeps its old one until it is sent.
  const over = blocks.find((b) => dayIsOver(b.date, now) && (action === 'send' || !b.order || b.date?.slice(0, 10) !== b.dateWas?.slice(0, 10)))
  const overWords = over ? (blocks.length === 1 ? dayIsOver(over.date, now) : `${over.supplier.name}: ${dayIsOver(over.date, now)}`) : null
  if (action === 'draft') return overWords
  const date = blocks.find((b) => !b.date)
  if (date) return blocks.length === 1 ? 'Set the day first' : `Set the day for ${date.supplier.name} first`
  if (overWords) return overWords
  return blocks.map((b) => noPriceWords(b.rows) ?? looseWords(b)).find(Boolean) ?? null
}
const looseWords = (b: OrderBlock) => { const l = b.loose.find((x) => x.noPrice); return l ? (b.order ? `${l.sku} has no price yet. Open the order and type it` : `Type the price of ${l.sku} first, or take it out`) : null }
/** Lines without a product of ours: they go along with a new order; on a draft they stand already, and stay. */
const looseLines = (b: OrderBlock): SentLine[] => (b.order ? [] : b.loose.map((l) => ({ productId: null, sku: l.sku, quantity: l.quantity, ...(l.freeOfCharge ? { freeOfCharge: true } : l.unitCostCents ? { unitCostCents: l.unitCostCents } : {}) })))
export const typeLooseCost = (b: OrderBlock, at: number, text: string): OrderBlock['loose'] => { const cents = typedCents(text) || null; return b.loose.map((l, i) => (i === at ? { ...l, costTyped: text, unitCostCents: cents, noPrice: !cents, freeOfCharge: false } : l)) }

/** The lines as the server takes them. A price that is hidden from this person is not sent: the server keeps the stored one. One that is not known (or was emptied) goes as 0: that is "not known" there too, never free. */
export interface SentLine { productId: string | null; sku: string; quantity: number; freeOfCharge?: boolean; unitCostCents?: number; note?: string | null }
export const linesOf = (rows: readonly SizeRow[]): SentLine[] => rows.flatMap((r) => r.cells.filter((c) => c.quantity > 0).map((c) => {
  const cost = costOf(r, c)
  return { productId: c.productId, sku: c.sku, quantity: c.quantity, ...(c.freeOfCharge ? { freeOfCharge: true } : { ...(c.freeOfCharge === false ? { freeOfCharge: false } : {}), ...(cost === undefined ? {} : { unitCostCents: cost ?? 0 }) }), ...(c.note === undefined ? {} : { note: c.note }) }
}))

const clean = (p: OtherPlace): Record<string, unknown> | null => {
  const out: Record<string, unknown> = {}
  for (const [field, v] of Object.entries(p)) {
    if (Array.isArray(v)) { const lines = v.map((l) => l.trim()).filter(Boolean); if (lines.length) out[field] = lines } else if (typeof v === 'string' && v.trim()) out[field] = v.trim()
  }
  return Object.keys(out).length ? out : null
}
/** What `/place` takes. */
export function placeBody(blocks: readonly OrderBlock[], action: 'send' | 'draft', source: OrderSource) {
  return {
    action, source,
    blocks: blocks.map((b) => ({
      key: b.key, supplierId: b.supplier.id, ...(b.order ? { orderId: b.order.id, version: b.order.version } : {}), ...(b.again ? { again: true } : {}),
      warehouseId: b.warehouseId, date: b.date, emailTo: b.emailTo?.trim() || (b.emailWas == null ? null : ''), language: b.language, notes: b.notes?.trim() || null, shipToAddress: b.place ? clean(b.place) : null,
      lines: [...linesOf(b.rows), ...looseLines(b)],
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
export interface SheetLines { lines: Array<{ sku: string; quantity: number; unitCostCents?: number | null }>; /** Lines with a SKU that were left out, and prices that were: "SKU-1: 12,5 pieces". */ notRead: string[]; problem: string | null }
export function linesOfSheet(sheet: ReadonlyArray<ReadonlyArray<string>>, cents: (text: string) => number | null | undefined): SheetLines {
  const at = sheet.slice(0, 20).findIndex((r) => r.some((c) => HEADS.sku.test(c.trim())) && r.some((c) => HEADS.quantity.test(c.trim())))
  if (at < 0) return { lines: [], notRead: [], problem: 'The file needs a head with "SKU" and "Quantity".' }
  const col = (re: RegExp) => sheet[at].findIndex((c) => re.test(c.trim()))
  const [sku, quantity, cost] = [col(HEADS.sku), col(HEADS.quantity), col(HEADS.cost)]
  const notRead: string[] = []
  const lines = sheet.slice(at + 1).flatMap((r) => {
    const code = (r[sku] ?? '').trim(); const typed = (r[quantity] ?? '').trim(); const pieces = typedWhole(typed)
    if (!code || pieces === null || pieces === 0) return []
    if (pieces === undefined) { notRead.push(`${code}: "${typed}" is no number of pieces`); return [] }
    const priceText = cost >= 0 ? (r[cost] ?? '').replace(/[^\d.,-]/g, '') : ''
    const price = cost >= 0 ? cents(priceText) : null
    if (price === undefined) notRead.push(`${code}: the price "${priceText}" was not read`)
    return [{ sku: code, quantity: pieces, ...(price ? { unitCostCents: price } : {}) }]
  })
  return { lines, notRead, problem: lines.length ? null : 'No line with a SKU and a number of pieces was found.' }
}
const some = (all: readonly string[]) => `${all.slice(0, 6).join(', ')}${all.length > 6 ? ` and ${all.length - 6} more` : ''}`
/** What of a file did not get into the table. */
export const leftOut = (notFound: readonly string[], notRead: readonly string[]): string | null => {
  const words = [notFound.length ? `Not found: ${some(notFound)}.` : '', notRead.length ? `Not read: ${some(notRead)}.` : ''].filter(Boolean)
  return words.length ? `${words.join(' ')} The other lines are in the table.` : null
}
