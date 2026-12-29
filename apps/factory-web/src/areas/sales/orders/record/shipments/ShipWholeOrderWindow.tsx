'use client'

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { useT } from '../../../../../lib/i18n/provider'
import { overrideWarningsOf, type OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../../../lib/session/context'
import { companyPrefix } from '../../../../../lib/session/session'
import { WithMessages } from '../../../../../record-panels/i18n'
import { createShipment, readyToShip, type ReadyOrder } from '../../../../warehouse/shipments/api'
import { readProblem, writeProblem } from '../../../../warehouse/shipments/model'
import { ourWarehouses } from './legs/api'
import { shipRightsOf } from './legs/model'
import { shipmentHref } from './view/hrefs'
import { pictureReader } from '../../../../../lib/record-picture/api'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // F1 (owr-f1-a): the customer's SHORT name (ONE rule)
import { defaultSiteOf, joinableIds, piecesOf, SHIP_WAYS, shipBodyOf, titleOf, togetherRowsOf, wayHeld, waysOf, type ShipWay, type WarehouseChoice, type WaysChoice } from './ways/model'
import { addAddress, getParty, type Party } from '../../../../parties/_shared/api'
import { addressBody, problemKey } from '../../../../parties/_shared/model'
import { AddressModal } from '../../../../parties/_shared/view/dialogs'
import { addedOf, asksWhere, onlyOne, whereChoices } from './ways/where'
import { PackWindow } from '../../../../warehouse/pack-window/PackWindow'
import { ShipWaysView, type ShipWaysViewModel } from './ways/view/ShipWaysView'

/**
 * SLOT — owner: S3 (owb-ss3); filled by ss3 step 3.1 (the window "Ship the whole order…": alone · together · to our warehouse first).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: the band opens it as
 * its next act on an order ready to ship (S2 of5 mounts it); not mounted by the base. Office only: the customer never reaches it.
 *
 * owb-ss3 (design plan § 7; settles L3, L4, L5; server Shape owb-ss1): reads what this order and the customer's other orders have
 * released and on no shipment (`GET /shipping/ready?salesOrderId=&together=1`) and the company's own warehouses
 * (`GET /shipping/our-warehouses`), then makes ONE DRAFT shipment through today's create (`POST /shipping/shipments`, its own
 * Idempotency-Key per choice) — never more: the person packs and sends in Warehouse (weights, the DDT, the holds). Mounted only while
 * open; the host reads its page again through `onMade` (owr-gh-s2-order-reads F4: a server that polls sends no shipment event).
 */
export interface ShipWholeOrderWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
  /**
   * owr-gh-s2-order-reads (glitch hunt F4): the draft was made — the host reads its page again at once (no live event comes when the
   * server only polls).
   */
  readonly onMade?: () => void
}

export function ShipWholeOrderWindow(props: ShipWholeOrderWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={['ship-ways', 'shipments', 'warehouse-shipments-depth', 'orders', 'ds-words', 'parties']}>
      <Container {...props} />
    </WithMessages>
  )
}

const NO_CHOICE: WaysChoice = Object.freeze({ way: null, ticked: [], siteId: null })

/** The garments a create sends (the act's words in "Do it anyway…": "Create shipment (N garments)"). */
const piecesSent = (lines: readonly { readonly quantity: number }[]): number => lines.reduce((sum, line) => sum + line.quantity, 0)

