/**
 * The files of a year for the accountant: one ZIP with eight lists (CSV), the same lists in one Excel file, and a page of words.
 * Pure: it writes what was kept (year-end-moment.ts) and reads no database, so the ZIP of a year is the same on every later day.
 *
 *   1 what each product costs   2 goods at Amazon   3 Amazon's own numbers   4 the value   5 pieces per place
 *   6 the cost layers behind the value   7 the layers against the shelves   8 goods on the way
 *
 * What nobody knows, or nobody kept, is an empty field and has its line in the words; it is never 0. A list that this year does not
 * hold (it was saved before 29 December 2026) is not in the ZIP, and the words say so.
 */
import JSZip from 'jszip'
import { csvDocument, forExcel, textCell } from '../../lib/csv.js'
import { dayAndHour } from '../numbers/period.js'
import type { AmazonGoods, LayerCheck } from '../year-end-check.js'
import { homeRow } from './amazon-own-rows.js'
import type { KeptProduct, YearEndFiles } from './year-end-moment.js'
import type { YearEndValuation } from './year-end-sum.js'

export interface KeptYear {
  year: number
  business: string
  /** NOW = the year is not over: the numbers of this moment, only to look at. */
  source: 'KEPT' | 'NOW'
  /** When the sum was saved (ISO), and by whom, in words; null = nobody kept it. */
  savedAt: string
  savedBy: string | null
  notes: string | null
  timeZone: string
  /** The first moment after the year. */
  yearEnds: string
  valuation: YearEndValuation
  layerCheck: LayerCheck | null
  amazonFba: AmazonGoods | null
  files: YearEndFiles | null
}

type Kind = 'text' | 'pieces' | 'eur' | 'eur4' | 'rate'
/** `eur` holds cents, `eur4` euro. */
type Cell = string | number | null
export interface YearEndList {
  no: number
  name: string
  title: string
  /** One line for the words: what stands in it. */
  about: string
  columns: Array<{ head: string; kind: Kind }>
  rows: Cell[][]
}
/** A list this year cannot give, and why. */
export interface NotHere { no: number; title: string; why: string }

const text = (head: string) => ({ head, kind: 'text' as const })
const pieces = (head: string) => ({ head, kind: 'pieces' as const })
const eur = (head: string) => ({ head, kind: 'eur' as const })

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const dayWords = (iso: string, timeZone: string) => { const [y, m, d] = dayAndHour(new Date(iso), timeZone).day.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}` }
const clock = (iso: string, timeZone: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })
/** "1 January 2027, 00:00" */
export const momentWords = (iso: string, timeZone: string) => `${dayWords(iso, timeZone)}, ${clock(iso, timeZone)}`
const count = (n: number) => n.toLocaleString('en-GB')
const euroWords = (cents: number) => (cents / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const some = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`

const NOT_KEPT = 'Not kept with this year'
const METHODS: Record<string, string> = { WAC: 'Weighted average (WAC)', FIFO: 'First in, first out (FIFO)', LIFO: 'Last in, first out (LIFO)' }
const COST_FROM = { TYPED: 'typed by a person', AVERAGE: 'average of the goods received', NEWEST: 'what the last delivery cost' } as const
const UNSURE: Record<string, string> = { NO_COST: 'nobody knows what these pieces cost', NO_RATE: 'an estimate: the exchange rate was missing', NO_PRICE: 'an estimate: the price of the order was missing' }
const CONDITIONS: Record<string, string> = { RESERVED: 'kept back by Amazon', UNFULFILLABLE: 'damaged or not sellable', INBOUND: 'on their way to Amazon', RESEARCHING: 'being searched by Amazon' }
const SHIPMENT: Record<string, string> = { SHIPPED: 'sent', IN_TRANSIT: 'sent', RECEIVING: 'Amazon counts them' }

/** A clock may ring a blink too early, and up to ten minutes later it is in time. */
const EARLY_MS = 60_000, LATE_MS = 10 * 60_000

type Look = Map<string, KeptProduct>
const names = (known: Look, sku: string): Cell[] => { const p = known.get(sku); return [sku, p?.name ?? null, p?.variant ?? null] }
const NAMES = [text('SKU'), text('Product'), text('Size or colour')]
const times = (units: number, cents: number | null | undefined): number | null => (cents === null || cents === undefined ? null : Math.round(units * cents))

