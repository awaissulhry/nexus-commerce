/**
 * Pricing › Prices — what one cell of the table says. Pure: `model.vitest.test.ts`.
 *
 * A product row speaks for its sizes: the price most of them have, the lowest margin, and how many need a person. A size
 * row speaks for itself.
 */
import { keepOf, LOW_MARGIN, lowestPriceFor } from '@nexus/shared/price-keep'
import type { Need, PartsRow, PriceCell, PriceColumn, PriceRow, PriceSize, PricesAnswer } from './answers'
import { pct, shortDay, shortTitle } from './words'

export interface FamilyRow { kind: 'family'; id: string; row: PriceRow; sizes: PriceSize[]; under: SizeRow[] }
export interface SizeRow { kind: 'size'; id: string; row: PriceRow; size: PriceSize }
export type GridRow = FamilyRow | SizeRow
export const sizesOf = (r: GridRow): PriceSize[] => (r.kind === 'family' ? r.sizes : [r.size])
export const nameOfSize = (s: PriceSize) => s.size ?? s.sku
/** "Storm Jacket, Nero, size M". */
export const rowWords = (row: GridRow) => `${shortTitle(row.row.name)}${row.row.colour ? `, ${row.row.colour}` : ''}${row.kind === 'size' ? `, size ${nameOfSize(row.size)}` : ''}`

/** What was typed here and is on its way: the screen does not wait for the server. */
export interface Typed { priceCents: number; at: number }
export type Edits = Readonly<Record<string, Typed>>
/** The cell as it is with a price that was just typed: the reason, the margin and the Buy Box follow at once. */
export function withEdit(cell: PriceCell, edit: Typed | undefined, parts: PartsRow | null): PriceCell {
  if (!edit) return cell
  const keep = parts ? keepOf(edit.priceCents, parts) : null
  const onSale = cell.why === 'SALE'
  const offer = cell.sale ?? cell.next
  const needs = [...(cell.needs ?? []).filter((n) => n === 'SALE_ENDED' || (n === 'LOST' && cell.winCents !== undefined && cell.winCents !== null && edit.priceCents > cell.winCents)), ...(offer && offer.priceCents >= edit.priceCents ? ['SALE_HIGH' as const] : [])]
  return {
    ...cell, normalCents: edit.priceCents, whyNormal: 'OWN', follows: false, liveCents: undefined, suggestion: undefined, needs: needs.length ? needs : undefined,
    ...(onSale ? {} : { priceCents: edit.priceCents, why: 'OWN' as const, keepCents: keep?.keepCents ?? null, margin: keep?.margin ?? null }),
    send: { state: 'WAITS', priceCents: edit.priceCents, at: new Date(edit.at + 30_000).toISOString(), words: null },
  }
}

export type CellTone = 'danger' | 'warning' | undefined
export type CellEnd =
  | { kind: 'WORD'; words: string; tone: 'good' | 'bad' | 'warn' | 'info' | 'quiet'; title?: string }
  /** `show`: open the sizes; `type`: put this price into the box; `send`: send ours again; `back`: put the price of before in. */
  | { kind: 'ACT'; does: 'show' | 'type' | 'send' | 'why'; words: string; title: string; cents?: number }
export interface CellView {
  /** null = not sold here. */
  priceCents: number | null
  why: string
  margin: number | null
  marginTone: 'bad' | 'warn' | undefined
  tone: CellTone
  end: CellEnd | null
  /** Listings behind this cell, and how many have another price. */
  cells: PriceCell[]
  others: number
  /** One quiet line is enough. */
  quiet: boolean
  off: PriceCell['off']
}

