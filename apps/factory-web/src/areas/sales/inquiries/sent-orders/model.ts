import type { SheetRowRead } from '../../orders/list/office-sheet/api'

/**
 * owb-of-lm1 (LOOK MATCH, prototype officeIncoming) — a Sent order's line under its title, pure: sent as text (the product is not
 * picked yet) · n details still open · all details given. The read's own facts (owb-of1 Shape: `news.sentAsText`, `news.openDetails`).
 */
export const sentFactsOf = (row: Pick<SheetRowRead, 'news'>): { readonly text: boolean; readonly open: number } => ({ text: row.news.sentAsText, open: row.news.openDetails })

/** Today's list of every request opens with any of its own terms in the address (deep links keep working), or `?all=1`. */
export const TODAY_LIST_TERMS = ['all', 'open', 'new', 'mail', 'tile', 'catalogue', 'kind', 'source', 'party', 'prospect', 'q'] as const
export const showsTodayList = (search: { get(name: string): string | null }): boolean => TODAY_LIST_TERMS.some((term) => search.get(term) !== null)
