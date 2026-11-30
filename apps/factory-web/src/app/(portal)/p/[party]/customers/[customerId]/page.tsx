'use client'

import { use } from 'react'
import { BookRoute } from '../../../../../../portal/customer/book/BookRoute'

/**
 * `/p/<party code>/customers/<id>?tab=overview|work|money|people` — one of the brand's own customers (owr- order workflow, the rest —
 * plan.md § 1 group 1, R33 a; permission portal.brandCustomers.view): the band (the name, the money flag, Payment received…, New
 * order) and Overview · Work · Money · People & addresses. A record page: no nav row of its own (its address lights Customers › Your
 * customers), no RECORD_PAGES line (the factory never links to the book). owr-s3-3 (S3 web A): portal/customer/book/CustomerPage.
 */
export default function PortalBrandCustomerPage({ params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = use(params)
  return <BookRoute page="customer" customerId={customerId} />
}
