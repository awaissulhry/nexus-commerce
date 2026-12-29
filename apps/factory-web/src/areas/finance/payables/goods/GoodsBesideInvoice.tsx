'use client'

import { Coins } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { buyingRights } from '../../../purchasing/buying/model'
import type { PriceOf, PriceWaits } from '../../../purchasing/buying/price-after/model'
import { usePriceAfter } from '../../../purchasing/buying/price-after/use-price-after'
import { useBuyingWords } from '../../../purchasing/buying/words'
import { dayInstant } from '../../_shared/model'
import type { SupplierInvoice } from '../api'
import { asksForGoods } from './model'

/**
 * On a supplier's invoice that is here before the price of its goods: "Goods of this supplier came without an order", with the window that writes
 * their price, the invoice's own prices filled in (purchasing/buying/price-after). Then the invoice finds them by itself. Only for who writes a
 * purchase price: buys, sends orders and sees costs.
 */
export function GoodsBesideInvoice({ invoice, onWritten }: { readonly invoice: SupplierInvoice; readonly onWritten: () => void }) {
  const session = useOfficeSession()
  const rights = buyingRights(session.permissions)
  if (!rights.order || !rights.cost || !asksForGoods(invoice)) return null
  return (
    <WithMessages namespaces={['buying-now']}>
      <Goods invoice={invoice} onWritten={onWritten} />
    </WithMessages>
  )
}

function Goods({ invoice, onWritten }: { readonly invoice: SupplierInvoice; readonly onWritten: () => void }) {
  const api = useOfficeApi()
  const price = usePriceAfter({ api, may: true, companyId: invoice.company.id, supplierId: invoice.supplier.id, onChanged: onWritten })
  return (
    <>
      <GoodsWaiting rows={price.waiting} supplier={invoice.supplier.name} onWrite={(of) => price.open({ ...of, invoiceId: invoice.id })} />
      {price.element}
    </>
  )
}

const SHOWN = 3
/** One line for each delivery that waits, the newest three. View only. */
export function GoodsWaiting({ rows, supplier, onWrite }: { readonly rows: readonly PriceWaits[]; readonly supplier: string; readonly onWrite: (of: PriceOf) => void }) {
  const t = useBuyingWords()
  const locale = useLocale()
  return rows.slice(0, SHOWN).map((row) => (
    <Banner
      key={`${row.why}:${row.order?.id ?? row.receipt.id}`}
      tone="info"
      title={t(row.present ? 'price.invoice.GIFT' : row.replaces ? 'price.invoice.REPLACEMENT' : row.order ? 'price.invoice.NO_PRICE' : 'price.invoice.NO_ORDER', { supplier, number: row.order?.number ?? row.receipt.name, claim: row.replaces ?? '' })}
      action={
        <Button size="sm" onClick={() => onWrite(row.order ? { purchaseOrderId: row.order.id } : { receiptId: row.receipt.id })}>
          <Coins size={14} aria-hidden /> {t('price.write')}
        </Button>
      }
    >
      {[row.first.map((thing) => thing.name).join(', '), t('price.came', { day: formatDate(dayInstant(row.cameOn), { locale }) })].join(' · ')}
    </Banner>
  ))
}
