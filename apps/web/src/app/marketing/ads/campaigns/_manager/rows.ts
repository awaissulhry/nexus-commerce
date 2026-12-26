/**
 * What stands in a line of the list beside the API's own line: the totals under it, and the lines a product opens to. Pure.
 */
import type { AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerLine, AdsManagerNumbers, AdsManagerProductLine, AdsManagerTotal } from '@nexus/shared/ads-manager'
import { channelLabel } from '@nexus/shared/channel-label'
import type { AdsOneBlocked } from '@nexus/shared/ads-one'
import type { EbayListing, ListingGroup } from './ebayListings'
import { keywordWords } from './levels'

export interface TotalRow { kind: 'total'; /** One channel, inside one campaign: only the words. */ plain?: boolean; key: string; name: string; channel: string; currency: string | null; lines: number; numbers: AdsManagerNumbers; total: AdsManagerTotal }
/** One product opened: its channels, their largest campaigns, and the way to all of them. */
export interface ChannelRow { kind: 'channel'; key: string; name: string; channel: string; product: AdsManagerProductLine; campaigns: number }
export interface MoreRow { kind: 'more'; key: string; name: string; channel: string; product: AdsManagerProductLine; campaigns: number }
export interface ReadingRow { kind: 'reading'; key: string; name: string; product: AdsManagerProductLine; error?: string }
/** The single total of the products: money per channel and currency stands beside each other, never as one sum. */
export interface ProductTotalRow { kind: 'product-total'; key: string; name: string; answer: AdsManagerAnswer; /** All products together: the same numbers as the tiles; not when a filter hides some. */ whole?: { tacos?: string; profit?: string } }
export interface LineRow<L extends AdsManagerLine = AdsManagerLine> { kind: 'line'; key: string; name: string; line: L; /** A campaign under its product. */ inside?: boolean }
/** eBay: one listing for sale, with or without an ad, and the product they stand under (`ebayListings.ts`). */
export interface ListingRow { kind: 'listing'; key: string; name: string; listing: EbayListing; group: ListingGroup }
export interface ListingGroupRow { kind: 'listing-group'; key: string; name: string; group: ListingGroup }
export interface ListingMoreRow { kind: 'listing-more'; key: string; name: string; group: ListingGroup }
/** A word or a product a campaign does not show for (the page of one campaign). */
export interface BlockedRow { kind: 'blocked'; key: string; name: string; blocked: AdsOneBlocked; currency: string | null }
export type Row = BlockedRow | ListingMoreRow | LineRow | TotalRow | ChannelRow | MoreRow | ReadingRow | ProductTotalRow | ListingRow | ListingGroupRow

export const lineRow = <L extends AdsManagerLine>(line: L): LineRow<L> => ({ kind: 'line', key: line.key, name: line.level === 'keywords' ? keywordWords(line.name) : line.name, line })
/** Lines a person can tick. */
export const isPickable = (r: Row | undefined | null): boolean => r?.kind === 'line' || r?.kind === 'listing' || r?.kind === 'blocked'
export const isLine = (r: Row | undefined | null): r is LineRow => r?.kind === 'line'

/** One line per channel and currency: money of two currencies is never one number, and no ACoS stands over two channels. */
/** `inside`: the one total of a page about one thing: "All 14 keywords". */
export function totalRows(totals: readonly AdsManagerTotal[], narrowed: boolean, inside?: { one: string; many: string }): TotalRow[] {
  const two = new Set(totals.map((t) => t.channel)).size < totals.length
  return totals.filter((t) => t.lines > 0).map((t) => ({
    kind: 'total', key: `total:${t.channel}:${t.currency ?? ''}`, channel: t.channel, currency: t.currency, lines: t.lines, numbers: t.numbers, total: t,
    ...(inside ? { plain: true } : {}),
    name: inside ? (t.lines === 1 ? `1 ${inside.one}` : `${narrowed ? 'These' : 'All'} ${INT.format(t.lines)} ${inside.many}`) : `${narrowed ? 'These' : 'All'} on ${channelLabel(t.channel)}${two && t.currency ? `, ${t.currency}` : ''}`,
  }))
}

const INT = new Intl.NumberFormat('en-GB')
/** How many campaigns of a channel stand under an opened product before "See all". */
export const NEAR = 4
export interface Opened { lines: AdsManagerCampaignLine[] | null; error?: string }
/** The products with the lines of the opened ones under them. */
export function productRows(products: readonly AdsManagerProductLine[], opened: Readonly<Record<string, Opened | undefined>>, shut: ReadonlySet<string> = new Set()): Row[] {
  return products.flatMap((p): Row[] => {
    const own: Row = lineRow(p), open = opened[p.id]
    if (!open) return [own]
    if (!open.lines) return [own, { kind: 'reading', key: `${p.key}:reading`, name: open.error ?? 'Reading its campaigns', product: p, ...(open.error ? { error: open.error } : {}) }]
    const channels = [...new Set([...p.sales.map((s) => s.channel), ...Object.keys(p.campaigns)])].filter((c) => (p.campaigns[c] ?? 0) > 0)
    return [own, ...channels.flatMap((c): Row[] => {
      const mine = open.lines!.filter((l) => l.channel === c), key = `${p.key}:${c}`, n = p.campaigns[c]!
      const head: Row = { kind: 'channel', key, name: channelLabel(c), channel: c, product: p, campaigns: n }
      if (shut.has(key)) return [head]
      return [head, ...mine.slice(0, NEAR).map((l): Row => ({ ...lineRow(l), key: `${p.key}:${l.key}`, inside: true })), ...(n > Math.min(NEAR, mine.length) ? [{ kind: 'more' as const, key: `${key}:more`, name: `See all ${n} campaigns`, channel: c, product: p, campaigns: n }] : [])]
    })]
  })
}

/** "Falkor Backpack | SP | Broad | DE" inside its product: the part that tells it apart. */
export function insideName(name: string, product: string): string {
  const parts = name.split(' | ')
  return parts.length > 1 && product.toLowerCase().includes(parts[0]!.trim().toLowerCase()) ? parts.slice(1).join(' | ') : name
}
