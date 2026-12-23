'use client'

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../../../lib/session/context'
import { companyPrefix } from '../../../../../../lib/session/session'
import { DoItAnywayWindow } from '../../../../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { stoppedOf } from '../../../../../warehouse/leaving/model'
import type { OverrideWarning } from '../../../../../../lib/window-shell/override'
import { BorderPapers } from '../../../../../warehouse/papers-needed/BorderPapers'
import { countryName } from '../../../../../warehouse/papers-needed/model'
import { getShipment } from '../../../../../warehouse/shipments/api'
import { readProblem, writeProblem } from '../../../../../warehouse/shipments/model'
import { shipmentHref, shipmentTabHref } from '../view/hrefs'
import { forwardShipment, markArrived, type Leg } from './api'
import { doneKeyOf, legRefusalOf, legsForAct, overridesSeen, pressPathOf, sendOnBody, shipRightsOf, warningsOf, type LegAct } from './model'
import { useOrderLegs } from './use-legs'
import { LegActView, type LegActViewModel } from './view/LegActView'

/** The catalogues the leg's window speaks: its own, and the Warehouse's refusal words. */
export const LEG_NS = ['ship-ways', 'shipments', 'orders'] as const

export interface LegActWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly act: LegAct
  /** The order whose legs are read (the order's Shipments tab, the band); else the shipment's own order is read first. */
  readonly salesOrderId?: string | null
  /** Only this shipment (the Warehouse record, Our warehouses, a row of the order's Shipments tab); absent: every shipment of the order that fits the act. */
  readonly shipmentId?: string | null
  /** owr-s3-5: the press came from a place that showed the payment's yellow line first (the order's Shipments tab): it passes it on. */
  readonly sawPayment?: boolean
  /** After the act: the host reads itself again. */
  readonly onDone?: () => void
}

/**
 * owb-ss3 (settles L2, L5; server Shape owb-ss1) — the warehouse leg's act as a container: reads the order's legs (from the shipment's own
 * order when only a shipment is given) and does the act ONE time: `POST …/arrived` or `POST …/forward`. Mounted only while open.
 *
 * owr-s3-5 (R6 B2, B3; design `ship.js` arrive, `core.js` sendOn, app.js toasts) — ONE press: when ONE shipment fits, the act is done at
 * once and a toast says it ("It is at the warehouse." · "Sent on to the customer."); no window is drawn. The window shows only when several
 * shipments fit (the person picks one), when none fits or the read failed, or when the act came back refused (no sale DDT yet: its own
 * words and a link to the shipment's Documents in Warehouse — the DDT stays ONE path) or warned (a payment that is due: "Send it anyway").
 * Send on asks no carrier and no tracking (the design asks none). A version that moved reads the legs again.
 */
