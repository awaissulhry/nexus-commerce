'use client'

import Link from 'next/link'
import { Factory } from 'lucide-react'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { PAY_DEPTH, PAY_DEPTH_NAMESPACES } from '../../riba/depth'

/**
 * "Deposit paid" (design finance.payments pop:record (W2b), page.conn; B-W2b-402 FIN-128): in Record a payment, when the payment
 * pays an order's deposit in full, the words that say what follows — the deposit is paid and the planners are told. owr-s2-f15dep
 * (the Owner's word 2026-12-03): production never waits for a deposit, so nothing is "unlocked". Words only: nothing more is written.
 */
export function DepositUnlockNote({ orderNumber }: { orderNumber: string | null }) {
  return (
    <WithMessages namespaces={PAY_DEPTH_NAMESPACES}>
      <Note orderNumber={orderNumber} />
    </WithMessages>
  )
}

function Note({ orderNumber }: { orderNumber: string | null }) {
  const p = useT(PAY_DEPTH)
  return (
    <p className="fw-fin-hint">
      <Factory size={13} aria-hidden /> {orderNumber ? p('unlock.note', { order: orderNumber }) : p('unlock.notePlain')}
    </p>
  )
}

/**
 * The recorded payment's line when it paid a deposit (page.conn): the deposit of the order is paid, with its work orders one click
 * away for a person who may see them.
 */
export function DepositUnlocked({ prefix, orderNumber, workOrders }: { prefix: string; orderNumber: string | null; workOrders: boolean }) {
  return (
    <WithMessages namespaces={PAY_DEPTH_NAMESPACES}>
      <Unlocked prefix={prefix} orderNumber={orderNumber} workOrders={workOrders} />
    </WithMessages>
  )
}

function Unlocked({ prefix, orderNumber, workOrders }: { prefix: string; orderNumber: string | null; workOrders: boolean }) {
  const p = useT(PAY_DEPTH)
  return (
    <span className="fw-fin-stack-tight">
      <span>{orderNumber ? p('unlock.done', { order: orderNumber }) : p('unlock.donePlain')}</span>
      {workOrders && orderNumber && (
        <Link className="fw-fin-link" href={`${prefix}/production/work-orders?q=${encodeURIComponent(orderNumber)}`}>
          {p('unlock.openWorkOrders')}
        </Link>
      )}
    </span>
  )
}
