'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { addLines, createShipment, getShipment, joinableShipments, listShipments, readyOrders, type ReadyOrder } from '../shipments/api'
import { joinHeld, readProblem, writeProblem } from '../shipments/model'
import { shipRightsOf } from '../../sales/orders/record/shipments/legs/model'
// owb-ss-lm1a (look match): each order's own act opens the window "Ship the whole order…"; the order's picture.
import { ShipWholeOrderWindow } from '../../sales/orders/record/shipments/ShipWholeOrderWindow'
import { asksWhere } from '../../sales/orders/record/shipments/ways/where'
import { LegActWindow } from '../../sales/orders/record/shipments/legs/LegActWindow'
import { ShipmentWindow } from '../shipments/window/ShipmentWindow'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { useLeaving } from '../leaving/use-leaving'
import { LEAVING_NS } from '../leaving/model'
import { papersOf, takeBackPack } from '../pack-window/api'
import { PaperBackWindow } from '../pack-window/PaperBackWindow'
import { packProblem, PACK_NS, type PackFor } from '../pack-window/model'
import { PackWindow } from '../pack-window/PackWindow'
import { useLive } from '../shipments/hooks'
import { useToast } from '@nexus/ui/components'
import { OurWarehousesPage } from '../our-warehouses/OurWarehousesPage'
import { newLabelsPdf, ourWarehouses, type OurWarehouse } from '../../sales/orders/record/shipments/legs/api'
import { pictureReader } from '../../../lib/record-picture/api'
import { addLinesOf, addressOf, addressText, byCustomer, CHIP_OF, CHIP_PAGE, chipCountOf, chipQuery, foundIn, onTheWayRows, oneShipmentBody, oneShipmentHeld, oneShipmentWords, packOrdersOf, selectionOf, shipmentLinesOf, toggled, toggledCustomer, toSendRows, type ReadyAddress, type ChipCount, type ShipmentLine, type ShippingTab, hasGoods } from './model'
import { askedByOrder } from '../packages/model'
import { PackagesOnTop } from '../packages/PackagesOnTop'
import { bringsPaper, useLacks } from './use-lacks'
import { ReadyToShipView, type Part, type ReadyToShipViewModel } from './view/ReadyToShipView'

/**
 * `/w/<company>/warehouse/ready-to-ship?tab=` (shipping.view) — Shipping, the ONE page of what goes out: To send · On the way · In our
 * warehouse · Arrived · All. `/warehouse/our-warehouses` opens it on its tab (`tab`), and an address of before (`?shipments=`) too.
 *
 * To send: the packages customers ask for (areas/warehouse/packages, `?package=`), the orders with ready pieces that nobody asked for
 * (`GET /shipping/ready`), what is started and what waits for the driver. "Pack…" and "Ship…" open ONE window (../pack-window) for who packs;
 * who only plans makes a draft as before. "It left" is one press with Undo (../leaving), for one row or for all.
 */
export function ReadyToShipPage({ tab }: { readonly tab?: ShippingTab } = {}): ReactElement {
  return (
    <WithMessages namespaces={['ready-to-ship', 'shipments', 'orders', LEAVING_NS, PACK_NS]}>
      <Container {...(tab ? { tab } : {})} />
    </WithMessages>
  )
}

/** The address every tab has, whichever door opened the page. */
const HOME = '/warehouse/ready-to-ship'

