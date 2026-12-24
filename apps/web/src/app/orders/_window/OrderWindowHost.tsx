'use client'

/** Mounted once on Orders and on Today: shows the one order window for `?order=<id>&section=<tab>`. Outbound has its own host (old addresses). */
import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { ORDER_WINDOW } from '../../fulfillment/outbound/_lib/orderParam'
import { parseWindowParam } from '../../fulfillment/_area/window/windowParam'
import { closeOrder, forgetSteps, openOrder } from './orderDoor'
import { OrderWindow } from './OrderWindow'
import { orderTabOf } from './orderTabs'

export function OrderWindowHost() {
  const { id, extras, tab } = parseWindowParam(ORDER_WINDOW, new URLSearchParams(useSearchParams()?.toString() ?? ''))
  useEffect(() => { if (!id) forgetSteps() }, [id])
  if (!id) return null
  const section = orderTabOf(tab, extras.parcel)
  return <OrderWindow orderId={id} tab={section} onGo={(next) => openOrder(next, section)} onTab={(next) => openOrder(id, next)} onClose={closeOrder} />
}
