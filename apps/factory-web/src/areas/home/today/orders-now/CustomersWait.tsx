'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { SALES_INQUIRIES_MANAGE } from '@nexus/factory-domain/sales/inquiries/permissions'
import { useT } from '../../../../lib/i18n/provider'
import { RowCard } from '../../../../lib/orders-sheet/view/OfficeCards'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { listCustomerReplies, type WaitingPage, type WaitingRow } from '../../../sales/inquiries/api'
import { replyHref } from '../../../sales/inquiries/model'
import { incomingHref, incomingWants, mayReadIncoming } from '../incoming/model'
import { NAMED } from '../print-needs/model'

export interface CustomersWaiting {
  /** The conversations in which the customer wrote last; null while they are read. */
  readonly count: number | null
  /** Not all of them were read: "1000+". */
  readonly partial: boolean
  /** Who waits longest, a few of them. */
  readonly first: readonly WaitingRow[]
  readonly failed: boolean
}

const NOBODY: CustomersWaiting = { count: 0, partial: false, first: [], failed: false }
const waitingOf = (page: WaitingPage): CustomersWaiting => ({ count: page.count, partial: !page.complete, first: page.rows, failed: false })

/** Whoever answers requests: a person who only looks at them is never told to answer. */
const answersRequests = (permissions: readonly string[]): boolean => mayReadIncoming(new Set(permissions), OFFICE_PAGES) && permissions.includes(SALES_INQUIRIES_MANAGE) && permissions.includes(THREADS_READ)

/**
 * Who waits for an answer of ours: the rows and the number of Sales › Incoming's "Customer replies", for whoever answers the requests. Read again when a
 * customer writes, when we answer or press Done, and when the connection is back. A read that fails keeps what stood before it.
 */
export function useCustomersWaiting(permissions: readonly string[]): CustomersWaiting {
  const api = useOfficeApi()
  const asks = useMemo(() => answersRequests(permissions), [permissions])
  const [found, setFound] = useState<CustomersWaiting>({ ...NOBODY, count: null })
  const read = useCallback(() => {
    listCustomerReplies(api, {}, { limit: NAMED }).then(
      (page) => setFound(waitingOf(page)),
      () => setFound((before) => (before.count === null ? { ...NOBODY, failed: true } : before)),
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
  return asks ? found : NOBODY
}

/**
 * One row of "Needs you": "Customers waiting for our answer: 6". Its press opens exactly these conversations; who waits longest is named, and each name
 * opens that conversation at what they wrote.
 */
export function CustomersWaitCard({ waiting, prefix }: { readonly waiting: CustomersWaiting; readonly prefix: string }) {
  const t = useT('today')
  const href = incomingHref(prefix, { tile: 'CUSTOMER_REPLIES' })
  const more = (waiting.count ?? 0) - waiting.first.length
  return (
    <RowCard tone="yellow" href={href} plain title={t('orders.customersWait', { count: `${waiting.count}${waiting.partial ? '+' : ''}` })}>
      <Link className="nds-btn sm" href={href}>
        {t('orders.press.ANSWER')}
      </Link>
      <span className="fw-onow-then">
        {waiting.first.map((row) => (
          <Link key={`${row.recordType}:${row.recordId}`} href={replyHref(prefix, row, OFFICE_PAGES)}>
            {t('orders.customerOn', { who: row.party.name, record: row.label })}
          </Link>
        ))}
        {more > 0 ? ` + ${more}` : null}
      </span>
    </RowCard>
  )
}