function Container({ tab: usual }: { readonly tab?: ShippingTab }): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  const plan = rights.plan
  const mayPack = rights.send && session.permissions.includes('shipping.pack')
  const pictures = useMemo(() => pictureReader(api), [api])
  const [shipping, setShipping] = useState<{ readonly orderId: string; readonly companyId: string } | null>(null)
  // A row's next step once it left: Mark delivered through the shipment window (one press; the window shows only when the Warehouse
  // refuses or warns), It arrived at the warehouse through the leg's own window
  const [rowAct, setRowAct] = useState<{ readonly shipmentId: string; readonly act: 'delivered' | 'arrived' } | null>(null)
  const [packing, setPacking] = useState<PackFor | null>(null)
  const { toast } = useToast()
  const locale = useLocale()
  const w = useT(PACK_NS)
  const [orders, setOrders] = useState<Part<ReadyOrder[]>>({ state: 'reading' })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [drafts, setDrafts] = useState<ReadyToShipViewModel['drafts']>([])
  // N33: the filter bar over every part, the tab and Find are the page's address, so Back and a copied link keep them.
  const pathname = usePathname()
  const search = useSearchParams()?.toString() ?? ''
  const address = useMemo(() => addressOf(new URLSearchParams(search), usual), [search, usual])
  const { tab, f, q } = address
  const go = (next: Partial<ReadyAddress>) => router.replace(addressText(usual && next.tab !== undefined ? `${prefix}${HOME}` : pathname, { ...address, ...next }), { scroll: false })
  // What stands here and what is on its way are read together (both tabs count); Arrived and All when they are open.
  type Page = { readonly rows: readonly ShipmentLine[]; readonly count: ChipCount }
  const [pages, setPages] = useState<Part<Readonly<Partial<Record<ShippingTab, Page>>>>>({ state: 'reading' })
  const [waiting, setWaiting] = useState<number | null>(null)
  /** What lies in our warehouses: its customers may ask for a package too. */
  const [inOurs, setInOurs] = useState<readonly OurWarehouse[]>([])
  const [busy, setBusy] = useState(false)
  const [inPackages, setInPackages] = useState<Readonly<Record<string, number>>>({})
  const [asked, setAsked] = useState(0)
  const [problem, setProblem] = useState<ReadyToShipViewModel['problem']>(null)
  const key = useRef<{ body: string; key: string } | null>(null)
  // owr-gh-s2-ship-anyway (glitch hunt F6): a stop the person may pass (409 override/*, e.g. overs SHIP_OVER_ORDERED) opens "Do it
  // anyway…" for the act pressed — One shipment or Add to SH-… — whose press sends that act again with the reason.
  const s = useT('shipments')
  const r = useT('ready-to-ship')
  const [anyway, setAnyway] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly words: string; readonly run: (override: OverrideInput) => void } | null>(null)

  const orderSeq = useRef(0)
  const loadOrders = useCallback(() => {
    const mine = ++orderSeq.current
    setOrders({ state: 'reading' })
    readyOrders(api, f)
      .then((rows) => mine === orderSeq.current && setOrders({ state: 'ready', value: rows }))
      .catch((error: unknown) => mine === orderSeq.current && setOrders({ state: 'failed', problem: readProblem(error) }))
  }, [api, f])
  const pageSeq = useRef(0)
  const loadShipments = useCallback(() => {
    const mine = ++pageSeq.current
    const wanted: ShippingTab[] = [...new Set<ShippingTab>(['send', 'way', ...(CHIP_OF[tab] ? [tab] : [])])]
    Promise.all(wanted.map((which) => listShipments(api, { ...chipQuery(CHIP_OF[which]!), f, ...(q ? { q } : {}), limit: CHIP_PAGE })))
      .then((answers) => {
        if (mine !== pageSeq.current) return
        setPages({ state: 'ready', value: Object.fromEntries(wanted.map((which, index) => [which, { rows: shipmentLinesOf(answers[index]!.shipments), count: chipCountOf(answers[index]!) }])) as Partial<Record<ShippingTab, Page>> })
      })
      .catch((error: unknown) => mine === pageSeq.current && setPages({ state: 'failed', problem: readProblem(error) }))
    // How many wait in our warehouse; not read, the tab says no number.
    ourWarehouses(api).then((sites) => mine === pageSeq.current && (setInOurs(sites), setWaiting(sites.reduce((sum, site) => sum + site.atWarehouse.length, 0))), () => undefined)
  }, [api, f, q, tab])
  useEffect(() => loadOrders(), [loadOrders])
  useEffect(() => loadShipments(), [loadShipments])
  const { lacks, again: lacksAgain } = useLacks(api, pages.state === 'ready' ? (pages.value.send?.rows ?? []) : [])
  useLive((change) => {
    if (bringsPaper(change.type)) lacksAgain()
    if (change.type.startsWith('shipment.') || change.type.startsWith('ddt.')) loadShipments()
    if (change.type === 'shipment.created' || change.type.startsWith('quality.release')) loadOrders()
  }, loadShipments)
  const page = pages.state === 'ready' ? pages.value[tab] : undefined
  const shipments: ReadyToShipViewModel['shipments'] = pages.state !== 'ready' ? pages : page ? { state: 'ready', value: page.rows } : { state: 'reading' }

  const rows = orders.state === 'ready' ? orders.value : []
  const groups = useMemo(() => byCustomer(rows), [rows])
  const shownGroups = useMemo(() => foundIn(groups, q), [groups, q])
  const selection = selectionOf(groups, ticked)

  // "Add to SH-…": the DRAFTs of the ticked orders' ONE customer that the first ticked order may join.
  const first = selection.customers.length === 1 ? (selection.orderIds[0] ?? null) : null
  useEffect(() => {
    if (!plan || !first) return setDrafts([])
    let live = true
    joinableShipments(api, first)
      .then((answer) => live && setDrafts(answer.shipments.filter((row) => row.status === 'DRAFT' && joinHeld(row.joinable) === null).map((row) => ({ shipmentId: row.shipmentId, number: row.number }))))
      .catch(() => live && setDrafts([]))
    return () => {
      live = false
    }
  }, [api, plan, first])

  const held = oneShipmentHeld({ plan, selection, busy })
  const open = (shipmentId: string) => router.push(`${prefix}/warehouse/shipments/${encodeURIComponent(shipmentId)}`)

  const oneShipment = async (override?: OverrideInput) => {
    if (held) return
    const made = oneShipmentBody(rows, selection.orderIds)
    if (!made) return
    // With a reason it is a new request (the body names the override): a new Idempotency-Key.
    const body = { ...made, ...(override ? { override } : {}) }
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const shipment = await createShipment(api, body, key.current.key)
      setAnyway(null)
      open(shipment.id)
    } catch (error) {
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        const pieces = body.lines.reduce((sum, line) => sum + line.quantity, 0)
        setAnyway({ warnings, words: s('new.create', { count: pieces }), run: (again) => void oneShipment(again) })
        return
      }
      setAnyway(null)
      // An order has no delivery address yet: the order's own window asks for it, and offers the others with it.
      const first = asksWhere(error) ? rows.find((row) => row.salesOrderId === selection.orderIds[0]) : undefined
      if (first) return setShipping({ orderId: first.salesOrderId, companyId: first.companyId })
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
      if (said.reload) loadOrders()
    } finally {
      setBusy(false)
    }
  }

  const addTo = async (shipmentId: string, override?: OverrideInput) => {
    if (busy || !plan || selection.customers.length !== 1) return
    setBusy(true)
    setProblem(null)
    try {
      const shipment = await getShipment(api, shipmentId)
      await addLines(api, shipmentId, shipment.version, addLinesOf(rows, selection.orderIds), override)
      setAnyway(null)
      open(shipmentId)
    } catch (error) {
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        const number = drafts.find((draft) => draft.shipmentId === shipmentId)?.number ?? ''
        setAnyway({ warnings, words: r('act.addTo', { number }), run: (again) => void addTo(shipmentId, again) })
        return
      }
      setAnyway(null)
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
      if (said.reload) loadOrders()
    } finally {
      setBusy(false)
    }
  }

  const readAgain = () => {
    loadOrders()
    loadShipments()
  }
  const leaving = useLeaving({ onDone: loadShipments })
  const papers = (row: ShipmentLine) => {
    openPdfWhenMade(() => papersOf(api, [row.id]), `${row.number}.pdf`)
      .then(loadShipments)
      .catch((error: unknown) => {
        const said = packProblem(error, locale)
        toast(said.detail ?? w(said.key), 'danger')
      })
  }
  // The printer of the warehouse did not make them: as a PDF they come out of any printer.
  const newLabel = (row: ShipmentLine) => {
    openPdfWhenMade(() => newLabelsPdf(api, row.id), `${row.number}.pdf`)
      .then(loadShipments)
      .catch((error: unknown) => {
        const said = packProblem(error, locale)
        toast(said.detail ?? w(said.key), 'danger')
      })
  }
  const [opening, setOpening] = useState<ShipmentLine | null>(null)
  const paperBack = async (row: ShipmentLine) => {
    setBusy(true)
    try {
      await takeBackPack(api, row.id, {}, newIdempotencyKey())
      setOpening(null)
      toast(w('done.undone', { number: row.number }), 'success')
    } catch (error) {
      const said = packProblem(error, locale)
      toast(said.detail ?? w(said.key), 'danger')
    } finally {
      setBusy(false)
      readAgain()
    }
  }

  // Packages customers ask for: one part, with its own windows.
  const company = session.company?.id ?? ''
  const customers = hasGoods(groups.map((group) => ({ partyId: group.partyId, name: group.name, companyId: rows.find((row) => row.partyId === group.partyId)?.companyId ?? company })), inOurs, company)
  const onHold = new Set((pages.state === 'ready' ? (pages.value.send?.rows ?? []) : []).filter((row) => row.held).map((row) => row.id))
  const top = (
    <PackagesOnTop
      customers={customers}
      onPackages={(packs) => {
        setInPackages(askedByOrder(packs))
        setAsked(packs.length)
      }}
      onMoved={readAgain}
      onHold={onHold}
      {...(mayPack ? { onPack: (shipmentId: string, name: string) => setPacking({ kind: 'shipment', shipmentId, name }) } : {})}
    />
  )

  const here = pages.state === 'ready' && pages.value.send ? toSendRows(pages.value.send.rows) : null
  const way = pages.state === 'ready' ? pages.value.way : undefined
  const exact = (n: number): ChipCount => ({ n, more: false })
  const counts: NonNullable<ReadyToShipViewModel['counts']> = {
    ...(here && orders.state === 'ready' ? { send: exact(asked + groups.reduce((sum, group) => sum + group.orders.length, 0) + here.started.length + here.packed.length) } : {}),
    ...(way ? { way: { n: onTheWayRows(way.rows).length, more: way.count.more } } : {}),
    ...(waiting === null ? {} : { warehouse: exact(waiting) }),
    ...(page && (tab === 'arrived' || tab === 'all') ? { [tab]: page.count } : {}),
  }

  // Several sites on the page: each row says where it stands, and one press lets the boxes of ONE site go.
  const places = new Set([...(pages.state === 'ready' ? [...(pages.value.send?.rows ?? []), ...(way?.rows ?? []), ...(page?.rows ?? [])] : [])].map((row) => row.siteId))

  const model: ReadyToShipViewModel = {
    siteNames: places.size > 1 ? new Map(session.sites.map((site) => [site.id, site.name])) : null,
    top,
    inPackages,
    prefix,
    workHref: session.permissions.includes('workorders.view') ? `${prefix}/production/now` : null,
    plan,
    send: rights.send,
    pack: mayPack,
    mayTakeBack: leaving.mayTakeBack,
    mayTakeBackArrival: leaving.mayTakeBackArrival,
    groups: orders.state === 'ready' ? { state: 'ready', value: shownGroups } : orders,
    ticked,
    lacks,
    picked: { orders: selection.orderIds.length, customers: selection.customers.length, pieces: selection.pieces },
    one: { words: mayPack ? { key: selection.orderIds.length > 1 ? 'act.together' : 'act.ship', params: { count: selection.orderIds.length } } : oneShipmentWords(selection.orderIds.length), held },
    drafts: selection.customers.length === 1 ? drafts : [],
    busy: busy || leaving.busy,
    problem,
    tab,
    q,
    shipments,
    counts,
    pictures,
    term: f,
    oneSite: session.sites.length < 2,
    warehouse: <OurWarehousesPage />,
  }
  return (
    <>
    <ReadyToShipView
      model={model}
      actions={{
        onTick: (id) => {
          setTicked((current) => toggled(current, id))
          setProblem(null)
        },
        onTickCustomer: (group) => {
          setTicked((current) => toggledCustomer(current, group))
          setProblem(null)
        },
        onClear: () => {
          setTicked(new Set())
          setProblem(null)
        },
        onShip: (salesOrderId) => {
          const order = rows.find((row) => row.salesOrderId === salesOrderId)
          if (!order) return
          if (mayPack) setPacking({ kind: 'orders', orders: packOrdersOf(rows, [salesOrderId]) })
          else setShipping({ orderId: order.salesOrderId, companyId: order.companyId })
        },
        onOneShipment: () => (mayPack ? (held ? undefined : setPacking({ kind: 'orders', orders: packOrdersOf(rows, selection.orderIds) })) : void oneShipment()),
        onAddTo: (id) => void addTo(id),
        onTab: (next) => go({ tab: next }),
        onFind: (next) => go({ q: next }),
        onFilter: (next) => go({ f: next }), // N33
        onRetry: (part) => (part === 'orders' ? loadOrders() : loadShipments()),
        onPack: (row) => setPacking({ kind: 'shipment', shipmentId: row.id, name: row.number }),
        onLeft: leaving.left,
        onPapers: papers,
        onTakeBack: (row) => (row.status === 'PACKED' ? setOpening(row) : leaving.takeBack(row)),
        onDelivered: (shipmentId) => setRowAct({ shipmentId, act: 'delivered' }),
        onArrived: (shipmentId) => setRowAct({ shipmentId, act: 'arrived' }),
        onNewLabel: newLabel,
      }}
    />
    {packing ? (
      <PackWindow
        target={packing}
        onClose={() => setPacking(null)}
        onDone={() => {
          setTicked(new Set())
          readAgain()
        }}
      />
    ) : null}
    {leaving.windows}
    {opening ? <PaperBackWindow number={opening.number} note={opening.note} label={opening.labelled} busy={busy} onClose={() => setOpening(null)} onGo={() => void paperBack(opening)} /> : null}
    {rowAct?.act === 'delivered' ? (
      <ShipmentWindow
        open
        shipmentId={rowAct.shipmentId}
        deliverAtOnce
        onChanged={loadShipments}
        onClose={() => {
          setRowAct(null)
          loadShipments()
        }}
      />
    ) : null}
    {rowAct?.act === 'arrived' ? <LegActWindow open act="ARRIVED" shipmentId={rowAct.shipmentId} onClose={() => setRowAct(null)} onDone={loadShipments} /> : null}
    <DoItAnywayWindow open={anyway !== null} onClose={() => setAnyway(null)} warnings={anyway?.warnings ?? []} act={{ words: anyway?.words ?? '', run: (override) => anyway?.run(override), busy }} />
    {shipping ? (
      <ShipWholeOrderWindow
        open
        companyId={shipping.companyId}
        orderId={shipping.orderId}
        onClose={() => {
          // The window made a DRAFT (or nothing): both parts read again.
          setShipping(null)
          loadOrders()
          loadShipments()
        }}
      />
    ) : null}
    </>
  )
}
