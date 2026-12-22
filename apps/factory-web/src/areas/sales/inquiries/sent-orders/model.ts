import type { MenuItemDef } from '@nexus/ui/components'
import type { SheetRowRead } from '../../orders/list/office-sheet/api'

/**
 * owb-of-lm1 (LOOK MATCH, prototype officeIncoming) — a Sent order's line under its title, pure: sent as text (the product is not
 * picked yet) · n details still open · all details given. The read's own facts (owb-of1 Shape: `news.sentAsText`, `news.openDetails`).
 */
export const sentFactsOf = (row: Pick<SheetRowRead, 'news'>): { readonly text: boolean; readonly open: number } => ({ text: row.news.sentAsText, open: row.news.openDetails })

/** Today's list of every request opens with any of its own terms in the address (deep links keep working), or `?all=1`. */
export const TODAY_LIST_TERMS = ['all', 'open', 'new', 'mail', 'tile', 'catalogue', 'kind', 'source', 'party', 'prospect', 'q', 'f' /* N33 */] as const
export const showsTodayList = (search: { get(name: string): string | null }): boolean => TODAY_LIST_TERMS.some((term) => search.get(term) !== null)

/**
 * owr-s2-39b step 2 (look round 7 M-2; prototype office.js officeIncoming: no act in the card head; the Owner's D12 rule) — the card
 * head's ONE "More ▾": today's list of every request ("All requests", a real link to `?all=1`; its hint says what it holds). Pure.
 */
export const incomingMoreItems = (allHref: string, t: (key: string) => string): readonly MenuItemDef[] => Object.freeze([{ id: 'all', label: t('incoming.face.all'), description: t('incoming.face.allHint'), href: allHref }])

/** What else waits for an answer beside the sent orders: requests by phone, mail or from somebody new, and the changes customers ask. */
export const OTHER_KINDS = ['REQUEST', 'CHANGE_REQUEST'] as const
export type OtherKind = (typeof OTHER_KINDS)[number]
/** How many of each kind wait; a kind the reader may not list is not there. */
export type OthersWaiting = Partial<Record<OtherKind, number>>

export const othersOf = (kinds: Readonly<Partial<Record<OtherKind, number | null>>>): OthersWaiting =>
  Object.fromEntries(OTHER_KINDS.flatMap((kind) => ((kinds[kind] ?? 0) > 0 ? [[kind, kinds[kind]!] as const] : [])))

/** The number of the card: its sent orders and all that waits beside them, so it is the number the menu says (GET /shell/nav-counts `incoming`). */
export const waitingOf = (orders: number, others: OthersWaiting): number => OTHER_KINDS.reduce((sum, kind) => sum + (others[kind] ?? 0), orders)

/** The list of one of the other kinds: exactly the rows its line counts. */
export const othersHref = (pageHref: string, kind: OtherKind): string => `${pageHref}?tile=TO_ANSWER&kind=${kind}`
