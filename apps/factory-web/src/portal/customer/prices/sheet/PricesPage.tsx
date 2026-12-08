'use client'

import { useCallback, useMemo, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Spinner } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../record-panels/i18n'
import { useT } from '../../../../lib/i18n/provider'
import { NS as AGREED_NS } from '../../../../lib/agreed-grid/model'
import { PricesShut } from '../../../../lib/agreed-grid/view/PricesShut'
import { NS, isPriceTab, refusalWhyOf, type PriceTab, type PricesAct, type PricesAnswer } from '../../../../lib/prices-sheet/model'
import { usePricesRead } from '../../../../lib/prices-sheet/use-prices-read'
import { PricesNote } from '../../../../lib/prices-sheet/view/PricesNote'
import { PricesSheet } from '../../../../lib/prices-sheet/view/PricesSheet'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../../shell/frame'
import { portalDoorOf } from '../agreed/model'
import { OwnPriceClearOnOrder, readPortalPrices, runPortalPricesAct } from './api'
import { AGREED_PATH, mayTakeOf, portalActsOf, portalOrderHref } from './model'
import { usePricesRowActs } from './use-row-acts'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { useOffline } from '../../orders/hooks'
import { SHEET_NS } from '../../orders/sheet/view/SheetParts'
import { FileViewer } from '../../../../lib/record-thread/popups/view/FileViewer' // owr-s4-f2b
import { useMockupBig } from '../../../../lib/order-lines/mockup-big'

/**
 * owr-s4-4 step 4.2 — the customer's Orders › Prices (`/p/<party>/prices?tab=`; design § 5c; prototype sheet.js `pricesPage('portal')`,
 * portal.js:163): the band "Prices", five KPI tiles, the note with "Agreed prices 2027", the card with the tabs and the sheet ("Your prices —
 * you calculate" = "Factory prices"). Only a role that sees prices opens it (else the shut page, nothing read); "Take the factory price"
 * needs the answer right. Reads again on the live channel (an agreed price, a price on an order, a line) and the rows it changed flash.
 */
export function PortalPricesPage() {
  return (
    // owr-s4-f7 (PORTAL H11): S2's sheet words and "Review and send" — the act column acts in place with them.
    <WithMessages namespaces={[NS, AGREED_NS, 'lists', SHEET_NS, DRAFT_NS]}>
      <Door />
    </WithMessages>
  )
}

function Door() {
  const frame = usePortalFrame()
  const seesPrices = frame.access ? frame.access.role?.seesPrices === true : null
  const door = portalDoorOf(frame.me.permissions, seesPrices)
  if (door === 'shut') return <Shut />
  if (door === 'wait') return <Waiting />
  return <Open />
}

function Shut() {
  const t = useT(NS)
  usePortalBand({ title: t('page.title.portal') })
  return (
    <div className="fw-prs-page">
      <PricesShut door="portal" />
    </div>
  )
}

function Waiting() {
  const t = useT(NS)
  usePortalBand({ title: t('page.title.portal') })
  return (
    <div className="fw-prs-page">
      <p className="fw-prs-loading" role="status">
        <Spinner size={14} />
        {t('page.reading')}
      </p>
    </div>
  )
}

function Open() {
  const api = usePortalApi()
  const frame = usePortalFrame()
  const t = useT(NS)
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const asked = params.get('tab')
  const tab: PriceTab = isPriceTab(asked) ? asked : 'all'
  const [query, setQuery] = useState('')

  const readOf = useCallback((terms: { readonly tab: PriceTab; readonly q: string }, signal: AbortSignal) => readPortalPrices(api, terms, signal), [api])
  const prices = usePricesRead(readOf, tab, query, '')
  usePortalLive({ onChange: (change) => prices.onLive(change.type), onReconnect: prices.onReconnect })
  usePortalBand({ title: t('page.title.portal') })

  // The tab lives in the address (`?tab=neq`): a link, Back and a reload keep it.
  const onTab = useCallback((next: PriceTab) => router.replace(next === 'all' ? pathname : `${pathname}?tab=${next}`, { scroll: false }), [pathname, router])

  const load = prices.load
  const onAct = useCallback(
    async (act: PricesAct): Promise<PricesAnswer> => {
      try {
        const count = await runPortalPricesAct(api, act)
        load(false)
        return { ok: true, count }
      } catch (error) {
        if (error instanceof OwnPriceClearOnOrder) return { ok: false, why: 'price' }
        const why = refusalWhyOf(error)
        if (why === 'stale' || why === 'gone') load(false)
        return { ok: false, why }
      }
    },
    [api, load],
  )
  const hrefOf = useCallback((order: Parameters<typeof portalOrderHref>[1], act?: Parameters<typeof portalOrderHref>[2]) => portalOrderHref(frame.prefix, order, act), [frame.prefix])
  const acts = useMemo(() => portalActsOf(frame.me.permissions, frame.me.preview), [frame.me.permissions, frame.me.preview])
  // owr-s4-f7 (PORTAL H11): Send…, Withdraw and Ask to cancel act here, as S2's Orders sheet.
  const rowActs = usePricesRowActs(useCallback(() => load(false), [load]))
  // owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128 "Open the mockup"): a line's picture opens its mockup in the ONE file viewer
  // (S2's opener, lib/order-lines/mockup-big: the line's own `mockup.fileId`, through the files' own routes and walls).
  const mockupBig = useMockupBig(api)
  // owr-gh-c-visual-p4 (V13-P26): the sheet's foot says Offline with the portal's own "No connection", never Live.
  const offline = useOffline()

  return (
    <div className="fw-prs-page">
      {rowActs.parts}
      <PricesSheet
        door="portal"
        read={prices.read}
        loading={prices.state === 'loading'}
        reloading={prices.reloading}
        error={prices.state === 'failed' ? t('page.failed') : null}
        onRetry={prices.retry}
        tab={tab}
        onTab={onTab}
        query={query}
        onQuery={setQuery}
        mayPrice={false}
        mayTake={mayTakeOf(frame.me.permissions)}
        flashKeys={prices.flashKeys}
        acts={acts}
        note={<PricesNote door="portal" agreedHref={`${frame.prefix}${AGREED_PATH}`} year={new Date().getFullYear()} />}
        hrefOf={hrefOf}
        onAct={onAct}
        onRowAct={rowActs.onRowAct}
        onOpenMockup={mockupBig.open}
        offline={offline}
      />
      {mockupBig.model ? (
        <FileViewer files={mockupBig.model.files} index={0} onIndex={() => undefined} onClose={mockupBig.onClose} returnFocusTo={mockupBig.model.returnTo} onDownload={mockupBig.onDownload} onRetry={mockupBig.onRetry} />
      ) : null}
    </div>
  )
}
