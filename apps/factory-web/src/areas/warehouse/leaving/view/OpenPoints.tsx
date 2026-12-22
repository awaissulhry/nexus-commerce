'use client'

import type { ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { ORDER_WARNING_WORDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { useLocale } from '../../../../lib/i18n/provider'
import { GoodsWithoutPrice } from '../../../sales/orders/price/GoodsWithoutPrice'

/**
 * What is still open about goods that leave, beside a payment (each window says that one with its orders): a second person's yes to the price, and
 * pieces without a price, with "Set the price…" for who may. Never a stop and never a sum: who lets goods leave may not see one.
 */
export function OpenPoints({ kinds, shipmentIds = [] }: { readonly kinds: readonly OrderWarningKind[]; readonly shipmentIds?: readonly string[] }): ReactElement | null {
  const locale = useLocale()
  const rest = kinds.filter((kind) => kind !== 'PAYMENT_DUE_AT_SHIP')
  if (rest.length === 0) return null
  return (
    <>
      {rest.map((kind) => (kind === 'PRICE_TO_FOLLOW' && shipmentIds.length > 0 ? <GoodsWithoutPrice key={kind} shipmentIds={shipmentIds} /> : <Banner key={kind} tone="warning" title={ORDER_WARNING_WORDS[kind][locale === 'it' ? 'it' : 'en']} />))}
    </>
  )
}
