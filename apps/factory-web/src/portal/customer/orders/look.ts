import { isPortalSheetFilter, type PortalSheetFilter } from './sheet/adapter'

/**
 * How a customer looks at its orders, pure: the tab (In work · Shipped · Delivered · Drafts · All) and the look (Where it is: the board of
 * the departments · List · Sheet). The board belongs to the orders in work, so it is never the look of another tab. The page keeps each
 * person's last look in this browser; an address that names a look wins (a link, the old address of the production page).
 */

export const ORDER_LOOKS = ['where', 'list', 'sheet'] as const
export type OrderLook = (typeof ORDER_LOOKS)[number]
/** Where this browser keeps the last look. */
export const LOOK_KEY = 'fw.portal-orders.look'

/** The look an address or this browser names; `board` is the word of the old production page. */
export const lookNamed = (value: string | null | undefined): OrderLook | null => (value === 'board' ? 'where' : ((ORDER_LOOKS as readonly string[]).includes(value ?? '') ? (value as OrderLook) : null))

export const tabNamed = (value: string | null | undefined): PortalSheetFilter => (isPortalSheetFilter(value) ? value : 'OPEN')

export interface LookFacts {
  /** `?view=`. */
  readonly asked: OrderLook | null
  readonly kept: OrderLook | null
  /** One hand's width: the list is the look to start with, and there is no sheet. */
  readonly phone: boolean
  /** This person may see where the pieces are. */
  readonly board: boolean
  readonly tab: PortalSheetFilter
}

export function lookOf({ asked, kept, phone, board, tab }: LookFacts): OrderLook {
  const wanted = asked ?? (phone ? 'list' : (kept ?? 'where'))
  if (wanted === 'where') return board && tab === 'OPEN' ? 'where' : 'list'
  return phone ? 'list' : wanted
}

/** The looks the switch offers: the board only to who may see it; no sheet on a phone. */
export const looksFor = (facts: Pick<LookFacts, 'phone' | 'board'>): readonly OrderLook[] => ORDER_LOOKS.filter((look) => (look === 'where' ? facts.board : look === 'sheet' ? !facts.phone : true))

/** The page's address with another tab or look in it (the start tab stays unsaid); the rest of the address is kept. */
export function placeQuery(search: string, next: { readonly tab?: PortalSheetFilter; readonly look?: OrderLook }): string {
  const params = new URLSearchParams(search)
  if (next.tab) {
    if (next.tab === 'OPEN') params.delete('chip')
    else params.set('chip', next.tab)
  }
  if (next.look) params.set('view', next.look)
  const query = params.toString()
  return query ? `?${query}` : ''
}