function costs(k: KeptYear, known: Look): YearEndList | NotHere {
  const base = { no: 1, name: 'what-each-product-costs', title: 'What each product costs', about: 'The one cost that Nexus keeps for a product, and its pieces in our own warehouses.' }
  const columns = [...NAMES, text('Brand'), eur('Cost of one piece (EUR)'), text('Where the cost comes from'), pieces('Pieces in our warehouses'), eur('Value at this cost (EUR)'), text('Remark')]
  if (k.files) {
    const own = new Set(k.files.places.filter((p) => p.type === 'WAREHOUSE').map((p) => p.code))
    const lie = new Map<string, number>()
    for (const p of k.files.pieces) if (own.has(p.place)) lie.set(p.sku, (lie.get(p.sku) ?? 0) + p.units - p.since)
    return { ...base, columns, rows: k.files.products.map((p) => {
      const units = lie.get(p.sku) ?? 0
      return [p.sku, p.name, p.variant, p.brand, p.costCents, p.costFrom ? COST_FROM[p.costFrom] : 'nobody knows it', units, times(units, p.costCents),
        [p.deleted && 'deleted product', p.parent && 'main product of a family'].filter(Boolean).join(', ') || null]
    }) }
  }
  // Saved before the files were kept: the check beside the sum holds the typed cost and the pieces.
  if (k.layerCheck) {
    return { ...base, columns, rows: k.layerCheck.products.map((p) => [...names(known, p.sku), null, p.typedCents, p.typedCents === null ? NOT_KEPT.toLowerCase() : 'typed by a person', p.shelf, times(p.shelf, p.typedCents), p.deleted ? 'deleted product' : null]) }
  }
  return { no: base.no, title: base.title, why: NOT_KEPT }
}

function atAmazon(k: KeptYear, known: Look): YearEndList | NotHere {
  const title = 'Goods at Amazon'
  if (!k.amazonFba) return { no: 2, title, why: NOT_KEPT }
  const way = new Map<string, number>()
  for (const s of k.files?.toAmazon ?? []) way.set(s.sku, (way.get(s.sku) ?? 0) + s.units)
  const there = new Map(k.amazonFba.products.map((p) => [p.sku, p]))
  return {
    no: 2, name: 'goods-at-amazon', title, about: 'Our pieces that Amazon can sell, and our pieces on their way there. They are not in the value of list 4.',
    columns: [...NAMES, text('Brand'), pieces('Pieces Amazon can sell'), eur('Cost of one piece (EUR)'), eur('Value (EUR)'), pieces('Pieces on their way to Amazon'), eur('Value on the way (EUR)')],
    rows: [...new Set([...there.keys(), ...way.keys()])].sort((a, b) => a.localeCompare(b)).map((sku) => {
      const p = there.get(sku), one = p ? p.unitCents : known.get(sku)?.pieceCents ?? null, moving = k.files ? way.get(sku) ?? 0 : null
      return [...names(known, sku), known.get(sku)?.brand ?? null, p?.units ?? 0, one, times(p?.units ?? 0, one), moving, moving === null ? null : times(moving, one)]
    }),
  }
}

