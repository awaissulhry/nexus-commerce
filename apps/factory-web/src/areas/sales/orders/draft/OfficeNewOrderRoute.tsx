'use client'

import { useEffect } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { OfficeDraftPage } from './OfficeDraftPage'

/**
 * `/w/<co>/sales/orders/new`: the ONE draft order — `?draft=<id>` the draft, nothing the start (the customer above the mail, the first input makes the
 * draft). An old address that names only a customer (`?party=`, the typed order that stood here) goes to that customer's page: its "New order" makes
 * their draft in one press.
 */
export function OfficeNewOrderRoute() {
  const search = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const old = search?.get('draft') ? null : customerOfOldAddress(pathname, search?.get('party') ?? null)
  useEffect(() => {
    if (old) router.replace(old)
  }, [old, router])
  return old ? null : <OfficeDraftPage />
}

export const customerOfOldAddress = (pathname: string, party: string | null): string | null => (party ? `${pathname.replace(/\/sales\/orders\/new\/?$/, '')}/sales/customers/${encodeURIComponent(party)}` : null)
