'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { PRICED_ORDERS_READ } from '@nexus/factory-domain/pricing/lives'
import { PRICED_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { WithMessages } from '../../../record-panels/i18n'
import { listFilter } from '../../../list-frame/filters/model' // N33
import { ListFilterBar, NoRowsWithFilters } from '../../../list-frame/filters/ListFilterBar'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useT } from '../../../lib/i18n/provider'
import { useLiveBus } from '../../../shell/live/use-live'
import { useBrowserNetwork } from '../../../shell/office/use-network'
import { LINES_GRID_NS } from '../../../lib/lines-grid/model'
import { NS as AGREED_NS } from '../../../lib/agreed-grid/model'
import { PricesShut } from '../../../lib/agreed-grid/view/PricesShut'
import { NS, refusedAnswerOf, type PriceTab, type PricesAct, type PricesAnswer } from '../../../lib/prices-sheet/model'
import { usePricesRead } from '../../../lib/prices-sheet/use-prices-read'
import { PricesSheet } from '../../../lib/prices-sheet/view/PricesSheet'
import { useMockupBig } from '../../../lib/order-lines/mockup-big' // owr-s4-f2b
import { FileViewer } from '../../../lib/record-thread/popups/view/FileViewer'
import { officeDoorOf } from '../agreed-prices/model'
import { BarCustomers } from '../agreed-prices/BarCustomers'
import { FinancePageHead } from '../agreed-prices/FinancePageHead'
import { AgreePage } from '../prices/agree/AgreePage'
import { PricesTop } from '../prices/top/PricesTop'
import { readOfficePrices, runOfficePricesAct } from './api'
import { byOrderQuery, officeActsOf, officeOrderHref, PRICES_BAR, pricesAddressOf, pricesQueryOf, type PricesAddress } from './model'

/**
 * owr-s4-4 step 4.3 — Finance › Prices by customer (`/w/<company>/finance/prices-by-customer?tab=&f=`; design § 5c; prototype sheet.js
 * `pricesPage('office')`, office.js:112): the filter bar (N33), the customer chips (a fast way into its Customer field), the five KPI tiles ("The customer's own total"), the note with "Agreed
 * prices 2027", the card with the tabs and the sheet with "Customer" ("The customer's prices" = "Our prices"). Our price is typed on an
 * ORDER line (it becomes "by hand"; the undo arrow puts the agreed price back). Only a person with the price right opens it (pricelists.view
 * AND the price grain — Agreed prices' door): anybody else gets the shut page and NOTHING is read. Live as the portal's page.
 * owr-s4-10 (P13): the page draws its own head "Prices by customer" (FinancePageHead) — open or shut, so a person without the price right
 * reads the page's title (never the bare area "Finance"), and one whose shell has no band row reads it on top of the page.
 */
export function PricesByCustomerPage() {
  return (
    <WithMessages namespaces={[NS, AGREED_NS, 'lists', 'order-life', 'finance-prices', LINES_GRID_NS]}>
      <Door />
    </WithMessages>
  )
}

function Door() {
  const session = useOfficeSession()
  const t = useT('finance-prices')
  const byOrder = useSearchParams()?.get('view') === 'orders'
  const door = useMemo(() => officeDoorOf(session.permissions), [session.permissions])
  if (!door.open) {
    return (
      <>
        <FinancePageHead title={t('page.title')} />
        <div className="fw-prs-page">
          <PricesShut door="office" />
        </div>
      </>
    )
  }
  return (
    <>
      <FinancePageHead title={t('page.title')} />
      {byOrder ? <Open mayPrice={door.may.price} /> : <AgreePage />}
    </>
  )
}