function amazonsOwn(k: KeptYear): YearEndList | NotHere {
  const title = 'Amazon’s own numbers'
  const columns = [text('Country'), text('SKU at Amazon'), text('ASIN'), text('FNSKU'), pieces('Can be sold'), pieces('Kept back by Amazon'), pieces('Damaged or not sellable'), pieces('Planned, not sent yet'), pieces('On their way'), pieces('Arrived, being counted'), pieces('Amazon’s total'), text('Read at')]
  const own = k.files?.amazonOwn
  if (own?.markets.length) {
    return {
      no: 3, name: 'amazons-own-numbers', title, columns, about: `What Amazon said itself, for each country. The same piece can stand under several countries: never add the countries.`,
      rows: own.markets.flatMap((m) => m.rows.map((r) => [m.market, r.sku, r.asin, r.fnsku, r.canSell, r.keptBack, r.notSellable, r.planned, r.travelling, r.arriving, r.total, momentWords(m.readAt, k.timeZone)])),
    }
  }
  // Amazon was not asked that night: what Nexus holds of its numbers from the read before.
  if (k.amazonFba?.amazonSays.length) {
    return {
      no: 3, name: 'amazons-own-numbers', title, about: 'What Nexus had read at Amazon before. It is not everything: Amazon was not asked again on that night.',
      columns: [text('Country'), text('SKU at Amazon'), text('Place'), text('What'), pieces('Pieces'), text('Read at')],
      rows: k.amazonFba.amazonSays.map((r) => [r.marketplaceId, r.sku, r.centre === 'ALL' ? 'all centres' : r.centre, r.condition === 'SELLABLE' ? 'can be sold' : CONDITIONS[r.condition] ?? r.condition, r.units, momentWords(r.readAt, k.timeZone)]),
    }
  }
  return { no: 3, title, why: k.source === 'NOW' ? 'A try does not ask Amazon' : k.files ? 'Nexus did not get them from Amazon on that night' : NOT_KEPT }
}

/** Pieces in the value with no cost at all: they count as 0 in the sum. null = nobody kept it. */
export const unknownInValue = (files: YearEndFiles | null): number | null => (files ? files.layers.reduce((n, l) => n + (l.unitEur === 0 ? l.units : 0), 0) : null)

function value(k: KeptYear): YearEndList {
  const v = k.valuation, check = k.layerCheck, amazon = k.amazonFba, unknown = unknownInValue(k.files)
  const say = (what: string, words: string): Cell[] => [what, null, null, null, words]
  const methods = Object.entries(v.byMethod ?? {}).filter(([, b]) => b.units > 0).map(([m]) => METHODS[m] ?? m)
  const vat = [v.vatTreatment?.netCapitalised?.units > 0 && 'Excluded (cost net of VAT)', v.vatTreatment?.grossCapitalised?.units > 0 && 'Included (cost with VAT)', v.vatTreatment?.unknownVat?.units > 0 && 'Not noted on the receipts'].filter(Boolean)
  const others = new Map<string, number>(homeRow(k.files?.amazonOwn ?? null)?.map((o) => [o.condition, o.units]))
  if (!k.files?.amazonOwn) for (const r of k.amazonFba?.amazonSays ?? []) if (r.condition !== 'SELLABLE') others.set(r.condition, (others.get(r.condition) ?? 0) + r.units)
  return {
    no: 4, name: 'value-of-the-year', title: `The value at the end of ${k.year} (rimanenze finali)`, about: 'The value of our own stock at cost, for each warehouse, and beside it what is not inside.',
    columns: [text('What'), text('Where'), pieces('Pieces'), eur('Value at cost (EUR)'), text('Words')],
    rows: [
      ...(Array.isArray(v.byLocation) ? v.byLocation : []).map((l): Cell[] => ['In the value', [l.locationCode, l.locationName].filter(Boolean).join(' · '), l.units, l.valueEurCents, null]),
      ['Total', null, v.total.units, v.total.valueEurCents, null],
      ...(unknown ? [['Inside the total, without a cost', null, unknown, null, 'Nobody knows what these pieces cost. They count as 0 in the total'] as Cell[]] : []),
      ['Not in the value', 'Transport, customs, insurance, broker', null, v.onTopEurCents ?? null, v.onTopEurCents == null ? NOT_KEPT : null],
      ['Not in the value', 'Goods at Amazon', amazon?.units ?? null, amazon?.valueEurCents ?? null, !amazon ? NOT_KEPT : [
        amazon.withoutCost.units > 0 ? `${some(amazon.withoutCost.units, 'piece', 'pieces')} without a cost: not in this sum` : '',
        others.size ? `Amazon also says: ${[...others].map(([c, n]) => `${count(n)} ${CONDITIONS[c] ?? c.toLowerCase()}`).join(', ')}` : '',
      ].filter(Boolean).join('. ') || null],
      say('Costing method', methods.join(' · ') || 'not known'),
      say('VAT', vat.join(' · ') || 'not known'),
      say('Currency', (Array.isArray(v.byCurrency) ? v.byCurrency : []).map((c) => c.currency).join(' · ') || 'not known'),
      say('Saved', savedWords(k)),
      say('Saved by', k.savedBy ?? 'nobody kept who saved it'),
      say('Layers and shelves', check ? checkWords(check) : 'Nobody compared the cost layers with the shelves'),
      say('Note', k.notes ?? 'none'),
    ],
  }
}

