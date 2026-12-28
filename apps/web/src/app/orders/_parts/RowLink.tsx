'use client'

/**
 * The title of a phone card: a real address (a long press can open it in a new tab), but a plain press opens the window at once,
 * without asking the server for the page again.
 */
import type { MouseEvent, ReactNode } from 'react'
import Link from '@/lib/workspaces/Link'
import { openBuyer } from '../_buyers/buyerDoor'
import { BUYER_KEY } from '../_lib/buyersQuery'
import { openOrder } from '../_window/orderDoor'

export const buyerAddress = (id: string) => `/orders/buyers?${BUYER_KEY}=${encodeURIComponent(id)}`

export function RowLink({ href, className, children }: { href: string; className?: string; children?: ReactNode }) {
  const press = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return
    const query = new URL(href, 'http://local').searchParams
    const [order, buyer] = [query.get('order'), query.get(BUYER_KEY)]
    if (!order && !buyer) return
    event.preventDefault()
    if (order) openOrder(order); else if (buyer) openBuyer(buyer)
  }
  return <Link href={href} className={className} onClick={press}>{children}</Link>
}