const OFF_WORDS = { DRAFT: 'Draft', PAUSED: 'Paused', ENDED: 'Not on sale' } as const
export function whyWords(cell: PriceCell): string {
  switch (cell.why) {
    case 'SALE': return cell.sale?.until ? `Sale ${shortDay(cell.sale.until)}` : 'Sale'
    case 'OWN': return 'Own'
    case 'AUTO': return 'Auto'
    case 'RULE': return cell.percent ? `Master ${cell.percent > 0 ? '+' : '−'}${Math.abs(cell.percent)} %` : 'Master'
    case 'AMAZON': return 'Match Amazon'
    case 'MASTER': return 'Master'
    case 'NONE': return 'No price'
  }
}
/** The value most of them have; the first one wins a tie. */
export function most<T>(values: readonly T[]): T | undefined {
  const count = new Map<T, number>()
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}

export function cellOf(sizes: readonly PriceSize[], key: string, family: boolean, money: boolean): CellView {
  const all = sizes.flatMap((s) => (s.cells[key] ? [s.cells[key]] : []))
  const none: CellView = { priceCents: null, why: '', margin: null, marginTone: undefined, tone: undefined, end: null, cells: all, others: 0, quiet: true, off: undefined }
  if (!all.length) return none
  const on = all.filter((c) => !c.off)
  const cells = on.length ? on : all
  const off = on.length ? undefined : cells[0].off
  const prices = cells.flatMap((c) => (c.priceCents === null ? [] : [c.priceCents]))
  if (!prices.length) return { ...none, why: off ? OFF_WORDS[off] : 'No price', off, quiet: false }
  const main = most(prices)!
  const first = cells.find((c) => c.priceCents === main)!
  // A size without a cost has no margin: the others still say theirs (the lowest), and the chip "No cost" names the size.
  const known = money ? cells.flatMap((c) => (c.margin === null ? [] : [c.margin])) : []
  const margin = known.length ? Math.min(...known) : null
  const having = (need: Need) => cells.filter((c) => c.needs?.includes(need))
  const [lost, under, wrong, ended, high, refused] = [having('LOST'), having('UNDER'), having('WRONG'), having('SALE_ENDED'), having('SALE_HIGH'), having('REFUSED')]
  const thin = margin !== null && margin < LOW_MARGIN
  const count = (n: number, word: string) => (family && n < cells.length ? `${n} ${word}` : word)
  const sending = cells.filter((c) => c.send && ['WAITS', 'SENDING', 'AGAIN'].includes(c.send.state))
  const small = (cents: number) => (cents / 100).toFixed(2)

  let end: CellEnd | null = null
  if (off) end = null
  else if (sending.length) end = { kind: 'WORD', words: sending[0].send!.state === 'AGAIN' ? 'Tries again' : 'Sending…', tone: 'info', title: sending[0].send!.words ?? 'It leaves in 30 seconds' }
  else if (refused.length) end = { kind: 'ACT', does: family ? 'show' : 'why', words: count(refused.length, 'refused'), title: refused[0].send?.words ?? 'The channel did not take the price' }
  else if (lost.length) {
    const win = lost.find((c) => c.winCents)?.winCents
    end = family ? { kind: 'ACT', does: 'show', words: count(lost.length, 'lost'), title: `Show the ${lost.length === 1 ? 'size' : `${lost.length} sizes`} that lost the Buy Box` }
      : win ? { kind: 'ACT', does: 'type', words: `Lost · ${small(win)}`, cents: win, title: `Lost the Buy Box. ${small(win)} should win it back. Press to type it in.` }
        : { kind: 'ACT', does: 'why', words: 'Lost', title: 'Lost the Buy Box, but the price is not the reason. Press to see why.' }
  } else if (wrong.length) {
    end = family ? { kind: 'ACT', does: 'show', words: count(wrong.length, 'wrong'), title: `${wrong.length === 1 ? 'One size shows' : `${wrong.length} sizes show`} another price on the channel` }
      : { kind: 'ACT', does: 'send', words: `Shows ${small(wrong[0].liveCents!)}`, title: `The channel shows ${small(wrong[0].liveCents!)}. Press to send ${small(main)} again.` }
  } else if (ended.length) end = { kind: 'ACT', does: family ? 'show' : 'why', words: count(ended.length, 'ended'), title: 'The sale is over and the price of before is not back' }
  else if (high.length) end = { kind: 'ACT', does: family ? 'show' : 'why', words: count(high.length, 'sale too high'), title: `The sale price is not lower than the price without a sale${high[0].normalCents === null ? '' : `, ${small(high[0].normalCents)}`}. End the sale, or change the price.` }
  else if (under.length) end = { kind: 'WORD', words: count(under.length, 'under'), tone: 'bad', title: margin !== null && margin < 0 ? 'You lose money with this price' : 'Under the lowest price' }
  else if (thin) end = { kind: 'WORD', words: 'low', tone: 'warn', title: `Leaves less than ${LOW_MARGIN} %` }
  else if (first.buyBox === 'WON') end = { kind: 'WORD', words: 'Won', tone: 'good', title: 'The Buy Box is yours' }

  const tone: CellTone = off || sending.length ? undefined : lost.length || under.length || wrong.length || refused.length ? 'danger' : ended.length || high.length || thin ? 'warning' : undefined
  return {
    priceCents: main, others: prices.filter((p) => p !== main).length, cells, off, margin, tone, end,
    marginTone: under.length ? 'bad' : thin ? 'warn' : undefined,
    why: off ? OFF_WORDS[off] : money && margin === null && !end ? 'Margin not known' : whyWords(first),
    quiet: !tone && !sending.length && !off,
  }
}
export const marginWords = (view: CellView) => (view.margin === null ? null : pct(view.margin))

