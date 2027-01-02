'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CheckCheck, Shirt } from 'lucide-react'
import { sheetFileName } from '@nexus/factory-domain/product/sheet/paper'
import { useToast } from '@nexus/ui/components'
import { Pill } from '@nexus/ui/primitives'
import { isApiError } from '../../../../lib/api/errors'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame } from '../../../shell/frame'
import { closedHere } from '../../../shell/model'
import { saveBytes, useOffline } from '../../orders/hooks'
import { NotInAccess } from '../../neworder/view/parts'
import { useOrderingWords } from '../../neworder/words'
import { fetchStyle, type StyleDetail } from '../api'
import { NS, orderHeld } from '../model'
import { fetchOrdersWith, fetchProductSizes, portalSheetPdf, type PortalOrderRow, type PortalProductSizes } from './api'
import { agreedPricesHref, bandPictureOf, changeAsksCardOf, portalProductOf, productHref, productTabOf, productTabsFor, readStateOf, roundsOf, techPackCardOf, type ProductRound } from './product-model'
import { fetchSamples } from '../../samples/api'
import { useOrderAgain } from '../use-order-again'
import { useChangeAsks } from './use-change-asks'
// owr-s4-7 (round 38 techPortalCard): the card "Tech pack" of the customer's OWN design.
import { useTechPacks } from './use-tech-packs'
import { PRODUCT_NS, ProductPageView, type ProductPageModel } from './view/ProductPageView'

/**
 * `/p/<party>/catalogue/<styleId>?tab=orders|sizes|papers|samples|change` — the customer's product page. A customer with the catalogue
 * (portal.catalogue.view) reads its own design or a product of the range priced for it (GET /portal/catalogue/:styleId: the brand wall is
 * the API's — another customer's product answers 404 and the page says "not in your catalogue"); with portal.salesOrders.view also its own
 * orders that name it, with portal.samples.view its sample rounds. "Order again" copies its last order with one press (../use-order-again).
 */
export function CustomerProductPage({ styleId }: { styleId: string }) {
  return (
    <WithMessages namespaces={[NS, PRODUCT_NS, 'ds-words']}>
      <ProductContainer styleId={styleId} />
    </WithMessages>
  )
}

