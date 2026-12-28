/**
 * The tabs of the one order window, and what a press on a list wants from it. `?order=<id>&section=<tab>` opens it on every page
 * that has it (`ORDER_WINDOW`, the address Outbound has used all along), so a copied address, Back and a bookmark work. Pure.
 */
export const ORDER_TABS = ['overview', 'messages', 'parcels', 'money', 'returns', 'history'] as const
export type OrderTab = (typeof ORDER_TABS)[number]

/** The names the older windows and the old order page had. */
const OLD: Record<string, OrderTab> = { customs: 'parcels', activity: 'history', timeline: 'history', fulfillment: 'parcels', shipments: 'parcels', fiscal: 'money', financials: 'money', invoice: 'money' }

/** The tab an address asks for; a named parcel opens Parcels. */
export function orderTabOf(section: string | null | undefined, parcel?: string | null): OrderTab {
  if (section && (ORDER_TABS as readonly string[]).includes(section)) return section as OrderTab
  return (section && OLD[section]) || (parcel ? 'parcels' : 'overview')
}

/** What a press wants when the tab opens: a step of the size answer, a chat to write in, a label at once, or the field for the tracking number. */
export interface OrderHint { step?: 'keep' | 'swap' | 'cancel' | 'ask' | 'anyway' | 'return'; label?: boolean; track?: boolean; /** The person wants to write: a chat is made when there is none. */ write?: boolean; words?: 'ask_address'; /** English words to start from (a parcel that is stuck): they stand in the empty box, nothing is sent. */ text?: string }
const hints = new Map<string, OrderHint>()
export const leaveHint = (orderId: string, hint: OrderHint | undefined): void => { if (hint) hints.set(orderId, hint); else hints.delete(orderId) }
/** Read while the window is drawn, used up when it stands (`dropHint`): a hint works once. */
export const hintOf = (orderId: string): OrderHint | null => hints.get(orderId) ?? null
export const dropHint = (orderId: string): void => { hints.delete(orderId) }

/** The address of one order from anywhere in the app: the list with the window over it. */
export const orderAddress = (orderId: string, tab?: OrderTab): string => `/orders/all?order=${encodeURIComponent(orderId)}${tab && tab !== 'overview' ? `&section=${tab}` : ''}`