/** A size with something to do needs two lines; one that is like its product needs one. */
export const busySize = (size: PriceSize) => Object.values(size.cells).some((c) => !c.off && (c.needs?.length || (c.send && c.send.state !== 'HELD')))

// ── the rows on the screen ──
export interface Filter { search: string; channels: readonly string[]; types: readonly string[]; why: readonly string[]; need: Need | null }
const REASONS: Record<string, readonly string[]> = { MASTER: ['MASTER', 'RULE', 'AMAZON'], OWN: ['OWN'], SALE: ['SALE'], AUTO: ['AUTO'] }
export function rowsOf(answer: Pick<PricesAnswer, 'rows' | 'columns'>, f: Filter): FamilyRow[] {
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean)
  const keys = f.channels.length ? new Set(answer.columns.filter((c) => f.channels.includes(c.channel)).map((c) => c.key)) : null
  const why = new Set(f.why.flatMap((w) => REASONS[w] ?? [w]))
  const cellsOf = (s: PriceSize) => Object.entries(s.cells).filter(([key]) => !keys || keys.has(key)).map(([, c]) => c)
  const fits = (s: PriceSize) => {
    const cells = cellsOf(s)
    if (keys && !cells.length) return false
    if (f.need === 'NO_COST') return s.costCents === null
    return (!f.need || cells.some((c) => !c.off && c.needs?.includes(f.need!))) && (!why.size || cells.some((c) => why.has(c.why)))
  }
  return answer.rows.flatMap((row): FamilyRow[] => {
    if (f.types.length && !f.types.includes(row.type ?? '')) return []
    const inRow = `${row.name} ${row.colour ?? ''} ${row.sku} ${row.brand ?? ''}`.toLowerCase()
    // "storm m": a word that is a size of this product means that size, not the letter in the name.
    const named = new Set(row.sizes.flatMap((s) => s.size?.toLowerCase() ?? []))
    const sizes = row.sizes.filter((s) => words.every((w) => (named.has(w) ? s.size?.toLowerCase() === w : inRow.includes(w) || s.sku.toLowerCase().includes(w))) && fits(s))
    return sizes.length ? [{ kind: 'family', id: row.key, row, sizes, under: sizes.map((size) => ({ kind: 'size', id: size.productId, row, size })) }] : []
  })
}

