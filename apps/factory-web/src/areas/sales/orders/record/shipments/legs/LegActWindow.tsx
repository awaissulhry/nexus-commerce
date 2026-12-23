'use client'

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../../../lib/session/context'
import { companyPrefix } from '../../../../../../lib/session/session'
import { WithMessages } from '../../../../../../record-panels/i18n'
import type { DoorDraft, Passed } from '../../../../../warehouse/leaving/door'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { useDoor } from '../../../../../warehouse/leaving/use-door'
import { versionNow } from '../../../../../warehouse/leaving/version-now'
import { newLabelsCame } from '../../../../../warehouse/leaving/labels-came'
import { SendPieces } from '../../../../../warehouse/send-pieces/SendPieces'
import { openPdfWhenMade } from '../../../../../warehouse/box-labels/open-pdf'
import { BorderPapers } from '../../../../../warehouse/papers-needed/BorderPapers'
import { countryName } from '../../../../../warehouse/papers-needed/model'
import { getShipment } from '../../../../../warehouse/shipments/api'
import { readProblem, writeProblem } from '../../../../../warehouse/shipments/model'
import { shipmentHref, shipmentTabHref } from '../view/hrefs'
import { forwardShipment, markArrived, newLabelsPdf, type Forwarded, type Leg } from './api'
import { doneKeyOf, legRefusalOf, legsForAct, newLabelSaid, opensNewLabels, overridesSeen, pressPathOf, sendOnBody, shipRightsOf, type LegAct } from './model'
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
 * words and a link to the shipment's Documents in Warehouse) or warned (a payment that is due: "Send it anyway").
 * Without a sale DDT "Send on" opens the window of the pieces with all that is there: the note is made, printed and taken back with that press.
 * Send on itself asks no carrier and no tracking (the design asks none). A version that moved reads the legs again.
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
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<LegActViewModel['writeProblem']>(null)
  const [refused, setRefused] = useState<LegActViewModel['refused']>(null)
  /** The papers of the law stop it: they are named with who makes them; or a reason passes them, asked once. */
  // The one press at once happens once: while it runs nothing is drawn; refused or warned, the window is drawn with the words.
  const [atOnce, setAtOnce] = useState<'no' | 'running' | 'failed'>('no')
  /** The box has no delivery note for the customer yet: the window that makes it in the same press, with all that is there (once; held there: the words here). */
  const [withNote, setWithNote] = useState<'no' | 'open' | 'held'>('no')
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

  // Asked at once (no window drawn): closing the question closes the act.
  const door = useDoor({ busy, act: t('leg.sendOn.act'), who: 'later', onDismiss: () => (drawn ? undefined : onClose()) })
  /** What became of the new box labels of this press. */
  const sent = useRef<{ readonly boxes: number; readonly missing: readonly { readonly seq: number }[]; readonly why?: 'RIGHT' | 'PRINTER' | null | undefined; /** The boxes whose label the press sent there. */ readonly sent?: readonly string[] | undefined; /** They were sent to the printer there: whether they come out is not known yet. */ readonly atPrinter?: boolean } | null>(null)
  // It goes on, and each box gets its new label in the same press: from the warehouse's printer, else as one PDF in the tab this press opens.
  const sendOn = async (target: Leg, body: Parameters<typeof forwardShipment>[2]) => {
    let answer: Forwarded | null = null
    const forward = async () => (answer = await forwardShipment(api, target.shipmentId, body))
    if (opensNewLabels(target)) {
      try {
        await openPdfWhenMade(async () => (await forward(), newLabelsPdf(api, target.shipmentId)), 'labels.pdf')
        sent.current = { boxes: target.newLabel!.boxes, missing: [] }
      } catch (error) {
        // Not sent on: the question or the words of the refusal. Sent on without its paper: the boxes are said, and stand in red.
        if (!answer) throw error
        sent.current = { boxes: target.newLabel!.boxes, missing: target.newLabel!.missing }
      }
      return
    }
    await forward()
    const labels = (answer as Forwarded | null)?.newLabels ?? null
    sent.current = labels ? { ...labels, atPrinter: labels.missing.length === 0 && (labels.sent ? labels.sent.length > 0 : labels.boxes > 0) } : null
  }
  const run = async (target: Leg, overrides: readonly OrderWarningKind[], passed: Passed = {}, who: DoorDraft['who'] | null = null) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setRefused(null)
    const all = [...new Set([...overrides, ...(passed.overrides ?? [])])]
    try {
      if (act === 'ARRIVED') await markArrived(api, target.shipmentId, target.version)
      else await sendOn(target, { ...sendOnBody(target, all), ...(passed.override ? { override: passed.override } : {}), ...(who?.name.trim() ? { collectedBy: { name: who.name.trim(), ...(plateOf(who.plate) ? { plate: plateOf(who.plate) } : {}) } } : {}) })
      // To another state of the EU: what is to keep from now on is said with it.
      const abroad = act === 'SEND_ON' && target.border?.destination === 'EU' ? target.border : null
      const waits = act === 'SEND_ON' && sent.current?.atPrinter === true
      const label = act !== 'SEND_ON' || !sent.current ? null : waits ? { key: 'leg.newLabel.sent', params: { count: sent.current.boxes } } : newLabelSaid(sent.current.boxes, sent.current.missing, sent.current.sent)
      const words = [abroad ? t('leg.done.sendOnEu', { country: countryName(abroad.to, locale) }) : t(doneKeyOf(act)), label ? t(label.key, label.params) : null, label?.key === 'leg.newLabel.missing' && sent.current?.why ? t(`leg.newLabel.why.${sent.current.why}`) : null].filter(Boolean).join(' ')
      toast(words, label?.key === 'leg.newLabel.missing' ? 'danger' : 'success')
      // A label sent is no label on the box: what the printer says of it comes after, when the page may be another one.
      const boxes = sent.current?.boxes ?? 1
      if (waits)
        void newLabelsCame(api, target.shipmentId, sent.current?.sent ?? []).then((said) => {
          if (said === 'CAME') toast(t('leg.newLabel.over', { count: boxes }), 'success', { duration: 6_000 })
          if (said === 'LATE') {
            toast(t('leg.newLabel.late', { count: boxes }), 'danger', { duration: 15_000 })
            onDone?.()
          }
        })
      onDone?.()
      onClose()
    } catch (error) {
      const own = legRefusalOf(error)
      const item = { id: target.shipmentId, number: facts.get(target.shipmentId)?.number ?? '', gone: true }
      if (act === 'SEND_ON' && door.ask(error, item, (next, said) => void versionNow(api, said, target.shipmentId, target.version).then((version) => run({ ...target, version }, overrides, next, said.who)), passed)) return
      door.close()
      setAtOnce((value) => (value === 'running' ? 'failed' : value))
      if (own === 'NO_SALE_DDT' && withNote === 'no') setWithNote('open')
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

  if (withNote === 'open' && leg)
    return (
      <SendPieces
        shipmentId={leg.shipmentId}
        whole={{
          labelFileId: leg.label?.fileId ?? null,
          onHeld: () => {
            setWithNote('held')
            setRefused({ code: 'NO_SALE_DDT' })
          },
        }}
        onClose={onClose}
        {...(onDone ? { onDone } : {})}
      />
    )
  if (!drawn) return door.window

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
    warnings: null,
    busy,
    writeProblem: problem,
    refused,
    papers: act === 'SEND_ON' && leg?.border?.destination === 'EXPORT' ? <BorderPapers shipmentId={leg.shipmentId} prefix={prefix} /> : null,
  }
  return (
    <>
    {door.window}
    <LegActView
      model={model}
      actions={{
        onClose: () => {
          if (!busy) onClose()
        },
        onPick: (id) => {
          setPicked(id)
          setProblem(null)
          setRefused(null)
        },
        // In the window the person reads every yellow line before the press: they go on with it.
        onAct: () => {
          if (leg) void run(leg, act === 'SEND_ON' ? overridesSeen(leg, true) : [])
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
