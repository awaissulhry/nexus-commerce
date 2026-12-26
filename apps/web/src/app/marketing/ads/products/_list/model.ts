/** The page Products in words: a line of the Ad Manager (sales, cost, profit at the chosen places) with what is true of the product everywhere. Pure (`model.vitest.test.ts`). */
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsProductColour, AdsProductFacts, AdsProductStep, AdsProductStepKind, AdsStage } from '@nexus/shared/ads-products'
import { dayWords, percent } from '../../campaigns/_manager/format'
import { plural } from '../../_today/values'

export const ADS = '/marketing/ads', PRODUCTS = `${ADS}/products`
export const STAGE: Readonly<Record<AdsStage, { name: string; says: string; long: string }>> = {
  LAUNCH: { name: 'Launch', says: 'Be seen and learn', long: 'The product is new. The ads may cost more than it earns, for some weeks.' }, GROW: { name: 'Grow', says: 'Sell more', long: 'It sells. Nexus looks for more words and more buyers.' },
  PROFIT: { name: 'Profit', says: 'Keep the money', long: 'Nexus pays only for words that earn, and tries less.' }, DEFEND: { name: 'Defend', says: 'Keep my place', long: 'It is a best seller. Nexus holds the top places and stops looking around.' },
  CLEAR_STOCK: { name: 'Clear stock', says: 'Sell what must go', long: 'Old stock costs storage. The ads may cost more, until it is gone.' },
}
/**
 * What a sale leaves for ads, always as two numbers with their names: the one that the engines of Nexus use stands first, the other one
 * beside it. `safe`: the lower one, a goal is counted from it; null while the tax is not known: then only the higher one is there, and
 * no goal is counted from that. Which one is in force the server says.
 */
export interface Limits { first: number; second: number | null; firstIs: 'with_tax' | 'without_tax'; safe: number | null }
type Piece = Pick<AdsProductFacts['piece'], 'ofNetPct' | 'ofPricePct' | 'todayPct'>
export function limitsOf(p: Piece | null | undefined, channel: 'AMAZON' | 'EBAY' = 'AMAZON', inForce: 'today' | 'without_tax' = 'today'): Limits | null {
  const net = (channel === 'EBAY' ? p?.ofPricePct : p?.ofNetPct) ?? null, today = p?.todayPct ?? null
  if (today === null && net === null) return null
  // One of them is not known, or the prices carry no tax and both are the same: then there is one number.
  if (today === null || net === null || today === net) return { first: (today ?? net)!, second: null, firstIs: net === null ? 'with_tax' : 'without_tax', safe: net }
  return inForce === 'today' ? { first: today, second: net, firstIs: 'with_tax', safe: Math.min(net, today) } : { first: net, second: today, firstIs: 'without_tax', safe: Math.min(net, today) }
}
/** "A sale leaves 52% for ads. Without the tax: 42%." */
export const leavesWords = (l: Limits): string => `A sale leaves ${percent(l.first, 0)} for ads${l.firstIs === 'without_tax' ? ', without the tax' : l.second === null ? '. The tax in the price is not taken off: Nexus does not know it' : ''}.${l.second === null ? '' : ` ${l.firstIs === 'with_tax' ? 'Without' : 'With'} the tax: ${percent(l.second, 0)}.`}`
/** The second number alone, under the first one. */
export const secondWords = (l: Limits): string | null => (l.second === null ? null : `${l.firstIs === 'with_tax' ? 'without' : 'with'} the tax ${percent(l.second, 0)}`)

export interface ProductRow { id: string; line: AdsManagerProductLine; facts: AdsProductFacts | null }
export function rowsOf(lines: readonly AdsManagerProductLine[], facts: readonly AdsProductFacts[] | null): ProductRow[] { const by = new Map((facts ?? []).map((f) => [f.id, f])); return lines.map((line) => ({ id: line.id, line, facts: by.get(line.id) ?? null })) }

export const hasAds = (r: ProductRow): boolean => Object.values(r.line.campaigns).some((n) => n > 0)
/** The stage in words: one, "2 stages" when its markets differ, none. */
export function stageOf(r: ProductRow): { stage: AdsStage | null; words: string; more: string | null } {
  const own = (r.facts?.stages ?? []).filter((s) => s.stage), set = [...new Set(own.map((s) => s.stage!))], targets = [...new Set((r.facts?.stages ?? []).flatMap((s) => (s.targetAcosPct === null ? [] : [s.targetAcosPct])))]
  const leaves = limitsOf(r.facts?.piece, 'AMAZON', r.facts?.piece.inForce), may = targets.length === 1 ? `Ads: ${percent(targets[0]!, 0)}${leaves ? ` of ${percent(leaves.first, 0)}` : ''}` : targets.length ? `Ads: ${percent(Math.min(...targets), 0)} to ${percent(Math.max(...targets), 0)}` : leaves ? `It leaves ${percent(leaves.first, 0)}` : null
  return set.length === 1 ? { stage: set[0]!, words: STAGE[set[0]!].name, more: own.length < (r.facts?.stages.length ?? 0) ? `Only in ${own.map((s) => s.market).join(', ')}` : may } : set.length ? { stage: null, words: `${set.length} stages`, more: own.map((s) => `${s.market} ${STAGE[s.stage!].name}`).join(', ') } : { stage: null, words: hasAds(r) ? 'No stage yet' : 'No ads yet', more: hasAds(r) ? may : 'Sells alone' }
}

