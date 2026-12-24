'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { SALES_INQUIRIES_MANAGE } from '@nexus/factory-domain/sales/inquiries/permissions'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { fetchIncomingCounts } from '../incoming/api'
import { incomingHref, incomingWants, mayReadIncoming } from '../incoming/model'

export interface CustomersWaiting {
  /** The conversations in which the customer wrote last; null while they are read. */
  readonly count: number | null
  readonly failed: boolean
}

/** What a read of Incoming's counts says; who reads no conversations has no such number: nothing waits for them. */
export const customersWaitingOf = (counts: { readonly CUSTOMER_REPLIES?: number | null }): CustomersWaiting => ({ count: counts.CUSTOMER_REPLIES ?? 0, failed: false })

/** Whoever answers requests: a person who only looks at them is never told to answer. */
const answersRequests = (permissions: readonly string[]): boolean => mayReadIncoming(new Set(permissions), OFFICE_PAGES) && permissions.includes(SALES_INQUIRIES_MANAGE)

/**
 * How many conversations wait for an answer of ours: the number of Incoming's "Customer replies" itself (one read with it), for whoever answers the
 * requests. Read again when a customer writes, when we answer, and when the connection is back. A read that fails keeps the number before it.
 */
export function useCustomersWaiting(permissions: readonly string[]): CustomersWaiting {
  const api = useOfficeApi()
  const asks = useMemo(() => answersRequests(permissions), [permissions])
  const [found, setFound] = useState<CustomersWaiting>({ count: null, failed: false })
  const read = useCallback(() => {
    fetchIncomingCounts(api).then(
      (answer) => setFound(customersWaitingOf(answer.counts)),
      () => setFound((before) => ({ count: before.count ?? 0, failed: before.count === null })),
    )
  }, [api])
  useEffect(() => {
    if (asks) read()
  }, [asks, read])
  const soon = useRef<ReturnType<typeof setTimeout> | null>(null)
  const again = useCallback(() => {
    if (soon.current) clearTimeout(soon.current)
    soon.current = setTimeout(read, 500)
  }, [read])
  useEffect(() => () => (soon.current ? clearTimeout(soon.current) : undefined), [])
  useLiveBus({ onChange: (change) => incomingWants(change) && again(), onReconnect: again }, asks)
  return asks ? found : { count: 0, failed: false }
}

/** One row of "Needs you": "Customers waiting for our answer: 6"; one press opens exactly these conversations. */
export function CustomersWaitCard({ count, prefix }: { readonly count: number; readonly prefix: string }) {
  const t = useT('today')
  const home = useT('home')
  const href = incomingHref(prefix, { tile: 'CUSTOMER_REPLIES' })
  return (
    <RowCard tone="yellow" href={href} plain title={t('orders.customersWait', { count })} sub={home('today.incoming.repliesHint')}>
      <Link className="nds-btn sm" href={href}>
        {t('orders.press.ANSWER')}
      </Link>
    </RowCard>
  )
}
