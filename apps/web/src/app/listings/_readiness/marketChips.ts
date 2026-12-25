/**
 * Listing readiness — the Markets column's chips and the Next step line, in words (where Open opens a row is
 * `listingDialogModel.ts`'s `openDestination`).
 *
 * One chip per destination the row is on, in the API's destination order (Shared, then channel, market, store,
 * alias). The chip's colour and word are the design system's (`readinessMeta(state, 'scope')`); its number is the
 * API's `issueCount`. Nothing here decides a verdict — it only says what the API answered. The chip's live mark and the
 * channel's part of its sentence are `liveMarks.ts`'s (the live layer, 2026-10-25).
 *
 * Pure — no React — so the chip text and the screen-reader sentence are tests.
 */
import { NOT_LISTED_LABEL, type ReadinessChip, type ReadinessDestination, type ReadinessNextStep, type ReadinessScopeState, type ReadinessStateCounts } from '@nexus/shared/listing-readiness'
import { readinessMeta, SCOPE_READINESS_STATES } from '@/design-system/grid/renderers/readiness'
import { liveSentence } from './liveMarks'

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

export const listingTotal = (counts: ReadinessStateCounts): number =>
  counts.blocked + counts.warn + counts.notComputed + counts.absent + counts.ready

/**
 * A state in words, there. The design system's word, but on a channel "Not set up" is "Not listed" (2026-12-24): nothing is
 * listed on that market, which is a fact and not a fault. The Shared product keeps "Not set up".
 */
export const stateWord = (state: ReadinessScopeState, channel: string | null | undefined): string =>
  state === 'absent' && channel && channel !== 'SHARED' ? NOT_LISTED_LABEL : readinessMeta(state, 'scope').label

