'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useLocale } from '../../../../lib/i18n/provider'
import type { ApiClient } from '../../../../lib/api/client'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { addLines, createShipment, getShipment, readyToShip, type Shipment, type TransportBy } from '../api'
import { readyToShipPage, type ReadyOrder } from '../api' // F-CW-301
import type { NewShipmentModel } from '../list/list-model'
import { newShipmentLines, ordersOfNew, readProblem, takenByItself, togetherRows, writeProblem } from '../model'
import { askedMissing, firstReadyOf, othersOfAsked, READY_PAGES_MAX, SHIP_TOGETHER_MAX } from '../model' // F-CW-301
// owr-b-68 (BLOCKS D22): ship a batch style's garments before their release — the read asks them, a refusal that may be passed asks why.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf } from '../../../../lib/window-shell/override'
import { newShipmentBodyOf } from './before-release'

/**
 * F-OP-121 (order page plan N6): New shipment as ONE hook — the Warehouse list (choose among every order with released garments)
 * and the order page's Create shipment… in place (this order, and beside it the SAME customer's other open orders from the walled
 * ship-together read, B-OP-070: each held with its reason — another delivery address, another site, several orders held off until
 * the switch B-OP-047; never another customer's order, not even held). Step 2: how many of each colour and size, grouped by order,
 * each capped at what that cell can still ship. Create makes a DRAFT with the next SHIPMENT number; the caller says what follows
 * (the Warehouse opens it, the order page reads the order again and says where to pack it).
 */

export interface NewShipmentDefaults {
  readonly transportBy: TransportBy
  readonly carrierCode: string
  readonly serviceCode: string
}

export interface NewShipmentActions {
  onNewClose: () => void
  onNewOrder: (salesOrderId: string) => void
  /** Ship together: add (or take off) another order of the customer — only one its verdict allows. */
  onNewOther: (salesOrderId: string, on: boolean) => void
  onNewStep: (step: 1 | 2) => void
  onNewQuantity: (cellId: string, quantity: number) => void
  onNewAll: () => void
  onNewDelivery: (next: { transportBy?: TransportBy; carrierCode?: string; serviceCode?: string }) => void
  onNewCreate: () => void
  /** owr-b-68 (BLOCKS D22): "Do it anyway…" — Create (or Add) sent again with the reason; or the window closed, nothing sent. */
  onNewAnyway: (override: OverrideInput) => void
  onNewAnywayClose: () => void
}

const CLOSED: NewShipmentModel = { step: 1, orders: null, problem: null, salesOrderId: null, quantities: {}, transportBy: 'CARRIER', carrierCode: '', serviceCode: '', busy: false, refused: null }

/** Step 2 starts with everything that is released and goes with the rest (../model apartOf): who sends less takes it off. A number a person typed stays, a 0 too. */
export const withReleased = (model: NewShipmentModel): NewShipmentModel => ({
  ...model,
  quantities: { ...takenByItself(ordersOfNew(model).flatMap((order) => order.cells), model.join?.siteId), ...model.quantities },
})

/** What the write made: a new DRAFT, or this order's garments added to a DRAFT already there (F-OP-122). */
export type NewShipmentDone = { readonly kind: 'created' | 'joined'; readonly garments: number }

/**
 * owr-b-68 (BLOCKS D22): `unreleased` — the host says the person holds shipping.unreleased.override (before-release.ts
 * `mayShipUnreleasedOf`): the ready read then lists a batch style's garments not released yet too (each cell's `beforeRelease`), step 2
 * takes them up to `shippable + beforeRelease`, and a Create the API refuses with warnings that may be passed (SHIP_UNRELEASED, overs)
 * keeps the dialog and opens "Do it anyway…": its press sends the act again with the reason, under a new Idempotency-Key.
 */
