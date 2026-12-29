/**
 * One product in all its markets (Listings and Products, window "Ready per market"): one row for each place, one cell for each
 * thing a place asks. Only what needs a person has a colour, and the row has its button. It took the place of the old datasheet.
 */
import prisma from '../../db.js'
import { languageName } from '../content/content-ai.js'
import { countryName } from '../numbers/vat.js'
import { productCategoryContext } from '../pim/product-category-context.js'
import { masterCurrency } from '../fx-rate.service.js'
import { missingAt } from './missing.js'
import { openRows, paperRows, papersFor, type PaperCell } from './papers-need.js'
import { needOf } from './papers.js'
import { placesOf, readSpots } from './places.js'
import { readBlocks, readPhotoBlocks } from './publish-takes.js'
import { ReadyError } from './ready.js'
import { contentRows, unitStanding } from './texts-read.js'
import { coloursOf, readUnits, sizeWord, type Unit, type UnitListing } from './units.js'

export type CellTone = 'ok' | 'warn' | 'bad' | 'off'
export interface Cell { t: string; tone: CellTone; sub?: string }
export interface MarketRow {
  spot: string; channel: string; market: string; accountId: string; name: string
  state: { word: string; tone: 'success' | 'danger' | 'info' | 'neutral' | 'warning'; sub: string }
  text: Cell; photos: Cell; price: Cell; sizes: Cell; asked: Cell; papers: Cell; customs: Cell
  act: { kind: 'open' | 'fix' | 'publish' | 'ready' | 'here'; label: string; primary?: boolean }
}
export interface MarketsView { id: string; name: string; sku: string; brand: string | null; photo: string | null; colours: number; sizes: number; rows: MarketRow[]; counts: { live: number; stuck: number; notListed: number }; paper: { words: string; more: string; tone: 'warning' | 'danger' } | null; papers: number; at: string; productIds: string[] }

const EU = new Set(['IT', 'DE', 'FR', 'ES', 'NL', 'BE', 'PL', 'SE', 'IE', 'AT', 'PT', 'GLOBAL'])
const ok = (t: string, sub?: string): Cell => ({ t, tone: 'ok', ...(sub ? { sub } : {}) }), off = (t: string): Cell => ({ t, tone: 'off' }), warn = (t: string, sub?: string): Cell => ({ t, tone: 'warn', ...(sub ? { sub } : {}) }), bad = (t: string, sub?: string): Cell => ({ t, tone: 'bad', ...(sub ? { sub } : {}) })
const things = (n: number) => `${n} ${n === 1 ? 'thing is' : 'things are'} missing`
const monthYear = (d: Date) => d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Europe/Rome' })
const dayMonth = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' })
const few = (words: readonly string[]) => (words.length > 2 ? `${words.slice(0, 2).join(', ')} and ${words.length - 2} more` : words.join(', '))

