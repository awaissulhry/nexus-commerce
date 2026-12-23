'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { touchesPrices } from '../../../../lib/prices-sheet/model'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { FinancePageHead } from '../../agreed-prices/FinancePageHead'
import { readOfficeNotEqual } from '../../prices-by-customer/api'
import { PricesTopView, type PricesTab } from './PricesTopView'

function Title() {
  return <FinancePageHead title={useT('finance-prices')('page.title')} />
}

/**
 * The top of Prices, the same on its three lists: Do we agree? · Agreed prices · Price lists. Each tab is a page with its own address, so an
 * old link still opens. Only the count of the lines that are not equal is read here, and only for who may see prices.
 */
export function PricesTop({ tab }: { readonly tab: PricesTab }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const prefix = usePathname().replace(/\/(finance|sales)\/.*$/, '')
  const lists = session.permissions.includes('pricelists.view')
  const prices = lists && session.permissions.includes('money.price')
  const [notEqual, setNotEqual] = useState<number | null>(null)
  const read = useCallback(() => {
    // A count that cannot be read is not drawn: the list below says its own trouble.
    if (prices) readOfficeNotEqual(api).then(setNotEqual, () => setNotEqual(null))
  }, [api, prices])
  useEffect(read, [read])
  const again = useCoalesced(read, 1200)
  useLive((change) => {
    if (touchesPrices(change.type)) again()
  }, read)
  return (
    <WithMessages namespaces={['finance-prices']}>
      {/* The two finance lists draw the title themselves, open or shut; who has the price lists alone reads their own title. */}
      {tab === 'lists' && prices && <Title />}
      <PricesTopView prefix={prefix} tab={tab} notEqual={notEqual} tabs={{ agree: prices, agreed: prices, lists }} onTab={(href) => router.push(href)} />
    </WithMessages>
  )
}
