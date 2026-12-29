/**
 * The names of the channel progress columns on the Shared sheet (2026-12-24).
 *
 * The server names a column by its whole path: "eBay · IT · Rivano Moto · Storm Outlet". Four listings of one market
 * stood side by side as four times "eBay · IT · Riva…". A header has room for what is DIFFERENT, so it says the place and
 * the listing's mark (★ the main listing, ① ② its other listings, as on the channel's own sheet) with the one name that
 * tells it apart: the account for a main listing, the listing's own name for the others. The full path stays on hover,
 * in Customise and on the card. A place with one listing is only its place. Main first, then ① ②, account by account.
 */
import { channelPlace } from '@nexus/shared/channel-label'

export interface ListingColumnFacts {
  channel: string | null
  market: string | null
  accountId: string | null
  aliasId: string | null
  /** The server's own words, kept when a fact is missing. */
  label: string
}
export interface ListingColumnSources {
  /** The mark's position (1, 2 …) and the listing's own name. */
  alias(id: string): { position: number | null; label: string | null } | null
  account(channel: string, id: string): string | null
}
export interface ListingColumnName { header: string; full: string }

const MARKS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'
const markOf = (position: number | null | undefined): string => position && position > 0 ? MARKS[position - 1] ?? `(${position})` : ''

/** The columns in reading order, each with its header and its full name. */
export function listingColumnNames<T extends ListingColumnFacts>(columns: readonly T[], sources: ListingColumnSources): Array<T & { name: ListingColumnName }> {
  const placeOf = (c: T) => c.channel ? channelPlace(c.channel, c.market) : c.label
  const places = new Map<string, T[]>()
  for (const c of columns) places.set(placeOf(c), [...(places.get(placeOf(c)) ?? []), c])
  return [...places].flatMap(([place, group]) => {
    const accounts = [...new Set(group.filter(c => !c.aliasId).concat(group).map(c => c.accountId ?? ''))]
    const position = (c: T) => c.aliasId ? sources.alias(c.aliasId)?.position ?? Number.MAX_SAFE_INTEGER : 0
    const sorted = group.map((c, i) => ({ c, i })).sort((a, b) =>
      accounts.indexOf(a.c.accountId ?? '') - accounts.indexOf(b.c.accountId ?? '') || position(a.c) - position(b.c) || a.i - b.i).map(entry => entry.c)
    return sorted.map(c => {
      const account = c.channel && c.accountId ? sources.account(c.channel, c.accountId) : null
      if (group.length === 1) return { ...c, name: { header: place, full: [place, account].filter(Boolean).join(' · ') } }
      const alias = c.aliasId ? sources.alias(c.aliasId) : null
      const mark = c.aliasId ? markOf(alias?.position) : '★'
      // The listing's own name; without it the last part of the server's words, which is that name.
      const own = c.aliasId ? alias?.label?.trim() || c.label.split(' · ').at(-1) || 'Listing' : null
      const told = c.aliasId ? own : accounts.length > 1 ? account ?? 'Main listing' : 'Main listing'
      return { ...c, name: {
        header: [place, mark, told].filter(Boolean).join(' '),
        full: [place, account, c.aliasId ? [mark, own].filter(Boolean).join(' ') : '★ Main listing'].filter(Boolean).join(' · '),
      } }
    })
  })
}
