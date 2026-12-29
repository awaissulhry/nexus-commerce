/**
 * "Edit…" of Pricing: the Studio's own bulk window (`products/[id]/edit/_studio/matrix/bulk`), fed by the prices on the screen. It
 * writes through Pricing's one door, so the preview shows what is left of each price and what the server would refuse.
 */
import type { BulkEditSource, BulkFieldSpec, BulkLine, BulkModeSpec, BulkPreview, BulkRequest, BulkResult } from '../../products/[id]/edit/_studio/matrix/bulk/types'
import type { PartsRow, PlanAnswer, PriceCell, PriceCheck, PriceColumn, PriceLineAsk, SaleAsk, SaleSaved, EndAnswer } from '../_lib/answers'
import { at, command, saveLimits, savePrices, send, undoChange } from '../_lib/api'
import { checkMaster } from '../_lib/master'
import { nameOfSize, placeName, sizesOf, type GridRow } from '../_lib/model'
import { many, money, pct, shortTitle } from '../_lib/words'

const ROUNDS = ['none', '90', '99', 'whole'] as const
const RAISE: BulkModeSpec = { id: 'raise', label: 'Raise', input: 'adjust', inputLabel: 'Raise by', units: ['percent', 'money'], hint: 'Each price goes up. A price over its ceiling is not changed.', rounds: ROUNDS }
const LOWER: BulkModeSpec = { id: 'lower', label: 'Lower', input: 'adjust', inputLabel: 'Lower by', units: ['percent', 'money'], hint: 'Each price goes down. A price under its floor is not changed.', rounds: ROUNDS }
const FIELDS: BulkFieldSpec[] = [
  { id: 'price', label: 'Market price', description: 'The price on each market you tick', group: 'Prices', perMarket: true, held: null, modes: [LOWER, RAISE,
    { id: 'set', label: 'Set to', input: 'money', inputLabel: 'New price', hint: 'One price for every row, in the money of the market.' },
    { id: 'follow-base', label: 'Use the master price', input: 'none', hint: 'The market follows the master price again.' }] },
  { id: 'basePrice', label: 'Master price', description: 'The price the markets follow', group: 'Prices', perMarket: false, held: null, modes: [
    { id: 'set', label: 'Set to', input: 'money', inputLabel: 'New price', hint: 'Every market that follows the master price moves with it.' },
    { ...LOWER, hint: 'Every market that follows the master price moves with it.' }, { ...RAISE, hint: 'Every market that follows the master price moves with it.' }] },
  { id: 'salePrice', label: 'Sale price', description: 'A price with a first and a last day', group: 'Prices', perMarket: true, held: null, modes: [{ id: 'sale-set', label: 'Set a sale', input: 'sale', inputLabel: 'Sale price', hint: 'It starts and ends by itself. For a % off many products press “New sale”.' }] },
]

/** Raise or lower, then round to the nearest price that ends so. Whole cents. */
export function adjust(cents: number, input: BulkRequest['input']): number {
  const raw = input.percent !== undefined ? cents * (1 + input.percent / 100) : input.delta !== undefined ? cents + input.delta * 100 : (input.amount ?? cents / 100) * 100
  const euros = raw / 100
  const round = input.round === '90' ? Math.round(euros + 0.1) - 0.1 : input.round === '99' ? Math.round(euros + 0.01) - 0.01 : input.round === 'whole' ? Math.round(euros) : euros
  return Math.max(0, Math.round(round * 100))
}

