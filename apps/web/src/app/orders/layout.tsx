import type { ReactNode } from 'react'
import { OrdersShell } from './_shell/OrdersShell'

/** Every Orders page sits in one frame: the low band with the three pages, the live stream and the one order window. */
export default function OrdersLayout({ children }: { children: ReactNode }) {
  return <OrdersShell>{children}</OrdersShell>
}
