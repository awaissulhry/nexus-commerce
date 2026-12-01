'use client'

import { useEffect, useRef, useState } from 'react'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { getCustomerUrgency, type CustomerUrgency } from '../../../_shared/customer-urgency/api'
import { useCoalesced } from '../../orders/hooks'

/**
 * F-CW-302 (10-design §3.6; lead settle S35) — the customer's urgency as the Work tab reads it: whether the customer's switch is on (the
 * sheet's urgency acts), how many of its orders are urgent of at most how many. owr-s2-32 step 4b (S2's answer; the Owner 11-29: words
 * with no place in the design are left out): the foot LINE that said it under the sheet went — the read stays for the switch.
 *
 * Host-only: ONE read, GET /production/brands/:partyId/urgency (the read the work order's Customer card makes), made ONLY on the
 * customer's Work tab and ONLY with workorders.view — never on Sales › Orders or Made to measure (several customers: no one switch).
 * Without the right, or when the read fails: no urgency part at all (quiet, never an error band, never "0"). The customer never sees
 * this line: it is the office's.
 */

/** The urgency part of the foot line. */
export interface UrgencyFoot {
  /** The customer's switch: off → no customer chip on any row, and the sort has no middle part. */
  readonly on: boolean
  /** The orders the customer marks Urgent now that count (over every company it works with). */
  readonly used: number
  /** The most it may mark (each company's own list has its own quota: their sum). */
  readonly max: number
  /**
   * T.0 (lead): the customer has orders at MORE than one of our companies — each company with its own marks and quota, in the
   * read's order, so the foot names each ("Seed A 2 of at most 3 · Seed B 1 of at most 3"). Empty: one company (or none) — the
   * plain words.
   */
  readonly companies: ReadonlyArray<{ readonly name: string; readonly used: number; readonly max: number }>
}

/**
 * The foot's urgency part from the read. A customer at two of our companies has two urgent lists, each with its own quota: when it
 * has orders at more than one, each company is named with its own numbers (T.0) — a sum would say a quota nobody has. With orders
 * at one company: that company's numbers; with none: every list's, summed (nothing is marked then).
 */
export function urgencyFootOf(read: Pick<CustomerUrgency, 'urgency' | 'companies'>): UrgencyFoot {
  const withOrders = read.companies.filter((entry) => entry.orders.length > 0)
  const basis = withOrders.length === 1 ? withOrders : read.companies
  const used = basis.reduce((sum, entry) => sum + entry.use.used, 0)
  const max = basis.length > 0 ? basis.reduce((sum, entry) => sum + entry.use.max, 0) : read.urgency.max
  const companies = withOrders.length > 1 ? withOrders.map((entry) => ({ name: entry.company.name, used: entry.use.used, max: entry.use.max })) : []
  return { on: read.urgency.on, used, max, companies }
}

/** A live change after which the part is read again: the customer's urgency changed, or its portal settings (the switch, the quota). */
export const urgencyFootTouched = (type: string): boolean => type === 'brand_production.urgency_changed' || type === 'partner_portal.settings_changed'

/**
 * The foot's urgency part for the customer's Work tab: read only while `enabled` (the Work tab shown AND workorders.view), again on a
 * live change of the urgency or the portal settings (coalesced, 800 ms) and when the live channel comes back. null: not read, no
 * right, or the read failed — the foot then says the sort only.
 */
export function useUrgencyFoot(partyId: string, enabled: boolean): UrgencyFoot | null {
  const api = useOfficeApi()
  const [foot, setFoot] = useState<UrgencyFoot | null>(null)
  const turn = useRef(0)
  const read = useRef<() => void>(() => undefined)
  read.current = () => {
    if (!enabled) return
    const mine = ++turn.current
    getCustomerUrgency(api, partyId).then(
      (value) => mine === turn.current && setFoot(urgencyFootOf(value)),
      () => mine === turn.current && setFoot(null),
    )
  }
  useEffect(() => {
    if (!enabled) {
      turn.current += 1
      setFoot(null)
      return
    }
    read.current()
  }, [api, partyId, enabled])
  const again = useCoalesced(() => read.current(), 800)
  useLiveBus({ onChange: (change) => urgencyFootTouched(change.type) && again(), onReconnect: again }, enabled)
  return foot
}