const CHANNEL_WORDS: Record<string, string> = { SHARED: 'Shared', AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
export function channelLabel(channel: string | null | undefined): string {
  if (!channel) return 'Shared'
  return CHANNEL_WORDS[channel.toUpperCase()] ?? channel.charAt(0).toUpperCase() + channel.slice(1).toLowerCase()
}

/**
 * A destination the page has no record of (a family's own page reads members only, and members carry keys, not
 * labels). The key is the index coordinate `[channel, market, accountId, aliasId]`, so the chip can still say
 * "Amazon DE"; only the store or alias suffix is unknown.
 */
export function destinationFromKey(key: string): ReadinessDestination {
  let parts: unknown = null
  try { parts = JSON.parse(key) } catch { /* not a coordinate key: say it as it is */ }
  if (!Array.isArray(parts)) return { key, channel: '', marketplace: '', accountId: null, aliasKey: '', label: key }
  const [channel, market, accountId, aliasId] = parts as Array<string | null | undefined>
  const ch = channel && channel !== 'SHARED' ? channel : 'SHARED'
  const mk = typeof market === 'string' ? market : ''
  const label = ch === 'SHARED' ? 'Shared' : `${channelLabel(ch)}${mk && mk !== 'GLOBAL' ? ` ${mk}` : ''}`
  return { key, channel: ch, marketplace: mk, accountId: accountId ?? null, aliasKey: aliasId ?? '', label }
}

/**
 * The Store filter's choices: the channel first, then the store's own name ("eBay · Rivano Outlet"). The list used to show
 * "<name> · Primary account · <six letters>": a business with one name on four channels read the same line four times. Two
 * stores that would still read the same keep their marketplace, then the last letters of their id.
 */
export function storeOptions(accounts: ReadonlyArray<{ id: string; channelType: string; marketplace?: string | null; accountLabel?: string | null; displayName: string }>): Array<{ value: string; label: string }> {
  const nameOf = (a: (typeof accounts)[number]) => a.accountLabel?.trim() || a.displayName.replace(/( · Primary account)?( · [^·]{1,6})$/, '').trim()
  const plain = accounts.map((a) => { const channel = channelLabel(a.channelType), name = nameOf(a); return name && name.toLowerCase() !== a.channelType.toLowerCase() ? `${channel} · ${name}` : channel })
  const twice = (labels: string[]) => new Set(labels.filter((label, i) => labels.indexOf(label) !== i))
  const same = twice(plain)
  const placed = accounts.map((a, i) => (same.has(plain[i]) && a.marketplace ? `${plain[i]} · ${a.marketplace}` : plain[i]))
  const still = twice(placed)
  return accounts.map((a, i) => ({ value: a.id, label: still.has(placed[i]) ? `${placed[i]} · …${a.id.slice(-6)}` : placed[i] }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** Look a destination up by key; fall back to the key's own words. */
export function destinationLookup(destinations: readonly ReadinessDestination[]): (key: string) => ReadinessDestination {
  const byKey = new Map(destinations.map((d) => [d.key, d]))
  return (key) => byKey.get(key) ?? destinationFromKey(key)
}

/** The chips in the destinations' order; a chip whose destination the page does not know goes last, in API order. */
export function orderedChips(chips: readonly ReadinessChip[], destinations: readonly ReadinessDestination[]): ReadinessChip[] {
  const rank = new Map(destinations.map((d, i) => [d.key, i]))
  return chips
    .map((chip, i) => ({ chip, i, r: rank.get(chip.destinationKey) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.chip)
}

/**
 * A compact row's chips: the places where nothing is listed and nothing is reported are taken together ("5 not listed"). A
 * single one stays a chip of its own: one chip for one chip saves nothing.
 */
export function foldNotListed(chips: readonly ReadinessChip[]): { chips: readonly ReadinessChip[]; folded: ReadinessChip[] } {
  const quiet = (chip: ReadinessChip) => chip.state === 'absent' && chip.issueCount === 0 && !chip.pending
  const folded = chips.filter(quiet)
  return folded.length > 1 ? { chips: chips.filter((chip) => !quiet(chip)), folded } : { chips, folded: [] }
}

/** The chip's words: "Amazon DE", with its problem count when it is not ready ("Amazon DE · 3"). */
export function chipText(chip: ReadinessChip, label: string): string {
  return chip.state !== 'ready' && chip.issueCount > 0 ? `${label} · ${chip.issueCount.toLocaleString('en')}` : label
}

/**
 * Where a destination sits on the screen: its store's line and the word its own chip or button says. A store's markets
 * share a line under one short name ("Amazon", "eBay · motovento") and each says only its market ("DE"); a destination
 * without a market (Shared, Shopify, Etsy…) keeps its full words, and those share the first line, with no name in
 * front (`store: null`).
 */
export function placeOf(d: ReadinessDestination): { store: { key: string; label: string } | null; word: string } {
  const market = d.marketplace && d.marketplace !== 'GLOBAL' && d.channel !== 'SHARED' ? d.marketplace : ''
  if (!market) return { store: null, word: d.label }
  // "eBay DE · motovento" → "eBay · motovento": the store's words without the market its chip now carries.
  const prefix = `${channelLabel(d.channel)} ${market}`
  const label = d.label.startsWith(prefix) ? `${channelLabel(d.channel)}${d.label.slice(prefix.length)}` : channelLabel(d.channel)
  return { store: { key: JSON.stringify([d.channel, d.accountId, d.aliasKey]), label }, word: market }
}

/** One line of a market list: a store's short name (null on the first, market-less line) and its items. */
export interface PlaceLine<T> { key: string; label: string | null; items: T[] }

/** Items in lines, in their own order; the market-less line comes first. */
function linesOf<T>(items: readonly T[], destinationOf: (item: T) => ReadinessDestination): PlaceLine<T>[] {
  const single: T[] = []
  const stores = new Map<string, PlaceLine<T>>()
  for (const item of items) {
    const { store } = placeOf(destinationOf(item))
    if (!store) { single.push(item); continue }
    const line = stores.get(store.key) ?? { key: store.key, label: store.label, items: [] }
    line.items.push(item)
    stores.set(store.key, line)
  }
  return [...(single.length ? [{ key: 'single', label: null, items: single }] : []), ...stores.values()]
}

/** One chip as the cell draws it: its words, and the full destination label its sentence names. */
export interface PlacedChip { chip: ReadinessChip; label: string; text: string }

/** The Markets cell's lines. A chip that is not ready adds its problem count to its word ("DE · 72"). */
export function chipLines(chips: readonly ReadinessChip[], destinationOf: (key: string) => ReadinessDestination): Array<PlaceLine<PlacedChip>> {
  const placed = chips.map((chip) => {
    const d = destinationOf(chip.destinationKey)
    return { chip, label: d.label, text: chipText(chip, placeOf(d).word) }
  })
  return linesOf(placed, (c) => destinationOf(c.chip.destinationKey))
}

/** The Listing window's market switcher, in the same lines as the grid's chips. */
export function destinationLines(destinations: readonly ReadinessDestination[]): Array<PlaceLine<{ destination: ReadinessDestination; text: string }>> {
  return linesOf(destinations.map((destination) => ({ destination, text: placeOf(destination).word })), (x) => x.destination)
}

/**
 * The chip's full sentence for a screen reader and the pointer: "Amazon DE: Blocked, 3 problems, 20 products". On one
 * destination a listing IS a product there, so the sentence counts products (one unit with the toolbar). With live data
 * (`chip.live`) the channel's part follows: "… 20 products. On Amazon: Mixed, 18 Active, 2 Not listed. 1 Suppressed."
 * `channel` is the destination's channel (`AMAZON`); without it the live part is left out.
 */
export function chipAriaLabel(chip: ReadinessChip, label: string, channel?: string): string {
  const products = listingTotal(chip.counts)
  const parts = [stateWord(chip.state, channel)]
  if (chip.issueCount > 0) parts.push(plural(chip.issueCount, 'problem'))
  parts.push(plural(products, 'product'))
  const readiness = `${label}: ${parts.join(', ')}`
  const sentence = chip.live && channel ? `${readiness}. ${liveSentence(chip.live, channelLabel(channel))}` : readiness
  if (!chip.pending) return sentence
  return `${sentence}${sentence.endsWith('.') ? '' : '.'} Checking again now; this is the last result.`
}

/** The design system's order, with the places where nothing is listed last: that is no verdict, so it never comes before one (`FOLD_ORDER`, API). */
const RANK = new Map([...SCOPE_READINESS_STATES.filter((s) => s !== 'absent'), 'absent' as const].map((s, i) => [s, i]))

/** The chip that needs attention first: Blocked → Warnings → Not computed → Ready → Not listed. */
export function worstChip(chips: readonly ReadinessChip[]): ReadinessChip | null {
  let worst: ReadinessChip | null = null
  for (const chip of chips) {
    if (!worst || (RANK.get(chip.state) ?? 99) < (RANK.get(worst.state) ?? 99)) worst = chip
  }
  return worst
}

/** The line of a phone card for the markets, on the smallest phone, in pixels; one letter, and what is around the words of a chip. */
const CARD_LINE = 238, LETTER = 6.7, AROUND = 38, MORE = 66
/**
 * The markets on a phone card: one line. The ones that need attention first, each with its whole name ("Amazon DE · 10"), as many as
 * have room; the others stand together on "+4 more", which names them and opens the listing. (They slid under the edge of the card,
 * and nothing told that there were more.)
 */
export function cardChips(chips: readonly ReadinessChip[], labelOf: (key: string) => string): { shown: PlacedChip[]; more: PlacedChip[] } {
  const placed = chips.map((chip) => ({ chip, label: labelOf(chip.destinationKey), text: chipText(chip, labelOf(chip.destinationKey)) }))
    .map((c, i) => ({ c, i, rank: RANK.get(c.chip.state) ?? 99 })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.c)
  const widthOf = (c: PlacedChip) => c.text.length * LETTER + AROUND
  let n = 0, used = 0
  while (n < placed.length && used + widthOf(placed[n]) + (n + 1 < placed.length ? MORE : 0) <= CARD_LINE) used += widthOf(placed[n++])
  // The first one always stands there; a name that is too long for the card ends with "…" (its sentence says all of it).
  n = Math.max(n, placed.length ? 1 : 0)
  return { shown: placed.slice(0, n), more: placed.slice(n) }
}

/** The Next step's last line: "Amazon DE · 20 products" (the products on that destination the problem touches). */
export function nextStepPlace(step: Pick<ReadinessNextStep, 'affected'>, label: string): string {
  return `${label} · ${plural(step.affected, 'product')}`
}
