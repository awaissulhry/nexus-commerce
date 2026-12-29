'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { usePortalApi, usePortalFrame } from '../../shell/frame'
import { newOrderHref } from '../neworder/model'
import { orderAgain } from '../orders/acts/order-again'
import type { StyleCard } from './api'

/**
 * "Order again" and "Order it" of a product. Ordered before: one press makes a draft with the same colours, sizes and pieces of its last
 * order and opens it. Never ordered: its size table opens. A design the factory still works on, or one that cannot be copied as it was: the
 * new order opens with it on the first line, and the next question is the colour or the size.
 */
export function useOrderAgain(): { readonly busy: string | null; readonly order: (style: Pick<StyleCard, 'id' | 'last' | 'worksOnIt'>) => void } {
  const t = useT('portal-product')
  const api = usePortalApi()
  const { prefix, me } = usePortalFrame()
  // Only who may order copies an order; who fills drafts starts one with the product, and a colleague sends it.
  const mayCopy = me.permissions.includes('portal.orderRequests.manage')
  const router = useRouter()
  const { toast } = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const running = useRef(false)
  const order = (style: Pick<StyleCard, 'id' | 'last' | 'worksOnIt'>): void => {
    const onLine = () => router.push(`${prefix}/orders/new?product=${encodeURIComponent(style.id)}`)
    if (style.worksOnIt || !mayCopy) return onLine()
    const last = style.last
    if (!last || last.lineIds.length === 0) return router.push(newOrderHref(prefix, { way: 'pick', styles: [style.id] }))
    if (running.current) return
    running.current = true
    setBusy(style.id)
    void (async () => {
      try {
        const { draftId } = await orderAgain(api, { orderId: last.orderId, lineIds: last.lineIds })
        toast(t('again.done'), 'success')
        router.push(newOrderHref(prefix, { draft: draftId }))
      } catch (error) {
        if (isApiError(error) && error.kind === 'invalid') {
          toast(t('again.changed'), 'info')
          onLine()
        } else toast(t('again.failed'), 'danger')
      } finally {
        running.current = false
        setBusy(null)
      }
    })()
  }
  return { busy, order }
}