export function LegActWindow(props: LegActWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={LEG_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

interface Facts {
  readonly number: string
  readonly pieces: number
  readonly salesOrderId: string
}

function Container({ open, onClose, act, salesOrderId = null, shipmentId = null, sawPayment = false, onDone }: LegActWindowProps): ReactElement | null {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('ship-ways')
  const locale = useLocale()
  const { toast } = useToast()
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  // The order: given, or the shipment's own (one read).
  const [orderId, setOrderId] = useState<string | null>(salesOrderId)
  const [orderProblem, setOrderProblem] = useState<string | null>(null)
  const [facts, setFacts] = useState<ReadonlyMap<string, Facts>>(new Map())
  const [version, setVersion] = useState(0)
  const read = useOrderLegs(api, orderId, version)
  const [picked, setPicked] = useState<string | null>(shipmentId)
  const [warnings, setWarnings] = useState<OrderWarningKind[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<LegActViewModel['writeProblem']>(null)
  const [refused, setRefused] = useState<LegActViewModel['refused']>(null)
  /** The papers of the law stop it: they are named with who makes them; or a reason passes them, asked once. */
  const [lawMissing, setLawMissing] = useState(false)
  const [ask, setAsk] = useState<{ readonly target: Leg; readonly overrides: readonly OrderWarningKind[]; readonly warnings: readonly OverrideWarning[] } | null>(null)
  // The one press at once happens once: while it runs nothing is drawn; refused or warned, the window is drawn with the words.
  const [atOnce, setAtOnce] = useState<'no' | 'running' | 'failed'>('no')
  // React runs an effect twice in development: the act must be sent once.
  const fired = useRef(false)

  useEffect(() => {
    if (salesOrderId || !shipmentId) return
    getShipment(api, shipmentId)
      .then((shipment) => setOrderId(shipment.salesOrderId))
      .catch((error: unknown) => setOrderProblem(readProblem(error)))
  }, [api, salesOrderId, shipmentId])

  const legs = useMemo(() => legsForAct(read.legs ?? [], act, rights).filter((leg) => !shipmentId || leg.shipmentId === shipmentId), [read.legs, act, rights, shipmentId])
  // Each shipment that fits: its number and pieces (the leg read carries ids only) — read only when the window is drawn.
  const ids = legs.map((leg) => leg.shipmentId).join(',')
  const problemOfRead = orderProblem ?? read.problem
  const state: LegActViewModel['state'] = problemOfRead ? 'failed' : read.legs === null ? 'reading' : legs.length === 0 ? 'none' : 'ready'
  const path = pressPathOf(state, legs.length, atOnce !== 'no', act === 'SEND_ON' && legs[0]?.border?.destination === 'EXPORT')
  const drawn = path === 'window' && atOnce !== 'running'
  useEffect(() => {
    if (!ids || !drawn) return
    let live = true
    Promise.all(ids.split(',').map((id) => getShipment(api, id).then((shipment): [string, Facts] => [id, { number: shipment.number, pieces: shipment.garments, salesOrderId: shipment.salesOrderId }]).catch(() => null)))
      .then((rows) => {
        if (live) setFacts(new Map(rows.filter((row): row is [string, Facts] => row !== null)))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, ids, drawn])
  useEffect(() => {
    if (!picked && legs[0]) setPicked(legs[0].shipmentId)
  }, [legs, picked])

  const leg = legs.find((entry) => entry.shipmentId === picked) ?? legs[0] ?? null
  const pickedFacts = leg ? (facts.get(leg.shipmentId) ?? null) : null

  const run = async (target: Leg, overrides: readonly OrderWarningKind[], override?: OverrideInput) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setRefused(null)
    setLawMissing(false)
    setAsk(null)
    try {
      if (act === 'ARRIVED') await markArrived(api, target.shipmentId, target.version)
      else await forwardShipment(api, target.shipmentId, { ...sendOnBody(target, overrides), ...(override ? { override } : {}) })
      // To another state of the EU: what is to keep from now on is said with it.
      const abroad = act === 'SEND_ON' && target.border?.destination === 'EU' ? target.border : null
      toast(abroad ? t('leg.done.sendOnEu', { country: countryName(abroad.to, locale) }) : t(doneKeyOf(act)), 'success')
      onDone?.()
      onClose()
    } catch (error) {
      setAtOnce((value) => (value === 'running' ? 'failed' : value))
      const found = act === 'SEND_ON' ? warningsOf(error) : null
      const own = legRefusalOf(error)
      const stopped = act === 'SEND_ON' ? stoppedOf(error) : null
      if (found) setWarnings(found)
      else if (stopped?.kind === 'papers') setLawMissing(true)
      else if (stopped?.kind === 'ask') setAsk({ target, overrides, warnings: stopped.warnings })
      else if (own) setRefused({ code: own })
      else {
        const said = writeProblem(error)
        setProblem({ key: said.key, detail: said.detail ?? null })
        if (said.reload) setVersion((value) => value + 1)
      }
    } finally {
      setBusy(false)
    }
  }

  // ONE shipment fits: the act at once (the payment's line was read on the tab when sawPayment).
  useEffect(() => {
    if (path !== 'now' || !legs[0] || fired.current) return
    fired.current = true
    setAtOnce('running')
    void run(legs[0], act === 'SEND_ON' ? overridesSeen(legs[0], sawPayment) : [])
  }, [path]) // once, when the legs are read

  if (!drawn) return null

  const docRef = leg && pickedFacts ? { id: leg.shipmentId, number: pickedFacts.number } : null
  const model: LegActViewModel = {
    open,
    act,
    state,
    readProblem: problemOfRead,
    choices: legs.map((entry) => ({ shipmentId: entry.shipmentId, number: facts.get(entry.shipmentId)?.number ?? null, pieces: facts.get(entry.shipmentId)?.pieces ?? null, place: entry.warehouse.city ? `${entry.warehouse.name}, ${entry.warehouse.city}` : entry.warehouse.name })),
    picked: leg?.shipmentId ?? null,
    leg,
    href: docRef && session.company ? shipmentHref(prefix, session.company.id, docRef) : null,
    ddtHref: docRef && session.company ? shipmentTabHref(prefix, session.company.id, docRef, 'documents') : null,
    warnings,
    busy,
    writeProblem: problem,
    refused,
    papers: act === 'SEND_ON' && leg?.border?.destination === 'EXPORT' ? <BorderPapers shipmentId={leg.shipmentId} prefix={prefix} /> : null,
    law: lawMissing && leg ? <BorderPapers shipmentId={leg.shipmentId} prefix={prefix} law /> : null,
  }
  return (
    <>
    <DoItAnywayWindow open={ask !== null} onClose={() => setAsk(null)} warnings={ask?.warnings ?? []} act={{ words: t('leg.sendOn.act'), busy, run: (override: OverrideInput) => (ask ? void run(ask.target, ask.overrides, override) : undefined) }} />
    <LegActView
      model={model}
      actions={{
        onClose: () => {
          if (!busy) onClose()
        },
        onPick: (id) => {
          setPicked(id)
          setWarnings(null)
          setProblem(null)
          setRefused(null)
        },
        // In the window the person reads every yellow line before the press: they go on with it.
        onAct: () => {
          if (leg) void run(leg, act === 'SEND_ON' ? overridesSeen(leg, true, warnings) : [])
        },
        onRetry: () => {
          setOrderProblem(null)
          read.reload()
        },
      }}
    />
    </>
  )
}