/** "The cost layers hold 100 pieces too many (5,000.00 EUR) and miss 7 (50.00 EUR). List 7 names each product." */
function checkWords(c: LayerCheck): string {
  if (!c.tooMany.units && !c.missing.units) return 'The cost layers agree with the shelves'
  const parts = [
    c.tooMany.units ? `hold ${some(c.tooMany.units, 'piece', 'pieces')} too many (${euroWords(c.tooMany.valueEurCents)} EUR)` : '',
    // Without any cost there is no sum: "0.00 EUR" would say that they are worth nothing.
    c.missing.units ? `miss ${some(c.missing.units, 'piece', 'pieces')} (${c.missing.withoutCost.units >= c.missing.units ? 'nobody knows what they cost' : `${euroWords(c.missing.valueEurCents)} EUR${c.missing.withoutCost.units ? `; for ${count(c.missing.withoutCost.units)} of them nobody knows a cost` : ''}`})` : '',
  ].filter(Boolean)
  return `The cost layers ${parts.join(' and ')}. List 7 names each product`
}

function perPlace(k: KeptYear, known: Look): YearEndList | NotHere {
  const title = 'Pieces per place'
  if (!k.files) return { no: 5, title, why: `${NOT_KEPT}. The page Stock › Valuation › "As of a date" can still count them back from the movements` }
  const place = new Map(k.files.places.map((p) => [p.code, p]))
  return {
    no: 5, name: 'pieces-per-place', title, about: 'How many pieces lay where at the end of the year: our own warehouses, and Amazon apart.',
    columns: [...NAMES, text('Place'), text('Name of the place'), text('Whose'), pieces('Pieces at the end of the year'), pieces('Booked after the end, before it was kept'), text('The movements add up'), eur('Cost of one piece (EUR)'), eur('Value (EUR)')],
    rows: k.files.pieces.map((r) => {
      const at = place.get(r.place), ours = at?.type !== 'AMAZON_FBA', units = r.units - r.since, one = ours ? known.get(r.sku)?.costCents : known.get(r.sku)?.pieceCents
      return [...names(known, r.sku), r.place, at?.name ?? null, ours ? 'our warehouse' : 'at Amazon', units, r.since, r.explained ? 'yes' : 'no', one ?? null, times(units, one)]
    }),
  }
}

function layers(k: KeptYear, known: Look): YearEndList | NotHere {
  const title = 'The cost layers behind the value'
  if (!k.files) return { no: 6, title, why: NOT_KEPT }
  return {
    no: 6, name: 'cost-layers', title, about: 'Each delivery that still has pieces here, and what its pieces cost. List 4 is the sum of it.',
    columns: [...NAMES, text('Received on'), text('Place'), pieces('Pieces left'), { head: 'Price of one piece (EUR)', kind: 'eur4' }, eur('Value (EUR)'), eur('Transport, customs, insurance, broker for one piece (EUR)'), text('Money of the delivery'), { head: 'Exchange rate', kind: 'rate' }, { head: 'VAT %', kind: 'rate' }, text('VAT in the price'), text('Is the cost sure')],
    rows: [...k.files.layers].sort((a, b) => a.sku.localeCompare(b.sku) || a.receivedAt.localeCompare(b.receivedAt)).map((l) => {
      const none = l.unitEur === 0
      return [...names(known, l.sku), dayAndHour(new Date(l.receivedAt), k.timeZone).day, l.place, l.units, none ? null : l.unitEur, none ? null : Math.round(l.unitEur * l.units * 100), l.onTopCents, l.currency, l.rate,
        l.vatRate === null ? null : Math.round(l.vatRate * 10_000) / 100, l.vatRate === null ? 'not noted' : l.vatExcluded ? 'no' : 'yes', l.unsure ? UNSURE[l.unsure] ?? 'an estimate' : none ? UNSURE.NO_COST : 'yes']
    }),
  }
}