export const placeName = (c: PriceColumn) => [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' ')
/** The typed prices of a row in one place: every size that is listed there. */
export const listingsOf = (row: GridRow, key: string) => sizesOf(row).flatMap((s) => (s.cells[key] ? [{ size: s, cell: s.cells[key] }] : []))

/** The rows with what was just typed in them. A row without an edit stays the same object: the grid redraws only what changed. */
export function withEdits(rows: FamilyRow[], edits: Edits, parts: readonly PartsRow[]): FamilyRow[] {
  if (!Object.keys(edits).length) return rows
  return rows.map((family) => {
    let changed = false
    const sizes = family.sizes.map((size) => {
      const mine = Object.entries(size.cells).filter(([, c]) => edits[c.listingId])
      if (!mine.length) return size
      changed = true
      return { ...size, cells: { ...size.cells, ...Object.fromEntries(mine.map(([key, c]) => [key, withEdit(c, edits[c.listingId], c.parts === null ? null : parts[c.parts])])) } }
    })
    return changed ? { ...family, sizes, under: family.under.map((u, i) => (sizes[i] === u.size ? u : { ...u, size: sizes[i] })) } : family
  })
}
/** A floor or a ceiling of the product in the money of one market, as the server works it out; null = no rate today. */
export const limitIn = (column: Pick<PriceColumn, 'rate'> | undefined, cents: number, what: 'floor' | 'ceiling'): number | null =>
  column?.rate === undefined ? cents : column.rate === null ? null : what === 'floor' ? Math.ceil(cents * column.rate - 1e-6) : Math.floor(cents * column.rate + 1e-6)
/** Cost, floor, ceiling or master that was just typed for a size: it shows before the server has worked out the rest. */
export interface TypedLimit { cost?: number | null; floor?: number | null; ceiling?: number | null; master?: number | null; at: number }
/** `columns`: a floor typed in euro counts in pounds with the rate of the day. */
export function withLimits(rows: FamilyRow[], typed: Readonly<Record<string, TypedLimit>>, columns: readonly PriceColumn[] = []): FamilyRow[] {
  if (!Object.keys(typed).length) return rows
  const column = new Map(columns.map((c) => [c.key, c]))
  const floorIn = (key: string, c: PriceCell, floor: number): PriceCell => {
    const here = limitIn(column.get(key), floor, 'floor')
    // The smallest margin of the product stays a wall: the higher of the two counts.
    return here === null || (c.floorHow === 'MARGIN' && c.floorCents !== null && c.floorCents > here) ? c : { ...c, floorCents: here, floorHow: 'TYPED' as const, ...(column.get(key)?.rate === undefined ? {} : { limitsAsk: true as const }) }
  }
  return rows.map((family) => {
    if (!family.sizes.some((z) => typed[z.productId])) return family
    const sizes = family.sizes.map((z): PriceSize => {
      const t = typed[z.productId]
      if (!t) return z
      const cells = t.floor === undefined || t.floor === null ? z.cells : Object.fromEntries(Object.entries(z.cells).map(([k, c]) => [k, floorIn(k, c, t.floor!)]))
      return { ...z, cells, ...(t.cost === undefined ? {} : { costCents: t.cost }), ...(t.floor === undefined ? {} : { floorCents: t.floor }), ...(t.ceiling === undefined ? {} : { ceilingCents: t.ceiling }), ...(t.master === undefined ? {} : { masterCents: t.master }) }
    })
    return { ...family, sizes, under: family.under.map((u, i) => (sizes[i] === u.size ? u : { ...u, size: sizes[i] })) }
  })
}
/** An edit is over when the server says the same price, or after a minute (then the server is right). */
export function openEdits(edits: Edits, rows: readonly PriceRow[], now: number): Edits {
  if (!Object.keys(edits).length) return edits
  const said = new Map(rows.flatMap((r) => r.sizes.flatMap((s) => Object.values(s.cells).map((c) => [c.listingId, c.normalCents] as const))))
  const left = Object.entries(edits).filter(([id, e]) => said.get(id) !== e.priceCents && now - e.at < 60_000)
  return left.length === Object.keys(edits).length ? edits : Object.fromEntries(left)
}

