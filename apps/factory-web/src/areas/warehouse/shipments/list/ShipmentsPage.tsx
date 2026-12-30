'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { listShipments, listSiteSettings, printDdtOf, type ShipmentRow, type SiteSettings } from '../api'
import { printDdtsPlan, type PrintOutcome } from '../daily-model'
import { downloadText, useCoalesced, useLive } from '../hooks'
import {
  abilitiesOf,
  cardPress,
  carrierWords,
  cutOffCards,
  cutOffsBySite,
  listAddress,
  liveTouches,
  readProblem,
  addressOf,
  SHIPMENT_BAR,
  rowsQuery,
  shipmentsCsv,
  tileCounts,
  todayAddress,
  zonedToday,
  type ShipmentsAddress,
} from '../model'
import { SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping' // N33
import { valuesIn, withoutField } from '../../../../list-frame/filters/model'
import type { PrintDdtsModel, ShipmentsListModel } from './list-model'
// F-OP-121: New shipment's one hook.
import { useNewShipment } from '../new/use-new-shipment'
import { mayShipUnreleasedOf } from '../new/before-release' // owr-b-68 (BLOCKS D22)
import { ShipmentsListView } from './view/ShipmentsListView'
// B-W2b-410
import { gridOf, queueCsv } from '../queue/model'
import { depthAbilitiesOf, DEPTH_NS } from '../queue/shared/depth'
import { useShipmentsDepth } from '../queue/use-queue'
// B-W2b-412
import { useDispatch } from '../end-of-day/use-dispatch'
import { plantTimeZone } from '../../../../lib/i18n/clock'
import { useUpdates } from '../../../../shell/live/use-updates'

/** The open shipments the ship-today queue reads at once (its cards, tiles and rows). */
const QUEUE_LIMIT = 200

/**
 * `/w/<company>/warehouse/shipments` (SCR-066): the ship-today queue first — the shipments that have not left yet (DRAFT
 * and PACKED, up to 200 read at once), a card per carrier with today's cut-off (the site's shipping settings) and what is
 * ready and still to pack, the tiles (to pack, to label, labelled but not handed over, in transit) — then every
 * shipment by state (`?rows=`), 50 a page with Show more; the search by number, order, customer PO, customer or tracking
 * number (`?q=`) and the filter bar (`?f=`, N33; one carrier `?carrier=`, one site `?site=`). Live: a shipment or DDT event waits behind "N updates · Show". New shipment (`?new=1`, `&order=<id>`
 * from the order studio) plans a DRAFT from what quality released and is not shipped yet, then opens it. Export N = CSV.
 * B-W2a-71: Print N DDTs — each selected shipment's live DDT on its site's document printer, one call each, the outcome
 * per shipment in words; the freight charged in the CSV with the price grain; `?rows=evidence`.
 */
export function ShipmentsPage() {
  return (
    <WithMessages namespaces={['shipments', 'lists', DEPTH_NS]}>
      <ShipmentsContainer />
    </WithMessages>
  )
}


function ShipmentsContainer() {
  const t = useT('shipments')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/warehouse\/shipments\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const search = params?.toString() ?? ''
  const address = useMemo(() => addressOf(new URLSearchParams(search)), [search])
  const { rows, q, carrier } = address
  // N33: what the filter bar asks; without the state for the tiles (each picks its own).
  const term = SHIPMENT_BAR.term(address)
  const countsTerm = SHIPMENT_BAR.counts(address)
  const site = address.site ?? valuesIn(SHIPMENT_FILTERS, term, 'site')[0] ?? null
  const today = zonedToday()
  const d = useT(DEPTH_NS)

  const [queue, setQueue] = useState<{ items: ShipmentRow[] | null; more: boolean; problem: string | null }>({ items: null, more: false, problem: null })
  const [list, setList] = useState<ShipmentsListModel['list']>({ items: null, more: false, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [inTransit, setInTransit] = useState<number | null>(null)
  const [sites, setSites] = useState<SiteSettings[] | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<ShipmentsListModel['notice']>(null)
  const [printDdts, setPrintDdts] = useState<PrintDdtsModel | null>(null)
  const printKeys = useRef<Record<string, string>>({})
  const readId = useRef(0)

  const go = useCallback((next: Partial<ShipmentsAddress>) => router.replace(listAddress(pathname, { ...address, ...next }), { scroll: false }), [router, pathname, address])
  const onCarrier = (next: string | null) => go(cardPress(address, next))

  const load = useCallback(async () => {
    const id = ++readId.current
    setList((current) => ({ ...current, problem: null }))
    // The queue (cards, tiles, today's rows) and the in-transit count are read under the search too.
    const queueRead = listShipments(api, { open: true, q, limit: QUEUE_LIMIT, f: countsTerm })
      .then((page) => {
        if (id !== readId.current) return null
        setQueue({ items: page.shipments, more: page.nextCursor !== null, problem: null })
        return page
      })
      .catch((error: unknown) => {
        if (id === readId.current) setQueue({ items: null, more: false, problem: readProblem(error) })
        throw error
      })
    listShipments(api, { status: 'SHIPPED', q, limit: QUEUE_LIMIT, f: countsTerm })
      .then((page) => id === readId.current && setInTransit(page.nextCursor === null ? page.shipments.length : null))
      .catch(() => id === readId.current && setInTransit(null))
    if (can.viewSettings && sites === null) {
      listSiteSettings(api)
        .then((answer) => setSites(answer))
        .catch(() => setSites([]))
    }
    try {
      // B-W2b-410: Ship today, At risk, Exceptions and the search are the queue's grids (useShipmentsDepth); the W1 read
      // here keeps the tiles.
      if (gridOf(rows, q)) {
        await queueRead.catch(() => undefined)
        if (id !== readId.current) return
      } else if (rows === 'today') {
        const page = await queueRead
        if (!page) return
        setList({ items: page.shipments, more: page.nextCursor !== null, problem: null })
        setCursor(null)
      } else {
        queueRead.catch(() => undefined)
        const page = await listShipments(api, rowsQuery(rows, q, null, term))
        if (id !== readId.current) return
        setList({ items: page.shipments, more: page.nextCursor !== null, problem: null })
        setCursor(page.nextCursor)
      }
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setList({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, rows, q, term, countsTerm, can.viewSettings, sites])

  useEffect(() => {
    setList({ items: null, more: false, problem: null })
    void load()
    // `sites` is read once (load reads it when it is still unread); the rows and the search read again.
  }, [api, rows, q, term])

  const more = useCallback(async () => {
    if (!cursor || rows === 'today') return
    const id = readId.current // N33: a page of the old filter never comes under the new one
    try {
      const page = await listShipments(api, rowsQuery(rows, q, cursor, term))
      if (id !== readId.current) return
      setList((current) => ({ items: [...(current.items ?? []), ...page.shipments.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id !== readId.current) return
      setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }, [api, cursor, rows, q, term])

  // Live: a shipment or DDT event, a release → "N updates · Show" (rows never move under the cursor).
  const reread = useCoalesced(() => void load(), 900)
  const live = useLive(
    (change) => {
      if (!liveTouches(change)) return
      news(change)
      if (create) return
      reread()
    },
    () => void load(),
  )

  // ---- New shipment ---------------------------------------------------------------------------------------------------

  // ---- F-OP-121: New shipment is ONE hook (../new/use-new-shipment.ts), shared with the order page's Create shipment… ----
  // `?new=1` (the band's New shipment, a palette command) and `&order=<id>` from the order studio's Create shipment.
  const wantsNew = params?.get('new') === '1'
  const wantedOrder = params?.get('order') ?? null
  const opened = useRef(false)
  const newShipment = useNewShipment({
    api,
    defaults: () => {
      const defaults = sites?.[0]?.settings ?? null
      return { transportBy: defaults?.defaultTransportBy ?? 'CARRIER', carrierCode: defaults?.defaultCarrierCode ?? '', serviceCode: defaults?.defaultServiceCode ?? '' }
    },
    onCreated: (shipment) => router.push(`${prefix}/warehouse/shipments/${shipment.id}`),
    unreleased: mayShipUnreleasedOf(session.permissions), // owr-b-68 (BLOCKS D22): a batch style's garments before their release
    onClosed: () => {
      if (!wantsNew) return
      opened.current = false
      router.replace(listAddress(pathname, address), { scroll: false })
    },
  })
  const create = newShipment.model
  const openCreate = newShipment.open
  useEffect(() => {
    if (!wantsNew || opened.current || !can.manage) return
    opened.current = true
    openCreate(wantedOrder)
  }, [wantsNew, wantedOrder, can.manage, openCreate])
  // ---- end F-OP-121

  // ---- B-W2b-410: the queue in depth ----------------------------------------------------------------------------------------

  const depthCan = useMemo(() => depthAbilitiesOf(session.permissions), [session.permissions])
  const depth = useShipmentsDepth({
    rows,
    q,
    term,
    todayTerm: SHIPMENT_BAR.term(todayAddress(address)),
    countsTerm,
    carrier,
    site,
    companySites: session.sites.map((entry) => entry.id),
    prefix,
    can: depthCan,
    onSite: (next) => go({ site: next, carrier: null, f: withoutField(address.f, 'site') }),
    onCarrier,
    onOpen: (id) => router.push(`${prefix}/warehouse/shipments/${id}`),
    onPlan: (salesOrderId) => openCreate(salesOrderId),
    onExport: (picked) =>
      downloadText(
        `shipments-queue-${today}.csv`,
        queueCsv(picked, { header: (column) => d(`csv.${column}`), status: (status) => d(`status.${status}`), risk: (value) => d(`risk.${value}`), hold: (reason) => d(`holdReason.${reason}`) }),
      ),
  })

  // ---- B-W2b-412: pickups, the day's close, Mark handed over ------------------------------------------------------------------

  const dispatch = useDispatch({ siteId: depth.model.siteId, today: depth.model.today.state === 'ready' ? depth.model.today.value.site.today : today, prefix, onChanged: () => void load() })

  // ---- the model ---------------------------------------------------------------------------------------------------------

  const cutOffs = useMemo(() => cutOffsBySite(sites), [sites])
  const cards = queue.items ? cutOffCards(queue.items, cutOffs, today, plantTimeZone()) : null
  const shown = list.items
  const model: ShipmentsListModel = {
    prefix,
    can,
    today,
    rows,
    q,
    carrier,
    term,
    list,
    cards: queue.problem ? null : cards,
    tiles: tileCounts(queue.items, queue.more, inTransit),
    asOf,
    live,
    updates,
    notice,
    create,
    printDdts,
    depth: depth.model,
    dispatch: dispatch.model,
  }

  // ---- Print N DDTs (B-W2a-71) ---------------------------------------------------------------------------------------------

  const printWords = (error: unknown): PrintOutcome['words'] => {
    if (!isApiError(error)) return { key: 'printDdts.why.internal' }
    if (error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue).includes('printerId'))) return { key: 'printDdts.why.noPrinter' }
    if (error.kind === 'conflict') return { key: 'printDdts.why.state' }
    if (error.kind === 'forbidden') return { key: 'printDdts.why.forbidden' }
    if (error.kind === 'not_found') return { key: 'printDdts.why.notFound' }
    return { key: 'printDdts.why.internal' }
  }

  const runPrintDdts = async () => {
    if (!printDdts || printDdts.busy || printDdts.outcomes) return
    const picked = (shown ?? []).filter((row) => printDdts.ids.includes(row.id))
    const plan = printDdtsPlan(picked)
    setPrintDdts({ ...printDdts, busy: true })
    const outcomes: PrintOutcome[] = []
    // One at a time: each is its own print command on its own site's printer.
    for (const row of plan.printable) {
      const key = (printKeys.current[row.id] ??= newIdempotencyKey())
      try {
        await printDdtOf(api, row.id, key)
        outcomes.push({ id: row.id, number: row.number, ddt: row.ddt?.number ?? null, state: 'queued', words: { key: 'printDdts.why.queued' } })
      } catch (error) {
        outcomes.push({ id: row.id, number: row.number, ddt: row.ddt?.number ?? null, state: 'refused', words: printWords(error) })
      }
    }
    for (const row of plan.skipped) outcomes.push({ id: row.id, number: row.number, ddt: null, state: 'skipped', words: { key: row.status === 'CANCELLED' ? 'printDdts.why.cancelled' : 'printDdts.why.noDdt' } })
    printKeys.current = {}
    setPrintDdts((current) => (current ? { ...current, busy: false, outcomes } : current))
  }

  const exportRows = (ids: string[]) => {
    const picked = (shown ?? []).filter((row) => ids.includes(row.id))
    downloadText(
      `shipments-${today}.csv`,
      shipmentsCsv(picked, {
        header: (column) => t(`csv.${column}`),
        status: (status) => t(`status.${status}`),
        carrier: (row) => {
          const words = carrierWords(row)
          return t(words.key, words.params)
        },
      }, { price: can.price }),
    )
  }

  return (
    <ShipmentsListView
      model={model}
      actions={{
        onRows: (next) => go(SHIPMENT_BAR.view(address, next)),
        onFilter: (next) => go(SHIPMENT_BAR.change(address, next)), // N33
        onClear: () => go({ rows: 'all', q: '', carrier: null, site: null, f: '' }),
        onSearch: (next) => go({ q: next }),
        onCarrier,
        onMore: () => void more(),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onOpen: (id) => router.push(`${prefix}/warehouse/shipments/${id}`),
        onExport: exportRows,
        onDismissNotice: () => setNotice(null),
        onNew: () => openCreate(null),
        ...newShipment.actions, // F-OP-121: onNewClose … onNewCreate, onNewOther
        onPrintDdts: (ids) => {
          printKeys.current = {}
          setPrintDdts({ ids, busy: false, outcomes: null })
        },
        onPrintDdtsGo: () => void runPrintDdts(),
        onPrintDdtsClose: () => setPrintDdts((current) => (current?.busy ? current : null)),
        depth: depth.actions,
        dispatch: dispatch.actions,
      }}
    />
  )
}
