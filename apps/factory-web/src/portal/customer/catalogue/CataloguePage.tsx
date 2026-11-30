'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { useOffline } from '../orders/hooks'
import { newOrderHref } from '../neworder/model'
// owr-s4-6b (P8): the band's "A new design…" opens its own window (owb-pd-lm8 had it open the New order window); it sends through
// today's new-design path — a draft order with ONE line in the customer's words (the New order window's "New: <kind>" line).
import { addCustomLine, createDraft } from '../neworder/api'
import { NotInAccess } from '../neworder/view/parts'
import { useOrderingWords } from '../neworder/words'
import { useT } from '../../../lib/i18n/provider'
import { fetchCatalogue, fetchCataloguePictures, fetchStyle, type CatalogueRead, type StyleDetail } from './api'
import { catalogueBandOf } from './band'
import { cardStyleIds, catalogueHref, filtersOf, garmentTypeOf, NEW_DESIGN_NAME_MAX, newDesignLineOf, NS, orderHeld, picturesOf, resultIds, type CatalogueFilters } from './model'
// ---- B-TH-276: "Ask about this style" (New order with the style carried in). owr-s4-6b (P6): the empty page's "Ask us" went with the
// two cards ("Nothing here yet."); "Ask a question" stays in the band's ⋯ (the frame's own, the account conversation).
import { askStyleHeld, askStyleHref } from './model'
// ---- end B-TH-276
import { CatalogueView } from './view/CatalogueView'
import { newDesignHeld, type NewDesignModel } from './view/NewDesignWindow'
// owb-pd4 (step 4.5): the product page.
import { productHref } from './product/product-model'
import type { StyleDetailModel } from './view/StyleDetailDialog'

/**
 * `/p/<party>/catalogue?style=<id>` for a customer (B-W2b-194, SCR-226; design portal.customer.catalogue): the styles they may buy
 * (GET /portal/catalogue) as TWO cards (owr-s4-6b P6: no search, no filter chips, no Cards | List — an old address's filters are
 * still read), the style in a DetailModal (GET /portal/catalogue/:styleId, `style=` keeps it), "Order it…" opens the draft of New
 * order & reorder (`/orders/new?styles=…`). owr-s4-6b P8: "A new design…" opens its own window; "Ask the factory" makes a draft
 * order with the new design as its one line and opens it (add the mockup, then send it). No partner live event names a price list
 * or a range change: the page reads again when the tab comes back or the live channel reconnects, and says "Catalogue updated ·
 * Show" when what it shows changed.
 */
export function CustomerCataloguePage() {
  return (
    <WithMessages namespaces={[NS, 'ds-words', 'lists', /* owb-pd4: the product page link */ 'portal-product']}>
      <CatalogueContainer />
    </WithMessages>
  )
}

type Load = 'loading' | 'error' | 'ready'

const signature = (read: CatalogueRead): string => JSON.stringify(read.styles.map((style) => [style.id, style.priceFrom ?? null, style.colours.length, style.range]))

function CatalogueContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const search = useSearchParams()
  const words = useOrderingWords()
  const offline = useOffline()
  const allowed = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.catalogue.view')
  const mayOrder = frame.me.permissions.includes('portal.orderRequests.manage')
  const filters = useMemo(() => filtersOf(search), [search])
  const styleId = search?.get('style') ?? null

  const [load, setLoad] = useState<Load>('loading')
  const [read, setRead] = useState<CatalogueRead | null>(null)
  const [pending, setPending] = useState<CatalogueRead | null>(null)
  const [offlineSince, setOfflineSince] = useState<string | null>(null)
  // owr-s4-6b (P8): the "A new design" window while it is open.
  const [design, setDesign] = useState<NewDesignModel | null>(null)
  const [detail, setDetail] = useState<{ id: string; state: StyleDetailModel['state']; detail: StyleDetail | null } | null>(null)
  const [detailTry, setDetailTry] = useState(0)
  // owb-pd-lm18 (look match A8): the cards' pictures (their small copies), read once per set of files the catalogue names.
  const [pictures, setPictures] = useState<Record<string, string>>({})
  const styleKey = read ? cardStyleIds(read.styles).join(',') : ''
  const styles = read?.styles
  useEffect(() => {
    if (!styleKey || !styles) return
    const control = new AbortController()
    fetchCataloguePictures(api, styleKey.split(','), control.signal)
      .then((answer) => setPictures(picturesOf(styles, answer, true)))
      .catch(() => undefined)
    return () => control.abort()
    // The styles' pictures are read again only when the set of styles with a picture changes.
  }, [api, styleKey])
  const readRef = useRef<CatalogueRead | null>(null)
  readRef.current = read

  const go = useCallback((next: CatalogueFilters, extra: { style?: string | null } = {}) => router.replace(catalogueHref(frame.prefix, next, { style: extra.style === undefined ? styleId : extra.style }), { scroll: false }), [router, frame.prefix, styleId])

  // The styles for these filters.
  const filterKey = JSON.stringify(filters)
  useEffect(() => {
    if (!allowed) return
    const control = new AbortController()
    setLoad((state) => (readRef.current ? state : 'loading'))
    fetchCatalogue(api, filters, control.signal)
      .then((next) => {
        setRead(next)
        setPending(null)
        setLoad('ready')
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return
        setLoad('error')
        if (isApiError(error) && error.kind === 'unavailable') setOfflineSince(readRef.current?.asOf ?? null)
      })
    return () => control.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, allowed, filterKey])

  const retry = () => {
    setLoad('loading')
    fetchCatalogue(api, filters)
      .then((next) => {
        setRead(next)
        setLoad('ready')
      })
      .catch(() => setLoad('error'))
  }

  // Read again quietly (tab back, reconnect): changes wait behind "Catalogue updated · Show".
  const recheck = useCallback(() => {
    if (!readRef.current) return
    fetchCatalogue(api, filters)
      .then((next) => {
        if (readRef.current && signature(next) !== signature(readRef.current)) setPending(next)
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, filterKey])
  usePortalLive({ onReconnect: recheck }, allowed)
  useEffect(() => {
    const onVisible = () => (document.visibilityState === 'visible' ? recheck() : undefined)
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [recheck])

  useEffect(() => {
    if (offline) setOfflineSince((since) => since ?? readRef.current?.asOf ?? new Date().toISOString())
    else setOfflineSince(null)
  }, [offline])

  // The style on show (`style=`).
  useEffect(() => {
    if (!allowed || !styleId) {
      setDetail(null)
      return
    }
    const control = new AbortController()
    setDetail((current) => ({ id: styleId, state: 'loading', detail: current?.id === styleId ? current.detail : null }))
    fetchStyle(api, styleId, control.signal)
      .then((next) => setDetail({ id: styleId, state: 'ready', detail: next }))
      .catch((error: unknown) => {
        if (control.signal.aborted) return
        setDetail({ id: styleId, state: isApiError(error) && error.kind === 'not_found' ? 'missing' : 'error', detail: null })
      })
    return () => control.abort()
  }, [api, allowed, styleId, detailTry])

  const held = orderHeld({ mayOrder, preview: frame.me.preview, offline })
  const add = (ids: readonly string[]) => {
    if (held || ids.length === 0) return
    router.push(newOrderHref(frame.prefix, { way: 'pick', styles: ids }))
  }

  // ---- owr-s4-6b (P8, prototype prod.js:153-158 + :165 prodNew): "A new design" — the window, then today's new-design path ---------
  const tp = useT('portal-product')
  const { toast } = useToast()
  const askFactory = async () => {
    const current = design
    if (!current || current.busy || held) return
    const name = current.name.trim().slice(0, NEW_DESIGN_NAME_MAX)
    // owr-s4-11 (look SP-P8): the button is solid; a press without a name says why at the name field (the design's prodNew).
    const refused = newDesignHeld(current)
    if (refused || !name) {
      setDesign({ ...current, problem: refused ?? 'newDesign.nameFirst' })
      return
    }
    setDesign({ ...current, busy: true, problem: null })
    let draftId: string | null = null
    try {
      // A draft order named by the design, with ONE line in the customer's words: the New order window's "New: <kind>" line. The office
      // sees the customer's drafts (B-CP-071) and makes the product from it ("Make style draft"); the customer adds the mockup and sends.
      const made = await createDraft(api, { source: 'PICKER', subject: name })
      draftId = made.request.id
      const kindWord = tp(`newDesign.kind.${current.kind}`)
      const garment = garmentTypeOf(made.request.madeToMeasure?.garmentTypes ?? [], current.kind, [kindWord])
      await addCustomLine(api, made.request.id, { version: made.request.version, line: newDesignLineOf(name, kindWord, garment) })
      toast(tp('newDesign.done'), 'success')
      setDesign(null)
      router.push(newOrderHref(frame.prefix, { draft: made.request.id }))
    } catch {
      if (draftId) {
        // The draft is made but the line did not go in: open the draft, where the new design is added by hand.
        toast(tp('newDesign.lineFailed'), 'warning')
        setDesign(null)
        router.push(newOrderHref(frame.prefix, { draft: draftId }))
        return
      }
      setDesign({ ...current, busy: false, problem: 'newDesign.failed' })
    }
  }

  // owb-pd-lm8 (look match A8): the band says "Products" and "A new design…" — owr-s4-6b (P8): its own window, not the New order window.
  usePortalBand(
    allowed
      ? catalogueBandOf({
          words,
          start: newOrderHref(frame.prefix),
          startHeld: held ? words.t(held) : null,
          labels: { title: tp('list.title'), start: tp('list.newDesign') },
          onStart: () => setDesign((open) => open ?? { name: '', kind: 'suit', busy: false, problem: null }),
          startIcon: <Plus size={14} aria-hidden />,
          // owr-s4-11 (look SP-5 / W67): the design's big band button.
          startSize: 'lg',
        })
      : { title: tp('list.title') },
  )

  if (!allowed) return <NotInAccess admins={(frame.access?.admins ?? []).map((admin) => admin.displayName)} homeHref={frame.prefix} />

  const ids = resultIds(read)
  return (
    <CatalogueView
      model={{
        state: load,
        read,
        prefix: frame.prefix,
        addHeld: held,
        offlineSince,
        updated: pending !== null,
        pictures,
        newDesign: design,
        detail: detail
          ? {
              state: detail.state,
              id: detail.id,
              detail: detail.detail,
              ids,
              addHeld: held,
              sheetHref: `${frame.prefix}/catalogue/${encodeURIComponent(detail.id)}/sheet`,
              // B-TH-276: "Ask about this style" — New order with the style carried in.
              askHref: askStyleHref(frame.prefix, detail.id),
              askHeld: askStyleHeld({ mayOrder, preview: frame.me.preview, offline }),
              // owb-pd4 (step 4.5): the product's own page.
              productHref: productHref(frame.prefix, detail.id),
            }
          : null,
      }}
      actions={{
        // owb-pd4 (step 4.5): a product opens its page (Overview, Sizes); `style=` still opens the quick look (J / K, Add to order).
        onOpen: (id) => router.push(productHref(frame.prefix, id)),
        onAdd: add,
        onRetry: retry,
        onShowUpdate: () => {
          if (pending) setRead(pending)
          setPending(null)
        },
        detail: {
          onClose: () => go(filters, { style: null }),
          onGo: (id) => go(filters, { style: id }),
          onAdd: (id) => add([id]),
          onRetry: () => setDetailTry((n) => n + 1),
        },
        newDesign: {
          onName: (text) => setDesign((open) => (open ? { ...open, name: text, problem: null } : open)),
          onKind: (kind) => setDesign((open) => (open && !open.busy ? { ...open, kind } : open)),
          onAsk: () => void askFactory(),
          onClose: () => setDesign((open) => (open?.busy ? open : null)),
        },
      }}
    />
  )
}