function Open({ mayPrice }: { mayPrice: boolean }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(NS)
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const life = useT('order-life')
  const words = useT('finance-prices')
  const address = useMemo(() => pricesAddressOf(params), [params])
  const { tab, f } = address
  const [query, setQuery] = useState('')
  const addressRef = useRef(address)
  addressRef.current = address
  const go = useCallback((next: Partial<PricesAddress>) => router.replace(`${pathname}${byOrderQuery(pricesQueryOf({ ...addressRef.current, ...next }))}`, { scroll: false }), [pathname, router])

  const readOf = useCallback((terms: { readonly tab: PriceTab; readonly q: string }, signal: AbortSignal) => readOfficePrices(api, { ...terms, f: addressRef.current.f }, signal), [api])
  const prices = usePricesRead(readOf, tab, query, f)
  const live = useLiveBus({ onChange: (change) => prices.onLive(change.type), onReconnect: prices.onReconnect })
  // owr-gh-c-visual-p4 (V13-P26): no connection (the browser's network, or the API does not answer): the sheet's foot says Offline.
  const offline = useBrowserNetwork() === 'offline' || live === 'offline'

  const onTab = useCallback((next: PriceTab) => go(PRICES_BAR.view(addressRef.current, next)), [go])
  // N33: the filter bar, above the sheet and there while it reads, fails or is empty.
  const bar = listFilter(PRICED_ORDER_FILTERS, {
    term: PRICES_BAR.term(address),
    onTerm: (term) => go(PRICES_BAR.change(addressRef.current, term)),
    words: { state: (value) => life(`life.${value}`), price: (value) => t(`tabs.${value}`) },
  })

  const load = prices.load
  const onAct = useCallback(
    async (act: PricesAct): Promise<PricesAnswer> => {
      try {
        const count = await runOfficePricesAct(api, act)
        load(false)
        return { ok: true, count }
      } catch (error) {
        const refused = refusedAnswerOf(error)
        if (!refused.ok && (refused.why === 'stale' || refused.why === 'gone')) load(false)
        return refused
      }
    },
    [api, load],
  )
  const prefix = companyPrefix(session.company?.code ?? '')
  const hrefOf = useCallback((order: Parameters<typeof officeOrderHref>[1], act?: Parameters<typeof officeOrderHref>[2]) => officeOrderHref(prefix, order, act), [prefix])
  const acts = useMemo(() => officeActsOf(session.permissions), [session.permissions])
  // owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128 "Open the mockup"): a line's picture opens its mockup in the ONE file viewer
  // (lib/order-lines/mockup-big: the line's own `mockup.fileId`, through the files' own routes and walls).
  const mockupBig = useMockupBig(api)

  return (
    <div className="fw-prs-page">
      <PricesTop tab="agree" />
      <div className="fw-prt-by">
        <Button size="sm" asChild>
          <Link href={pathname}>{words('more.lines')}</Link>
        </Button>
      </div>
      <ListFilterBar filter={bar} />
      <BarCustomers filter={bar} />
      {prices.read?.cut && <Banner tone="warning" title={t('page.cut', { count: PRICED_ORDERS_READ })} />}
      <PricesSheet
        door="office"
        read={prices.read}
        loading={prices.state === 'loading'}
        reloading={prices.reloading}
        error={prices.state === 'failed' ? t('page.failed') : null}
        onRetry={prices.retry}
        tab={tab}
        onTab={onTab}
        query={query}
        onQuery={setQuery}
        mayPrice={mayPrice}
        mayTake={false}
        flashKeys={prices.flashKeys}
        acts={acts}
        hrefOf={hrefOf}
        onAct={onAct}
        onOpenMockup={mockupBig.open}
        offline={offline}
      />
      {f !== '' && prices.state === 'ready' && prices.read?.orders.length === 0 && <NoRowsWithFilters filter={bar} />}
      {mockupBig.model ? (
        <FileViewer files={mockupBig.model.files} index={0} onIndex={() => undefined} onClose={mockupBig.onClose} returnFocusTo={mockupBig.model.returnTo} onDownload={mockupBig.onDownload} onRetry={mockupBig.onRetry} />
      ) : null}
    </div>
  )
}
