'use client'

/** Opens, moves and closes the buyer window in the address (`?buyer=<id>`), as `orderDoor.ts` does it for an order. */
import { BUYER_KEY } from '../_lib/buyersQuery'

let pushed = 0
const urlWith = (id: string | null) => {
  const query = new URLSearchParams(window.location.search)
  if (id) query.set(BUYER_KEY, id); else query.delete(BUYER_KEY)
  const words = query.toString()
  return `${window.location.pathname}${words ? `?${words}` : ''}`
}
export function openBuyer(id: string): void {
  if (new URLSearchParams(window.location.search).has(BUYER_KEY)) window.history.replaceState(null, '', urlWith(id))
  else { pushed += 1; window.history.pushState(null, '', urlWith(id)) }
}
export function closeBuyer(): void {
  if (pushed > 0) { pushed -= 1; window.history.back(); return }
  window.history.replaceState(null, '', urlWith(null))
}
export function forgetBuyerSteps(): void { pushed = 0 }