export async function marketsOf(id: string): Promise<MarketsView> {
  const direct = (await readUnits({ ids: [id] })).find((u) => u.id === id || u.sizes.some((s) => s.id === id))
  const unit: Unit | undefined = direct?.kind === 'loose' ? (await readUnits()).find((u) => u.sizes.some((s) => s.id === id)) : direct
  if (!unit) throw new ReadyError('This product is not here any more.', 404)
  const ids = [...new Set([unit.id, ...unit.sizes.map((s) => s.id)])], root = unit.kind === 'family' ? unit.id : unit.sizes[0].id
  const [spots, rows, index, never, need] = await Promise.all([
    readSpots(), contentRows(ids),
    prisma.readinessIndex.findMany({ where: { productId: { in: ids }, channel: { not: null }, aliasId: null }, select: { productId: true, channel: true, market: true, accountId: true, requiredFilled: true, requiredTotal: true, missing: true, standing: true } }),
    prisma.productPlaceNo.findMany({ where: { productId: unit.id } }), needOf(unit),
  ])
  const { product } = need, paper = papersFor(need.input)
  const stops = await readBlocks([unit], spots), sold = new Set([...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.live).map((l) => `${l.channel}:${l.market}`))
  // The photos are asked only where nothing else is in the way and the product is not on sale yet.
  const photoStops = new Map(await Promise.all(spots.filter((s) => !sold.has(s.key) && !stops(unit, s).length).map(async (s) => [s.key, (await readPhotoBlocks([unit], s)).get(unit.id) ?? []] as const)))
  const blocks = (u: Unit, s: (typeof spots)[number]) => [...stops(u, s), ...(photoStops.get(s.key) ?? [])]
  const contexts = await Promise.all(spots.map((s) => (s.channel === 'SHOPIFY' ? null : productCategoryContext([root], s.channel, s.market, s.accountId).catch(() => null))))
  const all: UnitListing[] = [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => !l.aliasKey)
  const view = spots.map((spot, i): MarketRow => {
    const [place] = placesOf([spot]), now = unitStanding(unit, place, rows, spot.languages), here = all.filter((l) => l.channel === spot.channel && l.market === spot.market), live = here.filter((l) => l.live), no = never.find((n) => n.channel === spot.channel && n.marketplace === spot.market)
    const category = spot.channel === 'SHOPIFY' ? 'store' : contexts[i]?.byRow.get(`${root}:`)?.channelCategoryId ?? null, miss = missingAt(unit, spot, rows, category, blocks(unit, spot)), lacks = (what: string) => miss.find((m) => m.id === what)
    const base = { spot: spot.key, channel: spot.channel, market: spot.market, accountId: spot.accountId, name: ['SHOPIFY', 'ETSY'].includes(spot.channel) ? (spot.channel === 'ETSY' ? 'Handmade shop' : 'Own shop') : countryName(spot.market) }
    const money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: spot.currency }).format(cents / 100)
    if (no && !live.length) return { ...base, state: { word: 'Not here', tone: 'neutral', sub: `${no.createdByName ? `${no.createdByName} said no` : 'you said no'}, ${dayMonth(no.createdAt)}` }, text: off('—'), photos: off('—'), price: off('—'), sizes: off('—'), asked: off('—'), papers: off('—'), customs: off('—'), act: { kind: 'here', label: 'List it here' } }
    const own = (['title', 'text'] as const).some((k) => now[k].own)
    const text = lacks('text') ? bad('Missing', languageName(place.language)) : lacks('review') ? warn('Not read yet', languageName(place.language)) : ok(own ? 'Own text' : 'Shared text', spot.languages.map(languageName).join(', '))
    const photoStop = photoStops.get(spot.key)?.[0], photos = lacks('photo') ? (photoStop ? bad('Not right yet', photoStop.words) : bad(unit.photos ? 'Too small' : 'Missing', unit.photos ? `${unit.photoSide} pixels` : undefined)) : ok(String(unit.photos))
    const seen = here.flatMap((l) => l.priceCents ?? []).sort((a, b) => a - b), from = seen[0] ?? (spot.currency === masterCurrency() ? unit.priceCents : null)
    const price = from === null ? bad('Missing', `no price in ${spot.currency}`) : ok(money(from), seen.length > 1 && seen[seen.length - 1] !== seen[0] ? `to ${money(seen[seen.length - 1])}` : undefined)
    const colours = coloursOf(unit).length, label = (s: Unit['sizes'][number]) => [colours > 1 ? s.colour : null, sizeWord(s.size)].filter(Boolean).join(' '), onAmazon = spot.channel === 'AMAZON'
    const sellable = unit.sizes.filter((s) => s.stockHere > 0 || (onAmazon && s.stockAmazon > 0)), empty = unit.sizes.filter((s) => !sellable.includes(s))
    const liveIds = new Set(live.map((l) => l.productId)), whole = live.some((l) => l.productId === unit.id) && !onAmazon, off2 = live.length && !whole ? unit.sizes.filter((s) => !liveIds.has(s.id)) : [], short = [...new Set([...off2, ...empty])]
    const sizes = !short.length ? ok(`${unit.sizes.length} of ${unit.sizes.length}`) : (sellable.length ? warn : bad)(`${unit.sizes.length - short.length} of ${unit.sizes.length}`, off2.length ? `${few(off2.map(label))} not listed${empty.some((s) => !off2.includes(s)) ? `, ${empty.filter((s) => !off2.includes(s)).length} without stock` : ''}` : `${few(empty.map(label))} ${empty.length === 1 ? 'has' : 'have'} no stock`)
    // The row that lacks most speaks for the product: on Amazon each size is asked on its own.
    const asks = index.filter((r) => r.channel === spot.channel && r.market === spot.market && (!r.accountId || r.accountId === spot.accountId) && r.standing !== 'leftOut' && r.requiredTotal > 0).sort((a, b) => (b.requiredTotal - b.requiredFilled) - (a.requiredTotal - a.requiredFilled) || b.requiredTotal - a.requiredTotal)[0]
    const empties = asks ? [...new Set((Array.isArray(asks.missing) ? (asks.missing as Array<{ label?: string; requiredEmpty?: boolean }>) : []).filter((m) => m.requiredEmpty && m.label).map((m) => m.label!))] : [], open = asks ? asks.requiredTotal - asks.requiredFilled : 0
    const asked = lacks('check') ? off('Checking…') : lacks('rules') ? warn('Not known', `${lacks('rules')!.label} are not here yet`) : !open && lacks('asked') ? warn(lacks('asked')!.label, 'Look in the studio') : !asks ? (lacks('category') ? warn('Not known', 'Choose the category first') : off(spot.channel === 'SHOPIFY' ? 'asks nothing' : 'not checked yet')) : !open ? ok(`${asks.requiredFilled} of ${asks.requiredTotal}`) : (live.length ? warn : live.length || here.length ? bad : warn)(`${asks.requiredFilled} of ${asks.requiredTotal}`, few(empties.length ? empties : ['look in the studio']))
    const papers = paperCell(paper.cell, spot.market)
    const customs = EU.has(spot.market) ? off('not needed') : product.hsCode ? ok(product.hsCode) : bad('Missing', 'the parcel needs it')
    const needs = [text, photos, price, asked, customs].filter((c) => c.tone === 'bad' || c.tone === 'warn').length, error = here.some((l) => l.status === 'ERROR'), hidden = here.some((l) => l.status === 'SUPPRESSED'), ended = here.length > 0 && here.every((l) => l.status === 'ENDED'), paused = here.some((l) => l.status === 'INACTIVE')
    const since = live.length ? `since ${monthYear(live.reduce((d, l) => (l.at < d ? l.at : d), live[0].at))}` : ''
    const rest = { text, photos, price, sizes, asked, papers, customs }
    if (live.length) return { ...base, state: { word: hidden ? 'Partly shown' : 'Live', tone: hidden ? 'warning' : 'success', sub: hidden ? `${here.filter((l) => l.status === 'SUPPRESSED').length} not in the search` : since }, ...rest, act: needs ? { kind: 'fix', label: `Fix ${needs}` } : { kind: 'open', label: 'Open' } }
    if (error || hidden) return { ...base, state: { word: 'Cannot go out', tone: 'danger', sub: needs ? things(needs) : 'The channel refused it' }, ...rest, act: { kind: 'fix', label: needs ? `Fix ${needs}` : 'Look', primary: true } }
    if (ended || paused) return { ...base, state: { word: ended ? 'Ended' : 'Paused', tone: 'neutral', sub: ended ? 'a person can list it again' : 'nobody can buy it there' }, ...rest, act: { kind: 'open', label: 'Open' } }
    const lack = miss.filter((m) => m.id !== 'stock').length + (customs.tone === 'bad' ? 1 : 0)
    return { ...base, state: lack ? { word: 'Not listed', tone: 'neutral', sub: lack === 1 && lacks('check') ? 'Nexus is still looking' : things(lack) } : { word: 'Ready', tone: 'info', sub: 'not listed yet' }, ...rest, act: lack ? { kind: 'ready', label: 'Make ready' } : { kind: 'publish', label: 'Publish…', primary: true } }
  })
  const count = (words: readonly string[]) => view.filter((r) => words.includes(r.state.word)).length
  return {
    id: unit.id, name: unit.name.trim(), sku: unit.sku, brand: unit.brand, photo: unit.photo, colours: coloursOf(unit).filter((c) => c.name).length, sizes: unit.sizes.length, rows: view,
    counts: { live: count(['Live', 'Partly shown']), stuck: count(['Cannot go out']), notListed: count(['Ready', 'Not listed']) }, paper: paper.lead, papers: openRows(paperRows(need.input)), at: new Date().toISOString(), productIds: unit.kind === 'family' ? [unit.id] : unit.sizes.map((s) => s.id),
  }
}
const paperCell = (cell: PaperCell, market: string): Cell => (cell.tone === 'warn' && market === 'UK' ? { ...cell, sub: 'it counts in the UK too' } : cell)
