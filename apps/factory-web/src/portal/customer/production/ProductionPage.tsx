'use client'

import { useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalFrame } from '../../shell/frame'
import { NS as ORDERS_NS } from '../orders/model'
import { Closed } from '../orders/OrdersPage'
import { NS } from './model'
import { useProductionPageWords } from './words'

/**
 * `/p/<party>/production`: the old page of the orders in production. The same orders, and every act on them, are on the Orders page now, so
 * this address opens it at "Where it is": a kept link, a mail and the key `g p` still arrive.
 */
export function CustomerProductionPage() {
  return (
    <WithMessages namespaces={[NS, ORDERS_NS, 'ds-words', 'shell']}>
      <ToOrders />
    </WithMessages>
  )
}

function ToOrders() {
  const frame = usePortalFrame()
  const router = useRouter()
  const search = useSearchParams()
  const { t } = useProductionPageWords()
  const allowed = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.production.view')
  // Its list was a list of the same orders: a link to it opens the list.
  const look = search?.get('view') === 'list' ? 'list' : 'where'
  useEffect(() => {
    if (allowed) router.replace(`${frame.prefix}/orders?view=${look}`)
  }, [allowed, router, frame.prefix, look])
  return allowed ? null : <Closed title={t('list.title')} />
}