export function useNewShipment(input: { readonly api: ApiClient; readonly defaults: () => NewShipmentDefaults; readonly onCreated: (shipment: Shipment, done: NewShipmentDone) => void; readonly onClosed?: () => void; readonly unreleased?: boolean }) {
  const { api, defaults, onCreated, onClosed } = input
  const unreleased = input.unreleased === true
  const locale = useLocale()
  const [model, setModel] = useState<NewShipmentModel | null>(null)
  const key = useRef<string | null>(null)
  // F-CW-301: the reads of a selection belong to the window that asked them (a window closed or opened again drops the earlier ones).
  const turn = useRef(0)

  /**
   * Opens New shipment: `salesOrderId` chosen (or null: pick one); `together` (the order page): that order fixed, and the same
   * customer's other open orders with released garments beside it, each with its verdict.
   */
  // F-CW-301 (13-backend §5, §8): `asked` — "Ship N together…" from ticked orders (every ticked id, `salesOrderId` among them).
  // The same `together` window: after the read `salesOrderId` is the first ticked order with garments ready and `others` the ticked
  // orders whose verdict allows. Two facts of the read are respected: (1) the first order decides the verdicts — when the asked one
  // has nothing ready the read is asked again with a ticked order that has (two reads at most); (2) the read gives 100 orders a
  // page — the cursor is followed while a ticked order is missing (READY_PAGES_MAX pages at most). Without `asked`: as before.
  const open = useCallback(
    (salesOrderId: string | null, options: { readonly together?: boolean; readonly asked?: readonly string[] } = {}) => {
      key.current = newIdempotencyKey()
      const given = defaults()
      const together = !!options.together && !!salesOrderId
      const mine = ++turn.current
      if (salesOrderId && options.asked && options.asked.length > 0) {
        const asked = [...new Set([salesOrderId, ...options.asked])]
        setModel({ ...CLOSED, salesOrderId, step: 1, transportBy: given.transportBy, carrierCode: given.carrierCode, serviceCode: given.serviceCode, together: true, others: [], asked })
        const readFor = async (first: string): Promise<ReadyOrder[]> => {
          const orders: ReadyOrder[] = []
          let cursor: string | null = null
          for (let page = 0; page < READY_PAGES_MAX; page += 1) {
            const answer: { orders: ReadyOrder[]; nextCursor: string | null } = await readyToShipPage(api, { salesOrderId: first, cursor })
            for (const order of answer.orders) if (!orders.some((known) => known.salesOrderId === order.salesOrderId)) orders.push(order)
            cursor = answer.nextCursor
            if (!cursor || askedMissing(asked, orders).length === 0) break
          }
          return orders
        }
        void (async () => {
          let orders = await readFor(salesOrderId)
          let first = firstReadyOf(asked, orders)
          // The asked order has nothing ready: its answer judged the others against no site — ask again with one that has.
          if (first && first !== salesOrderId) {
            orders = await readFor(first)
            first = firstReadyOf([first, ...asked], orders) ?? first
          }
          return { orders, first }
        })().then(
          ({ orders, first }) => {
            if (mine !== turn.current) return
            setModel((current) => (current ? { ...current, orders, salesOrderId: first ?? salesOrderId, others: first ? othersOfAsked(asked, first, orders) : [] } : current))
          },
          (error: unknown) => {
            if (mine === turn.current) setModel((current) => (current ? { ...current, problem: readProblem(error) } : current))
          },
        )
        return
      }
      setModel({ ...CLOSED, salesOrderId, step: 1, transportBy: given.transportBy, carrierCode: given.carrierCode, serviceCode: given.serviceCode, together, others: [] })
      readyToShip(api, together ? { salesOrderId, together: true, unreleased } : { unreleased })
        .then((orders) => {
          setModel((current) => {
            if (!current) return current
            const chosen = salesOrderId && orders.some((order) => order.salesOrderId === salesOrderId) ? salesOrderId : orders.length === 1 && !together ? orders[0]!.salesOrderId : current.salesOrderId
            const read: NewShipmentModel = { ...current, orders, salesOrderId: chosen ?? null }
            // From the order's own page: with no other order to add, the garments stand there at once (Back shows who carries them).
            const straight = chosen && salesOrderId && (!together || (chosen === salesOrderId && togetherRows(read).every((row) => row.held)))
            return straight ? withReleased({ ...read, step: 2 }) : { ...read, step: 1 }
          })
        })
        .catch((error: unknown) => setModel((current) => (current ? { ...current, problem: readProblem(error) } : current)))
    },
    [api, defaults, unreleased],
  )

  /**
   * F-OP-122: "Add this order's garments…" onto a DRAFT of the same customer (the joinable read said it may join): the same step 2,
   * this order's cells only, sent through the shipment's lines route at the version read just before (the API keeps the last word:
   * DRAFT only, and several orders in one shipment refused in words until the switch).
   */
  const openJoin = useCallback(
    (salesOrderId: string, shipment: { readonly id: string; readonly number: string; readonly siteId?: string | undefined }) => {
      key.current = newIdempotencyKey()
      setModel({ ...CLOSED, salesOrderId, step: 2, join: { shipmentId: shipment.id, number: shipment.number, siteId: shipment.siteId } })
      readyToShip(api, { salesOrderId, unreleased })
        .then((orders) => setModel((current) => (current ? withReleased({ ...current, orders: orders.filter((order) => order.salesOrderId === salesOrderId) }) : current)))
        .catch((error: unknown) => setModel((current) => (current ? { ...current, problem: readProblem(error) } : current)))
    },
    [api, unreleased],
  )

  const close = useCallback(() => {
    turn.current += 1 // F-CW-301: a read on its way belongs to the window that closed
    setModel(null)
    onClosed?.()
  }, [onClosed])

  // owr-b-68 (BLOCKS D22): `override` — sent again from "Do it anyway…" (a new request: a new Idempotency-Key).
  const submit = useCallback(async (override?: OverrideInput) => {
    if (!model || !model.salesOrderId || model.busy) return
    const orders = ordersOfNew(model)
    const lines = newShipmentLines(
      orders.flatMap((order) => order.cells),
      model.quantities,
    )
    if (lines.length === 0) return
    if (override) key.current = newIdempotencyKey()
    setModel({ ...model, busy: true, refused: null })
    const garments = lines.reduce((sum, line) => sum + line.quantity, 0)
    try {
      // F-OP-122: onto the DRAFT already there, at the version it has now.
      if (model.join) {
        const current = await getShipment(api, model.join.shipmentId)
        const joined = await addLines(api, model.join.shipmentId, current.version, lines, override)
        setModel(null)
        onCreated(joined, { kind: 'joined', garments })
        return
      }
      const shipment = await createShipment(api, newShipmentBodyOf({ ...model, salesOrderId: model.salesOrderId }, lines, override), key.current ?? newIdempotencyKey())
      setModel(null)
      onCreated(shipment, { kind: 'created', garments })
    } catch (error) {
      // owr-b-68 (BLOCKS D22): every stop may be passed with a reason — the dialog stays, "Do it anyway…" opens with the warnings.
      const anyway = overrideWarningsOf(error)
      if (anyway) {
        setModel((current) => (current ? { ...current, busy: false, anyway } : current))
        return
      }
      const problem = writeProblem(error, locale)
      setModel((current) => (current ? { ...current, busy: false, anyway: null, refused: { words: { key: problem.key }, detail: problem.detail ?? null } } : current))
    }
  }, [api, model, onCreated])

  const actions: NewShipmentActions = useMemo(
    () => ({
      onNewClose: close,
      onNewOrder: (salesOrderId) => setModel((current) => (current && !current.together ? { ...current, salesOrderId, quantities: {}, refused: null } : current)),
      onNewOther: (salesOrderId, on) =>
        setModel((current) => {
          if (!current) return current
          const row = togetherRows(current).find((entry) => entry.order.salesOrderId === salesOrderId)
          if (on && (!row || row.held)) return current
          // F-CW-301: from a selection, one more than the cap is not added (the window says why beside it); the other mounts as before.
          if (on && current.asked && !(current.others ?? []).includes(salesOrderId) && (current.others ?? []).length >= SHIP_TOGETHER_MAX - 1) return current
          const others = (current.others ?? []).filter((id) => id !== salesOrderId)
          const dropped = on ? [] : (current.orders ?? []).find((order) => order.salesOrderId === salesOrderId)?.cells.map((cell) => cell.workOrderSizeId) ?? []
          const quantities = Object.fromEntries(Object.entries(current.quantities).filter(([cellId]) => !dropped.includes(cellId)))
          return { ...current, others: on ? [...others, salesOrderId] : others, quantities, refused: null }
        }),
      onNewStep: (step) => setModel((current) => (current ? (step === 2 ? withReleased : (same: NewShipmentModel) => same)({ ...current, step, refused: null }) : current)),
      onNewQuantity: (cellId, quantity) => setModel((current) => (current ? { ...current, quantities: { ...current.quantities, [cellId]: quantity } } : current)),
      onNewAll: () =>
        setModel((current) => {
          if (!current) return current
          const cells = ordersOfNew(current).flatMap((order) => order.cells)
          return cells.length > 0 ? { ...current, quantities: takenByItself(cells, current.join?.siteId) } : current
        }),
      onNewDelivery: (next) => setModel((current) => (current ? { ...current, ...next } : current)),
      onNewCreate: () => void submit(),
      onNewAnyway: (override) => void submit(override),
      onNewAnywayClose: () => setModel((current) => (current && !current.busy ? { ...current, anyway: null } : current)),
    }),
    [close, submit],
  )

  return { model, actions, open, openJoin }
}
