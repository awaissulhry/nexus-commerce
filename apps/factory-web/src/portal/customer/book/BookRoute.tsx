'use client'

import { Lock, Users } from 'lucide-react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { ORDER_LIFE_NS } from '../../../lib/order-cells/words'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { closedHere } from '../../shell/model'
import { AccountClosedView } from '../account/view/AccountClosedView'
import { BOOK_NS } from './model'
import { CustomerPage } from './CustomerPage'
import { CustomersPage } from './CustomersPage'
import { PaymentsPage } from './PaymentsPage'
import { FootWaits } from '../../shell/FootWaits'
import './book.css'

/**
 * owr-s3-2 — the route container of Customers › Your customers and › Payments: their catalogues, and the doors in order — a supplier's
 * or an adviser's portal, or a role without portal.brandCustomers.view (Quality, Production, Viewer), is told so in words with the way
 * home; Payments for a role that shows no prices says "You may not open the payments." (design payPage, walk 11); then the page (which
 * holds the art. 28 gate: nothing of the book before the brand's yes). `money` = the role's price grain (GET /portal/access).
 * owr-s3-3: the brand customer page (`/customers/<id>`) through the same doors.
 */
export function BookRoute({ page, customerId }: { page: 'customers' | 'payments' | 'customer'; customerId?: string }) {
  // owr-s3-3: the customer page draws the record pages' section kit, whose ⓘ reads the `orders` catalogue.
  return (
    <WithMessages namespaces={[BOOK_NS, 'portal', 'portal-account', 'lists', ORDER_LIFE_NS, 'record-picture', 'list-filters' /* the bar over the list comes with it */, ...(page === 'customer' ? ['orders'] : [])]}>
      <Gate page={page} customerId={customerId ?? ''} />
    </WithMessages>
  )
}

function Gate({ page, customerId }: { page: 'customers' | 'payments' | 'customer'; customerId: string }) {
  const frame = usePortalFrame()
  const opens = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.brandCustomers.view')
  if (!opens) return <Closed />
  // The role's price grain comes with GET /portal/access: until it is read, the page waits (never a money door that shuts again).
  if (frame.access === null) return <Waiting />
  const money = frame.access.role?.seesPrices === true
  if (page === 'payments') return money ? <PaymentsPage /> : <PaymentsClosed />
  if (page === 'customer') return <CustomerPage key={customerId} customerId={customerId} money={money} />
  return <CustomersPage money={money} />
}

function Closed() {
  const t = useT(BOOK_NS)
  const frame = usePortalFrame()
  usePortalBand({ title: t('title.customers'), back: { href: frame.prefix, label: t('state2.home') } })
  return <AccountClosedView model={{ ...closedHere(frame), title: t('state2.closed') }} />
}

function Waiting() {
  return (
    <div className="fw-book-page" aria-busy="true">
      <FootWaits />
      <Skeleton height={44} />
      <Skeleton height={320} />
    </div>
  )
}

/** Payments without the price grain (design payPage's empty card: the lock, two lines). */
function PaymentsClosed() {
  const t = useT(BOOK_NS)
  const frame = usePortalFrame()
  // owr-s3-8 (look C-8): the same "Your customers" button as the Payments page (its people icon)
  usePortalBand({ title: t('title.payments'), actions: [{ id: 'customers', label: t('head.customers'), href: `${frame.prefix}/customers`, icon: <Users size={16} aria-hidden /> }] })
  return (
    <div className="fw-book-page">
      <Card padded>
        <EmptyState icon={<Lock size={22} aria-hidden />} title={t('pay.closedTitle')} description={t('pay.closedBody')} />
      </Card>
    </div>
  )
}
