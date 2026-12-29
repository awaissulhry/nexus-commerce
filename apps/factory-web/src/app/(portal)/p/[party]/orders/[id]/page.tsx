'use client'

import dynamic from 'next/dynamic'
import { use } from 'react'
import { twice } from '../../../../../../lib/ahead/twice'
import { usePortalFrame } from '../../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../../portal/supplier/orders/parts'

// One address for two kinds of people: each gets the program of their own page (the server draws it, and names its files in the page).
const SupplierOrderPage = dynamic(twice(() => import('../../../../../../portal/supplier/orders/OrderPage').then((module) => module.SupplierOrderPage)))
const CustomerOrderPage = dynamic(twice(() => import('../../../../../../portal/customer/orders/OrderPage').then((module) => module.CustomerOrderPage)))

/**
 * `/p/<party code>/orders/<id>?tab=…` — one order: a supplier's purchase order (B-W2b-179); a customer's order is B-W2b-191's
 * (the same address, picked here by the person's kind — plan §12, a merge point).
 */
export default function PortalOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { kinds } = usePortalFrame()
  // B-W2b-179: the supplier's purchase order.
  if (kinds.includes('SUPPLIER')) return <SupplierOrderPage id={id} />
  // B-W2b-191: the customer's order (Overview first; pp-w1).
  if (kinds.includes('CUSTOMER')) return <CustomerOrderPage id={id} />
  return <NotInAccessHere />
}