interface Place { row: GridRow; productId: string; sku: string; name: string; cell: PriceCell; column: PriceColumn }
export function editSource({ rows, columns, parts, master, today, refresh }: { rows: readonly GridRow[]; columns: readonly PriceColumn[]; parts: readonly PartsRow[]; master: string; today: string; refresh: () => void }): BulkEditSource {
  // A product and one of its sizes can both be ticked: each size counts once.
  const sizes = [...new Map(rows.flatMap((row) => sizesOf(row).map((size) => [size.productId, { row, size }] as const))).values()]
  const nameOf = ({ row, size }: (typeof sizes)[number]) => `${shortTitle(row.row.name)}${row.row.colour ? `, ${row.row.colour}` : ''} · ${nameOfSize(size)}`
  const placesOf = (keys: readonly string[]): Place[] => sizes.flatMap((one) => columns.filter((c) => keys.includes(c.key)).flatMap((column) => {
    const cell = one.size.cells[column.key]
    return cell ? [{ row: one.row, productId: one.size.productId, sku: one.size.sku, name: nameOf(one), cell, column }] : []
  }))
  const lineOf = (p: Place): BulkLine => ({ id: p.cell.listingId, rowId: p.productId, sku: p.sku, name: p.name, where: placeName(p.column), now: p.cell.normalCents === null ? 'No price' : money(p.cell.normalCents, p.column.currency), next: null, note: null, skipped: null })
  const masterLines = (next?: (cents: number) => number): BulkLine[] => sizes.map((one) => {
    const cents = one.size.masterCents
    return { id: one.size.productId, rowId: one.size.productId, sku: one.size.sku, name: nameOf(one), where: 'Master', now: cents === null ? 'No price' : money(cents, master), next: next && cents !== null ? money(next(cents), master) : null, note: null, skipped: next && cents === null ? 'It has no master price to start from' : null }
  })
  const ofCheck = (line: BulkLine, check: PriceCheck | undefined): BulkLine => {
    if (!check || check.same) return { ...line, next: line.now, skipped: check?.same ? 'It has this price already' : 'It is not there any more' }
    if (!check.ok) return { ...line, skipped: check.words ?? 'Not possible' }
    const cash = (v: number | null) => (v === null ? null : money(v, check.currency))
    return { ...line, next: cash(check.nextCents) ?? 'Master price', note: check.ask ?? (check.marginNext !== null && check.marginNow !== null ? `You keep ${pct(check.marginNext)}, now ${pct(check.marginNow)}` : null) }
  }
  const saleAsk = (request: BulkRequest): SaleAsk & { yes?: true } => {
    const { value, start, end } = request.input.sale!
    return { name: `Sale price ${value}`, how: 'PRICE', value: Math.round(value * 100), currency: currencyOf(request.coordinateKeys), endsIn90: false, firstDay: start < today ? today : start, lastDay: end, productIds: sizes.map((x) => x.size.productId), where: [...request.coordinateKeys] as string[], own: {} }
  }
  const currencyOf = (keys: readonly string[]) => { const all = new Set(columns.filter((c) => keys.includes(c.key)).map((c) => c.currency)); return all.size === 1 ? [...all][0] : 'EUR' }
  const preview = async (request: BulkRequest): Promise<BulkPreview> => {
    const { input, field, mode } = request, keys = request.coordinateKeys as readonly string[]
    const done = (lines: BulkLine[], payload: unknown, notices: BulkPreview['notices'] = []): BulkPreview => ({ request, lines, changes: lines.filter((l) => !l.skipped).length, skipped: lines.filter((l) => l.skipped).length, notices, confirmWord: null, undoable: true, payload })
    if (field === 'basePrice') {
      const set = mode === 'set' ? Math.round(input.amount! * 100) : null
      const asks = sizes.flatMap(({ size }) => { const cents = set ?? (size.masterCents === null ? null : adjust(size.masterCents, input)); return cents === null ? [] : [{ size, cents }] })
      const { no, asks: words, askOf } = checkMaster(asks, { columns, parts, master })
      const lines = (set === null ? masterLines((cents) => adjust(cents, input)) : masterLines().map((l) => ({ ...l, next: money(set, master), skipped: null }))).map((l) => ({ ...l, skipped: l.skipped ?? no.get(l.id) ?? null, note: no.has(l.id) ? null : askOf.get(l.id) ?? null }))
      const changes = asks.filter(({ size }) => !no.has(size.productId)).map(({ size, cents }) => ({ id: size.productId, field: 'basePrice' as const, value: cents / 100, was: size.masterCents }))
      return done(lines, changes, words.map((text) => ({ tone: 'warning' as const, text })))
    }
    const places = placesOf(keys)
    if (field === 'salePrice') {
      const answer = await send<PlanAnswer>('POST', at('/sales/check'), saleAsk(request))
      if (answer.data === null) throw new Error(answer.error)
      const plan = new Map(answer.data.lines.map((l) => [l.listingId, l]))
      const lines = places.map((p) => { const l = plan.get(p.cell.listingId); return !l || !l.ok ? { ...lineOf(p), skipped: l?.words ?? 'Not possible here' } : { ...lineOf(p), next: money(l.saleCents!, l.currency), note: l.ask ?? (l.margin === null ? null : `You keep ${pct(l.margin)} in the sale`) } })
      return done(lines, saleAsk(request))
    }
    const asks: PriceLineAsk[] = places.map((p) => ({ listingId: p.cell.listingId, currency: p.column.currency, seenCents: p.cell.normalCents, priceCents: mode === 'follow-base' ? null : mode === 'set' ? Math.round(input.amount! * 100) : adjust(p.cell.normalCents ?? 0, input) }))
    const answer = await send<{ lines: PriceCheck[] }>('POST', at('/prices/check'), { lines: asks })
    if (answer.data === null) throw new Error(answer.error)
    const checks = new Map(answer.data.lines.map((l) => [l.listingId, l]))
    const asked = answer.data.lines.filter((l) => l.ok && l.ask), blind = asked.filter((l) => l.noRate)
    const loss = asked.filter((l) => l.keepNext !== null && l.keepNext < 0).length, past = asked.filter((l) => l.limitsAsk && !(l.keepNext !== null && l.keepNext < 0)).length, low = asked.length - blind.length - loss - past
    // The comma in the wrong place: "159" typed as "1590".
    const far = answer.data.lines.filter((l) => l.ok && l.nowCents && l.nextCents && (l.nextCents >= l.nowCents * 3 || l.nextCents * 3 <= l.nowCents)).length
    const notices: BulkPreview['notices'] = [
      ...(far ? [{ tone: 'warning' as const, text: `${many(far, 'price')} would be three times as high or as low. Is the comma in the right place?` }] : []),
      ...(loss ? [{ tone: 'warning' as const, text: `You lose money with ${many(loss, 'price')}. Apply sends ${loss === 1 ? 'it' : 'them'} too.` }] : []),
      ...(low ? [{ tone: 'warning' as const, text: `${many(low, 'price leaves', 'prices leave')} less than 15 %. Apply sends ${low === 1 ? 'it' : 'them'} too.` }] : []),
      ...(past ? [{ tone: 'warning' as const, text: `${many(past, 'price stands', 'prices stand')} under your floor or over your ceiling with the rate of today. Apply sends ${past === 1 ? 'it' : 'them'} too.` }] : []),
      ...(blind.length ? [{ tone: 'warning' as const, text: `No rate for ${[...new Set(blind.map((l) => l.currency))].join(', ')} today: nobody looked at the floor of ${many(blind.length, 'price')}. Apply sends ${blind.length === 1 ? 'it' : 'them'} too.` }] : []),
    ]
    return done(places.map((p) => ofCheck(lineOf(p), checks.get(p.cell.listingId))), asks.filter((a) => { const c = checks.get(a.listingId); return c?.ok && !c.same }), notices)
  }
  const apply = async (p: BulkPreview): Promise<BulkResult> => {
    const { field } = p.request
    if (field === 'basePrice') {
      const changes = p.payload as Array<{ id: string; field: 'basePrice'; value: number; was: number | null }>
      const answer = await saveLimits(changes.map(({ id, field: f, value }) => ({ id, field: f, value })))
      if (answer.data === null) throw new Error(answer.error)
      refresh()
      const no = new Map(answer.data.refused.map((r) => [r.id, r.words])), saved = changes.filter((c) => !no.has(c.id))
      return { applied: saved.length, skipped: p.skipped + no.size, tone: saved.length ? 'success' : 'warning', lines: p.lines.map((l) => (no.has(l.id) ? { ...l, skipped: no.get(l.id)! } : l)),
        sentence: saved.length ? `${many(saved.length, 'master price')} saved. The markets that follow ${saved.length === 1 ? 'it' : 'them'} get theirs in about 30 seconds.` : [...no.values()][0] ?? 'No master price was changed.',
        undo: saved.length ? async () => { const back = await saveLimits(saved.map(({ id, field: f, was }) => ({ id, field: f, value: was === null ? null : was / 100 }))); refresh(); const wrong = back.data === null ? back.error : back.data.refused[0]?.words; return wrong ? `Could not undo${back.data === null ? '' : ` ${many(back.data.refused.length, 'price')}`}: ${wrong}` : 'The old master prices are back.' } : null }
    }
    if (field === 'salePrice') {
      const answer = await command<SaleSaved>('POST', at('/sales'), { ...(p.payload as SaleAsk), yes: true })
      if (answer.data === null) throw new Error(answer.error)
      const { saleId, count, refused } = answer.data
      refresh()
      return { applied: count, skipped: p.skipped + refused.length, tone: saleId ? 'success' : 'warning', sentence: saleId ? `${many(count, 'price')} go on sale by themselves, and come back after the last day.` : refused[0]?.words ?? 'No price could go on sale.',
        undo: saleId ? async () => { const end = await command<EndAnswer>('POST', at(`/sales/${saleId}/end`)); refresh(); return end.data === null ? `Could not undo: ${end.error}` : 'The sale is taken back.' } : null }
    }
    const asks = p.payload as PriceLineAsk[]
    const answer = await savePrices(asks, ['LOW', 'MANY', 'COMMA'])
    if (answer.data === null) throw new Error(answer.error)
    const { saved, refused, changeId } = answer.data
    const no = new Map(refused.map((r) => [r.listingId, r.words ?? 'Not possible']))
    refresh()
    return { applied: saved, skipped: p.skipped + refused.length, tone: saved ? 'success' : 'warning', sentence: `${many(saved, 'price')} saved. The channels get them in about 30 seconds.`, lines: p.lines.map((l) => (no.has(l.id) ? { ...l, skipped: no.get(l.id)! } : l)),
      undo: changeId ? async () => { const wrong = await undoChange(changeId); refresh(); return wrong ? `Could not undo: ${wrong}` : 'The old prices are back.' } : null }
  }
  const products = new Set(sizes.map((x) => x.row.row.key)).size
  return {
    title: products === 1 ? `Edit ${shortTitle(sizes[0].row.row.name)}` : `Edit ${many(products, 'product')}`,
    subtitle: `${many(sizes.length, 'size')} · the same window as in the product Studio`,
    fields: FIELDS, locations: [], marketsNote: () => null, defaultMode: () => null, choicesFor: () => [],
    marketsFor: () => columns.map((c) => ({ key: c.key as never, label: placeName(c), held: sizes.some((x) => x.size.cells[c.key]) ? null : 'These products are not sold here' })),
    defaultMarkets: () => { const first = columns.find((c) => sizes.some((x) => x.size.cells[c.key])); return (first ? [first.key] : []) as never },
    currencyFor: (field, keys) => (field === 'basePrice' ? master : currencyOf(keys)),
    current: (field, keys) => (field === 'basePrice' ? masterLines() : placesOf(keys as readonly string[]).map(lineOf)),
    preview, apply,
  }
}