function against(k: KeptYear, known: Look): YearEndList | NotHere {
  const title = 'The cost layers against the shelves'
  if (!k.layerCheck) return { no: 7, title, why: 'Nobody compared them when this year was saved' }
  const apart = (p: LayerCheck['products'][number]) => p.layers - p.shelf - p.way
  const rows = [...k.layerCheck.products].sort((a, b) => Number(apart(b) !== 0) - Number(apart(a) !== 0) || a.sku.localeCompare(b.sku))
  return {
    no: 7, name: 'layers-against-shelves', title, about: 'Where the list of what we paid (the layers) and the shelf do not say the same number. The products that differ come first.',
    columns: [...NAMES, pieces('On our shelves'), pieces('Between two of our warehouses'), pieces('In the cost layers'), pieces('Difference'), eur('Value of the difference (EUR)'), text('Words')],
    rows: rows.map((p) => {
      const d = apart(p), one = p.layers > 0 ? p.priceCents / p.layers : p.typedCents ?? p.newestCents
      return [...names(known, p.sku), p.shelf, p.way, p.layers, d, d === 0 ? 0 : times(d, one), d === 0 ? 'the same' : d > 0 ? 'too many in the layers: the value of the year is too high by this' : one === null ? 'missing in the layers, and nobody knows a cost' : 'missing in the layers: the value of the year is too low by this']
    }),
  }
}

function onTheWay(k: KeptYear, known: Look): YearEndList | NotHere {
  const title = 'Goods on the way'
  if (!k.files) return { no: 8, title, why: NOT_KEPT }
  const row = (kind: string, number: string, from: string | null, to: string, left: string | null, sku: string, units: number, words: string | null): Cell[] => {
    const one = known.get(sku)?.pieceCents ?? null
    return [kind, number, from, to, left && dayAndHour(new Date(left), k.timeZone).day, ...names(known, sku), units, one, times(units, one), words]
  }
  return {
    no: 8, name: 'goods-on-the-way', title, about: 'Pieces between two of our own warehouses (they are in the value), and pieces that left us for Amazon and that Amazon has not counted yet (they are not).',
    columns: [text('Kind'), text('Shipment'), text('From'), text('To'), text('Left on'), ...NAMES, pieces('Pieces on the way'), eur('Cost of one piece (EUR)'), eur('Value (EUR)'), text('Words')],
    rows: [
      ...k.files.moving.map((m) => row('Between our warehouses', m.number, m.from, m.to, m.shippedAt, m.sku, m.units, null)),
      ...k.files.toAmazon.map((s) => row('To Amazon', s.shipment, null, `Amazon ${s.centre}`.trim(), s.shippedAt, s.sku, s.units, `${SHIPMENT[s.status] ?? s.status}: ${count(s.sent)} sent, ${count(s.received)} received`)),
    ],
  }
}

const isList = (x: YearEndList | NotHere): x is YearEndList => 'rows' in x
export function yearEndLists(k: KeptYear): { lists: YearEndList[]; notHere: NotHere[] } {
  const known: Look = new Map((k.files?.products ?? []).map((p) => [p.sku, p]))
  const all = [costs(k, known), atAmazon(k, known), amazonsOwn(k), value(k), perPlace(k, known), layers(k, known), against(k, known), onTheWay(k, known)]
  return { lists: all.filter(isList), notHere: all.filter((x): x is NotHere => !isList(x)) }
}

// ── the words ───────────────────────────────────────────────────────────────────────────────────────────────────

function longWords(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 120) return some(minutes, 'minute', 'minutes')
  return minutes < 2 * 1440 ? some(Math.round(minutes / 60), 'hour', 'hours') : some(Math.round(minutes / 1440), 'day', 'days')
}
/** When the numbers are from, and whether that is the end of the year. */
export function savedWords(k: KeptYear): string {
  const when = momentWords(k.savedAt, k.timeZone), after = Date.parse(k.savedAt) - Date.parse(k.yearEnds), last = `31 December ${k.year}`
  if (k.source === 'NOW') return `A try of ${when}. The year is not over: these are not the numbers of ${last}`
  if (after < -EARLY_MS) return `Saved on ${when}, before the year was over. It is not the stock of ${last}`
  if (after <= LATE_MS) return `Kept when the year ended: ${when}`
  const moved = k.files?.movedSince
  return `Kept on ${when}, ${longWords(after)} after the end of the year. ${moved === 0 ? `No movement of our own stock was booked in between: it is the stock of ${last}`
    : moved ? `${some(moved, 'movement', 'movements')} of our own stock ${moved === 1 ? 'was' : 'were'} booked in between. The pieces in lists 1 and 5 are counted back to the end of the year; the other lists hold the moment they were kept`
      : 'Nobody kept how much moved in between'}`
}