/** The next step: what, why, and the button. `go`: its place; `cost`: the window of the costs. */
export function stepWords(s: AdsProductStep, id: string): { title: string; why: string; button: string; href?: string; cost?: true } {
  const page = (tab: string) => `${PRODUCTS}/${encodeURIComponent(id)}?tab=${tab}`, day = s.what && /^\d{4}-/.test(s.what) ? dayWords(s.what) : null
  const say: Record<AdsProductStepKind, () => ReturnType<typeof stepWords>> = {
    sold_out: () => ({ title: 'Sold out, its ads run', why: `${plural(s.n ?? 0, 'campaign')}${day ? `. New pieces on ${day}` : '. No delivery is planned'}`, button: 'Look', href: `${ADS}/health?win=hold-${encodeURIComponent(id)}` }),
    cost: () => ({ title: s.n === 1 ? '1 cost is missing' : `${s.n} costs are missing`, why: 'Without it nobody knows if an ad earns', button: 'Fill in', cost: true }),
    ends_soon: () => ({ title: `Stock for ${plural(s.n ?? 0, 'day')}`, why: day ? `The next pieces come on ${day}` : 'No delivery is planned', button: 'Look', href: page('stock') }),
    sizes: () => ({ title: 'Main sizes are gone', why: `${s.what}: ${s.n} of 100 buyers find theirs`, button: 'Look', href: page('sizes') }),
    stage: () => ({ title: `Ready for ${STAGE[s.what as AdsStage]?.name ?? 'a new stage'}`, why: 'Its numbers fit the next stage', button: 'Look', href: page('plan') }),
    old_stock: () => ({ title: `${plural(s.n ?? 0, 'old piece')}`, why: 'Over 180 days at Amazon', button: 'Look', href: page('stock') }),
    no_ads: () => ({ title: 'No ads yet', why: `${plural(s.n ?? 0, 'piece')} in stock`, button: 'Start', href: `${ADS}/create` }),
  }
  return say[s.kind]()
}

/** One line of sizes: the colour that needs a look, else the one that sells most. Eight at most, the ones people buy. */
export function sizesShown(f: AdsProductFacts): { colour: AdsProductColour; words: string; bad: boolean; sizes: Array<{ name: string; state: 'gone' | 'low' | 'ok' }> } | null {
  if (!f.colours.length || !f.stock) return null
  const gone = f.steps.find((s) => s.kind === 'sizes'), colour = f.colours.find((c) => c.name === gone?.what) ?? f.colours[0]!, max = Math.max(1, ...colour.sizes.map((s) => s.units))
  const top = colour.sizes.length <= 8 ? colour.sizes : colour.sizes.filter((s) => [...colour.sizes].sort((a, b) => (b.sharePct ?? 0) - (a.sharePct ?? 0)).slice(0, 8).includes(s))
  return { colour, bad: !!gone, sizes: top.map((s) => ({ name: s.name, state: s.units <= 0 ? 'gone' : s.units < max * 0.14 ? 'low' : 'ok' })), words: f.stock.units <= 0 ? 'All sizes sold out' : gone ? `${gone.what}: ${gone.n} of 100 buyers` : f.servedPct === null ? `${plural(f.colours.length, 'colour')}` : `${f.servedPct} of 100 buyers` }
}

export type Tile = 'soon' | 'sizes' | 'stage' | 'noads'
export const TILE: Readonly<Record<Tile, readonly AdsProductStepKind[]>> = { soon: ['sold_out', 'ends_soon'], sizes: ['sizes'], stage: ['stage'], noads: ['no_ads'] }
export const inTile = (r: ProductRow, t: Tile): boolean => (t === 'noads' ? !hasAds(r) : (r.facts?.steps ?? []).some((s) => TILE[t].includes(s.kind)))
/** "Lamp, Chair and 3 more". */
export const namesOf = (rows: readonly ProductRow[], n = 2): string => rows.slice(0, n).map((r) => r.line.name).join(', ') + (rows.length > n ? ` and ${rows.length - n} more` : '')

/** Money of the lines by currency; null: nobody read any. */
export function sumBy<T>(rows: readonly ProductRow[], of: (l: AdsManagerProductLine) => ReadonlyArray<T> | undefined, take: (x: T) => { currency: string; cents?: number | null } | null): Array<{ currency: string; cents: number }> | null {
  const out = new Map<string, number>(); let read = false
  for (const r of rows) for (const x of of(r.line) ?? []) { const v = take(x); if (v && v.cents != null) { read = true; out.set(v.currency, (out.get(v.currency) ?? 0) + v.cents) } }
  return read ? [...out].map(([currency, cents]) => ({ currency, cents })) : null
}
/** The number of the currency the ads pay most in, for sorting: money of two currencies has no order. */
export const mainOf = <T extends { currency: string }>(list: readonly T[], cost: AdsManagerProductLine['cost']): T | null => list.find((x) => x.currency === cost?.[0]?.currency) ?? list[0] ?? null
/** What a person typed for a cost: cents, null for nothing, NaN for no price. */
export function costTyped(t: string): number | null { const s = t.trim().replace(/^€\s*/, '').replace(',', '.'); return !s ? null : /^\d+(\.\d{1,2})?$/.test(s) && Number(s) > 0 && Number(s) <= 100000 ? Math.round(Number(s) * 100) : NaN }
/** After a save: how many costs, and how many stay as somebody else typed them while the window was open. */
export const costsSaid = (saved: number, kept: number): string => [saved ? `${plural(saved, 'cost')} saved, in Commerce too. The profit follows with the next count.` : '', kept ? `${plural(kept, 'size')} had got a cost meanwhile: ${kept === 1 ? 'it stays' : 'they stay'} as ${kept === 1 ? 'it is' : 'they are'}.` : ''].filter(Boolean).join(' ')