// ── a price that is typed ──
export interface NewPrice {
  /** WALL: the server refuses it. LOW: it asks once. */
  state: 'EMPTY' | 'SAME' | 'WALL' | 'OVER' | 'LOW' | 'OK'
  keepNow: number | null
  keepNew: number | null
  marginNow: number | null
  marginNew: number | null
  floorCents: number | null
  ceilingCents: number | null
  /** What the button puts in. */
  useCents: number | null
  /** The Buy Box with this price; null = no other seller asks for it. */
  box: 'WON' | 'LOST' | null
  boxNew: 'SHOULD_WIN' | 'STILL_LOST' | 'WON' | null
  /** Sizes without a cost: they are not in what you keep. 0 when nothing is known at all. */
  unknown: number
  /** Asked once because nobody can look at the floor: no rate for this money today. */
  noRate: boolean
  /** Asked once because of the floor or the ceiling that was typed in other money: with the rate of today the price is on the wrong side of it. */
  limit: 'FLOOR' | 'CEILING' | null
}
/** The lowest of what is known; null = nothing is known. */
const least = (values: Array<number | null>) => { const known = values.filter((v): v is number => v !== null); return known.length ? Math.min(...known) : null }
/** What a typed price does, for all the sizes it is for: the size that is left the least speaks. */
export function newPrice(cells: readonly PriceCell[], cents: number | null, parts: readonly PartsRow[]): NewPrice {
  const of = (c: PriceCell, price: number | null) => (price === null || c.parts === null ? null : keepOf(price, parts[c.parts]))
  const now = cells.map((c) => of(c, c.priceCents)), next = cells.map((c) => of(c, cents))
  // A floor typed in other money moves with the rate: there it asks. The smallest margin is worked out in the money of the market: a wall.
  const asks = (c: PriceCell) => c.limitsAsk && c.floorHow === 'TYPED'
  const walls = cells.flatMap((c) => (asks(c) ? c.marginCents ?? [] : c.floorCents !== null && c.floorHow !== 'COSTS' ? [c.floorCents] : []))
  const moving = cells.flatMap((c) => (c.floorCents !== null && asks(c) ? [c.floorCents] : [])), typed = moving.length ? Math.max(...moving) : null
  const wall = walls.length ? Math.max(...walls) : null
  const costs = cells.flatMap((c) => (c.floorCents !== null && c.floorHow === 'COSTS' ? [c.floorCents] : []))
  const soft = costs.length ? Math.max(...costs) : null
  const ceilings = cells.flatMap((c) => (c.ceilingCents === null ? [] : [c.ceilingCents]))
  const ceiling = ceilings.length ? Math.min(...ceilings) : null
  const roof = cells.some((c) => c.ceilingCents !== null && c.ceilingCents === ceiling && !c.limitsAsk)
  const lost = cells.filter((c) => c.buyBox === 'LOST')
  const win = lost.flatMap((c) => (c.winCents ? [c.winCents] : []))
  // A price under all costs is asked about once, also over a typed floor; so is one whose floor nobody can look at.
  const loss = next.some((k) => k !== null && k.keepCents < 0), under = soft !== null && cents !== null && cents < soft
  const limit = cents === null ? null : typed !== null && cents < typed ? 'FLOOR' as const : ceiling !== null && !roof && cents > ceiling ? 'CEILING' as const : null
  const noRate = !loss && !under && !limit && cents !== null && cells.some((c) => c.noRate)
  const state = cents === null ? 'EMPTY' : cells.every((c) => c.normalCents === cents) ? 'SAME' : wall !== null && cents < wall ? 'WALL' : ceiling !== null && roof && cents > ceiling ? 'OVER' : under || loss || limit || noRate ? 'LOW' : 'OK'
  const even = state === 'LOW' && loss && !under && !limit ? cells.flatMap((c) => (c.parts === null ? [] : lowestPriceFor(parts[c.parts], 0) ?? [])) : []
  const unknown = cells.filter((c) => c.parts === null || parts[c.parts].costCents === null).length
  return {
    state, ceilingCents: ceiling, floorCents: wall === null && soft === null && typed === null ? null : Math.max(wall ?? 0, soft ?? 0, typed ?? 0),
    keepNow: least(now.map((k) => k?.keepCents ?? null)), keepNew: least(next.map((k) => k?.keepCents ?? null)),
    marginNow: least(now.map((k) => k?.margin ?? null)), marginNew: least(next.map((k) => k?.margin ?? null)),
    useCents: state === 'WALL' ? wall : state === 'OVER' ? ceiling : state === 'LOW' ? (limit === 'FLOOR' ? Math.max(typed!, under ? soft! : 0) : limit === 'CEILING' ? ceiling : under ? soft : even.length ? Math.max(...even) : null) : null, noRate: state === 'LOW' && noRate, limit: state === 'LOW' ? limit : null, unknown: unknown === cells.length ? 0 : unknown,
    box: lost.length ? 'LOST' : cells.some((c) => c.buyBox === 'WON') ? 'WON' : null,
    boxNew: cents === null ? null : lost.length ? (win.length === lost.length && cents <= Math.min(...win) ? 'SHOULD_WIN' : 'STILL_LOST') : cells.some((c) => c.buyBox === 'WON') ? 'WON' : null,
  }
}

