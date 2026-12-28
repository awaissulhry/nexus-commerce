'use client'

/**
 * Opens, moves and closes the order window in the address of the page, without asking the server for the page again. The first
 * open is a step of Back (the browser's own Back closes the window); J and K and another tab replace it.
 */
import { ORDER_WINDOW } from '../../fulfillment/outbound/_lib/orderParam'
import { withWindow } from '../../fulfillment/_area/window/windowParam'
import { leaveHint, type OrderHint, type OrderTab } from './orderTabs'

let pushed = 0
const urlWith = (id: string | null, tab?: OrderTab | null) => {
  const query = withWindow(ORDER_WINDOW, window.location.search, id, undefined, tab && tab !== 'overview' ? tab : null)
  return `${window.location.pathname}${query ? `?${query}` : ''}`
}
export function openOrder(id: string, tab: OrderTab = 'overview', hint?: OrderHint): void {
  leaveHint(id, hint)
  const open = new URLSearchParams(window.location.search).has(ORDER_WINDOW.key)
  if (open) window.history.replaceState(null, '', urlWith(id, tab))
  else { pushed += 1; window.history.pushState(null, '', urlWith(id, tab)) }
}
export function closeOrder(): void {
  if (pushed > 0) { pushed -= 1; window.history.back(); return }
  window.history.replaceState(null, '', urlWith(null))
}
/** Back closed it: that step is gone. */
export function forgetSteps(): void { pushed = 0 }