function ProductContainer({ styleId }: { styleId: string }) {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const params = useSearchParams()
  const locale = useLocale()
  const words = useOrderingWords()
  const tp = useT(PRODUCT_NS)
  const offline = useOffline()
  const allowed = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.catalogue.view')
  const readsOrders = frame.me.permissions.includes('portal.salesOrders.view')
  const readsSamples = frame.me.permissions.includes('portal.samples.view')
  const tabIds = productTabsFor({ orders: readsOrders, samples: readsSamples })
  const tab = productTabOf(params?.get('tab'), tabIds)
  const mayOrder = frame.me.permissions.includes('portal.orderRequests.manage')
  const [state, setState] = useState<ProductPageModel['state']>('loading')
  const [detail, setDetail] = useState<StyleDetail | null>(null)
  const [orders, setOrders] = useState<PortalOrderRow[] | null>(null)
  // owb-pd5 (step 5.0; pd4s s.3): the product's Sizes (picture, size table, how to measure, protectors); null: not read or refused.
  const [sizes, setSizes] = useState<PortalProductSizes | null>(null)
  /** Which of the two that come beside the product answered, well or not: before that the page says nothing of them. */
  const [told, setTold] = useState({ sizes: false, orders: false })
  const [tick, setTick] = useState(0)

  const read = useCallback(
    (signal: AbortSignal) => {
      setState('loading')
      const over = (which: 'sizes' | 'orders') => (signal.aborted ? undefined : setTold((now) => (now[which] ? now : { ...now, [which]: true })))
      // owr-s4-f4b (the lead 12-05; walk F4a): the Sizes read answers the customer's own design too (the catalogue's own wall), so a
      // design the factory works on shows "Made to measure…" and its measurement sheets. owr-s4-f8: still no tech pack, asks or orders.
      // Asked together with the product: it waits for nothing of it.
      fetchProductSizes(api, styleId, signal)
        .then(setSizes)
        .catch(() => setSizes(null))
        .finally(() => over('sizes'))
      fetchStyle(api, styleId, signal)
        .then((next) => {
          setDetail(next)
          setState('ready')
          if (!readsOrders) return
          fetchOrdersWith(api, next.style.code, signal)
            .then((answer) => setOrders(answer.items))
            .catch(() => setOrders(null))
            .finally(() => over('orders'))
        })
        .catch((error: unknown) => {
          if (signal.aborted) return
          setDetail(null)
          setState(readStateOf(isApiError(error) ? error : null))
        })
    },
    [api, styleId, readsOrders],
  )

  useEffect(() => {
    if (!allowed) return
    const control = new AbortController()
    read(control.signal)
    return () => control.abort()
  }, [allowed, read, tick])

  // The sample rounds of this product, read with the page: the tab says how many there are.
  const [rounds, setRounds] = useState<readonly ProductRound[] | null | 'failed'>(null)
  useEffect(() => {
    if (!allowed || !readsSamples) return
    const control = new AbortController()
    fetchSamples(api, {}, control.signal)
      .then((answer) => setRounds(roundsOf(answer.rounds, styleId, frame.prefix)))
      .catch(() => (control.signal.aborted ? undefined : setRounds('failed')))
    return () => control.abort()
  }, [api, allowed, readsSamples, styleId, frame.prefix])
  const { busy, order } = useOrderAgain()

  const page = detail ? portalProductOf(detail, readsOrders ? (orders ?? []) : null, frame.prefix, locale, sizes) : null
  // owr-s4-7: the tech packs are read only for the customer's own design (the factory's range: no read, no card); Download asks the
  // right of the brand copies (portal.samples.view, server Q8).
  const works = detail?.style.worksOnIt === true // owr-s4-f8 (PRODUCTS row 3; prototype prod.js:64): "The factory works on it"
  const techPacks = useTechPacks({ api, styleId, own: allowed && state === 'ready' && page?.family === 'OWN' && !works, name: page?.name ?? '' })
  const techPackCard = techPackCardOf(page, techPacks.read, techPacks.busyId, techPacks.failed, frame.me.permissions.includes('portal.samples.view'))
  // owr-s4-34 (full list row 12): the customer's own change asks, read once the product is; the API says whether this person may ask now.
  const changeAsks = useChangeAsks({ api, styleId, enabled: allowed && state === 'ready' && !works })
  const facts = { mayOrder, preview: frame.me.preview, offline }
  // A design the factory works on goes on a draft, which who fills drafts may make.
  const orderHeldKey = orderHeld(works || !mayOrder ? { ...facts, mayOrder: frame.me.permissions.includes('portal.orderDrafts.edit') } : facts)
  // owr-s4-18 (A12; design prod.js:86, :180): "Download the sheet" downloads the customer's sheet PDF at once — the office's way (StyleRecord
  // downloadSheet): the API's file, saved as "<Name>-product-sheet.pdf" (the name the API gives it), "Downloaded: <name>"; a failure says
  // "The sheet could not be made." No printable page, no new tab.
  const { toast } = useToast()
  const downloadSheet = () => {
    if (!detail) return
    // owr-s4-20c (SP-5 / W67 d; design prod.js:180): saved under the name the PDF's paper carries (the sheet's own name, as the API names it)
    const name = sheetFileName(page?.sheet.name ?? detail.style.name)
    portalSheetPdf(api, styleId)
      .then((bytes) => {
        saveBytes(name, bytes, 'application/pdf')
        toast(tp('design.downloaded', { name }), 'success')
      })
      .catch(() => toast(tp('design.downloadFailed'), 'danger'))
  }
  // owr-s4-11 (look SP-P9 / SP-5 page, prototype prod.js:61-65 prodBand, portal): ‹ Products · the picture (36) · the name · "Your design"
  // (or "The factory's range") · the status chip · the big "+ Order it again…". The catalogue reads only ACTIVE products, so the chip
  // says Active (the design's emerald, as the office band's: owb-pd-wf2). The words are made here (the shell draws the band outside
  // this page's catalogue).
  const bandPicture = page ? bandPictureOf(page) : null
  usePortalBand(
    allowed
      ? {
          // owr-s4-f11 (walk W14): a product not offered (or a failed read) never keeps "Reading the product…" — the band says what the page says.
          title: page?.name ?? (state === 'missing' ? tp('state.missing') : state === 'error' ? tp('state.failed') : words.t('detail.reading')),
          back: { href: `${frame.prefix}/catalogue`, label: tp('list.title') },
          face: page
            ? {
                badge: (
                  <span className="fw-pprod-bandpic" aria-hidden>
                    {bandPicture ? <StoreImage src={bandPicture} alt="" loading="lazy" decoding="async" /> : <Shirt size={18} />}
                  </span>
                ),
                meta: (
                  <>
                    <span className="fw-pprod-bandref">{tp(page.family === 'OWN' ? 'band.own' : 'band.range')}</span>
                    {detail?.style.waitsFor ? (
                      <Pill tone="warning">{tp(detail.style.waitsFor === 'PRICE' ? 'list.waitsPrice' : 'list.worksOnIt')}</Pill>
                    ) : (
                      <Pill tone="success" className="fw-pprod-active" icon={<CheckCheck size={12} aria-hidden />}>
                        {tp('band.active')}
                      </Pill>
                    )}
                  </>
                ),
              }
            : null,
          // owr-s4-14b (item 10; design prod.js:112): no tabs in the band — they stand on the page under it (ProductPageView).
          tabs: null,
          actions: [],
        }
      : { title: tp('list.title') },
  )

  if (!allowed) return <NotInAccess {...closedHere(frame)} />
  return (
    <ProductPageView
      model={{
        state,
        tab,
        page,
        asks: changeAsksCardOf(changeAsks.read, changeAsks.sending, changeAsks.failed),
        tabs: tabIds.map((id) => ({ id, href: productHref(frame.prefix, styleId, id) })),
        rounds,
        reading: { sizes: !told.sizes, orders: readsOrders && !told.orders ? (detail?.style.orders ?? 1) : null },
        order: detail ? { key: detail.style.last && !works && mayOrder ? 'list.orderAgain' : 'list.orderIt', held: orderHeldKey ? words.t(orderHeldKey) : busy ? tp('again.busy') : null } : null,
        agreedHref: agreedPricesHref(frame.prefix, { seesPrices: detail?.seesPrices ?? false, readsOrders }),
        techPacks: techPackCard,
      }}
      onRetry={() => setTick((n) => n + 1)}
      onOrder={() => detail && order(detail.style)}
      onSheet={downloadSheet}
      onTechPackRetry={techPacks.retry}
      onTechPackDownload={techPacks.download}
      onAskChange={changeAsks.ask}
    />
  )
}