export function readMe(k: KeptYear, lists: readonly YearEndList[], notHere: readonly NotHere[], fileNames: { csv: (l: YearEndList) => string; excel: string }): string {
  const sums = (l: YearEndList) => {
    if (l.no === 4) return ''
    const add = (head: string) => { const i = l.columns.findIndex((c) => c.head === head); return i < 0 ? null : l.rows.reduce((n, r) => n + (typeof r[i] === 'number' ? r[i] as number : 0), 0) }
    const value = add('Value (EUR)') ?? add('Value at this cost (EUR)')
    return ` ${l.rows.length ? some(l.rows.length, 'line', 'lines') : 'No line: there was nothing'}${l.rows.length && value !== null && l.no !== 5 ? `, together ${euroWords(value)} EUR` : ''}.`
  }
  const f = k.files, noCost = f?.products.filter((p) => p.costCents === null) ?? [], unknown = unknownInValue(f), wrong = f?.pieces.filter((p) => !p.explained).length ?? 0
  const own = f?.amazonOwn
  const filledLater = f && Date.parse(f.keptAt) - Date.parse(k.savedAt) > 120_000
  const check = k.layerCheck && (k.layerCheck.tooMany.units || k.layerCheck.missing.units)
  const look = [
    ...notHere.map((n) => `List ${n.no}, ${n.title}: ${n.why}.`),
    filledLater && `The value (list 4) is of ${momentWords(k.savedAt, k.timeZone)}. The other lists were added on ${momentWords(f.keptAt, k.timeZone)}.`,
    check && `The value is not sure. ${checkWords(k.layerCheck!)}.`,
    unknown ? `${some(unknown, 'piece', 'pieces')} in the value ${unknown === 1 ? 'has' : 'have'} no cost. Nobody knows it, so ${unknown === 1 ? 'it counts' : 'they count'} as 0 and the value is too low by what ${unknown === 1 ? 'it' : 'they'} cost. List 6 names them.` : false,
    noCost.length ? `${some(noCost.length, 'product has', 'products have')} no cost: ${noCost.length === 1 ? 'its' : 'their'} field in list 1 is empty.` : false,
    wrong ? `For ${some(wrong, 'line', 'lines')} of list 5 the movements do not add up to the number ("no"). Nexus cannot explain them.` : false,
    own?.notRead.length ? `Amazon gave no numbers for ${own.notRead.map((n) => n.market).join(', ')}.` : false,
    f && !own && k.amazonFba?.units && !notHere.some((n) => n.no === 3) ? `${k.source === 'NOW' ? 'A try does not ask Amazon' : 'Amazon was not asked again on that night'}: pieces at Amazon that are kept back or damaged are in no list.` : false,
    f?.amazonReadAt ? `The pieces Amazon can sell (list 2) were read at Amazon on ${momentWords(f.amazonReadAt, k.timeZone)}.` : false,
    'Goods that a supplier has sent and that have not arrived are in no list.',
    'Amazon can make its own paper too, also on a later day: Seller Central, Reports, Fulfilment by Amazon (Logistica di Amazon), inventory ledger.',
  ].filter((x): x is string => typeof x === 'string' && x !== '')
  return [
    k.source === 'NOW' ? `A TRY, NOT THE END OF THE YEAR. ${k.business}` : `The stock at the end of ${k.year} (rimanenze finali al 31 dicembre ${k.year}). ${k.business}`,
    '', `${savedWords(k)}.`,
    ...(k.source === 'NOW' ? [`Nexus keeps the real numbers by itself at midnight on 31 December ${k.year}. Download again from 1 January ${k.year + 1}.`] : []),
    ...(k.notes ? [`Note: ${k.notes}`] : []),
    '', 'In this ZIP:',
    ...lists.flatMap((l) => [`${fileNames.csv(l)}`, `   ${l.about}${sums(l)}`]),
    fileNames.excel, '   The same lists in one Excel file.',
    '', 'How to read them:',
    '- An empty field means: nobody knows it, or nobody kept it. It never means 0.',
    '- Money is in euro. In the CSV files a comma stands between the columns and a point in the money: 76.32 is 76 euro and 32 cents.',
    '  Excel in another language can read that wrong, so open the Excel file with a double click, not the CSV files.',
    `- Every day and hour is of ${k.timeZone.replace('_', ' ')}.`,
    '- List 1 uses the one cost that Nexus keeps for a product. List 4 uses what each delivery really cost. So the two sums are not the same.',
    '- The goods at Amazon, and transport and customs, are not in the value of list 4. They have their own lines there. The accountant says if they belong inside.',
    '', 'Missing, or to look at:', ...look.map((l) => `- ${l}`), '',
  ].join('\r\n')
}

