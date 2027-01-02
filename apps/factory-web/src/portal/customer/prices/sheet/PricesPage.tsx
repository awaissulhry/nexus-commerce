'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Banner, useToast } from '@nexus/ui/components'
import { Spinner } from '@nexus/ui/primitives'
import { PRICED_ORDERS_READ } from '@nexus/factory-domain/pricing/lives'
import { PORTAL_PRICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { NS as AGREED_NS } from '../../../../lib/agreed-grid/model'
import { PricesShut } from '../../../../lib/agreed-grid/view/PricesShut'
import { listFilter } from '../../../../list-frame/filters/model' // N33 F1
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { NS, readsOnly, refusedAnswerOf, type PriceTab, type PricesAct, type PricesAnswer } from '../../../../lib/prices-sheet/model'
import { useUndo } from '../../../../lib/undo/use-undo'
import { bringBack } from '../../neworder/api'
import { usePricesRead } from '../../../../lib/prices-sheet/use-prices-read'
import { PricesNote } from '../../../../lib/prices-sheet/view/PricesNote'
import { PricesSheet } from '../../../../lib/prices-sheet/view/PricesSheet'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../../shell/frame'
import { portalDoorOf } from '../agreed/model'
import { pricesBandOf } from '../band'
import { OwnPriceClearOnOrder, readPortalPrices, runPortalPricesAct } from './api'
import { mayTakeOf, portalActsOf, portalOrderHref, PORTAL_PRICES_BAR, pricesAddressOf, pricesQueryOf, type PricesAddress } from './model'
import { usePricesRowActs } from './use-row-acts'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { useOffline } from '../../orders/hooks'
import { SHEET_NS } from '../../orders/sheet/view/SheetParts'
import { FileViewer } from '../../../../lib/record-thread/popups/view/FileViewer' // owr-s4-f2b
import { useMockupBig } from '../../../../lib/order-lines/mockup-big'
import { pageYear } from '../../../../lib/i18n/clock'
import { FootWaits } from '../../../shell/FootWaits'

/**
 * owr-s4-4 step 4.2 — the customer's Orders › Prices (`/p/<party>/prices?tab=&f=`; design § 5c; prototype sheet.js `pricesPage('portal')`,
 * portal.js:163): the band "Prices", five KPI tiles, the note with "Agreed prices 2027", the card with the tabs and the sheet ("Your prices —
 * you calculate" = "Factory prices"). Only a role that sees prices opens it (else the shut page, nothing read); "Take the factory price"
 * needs the answer right. Reads again on the live channel (an agreed price, a price on an order, a line) and the rows it changed flash.
 * N33 F1: the office's filter bar above it (PORTAL_PRICES_FILTERS, asked on the server before the newest 500 are taken; no saved views
 * in the portal), its term in the address beside the tab; more than one read holds: the warning.
 */
export function PortalPricesPage() {
  return (
    // owr-s4-f7 (PORTAL H11): S2's sheet words and "Review and send" — the act column acts in place with them.
    <WithMessages namespaces={[NS, AGREED_NS, 'portal-order-acts', 'lists', SHEET_NS, DRAFT_NS, 'order-life', 'list-filters' /* the bar over the list comes with it */]}>
      <Door />
    </WithMessages>
  )
}

/** The two sides of the prices (../band.ts): this one is "On my orders". */
function usePricesBand(): void {
  const { prefix } = usePortalFrame()
  const t = useT(AGREED_NS)
  usePortalBand(pricesBandOf(t, 'onOrders', prefix, pageYear()))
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
  usePricesBand()
  return (
    <div className="fw-prs-page">
      <PricesShut door="portal" />
    </div>
  )
}

function Waiting() {
  const t = useT(NS)
  usePricesBand()
  return (
    <div className="fw-prs-page">
      <FootWaits />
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
  const life = useT('order-life')
  // The tab and the filter bar live in the address (`?tab=neq&f=…`): a link, Back and a reload keep them.
  const address = useMemo(() => pricesAddressOf(params), [params])
  const { tab, f } = address
  const [query, setQuery] = useState('')
  const addressRef = useRef(address)
  addressRef.current = address
  const go = useCallback((next: Partial<PricesAddress>) => router.replace(`${pathname}${pricesQueryOf({ ...addressRef.current, ...next })}`, { scroll: false }), [pathname, router])

  const readOf = useCallback((terms: { readonly tab: PriceTab; readonly q: string }, signal: AbortSignal) => readPortalPrices(api, { ...terms, f: addressRef.current.f }, signal), [api])
  const prices = usePricesRead(readOf, tab, query, f)
  usePortalLive({ onChange: (change) => prices.onLive(change.type), onReconnect: prices.onReconnect })
  usePricesBand()

  // N33 F1: one price state picked in the bar IS its tab, and the other way round.
  const onTab = useCallback((next: PriceTab) => go(PORTAL_PRICES_BAR.view(addressRef.current, next)), [go])
  // N33 F1: the filter bar, above the sheet and there while it reads, fails or is empty.
  const bar = listFilter(PORTAL_PRICES_FILTERS, {
    term: PORTAL_PRICES_BAR.term(address),
    onTerm: (term) => go(PORTAL_PRICES_BAR.change(addressRef.current, term)),
    words: { state: (value) => life(`life.${value}`), price: (value) => t(`tabs.${value}`) },
  })

  const load = prices.load
  const said = useT('portal-order-acts')
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const onAct = useCallback(
    async (act: PricesAct): Promise<PricesAnswer> => {
      try {
        const count = await runPortalPricesAct(api, act)
        load(false)
        if (act.kind === 'deleteDraft') {
          const { id } = act.order
          doneWithUndo({
            message: said('said.deleted', { count: 1 }),
            undone: said('said.broughtBack'),
            undo: async (key) => {
              const late = (await bringBack(api, [id], key)).results.find((result) => !result.ok)
              if (!late) return 'undone'
              toast(late.words?.[locale] ?? said('said.failed'), 'danger')
              return 'said'
            },
            onAnswer: () => load(false),
          })
          return { ok: true, count, said: true }
        }
        return { ok: true, count }
      } catch (error) {
        if (error instanceof OwnPriceClearOnOrder) return { ok: false, why: 'price' }
        const refused = refusedAnswerOf(error)
        if (!refused.ok && (refused.why === 'stale' || refused.why === 'gone')) load(false)
        return refused
      }
    },
    [api, doneWithUndo, load, locale, said, toast],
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
      {prices.state === 'loading' ? <FootWaits /> : null}
      <ListFilterBar filter={bar} />
      {prices.read?.cut && <Banner tone="warning" title={t('page.cut', { count: PRICED_ORDERS_READ })} />}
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
        note={<PricesNote door="portal" readOnly={readsOnly('portal', mayTakeOf(frame.me.permissions), acts)} />}
        hrefOf={hrefOf}
        onAct={onAct}
        deletesAtOnce
        onRowAct={rowActs.onRowAct}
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