// ── "The price before" ──
export interface PastStep { from: number; to: number; cents: number; sale: boolean; name: string | null }
const DAY = 86_400_000
/** What a buyer paid, step by step, the oldest first: the normal price with the sales laid over it. A step without a known first day starts 30 days before the next one. */
export function pastOf(history: ReadonlyArray<{ from: string; priceCents: number }>, sales: ReadonlyArray<{ from: string; to: string; priceCents: number; name: string | null }>, now: number, most = 6): PastStep[] {
  if (!history.length) return []
  const at = history.map((h) => Date.parse(h.from))
  const begin = at[0] > 0 ? at[0] : (at[1] ?? now) - 30 * DAY
  const on = sales.map((x) => ({ from: Date.parse(x.from), to: Math.min(now, Date.parse(x.to)), cents: x.priceCents, name: x.name })).filter((x) => x.to > x.from && x.from < now)
  const edges = [...new Set([begin, ...at.filter((t) => t > begin), ...on.flatMap((x) => [Math.max(begin, x.from), x.to])])].filter((t) => t < now).sort((a, b) => a - b)
  const steps: PastStep[] = []
  edges.forEach((from, i) => {
    const sale = on.filter((x) => x.from <= from && x.to > from).sort((a, b) => a.cents - b.cents)[0]
    const cents = sale?.cents ?? history[Math.max(0, at.filter((t) => t <= from).length - 1)].priceCents
    const last = steps.at(-1), to = edges[i + 1] ?? now
    if (last && last.cents === cents && last.sale === !!sale) last.to = to
    else steps.push({ from, to, cents, sale: !!sale, name: sale?.name ?? null })
  })
  return steps.slice(-most)
}

/** What Enter does in the box of a new price. Nobody typed: it closes, also when the sizes have different prices and the box shows the most common one. */
export const enterDoes = (state: NewPrice['state'], touched: boolean, armed: boolean): 'CLOSE' | 'SAVE' | 'ASK' | 'STAY' =>
  !touched || state === 'SAME' ? 'CLOSE' : state === 'OK' || (state === 'LOW' && armed) ? 'SAVE' : state === 'LOW' ? 'ASK' : 'STAY'