// ── the files ───────────────────────────────────────────────────────────────────────────────────────────────────

const csvValue = (cell: Cell, kind: Kind): string | number => {
  if (cell === null) return ''
  if (typeof cell === 'string') return textCell(cell)
  return kind === 'eur' ? (cell / 100).toFixed(2) : kind === 'eur4' ? cell.toFixed(4) : cell
}
export const listCsv = (l: YearEndList): string => forExcel(csvDocument(l.columns.map((c) => c.head), l.rows.map((r) => r.map((cell, i) => csvValue(cell, l.columns[i].kind)))))

const FORMAT: Partial<Record<Kind, string>> = { pieces: '#,##0', eur: '#,##0.00', eur4: '#,##0.0000' }
/** All lists in one Excel file: numbers as numbers, so that it opens right in every language. */
async function workbook(words: string, lists: readonly YearEndList[]): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  const first = book.addWorksheet('Read me')
  first.getColumn(1).width = 140
  for (const line of words.split('\r\n')) first.addRow([line]).alignment = { wrapText: true, vertical: 'top' }
  first.getRow(1).font = { bold: true }
  for (const l of lists) {
    const sheet = book.addWorksheet(`${l.no} ${l.name.replace(/-/g, ' ')}`.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] })
    const head = sheet.addRow(l.columns.map((c) => c.head))
    head.font = { bold: true }
    head.alignment = { wrapText: true, vertical: 'top' }
    for (const r of l.rows) sheet.addRow(r.map((cell, i) => (typeof cell === 'number' && l.columns[i].kind === 'eur' ? cell / 100 : cell)))
    for (const [i, c] of l.columns.entries()) {
      const column = sheet.getColumn(i + 1)
      column.width = c.kind !== 'text' ? 14 : c.head === 'Product' || c.head === 'Words' ? 44 : 20
      if (FORMAT[c.kind]) column.numFmt = FORMAT[c.kind]!
    }
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

/** A name for a file: letters, digits, "-" and "_", so that every computer takes it. */
export const inFileName = (words: string) => words.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'business'

export interface YearEndZip { name: string; content: Buffer; files: string[] }
export async function yearEndZip(k: KeptYear): Promise<YearEndZip> {
  const { lists, notHere } = yearEndLists(k)
  const business = inFileName(k.business)
  const end = `${k.source === 'NOW' ? `TRY-of-${dayAndHour(new Date(k.savedAt), k.timeZone).day}` : k.year}_${business}`
  const csv = (l: YearEndList) => `${l.no}-${l.name}_${end}.csv`
  const excel = `all-lists_${end}.xlsx`
  const words = readMe(k, lists, notHere, { csv, excel })
  const zip = new JSZip()
  // The day the numbers were kept, not the day of the download: the same year gives the same ZIP.
  const date = new Date(k.savedAt)
  zip.file('READ-ME-FIRST.txt', forExcel(words), { date })
  for (const l of lists) zip.file(csv(l), listCsv(l), { date })
  zip.file(excel, await workbook(words, lists), { date })
  return { name: `year-end_${end}.zip`, content: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), files: Object.keys(zip.files) }
}
