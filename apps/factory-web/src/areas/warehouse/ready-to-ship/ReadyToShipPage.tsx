'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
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
import { LegActWindow } from '../../sales/orders/record/shipments/legs/LegActWindow'
import { ShipmentWindow } from '../shipments/window/ShipmentWindow'
import { pictureReader } from '../../../lib/record-picture/api'
import { addLinesOf, addressOf, addressText, byCustomer, CHIP_PAGE, chipCountOf, chipQuery, oneShipmentBody, oneShipmentHeld, oneShipmentWords, selectionOf, SHIPMENT_CHIPS, shipmentLinesOf, toggled, toggledCustomer, type ReadyAddress, type ChipCount, type ShipmentChip, type ShipmentLine } from './model'
import { askedByOrder } from '../packages/model'
import { PackagesOnTop } from '../packages/PackagesOnTop'
import { ReadyToShipView, type Part, type ReadyToShipViewModel } from './view/ReadyToShipView'

/**
 * `/w/<company>/warehouse/ready-to-ship` (owb-ss3 step 3.4; permission shipping.view; design plan § 5n "Shipping › Ready to ship"): reads
 * every order with garments released and on no shipment (`GET /shipping/ready`) and the shipments of the chosen chip
 * (`GET /shipping/shipments`); with the plan right (shipping.plan OR shipping.manage) the person ticks orders of ONE customer and makes
 * ONE DRAFT for them (today's create, its own Idempotency-Key per choice) or adds them to a DRAFT of that customer they may join
 * (`GET /shipping/shipments/joinable` of the first ticked order, then the DRAFT's lines), then opens that shipment in Warehouse to pack and
 * send (weights, the DDT, the holds stay there). N33: one filter bar (`?f=`) over both parts; the chip is `?shipments=`.
 */
export function ReadyToShipPage(): ReactElement {
  return (
    <WithMessages namespaces={['ready-to-ship', 'shipments', 'orders']}>
      <Container />
    </WithMessages>
  )
}

function Container(): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  const plan = rights.plan
  const pictures = useMemo(() => pictureReader(api), [api])
  const [shipping, setShipping] = useState<{ readonly orderId: string; readonly companyId: string } | null>(null)
  // owr-s3-fin2 (finish audit row 24; ship.js:139): a row's next step — Ship it / Mark delivered through the shipment window (one press;
  // the window shows only when the Warehouse refuses or warns), It arrived at the warehouse through the leg's own window
  const [rowAct, setRowAct] = useState<{ readonly shipmentId: string; readonly act: 'ship' | 'delivered' | 'arrived' } | null>(null)
  const [orders, setOrders] = useState<Part<ReadyOrder[]>>({ state: 'reading' })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [drafts, setDrafts] = useState<ReadyToShipViewModel['drafts']>([])
  // N33: the filter bar over both parts and the chip are the page's address, so Back and a copied link keep them.
  const pathname = usePathname()
  const search = useSearchParams()?.toString() ?? ''
  const address = useMemo(() => addressOf(new URLSearchParams(search)), [search])
  const { chip, f } = address
  const go = (next: Partial<ReadyAddress>) => router.replace(addressText(pathname, { ...address, ...next }), { scroll: false })
  // owb-ss-lm1a (ship.js: every chip counts): each chip's first page, read once together; a chip shows its own page.
  const [pages, setPages] = useState<Part<Readonly<Record<ShipmentChip, { readonly rows: readonly ShipmentLine[]; readonly count: ChipCount }>>>>({ state: 'reading' })
  const [busy, setBusy] = useState(false)
  const [inPackages, setInPackages] = useState<Readonly<Record<string, number>>>({})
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
    setPages({ state: 'reading' })
    Promise.all(SHIPMENT_CHIPS.map((which) => listShipments(api, { ...chipQuery(which), f, limit: CHIP_PAGE })))
      .then((answers) => {
        if (mine !== pageSeq.current) return
        const value = Object.fromEntries(SHIPMENT_CHIPS.map((which, index) => [which, { rows: shipmentLinesOf(answers[index]!.shipments), count: chipCountOf(answers[index]!) }])) as Record<ShipmentChip, { rows: ShipmentLine[]; count: ChipCount }>
        setPages({ state: 'ready', value })
      })
      .catch((error: unknown) => mine === pageSeq.current && setPages({ state: 'failed', problem: readProblem(error) }))
  }, [api, f])
  useEffect(() => loadOrders(), [loadOrders])
  useEffect(() => loadShipments(), [loadShipments])
  const shipments: ReadyToShipViewModel['shipments'] = pages.state === 'ready' ? { state: 'ready', value: pages.value[chip].rows } : pages
  const counts = pages.state === 'ready' ? (Object.fromEntries(SHIPMENT_CHIPS.map((which) => [which, pages.value[which].count])) as Record<ShipmentChip, ChipCount>) : undefined

  const rows = orders.state === 'ready' ? orders.value : []
  const groups = useMemo(() => byCustomer(rows), [rows])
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

  // Packages customers ask for: one line, so the page that sends next takes it over as it is.
  const customers = groups.map((group) => ({ partyId: group.partyId, name: group.name, companyId: rows.find((row) => row.partyId === group.partyId)?.companyId ?? session.company?.id ?? '' }))
  const top = (
    <PackagesOnTop
      customers={customers}
      onPackages={(packs) => setInPackages(askedByOrder(packs))}
      onMoved={() => {
        loadOrders()
        loadShipments()
      }}
    />
  )

  const model: ReadyToShipViewModel = {
    top,
    inPackages,
    prefix,
    plan,
    send: rights.send,
    groups: orders.state === 'ready' ? { state: 'ready', value: groups } : orders,
    ticked,
    picked: { orders: selection.orderIds.length, customers: selection.customers.length, pieces: selection.pieces },
    one: { words: oneShipmentWords(selection.orderIds.length), held },
    drafts: selection.customers.length === 1 ? drafts : [],
    busy,
    problem,
    chip,
    shipments,
    counts,
    pictures,
    term: f,
    oneSite: session.sites.length < 2,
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
          if (order) setShipping({ orderId: order.salesOrderId, companyId: order.companyId })
        },
        onOneShipment: () => void oneShipment(),
        onAddTo: (id) => void addTo(id),
        onChip: (next) => go({ chip: next }),
        onFilter: (next) => go({ f: next }), // N33
        onRetry: (part) => (part === 'orders' ? loadOrders() : loadShipments()),
        onShipIt: (shipmentId) => setRowAct({ shipmentId, act: 'ship' }),
        onDelivered: (shipmentId) => setRowAct({ shipmentId, act: 'delivered' }),
        onArrived: (shipmentId) => setRowAct({ shipmentId, act: 'arrived' }),
      }}
    />
    {rowAct && rowAct.act !== 'arrived' ? (
      <ShipmentWindow
        open
        shipmentId={rowAct.shipmentId}
        shipAtOnce={rowAct.act === 'ship'}
        deliverAtOnce={rowAct.act === 'delivered'}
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