function Container({ open, onClose, companyId, orderId, onMade }: ShipWholeOrderWindowProps): ReactElement {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const s = useT('shipments')
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const [orders, setOrders] = useState<ReadyOrder[] | null>(null)
  const [warehouses, setWarehouses] = useState<WarehouseChoice[] | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [choice, setChoice] = useState<WaysChoice>(NO_CHOICE)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ShipWaysViewModel['writeProblem']>(null)
  const [made, setMade] = useState<ShipWaysViewModel['made']>(null)
  // Who packs goes on at once: the shipment made here opens in "Pack…" (who only plans reads where it is).
  const packs = rights.send && session.permissions.includes('shipping.pack')
  const [packing, setPacking] = useState<{ readonly shipmentId: string; readonly name: string } | null>(null)
  // owr-gh-s2-ship-anyway (glitch hunt F6): a stop the person may pass (409 override/*, e.g. overs SHIP_OVER_ORDERED) opens "Do it
  // anyway…" for the way pressed; its press makes the same shipment with the reason.
  const [anyway, setAnyway] = useState<{ readonly way: ShipWay; readonly warnings: readonly OverrideWarning[]; readonly pieces: number; readonly shipToAddressId?: string } | null>(null)
  // The order has no delivery address yet: where it goes is asked here, for the way that was pressed; the address typed is the customer's.
  const [where, setWhere] = useState<{ readonly way: ShipWay; readonly override: OverrideInput | null; readonly party: Party | null; readonly failed: boolean } | null>(null)
  const [adding, setAdding] = useState<{ readonly busy: boolean; readonly problem: string | null } | null>(null)
  // One key per choice: a lost answer sent again is answered from its receipt; a new choice is a new shipment.
  const key = useRef<{ body: string; key: string } | null>(null)

  useEffect(() => {
    let live = true
    readyToShip(api, { salesOrderId: orderId, together: true })
      .then((rows) => {
        if (live) setOrders(rows)
      })
      .catch((error: unknown) => {
        if (live) setReadFailed(readProblem(error))
      })
    // The warehouses: a failed read leaves "To our warehouse first" held (none known), the other ways still work.
    ourWarehouses(api)
      .then((rows) => {
        if (!live) return
        const list = rows.map((row) => ({ siteId: row.siteId, name: row.name, city: row.city }))
        setWarehouses(list)
        setChoice((current) => (current.siteId ? current : { ...current, siteId: defaultSiteOf(list) }))
      })
      .catch(() => {
        if (live) setWarehouses([])
      })
    return () => {
      live = false
    }
  }, [api, orderId])

  const order = orders?.find((row) => row.salesOrderId === orderId) ?? null
  const others = useMemo(() => (orders ?? []).filter((row) => row.salesOrderId !== orderId), [orders, orderId])
  const rows = useMemo(() => togetherRowsOf(others, orderId), [others, orderId])
  const ways = waysOf({ rows, warehouses })
  // owb-ss-lm1b (look match, office.js modal 'ship'): a press on a way makes the shipment at once — each tile says why it waits.
  const heldOf = (way: ShipWay) => wayHeld({ rights, order, ways, rows, siteId: choice.siteId, busy }, way)
  const held = Object.fromEntries(SHIP_WAYS.map((way) => [way, heldOf(way)])) as Record<ShipWay, ReturnType<typeof heldOf>>
  const pictures = useMemo(() => pictureReader(api), [api])

  const make = async (way: ShipWay, override?: OverrideInput, shipToAddressId?: string) => {
    if (!order || heldOf(way) || busy) return
    const now: WaysChoice = { way, ticked: joinableIds(rows), siteId: choice.siteId }
    setChoice(now)
    // With a reason it is a new request (the body names the override): a new Idempotency-Key.
    const body = { ...shipBodyOf({ order, others, choice: now }), ...(override ? { override } : {}), ...(shipToAddressId ? { shipToAddressId } : {}) }
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      const shipment = await createShipment(api, body, key.current.key)
      if (packs) setPacking({ shipmentId: shipment.id, name: shipment.number })
      setMade({ number: shipment.number, href: shipmentHref(prefix, shipment.companyId || companyId, { id: shipment.id, number: shipment.number }), way })
      setAnyway(null)
      onMade?.() // owr-gh-s2-order-reads (F4)
    } catch (error) {
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setAnyway({ way, warnings, pieces: piecesSent(body.lines), ...(shipToAddressId ? { shipToAddressId } : {}) })
        return
      }
      setAnyway(null)
      if (asksWhere(error) && !shipToAddressId) return void askWhere(way, override ?? null)
      const said = writeProblem(error)
      setProblem({ key: said.key, detail: said.detail ?? null })
    } finally {
      setBusy(false)
    }
  }

  /** The customer's addresses: one is taken at once, none is typed here, several are chosen from. */
  const askWhere = async (way: ShipWay, override: OverrideInput | null) => {
    setWhere({ way, override, party: null, failed: false })
    try {
      const party = await getParty(api, order!.partyId)
      setWhere({ way, override, party, failed: false })
      const choices = whereChoices(party)
      const one = onlyOne(choices)
      if (one) return void make(way, override ?? undefined, one)
      if (choices.length === 0 && mayAdd) setAdding({ busy: false, problem: null })
    } catch {
      setWhere({ way, override, party: null, failed: true })
    }
  }
  const mayAdd = session.permissions.includes('parties.manage')

  const model: ShipWaysViewModel = {
    open,
    state: made ? 'made' : readFailed ? 'failed' : orders === null ? 'reading' : 'ready',
    readProblem: readFailed,
    // An order with nothing released on no shipment is not in the read: the window says so (the act stays held with its words).
    order: order ? { id: order.salesOrderId, number: order.number, title: titleOf(order), customer: customerNameOf(order.party), pieces: piecesOf(order) } : orders !== null ? { number: '', customer: '', pieces: 0 } : null,
    ways,
    rows,
    warehouses,
    choice,
    held,
    busy,
    writeProblem: problem,
    made,
    pictures,
    where: where ? { choices: where.party ? whereChoices(where.party) : null, mayAdd, failed: where.failed } : null,
  }
  if (packing) return <PackWindow target={{ kind: 'shipment', ...packing }} onClose={onClose} {...(onMade ? { onDone: onMade } : {})} />
  return (
    <>
      <ShipWaysView
        model={model}
        actions={{
          onClose: () => {
            if (!busy) onClose()
          },
          onChoice: (next) => {
            setChoice(next)
            setProblem(null)
          },
          onMake: (way) => void make(way),
          onWhere: (addressId) => (where ? void make(where.way, where.override ?? undefined, addressId) : undefined),
          onAddWhere: () => setAdding({ busy: false, problem: null }),
        }}
      />
      {where?.party && adding ? (
        <AddressModal
          open
          editing={false}
          busy={adding.busy}
          problem={adding.problem}
          partyCountry={where.party.country}
          first={where.party.addresses.length === 0}
          onClose={() => setAdding(null)}
          onSave={async (draft) => {
            const before = where.party!
            setAdding({ busy: true, problem: null })
            try {
              const party = await addAddress(api, before.id, { ...addressBody(draft), isDefaultBillTo: draft.isDefaultBillTo, isDefaultShipTo: draft.isDefaultShipTo })
              setAdding(null)
              setWhere({ ...where, party })
              const added = addedOf(before, party)
              if (added) void make(where.way, where.override ?? undefined, added)
            } catch (error) {
              setAdding({ busy: false, problem: problemKey(error) })
            }
          }}
        />
      ) : null}
      <DoItAnywayWindow
        open={anyway !== null}
        onClose={() => setAnyway(null)}
        warnings={anyway?.warnings ?? []}
        act={{ words: s('new.create', { count: anyway?.pieces ?? 0 }), run: (override) => (anyway ? void make(anyway.way, override, anyway.shipToAddressId) : undefined), busy }}
      />
    </>
  )
}
