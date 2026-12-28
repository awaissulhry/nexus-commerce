'use client'

/**
 * Outbound › FBA shipments — one plan's window (`?plan=<id>&tab=`, board O25: the DS DetailModal, centred on a desktop,
 * a full-screen sheet on a phone).
 *
 *   header  name · "Amazon DE · LEJ1 · from IT-MAIN" · status pill + FBA tag
 *           Ready to ship: Print FNSKU labels · Box labels (PDF) · ▲ n of N ▼ (K / J) · Close
 *   tabs    Overview (the plan card, "Also in Nexus", Held / Failed, the placement choice) · SKUs (a draft: the form with
 *           the quantities; sent: the lines) · Shipments (one card per Amazon shipment) · Timeline
 *   footer  what the one primary button does, then the button: Get Amazon's price · Book · €23.40 · Print labels · Shipped
 *
 * The presses of a normal send ask nothing: the words above the button say what it does. What is hard to undo (cancel,
 * delete, a fee for packing, new prices while the old ones stand) asks once in a DS Modal. Every write goes with an Idempotency-Key (`sendCommand`; the
 * POSTs are in the API's COMMAND_SCOPES). An answer that never came keeps the key and says "Outcome unknown": pressing
 * again cannot run it twice. The window shows the plan the server answered with, never a state it did not send.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Barcode, Check, ChevronLeft, CircleStop, Download, ExternalLink, MoreHorizontal, Printer, RotateCcw, Scale, Truck, Warehouse } from 'lucide-react'

import { FBA_SEND_COPY, fbaAutoStop, type FbaPlanView, type FbaShipmentView } from '@nexus/shared/fba-send'

import { Banner, Card, KeyValue, Menu, Modal, SummaryTable, Tabs, Timeline, useNarrow, type MenuItemDef, type TimelineStep } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { IdentityCell } from '@/design-system/grid'
import { DetailModal, LiveNote, type DetailNav } from '@/design-system/patterns'
import { Button, Pill, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'

import {
  DRAWER_COPY, FBA_ROUTES, choicePayload, commandSlot, notBooked, offeredPlacements, planProductIds, readLabelsAnswer, readPlanAnswer, timelineTone,
  type ChoicePicks, type TrackingDraft,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { fetchSendDraft } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { useFbaDraftEditor } from './FbaDraftEditor'
import { NowInWindow, OptionsCountdown, aheadWords } from './FbaPlanNow'
import { cancelledWords, cheapestPicks, nowKind, windowLine } from './fbaPlanNowModel'
import {
  DELETE_ASK, NOTICES, NO_PERMISSION, PAGE_COPY, R4, READY_NOTE, activityItems, cancelAsk, cardAskOnce, cardAskStep, failedWords, fnskuHref, heldBanner, overviewItems,
  planActions, planHead, shipmentCards, writeOutcome, type CardAsk, type Notice,
  type PlanTab,
} from './fbaShipments'
import {
  PACKING_FEE_ASK, PRICE_COPY, SEND_BOX_COLUMNS, SEND_COST_COLUMNS, SEND_SKU_COLUMNS, SEND_SKU_NOTE, STATE_COPY, beforeWords, endedBanner, optionsEnded, packingFeeHeld, packingFeeStop, priceWords, sendBoxRows, sendCostRows, sendNowTitle, settledNote,
  sendPill, sendRail, sendRefusal, sendSectionId, sendSkuRows, sendTabOf, sendTabs, sendWait, unknownWords, refreshWords, type SendTab,
} from './send/sendFrameModel'
import { SendPackWeigh, packFooter, usePackStation } from './send/SendPackWeigh'
import { REWEIGH_STATUSES, packingSince, stationShown } from './send/sendPackWeighModel'
import { useWritesOn } from './send/useWritesOn'
import { SendAutoLimits } from './send/SendAutoLimits'
import { PLACEMENT_COPY, askAgainAsk, askAgainHeld, autoDecision, autoPicked, autoStopped, stoppedNote, runStoppedPick, runStoppedTitle } from './send/sendPlacementModel'
import { SendPrice } from './send/SendPrice'
import { PRICE_CARD_COPY, priceNow, startChoice, type PriceNow } from './send/sendPriceModel'
import { SendBookedLine, SendTransportAuto, SendTransportBooked } from './send/SendTransport'
import {
  TRANSPORT_COPY, autoBooking, carrierCards, ownerFeeHeld, stoppedBooking, transportBooked, type CarrierKind, type TransportBooked,
} from './send/sendTransportModel'
import { ReprintAsk, SendLabels, useLabelRun } from './send/SendLabels'
import { LABELS_COPY, atLabelsStep, printHeld, printWords } from './send/sendLabelsModel'
import { ScanAsk, SendShip } from './send/SendShip'
import { SHIP_COPY, checkedWords, shipCards, shipTitle, shippedBody, shippedPress } from './send/sendShipModel'
import { pressShipped } from './send/shippedPress'
import { SendReceiving, useReconciles } from './send/SendReceiving'
import { RECEIVING_COPY, atReceiving, receivingAge, receivingNumbers, receivingPills, receivingRight, receivingTitle } from './send/sendReceivingModel'
import { RECONCILE_HREF, boardCard, cancelledLine } from './fbaBoardModel'
import { MONEY_NOTE, type VoidTarget } from './views/today/stopVoidModel'
import { whenWords } from '../../_lib/whenWords'
import s from './fbaShipments.module.css'

/** A time in Rome, as the window says it. */
const romeWhen = (iso: string) => whenWords(iso, { timeZone: 'Europe/Rome' })

type Ask =
  | { kind: 'cancel' }
  | { kind: 'delete' }
  /** FW-31: new placement options while the current ones stand. */
  | { kind: 'again' }
  /** FW-32: stop Auto for this plan; then book what it left unbooked. */
  | { kind: 'stopRun' }
  | { kind: 'bookStopped' }
  /** The Owner accepts the packing fee, at the price the button named. */
  | { kind: 'packingFee'; accept: NonNullable<NonNullable<ReturnType<typeof packingFeeStop>>['accept']> }

export interface FbaPlanModalProps {
  open: boolean
  plan: FbaPlanView | null
  loading: boolean
  error: string | null
  onRetryRead: () => void
  /** When the shown plan was last read (the Now part's "Updated 10:42 · live"); null = not read yet. */
  readAt?: number | null
  /** The last re-read failed while a plan is shown (F59 "Could not refresh"). */
  refreshFailed?: boolean
  /** `?tab=` of an older address: the section the window scrolls to and opens (R-V9: one scroll, no tab row). */
  tab: PlanTab
  /** Its neighbours on the board; absent = the board does not show this plan. */
  nav?: DetailNav
  onClose: () => void
  /** Why the writes are held (no permission); null = they may be pressed. */
  heldReason: string | null
  /** The signed-in person is the Owner (only the Owner accepts an Amazon fee); null = not read yet. */
  isOwner?: boolean | null
  /** A press answered with the plan as the server holds it now. */
  onApplied: (plan: FbaPlanView) => void
  /** The plan may have moved (a refusal, a draft saved or sent): the page reads again. */
  onChanged: () => void
  /** The draft is gone: the window closes. */
  onGone: () => void
  onNotice: (notice: Notice) => void
  returnFocusTo: () => HTMLElement | null
  /** A board card's action that asks here (`?do=`): asked once the plan is read, then dropped (`onAskTaken`). */
  ask?: CardAsk | null
  onAskTaken?: () => void
  /** FW-32 (F54): Void now on the booking Transport shows — the home's dialog (asks once naming the €, then a keyed POST). */
  onVoid?: (target: VoidTarget) => void
}

export function FbaPlanModal(props: FbaPlanModalProps) {
  const { open, plan, loading, error, onRetryRead, readAt = null, refreshFailed = false, tab, nav, onClose, heldReason, isOwner = null, onApplied, onChanged, onGone, onNotice, returnFocusTo, ask: cardAsk, onAskTaken, onVoid } = props
  const [ask, setAsk] = useState<Ask | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [askError, setAskError] = useState<Notice | null>(null)
  const [planError, setPlanError] = useState<Notice | null>(null)
  const [tracking, setTracking] = useState<Readonly<Record<string, TrackingDraft>>>({})
  const [labels, setLabels] = useState<{ busy: string | null; note: { message: string; url: string | null } | null }>({ busy: null, note: null })
  const [choice, setChoice] = useState<{ key: string; optionId: string; picks: ChoicePicks } | null>(null)
  /** "Change" is open for this plan: Amazon's other options and carriers. */
  const [changeFor, setChangeFor] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  /** A write whose answer never came (F59 "Outcome unknown"): the pill says so until the next answer. */
  const [unknown, setUnknown] = useState<{ planId: string; what: string; at: number } | null>(null)

  const planId = plan?.id ?? null
  // The rail's ages and the hold bar: a minute clock is enough.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  useEffect(() => { setAsk(null); setAskError(null); setPlanError(null); setLabels({ busy: null, note: null }) }, [planId])

  const isDraft = plan?.status === 'DRAFT'
  const draftUnits = useRef<{ units: number; from: string | null }>({ units: 0, from: null })
  const draft = useFbaDraftEditor({
    plan: isDraft ? plan : null, now,
    onSent: () => { onNotice(NOTICES.asked(draftUnits.current.units, draftUnits.current.from)); onChanged() },
    onDeleted: () => { onNotice(NOTICES.deleted()); onGone() },
    onSaved: onChanged,
    onLost: onNotice,
  })
  draftUnits.current = draft.send
  const writesOn = useWritesOn(isDraft ? planId : null)

  /** The person opened the packing station for this draft (⋯ menu): never a step, always possible. */
  const [packFor, setPackFor] = useState<string | null>(null)
  const atPack = isDraft && !!planId && packFor === planId

  /* ── the sections (one scroll, FW-27 F58): the tab row jumps; scrolling moves the tab ──────────── */

  const [active, setActive] = useState<SendTab>('overview')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // A pressed tab stays the active one while the scroll it started runs, and at the end of the scroll when the last
  // sections are too short to reach the top (the spy would otherwise name the section above it).
  const pressed = useRef<{ id: SendTab; until: number } | null>(null)
  const showSection = useCallback((id: PlanTab | SendTab) => {
    pressed.current = { id, until: Date.now() + 1000 }
    setActive(id)
    // Inside the window's own scroll; the sticky tab row stays on top of the section.
    requestAnimationFrame(() => document.getElementById(sendSectionId(id))?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [])
  /** FW-32: a step change inside the window (Change, Back, the next part) starts at the top: the rail, then the
   *  Now title (scrolling to the Now section would put the rail out of view). */
  const toTop = useCallback(() => {
    pressed.current = { id: 'overview', until: Date.now() + 1000 }
    setActive('overview')
    requestAnimationFrame(() => {
      let el: HTMLElement | null = scrollRef.current
      while (el) { if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0; el = el.parentElement }
    })
  }, [])
  /* ── Pack & weigh (FW-30, F52): the packing station, for a draft on step 3 and for a plan at BOXES ──────────────── */

  const narrow = useNarrow()
  /** FW-30: the person opened the station while Amazon's options are being made or wait for a pick. */
  const [boxesFor, setBoxesFor] = useState<string | null>(null)
  const reweigh = !!plan && boxesFor === planId && REWEIGH_STATUSES.includes(plan.status)
  const station = usePackStation({
    planId,
    enabled: atPack || plan?.status === 'BOXES' || reweigh,
    expected: atPack ? draft.summary?.boxes ?? 0 : 0,
    heldReason,
    onSent: (sent, words) => {
      if (sent && reweigh) { setBoxesFor(null); onNotice({ tone: 'success', title: 'Amazon has the boxes', description: words }); toTop() }
      onChanged()
    },
  })
  const packing = !!plan && stationShown(plan.status, station.view, atPack, reweigh, plan.steps)

  const target = sendTabOf(tab)
  useEffect(() => {
    if (planId && target !== 'overview') showSection(target)
    else setActive('overview')
  }, [planId, target, showSection])
  // Scroll-spy: the last section whose top passed under the tab row is the active tab.
  useEffect(() => {
    const host = scrollRef.current
    let scroller: HTMLElement | null = host?.parentElement ?? null
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    if (!host || !scroller) return
    const onScroll = () => {
      const pin = pressed.current
      const atEnd = scroller!.scrollTop + scroller!.clientHeight >= scroller!.scrollHeight - 2
      if (pin && (Date.now() < pin.until || atEnd)) return
      pressed.current = null
      const bar = host.querySelector<HTMLElement>('[data-send-tabs]')
      const line = (bar?.getBoundingClientRect().bottom ?? scroller!.getBoundingClientRect().top) + 8
      let at: SendTab = 'overview'
      for (const id of ['overview', 'skus', 'shipments', 'costs', 'timeline'] as const) {
        const el = document.getElementById(sendSectionId(id))
        if (el && el.getBoundingClientRect().top <= line) at = id
      }
      setActive(at)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller!.removeEventListener('scroll', onScroll)
  }, [planId, open])

  /* ── the keyed writes ────────────────────────────────────────────────────────────────────────── */

  /** The plan as the server holds it after a press: shown, and told to the pages that count its units. */
  const took = useCallback((next: FbaPlanView) => {
    onApplied(next)
    // The Matrix and the stock pages read again (holds made, released or shipped): the same hint the event bridge gives.
    for (const productId of planProductIds(next)) {
      emitInvalidation({ type: 'inventory.stock_changed', id: productId, meta: { source: 'fba-shipments-page', subtype: 'fba-plan', planId: next.id, productId } })
    }
  }, [onApplied])
  const post = useCallback(async (verb: 'choice' | 'cancel' | 'retry' | 'stop-run', id: string, url: string, body: unknown, label: string): Promise<FbaPlanView | null> => {
    if (!plan) return null
    setBusy(verb); setAskError(null); setPlanError(null)
    const fail = (notice: Notice) => (ask ? setAskError(notice) : setPlanError(notice))
    try {
      const { response, body: answer, conflict } = await sendCommand(commandKeyFor(commandSlot(verb, id)), `${getBackendUrl()}${url}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
      })
      // A lost answer keeps the key: the write may have run, so the words never say it did not.
      if (writeOutcome(response.status, answer) === 'unknown') {
        fail({ ...NOTICES.unknown(label), kind: 'unknown' })
        setUnknown({ planId: plan.id, what: label, at: Date.now() })
        return null
      }
      setUnknown(null)
      const result = readPlanAnswer(response.status, answer, conflict)
      if (!result.ok && response.status === 409 && !conflict) {
        // F59: someone changed it first — the server's sentence, and the way to the new numbers.
        fail({ tone: 'warning', title: STATE_COPY.conflictTitle, description: [result.message, ...result.problems].join(' · '), kind: 'conflict' })
        return null
      }
      if (!result.ok) {
        fail({ tone: 'danger', title: DRAWER_COPY.failedTitle, description: [result.message, ...result.problems].join(' · ') })
        onChanged()
        return null
      }
      took(result.plan)
      return result.plan
    } catch {
      fail({ ...NOTICES.unknown(label), kind: 'unknown' })
      setUnknown({ planId: plan.id, what: label, at: Date.now() })
      return null
    } finally {
      setBusy(null)
    }
  }, [plan, ask, took, onChanged])

  const confirm = useCallback(async () => {
    if (!plan || !ask) return
    if (ask.kind === 'delete') {
      const why = await draft.deleteNow()
      if (why) setAskError(why)
      else setAsk(null)
      return
    }
    if (ask.kind === 'cancel') {
      const next = await post('cancel', plan.id, FBA_ROUTES.cancel(plan.id), {}, FBA_SEND_COPY.cancelPlan)
      if (next) { setAsk(null); onNotice(NOTICES.cancelled(next)) }
      return
    }
    if (ask.kind === 'again') {
      if (await post('retry', plan.id, FBA_ROUTES.retry(plan.id), {}, PLACEMENT_COPY.askAgain)) { setAsk(null); setChoice(null); setChangeFor(null); toTop() }
      return
    }
    if (ask.kind === 'stopRun') {
      if (await post('stop-run', plan.id, FBA_ROUTES.stopRun(plan.id), {}, TRANSPORT_COPY.stopRun)) { setAsk(null); toTop() }
      return
    }
    if (ask.kind === 'bookStopped') {
      if (await post('retry', plan.id, FBA_ROUTES.retry(plan.id), { book: true }, stoppedBooking(plan)?.book.label ?? 'Book')) setAsk(null)
      return
    }
    if (ask.kind === 'packingFee') {
      if (await post('retry', plan.id, FBA_ROUTES.retry(plan.id), { packingFee: ask.accept.price }, ask.accept.label)) { setAsk(null); toTop() }
      return
    }
  }, [plan, ask, draft, post, onNotice, toTop])

  const retry = useCallback(() => {
    if (plan) void post('retry', plan.id, FBA_ROUTES.retry(plan.id), {}, FBA_SEND_COPY.tryAgain)
  }, [plan, post])

  /** Amazon's box labels: a fresh link each time, opened in a tab made inside the click (the browser lets it through). */
  const openLabels = useCallback(async (shipment: FbaShipmentView) => {
    setLabels({ busy: shipment.id, note: null })
    const win = typeof window !== 'undefined' ? window.open('', '_blank') : null
    try {
      let response: Response
      try { response = await fetch(`${getBackendUrl()}${FBA_ROUTES.labels(shipment.id)}`) } catch { throw new Error(DRAWER_COPY.readNoAnswer) }
      const url = readLabelsAnswer(response.status, await response.json().catch(() => null))
      if (win && !win.closed) { win.opener = null; win.location.href = url; setLabels({ busy: null, note: null }) }
      else setLabels({ busy: null, note: { message: DRAWER_COPY.labelsBlocked, url } })
    } catch (e) {
      win?.close()
      setLabels({ busy: null, note: { message: e instanceof Error ? e.message : DRAWER_COPY.readNoAnswer, url: null } })
    }
  }, [])

  /* ── the placement choice (WAITING_FOR_CHOICE) ───────────────────────────────────────────────── */

  const offered = useMemo(() => (plan ? offeredPlacements(plan) : []), [plan])
  const choiceKey = plan ? `${plan.id}:${plan.options?.readAt ?? ''}` : ''
  /** What the window shows: the person's choice while Amazon's options are the same, else the first one (Auto's rule). */
  const picking = useMemo(() => {
    if (choice && choice.key === choiceKey && offered.some((o) => o.placementOptionId === choice.optionId)) return { ...choice, person: true }
    const first = plan ? startChoice(plan, now) : null
    return first ? { key: choiceKey, optionId: first.option.placementOptionId, picks: first.picks, person: false } : null
  }, [choice, choiceKey, offered, plan, now])
  const chosen = picking ? offered.find((o) => o.placementOptionId === picking.optionId) ?? null : null
  const pricing = !!plan && plan.status === 'WAITING_FOR_CHOICE' && plan.can.choose && !packing
  const price: PriceNow | null = plan && pricing ? priceNow(plan, chosen, picking?.picks ?? {}, { now, isOwner, person: picking?.person ?? false }) : null
  const changing = pricing && changeFor === planId
  /** "Use my own carrier" / "See the pallet": the person chooses the kind, and "Change" opens with it. */
  const pickKind = (kind: CarrierKind) => {
    if (!plan || !chosen || !picking) return
    const card = carrierCards(plan, chosen, picking.picks).find((c) => c.kind === kind)
    if (card?.picks) setChoice({ key: choiceKey, optionId: chosen.placementOptionId, picks: card.picks })
    setChangeFor(planId)
    toTop()
  }
  /** The one booking press: the choice with the price on the button. At another price nothing is booked, and the window
   *  comes back with the new one. */
  const book = async () => {
    if (!plan || !chosen || !picking || !price?.shownPrice || !price.label) return
    const next = await post('choice', plan.id, FBA_ROUTES.choice(plan.id), { ...choicePayload(chosen, picking.picks), shownPrice: price.shownPrice }, price.label)
    if (next) { setChoice(null); setChangeFor(null) }
    toTop()
  }

  /* ── the booking: while Amazon's free cancel is open, one line says so; the big card only when the send failed after it ── */

  const booked: TransportBooked | null = useMemo(() => (plan ? transportBooked(plan, now) : null), [plan, now])
  const failedBooked = !!booked && plan?.status === 'FAILED'
  const cancelBooked = () => {
    if (!plan || !booked) return
    onVoid?.({
      planId: plan.id, carrier: booked.carrier, mode: booked.mode, amountCents: booked.amountCents,
      bookedBy: plan.confirmedBy?.startsWith('auto:') ? 'AUTO' : 'PERSON', voidableUntil: booked.voidableUntil, urgent: booked.urgent,
    })
  }

  /* ── ready to ship: the labels show by themselves, with Shipped beside Print. Once something left (or Amazon has it),
     the shipments and their way there. An own carrier's tracking is typed under the labels. ── */

  const labelRun = useLabelRun({ planId, name: plan?.name ?? null, enabled: plan?.status === 'READY_TO_SHIP' })
  const [reprint, setReprint] = useState<{ planId: string; boxFirst: boolean } | null>(null)
  const atLabels = !!plan && !packing && atLabelsStep(plan)
  const labelsView = atLabels ? (labelRun.printed ? 'printed' as const : 'print' as const) : null
  // The pressed button is gone once its step is done, and the keyboard focus with it. It goes to the Now part, so Tab
  // stays in the window and a screen reader hears the new step. Never to the next button: a second Enter would book.
  const focusPlan = useRef<string | null>(null)
  useEffect(() => {
    const same = focusPlan.current === planId
    focusPlan.current = planId
    if (!same || !planId || document.activeElement !== document.body) return
    document.getElementById(sendSectionId('overview'))?.focus({ preventScroll: true })
  }, [planId, plan?.status, labelsView])
  const railLabels = plan?.status === 'READY_TO_SHIP'
    ? { at: labelsView === 'print', note: labelRun.printed ? `${labelRun.printed.labels.toLocaleString('en-GB')} labels` : null }
    : null
  const atShip = !!plan && !packing && !atReceiving(plan) && (nowKind(plan) === 'ready' || nowKind(plan) === 'way')
  const ship = useMemo(() => (plan && atShip ? shipCards(plan, tracking, now) : []), [plan, atShip, tracking, now])
  /** With the labels on screen only what asks for something: an own carrier's boxes, or a hold that ends soon. */
  const shipShown = atLabels ? ship.filter((c) => !c.partnered || c.hold?.tone === 'bad') : ship
  const shipped = plan && atShip ? shippedPress(plan, ship, labelsView === 'printed') : null
  const [scanFor, setScanFor] = useState<string | null>(null)
  const scanCard = ship.find((c) => c.id === scanFor) ?? null
  /** The one press on Shipped: every shipment still here. What could not be marked is named, and the next press takes it. */
  const shipNow = async () => {
    if (!plan || !shipped) return
    setBusy('shipped'); setPlanError(null)
    const result = await pressShipped(plan.id, shippedBody(ship))
    setBusy(null)
    if (result.kind === 'unknown') {
      setPlanError({ ...NOTICES.unknown(SHIP_COPY.shipped), kind: 'unknown' })
      setUnknown({ planId: plan.id, what: SHIP_COPY.shipped, at: Date.now() })
      return
    }
    setUnknown(null)
    if (result.kind === 'refused') {
      setPlanError({ tone: 'danger', title: DRAWER_COPY.failedTitle, description: result.words })
      onChanged()
      return
    }
    took(result.answer.plan)
    if (result.answer.done) onNotice(NOTICES.shipped(result.answer))
    else setPlanError(NOTICES.shippedPartly(result.answer.message))
    toTop()
  }
  /* ── Receiving (FW-35, F57): Amazon's count against what was sent, and the claim of a short shipment ── */
  const atAmazon = !!plan && atReceiving(plan)
  const reconciles = useReconciles(plan, atAmazon)
  const counted = useMemo(() => (plan && atAmazon ? receivingNumbers(plan, reconciles.reads) : null), [plan, atAmazon, reconciles.reads])
  const arrivedPills = plan && atAmazon ? receivingPills(plan, counted) : null
  /* ── the parts ───────────────────────────────────────────────────────────────────────────────── */

  const head = plan ? planHead(plan) : null
  const acts = plan ? planActions(plan) : null
  const working = busy ?? draft.busy
  const writeHeld = heldReason ?? (working ? 'Working…' : null)

  // A board card's action ("Delete draft") asks here, the same confirm as the footer's button, ONCE per
  // (plan, action) — `cardAskOnce`; the old effect asked again on every render until the address dropped `do`, and
  // crashed the page. One that cannot ask says why.
  const askTaken = useRef<string | null>(null)
  const [cardWhy, setCardWhy] = useState<{ planId: string; why: string } | null>(null)
  useEffect(() => {
    const once = cardAskOnce(askTaken.current, plan?.id ?? null, cardAsk)
    askTaken.current = once.taken
    if (!once.act || !plan || !cardAsk) return
    const step = cardAskStep(cardAsk, plan, { heldReason })
    if (step.ask) { setAskError(null); setAsk(step.ask) }
    setCardWhy(step.why ? { planId: plan.id, why: step.why } : null)
    onAskTaken?.()
  }, [cardAsk, plan, heldReason, onAskTaken])
  const why = cardWhy && cardWhy.planId === planId ? cardWhy.why : null

  const menuItems: MenuItemDef[] = []
  if (plan && acts) {
    if (acts.fnsku) menuItems.push({ id: 'fnsku', label: 'Print FNSKU labels', icon: <Barcode size={13} aria-hidden />, href: workspaceHref(browserWorkspaceId(), fnskuHref(plan.id)) })
    // Amazon gives one file a shipment: with several each says where it goes.
    for (const shipment of acts.boxLabels) {
      const item = { id: `boxes-${shipment.id}`, label: `Box labels${acts.boxLabels.length > 1 ? ` · ${shipment.destinationFc || shipment.shipmentConfirmationId}` : ''} (PDF)`, icon: <Printer size={13} aria-hidden /> }
      menuItems.push(labels.busy ? { ...item, disabled: true, description: DRAWER_COPY.labelsOpening } : { ...item, onSelect: () => void openLabels(shipment) })
    }
    if (isDraft) menuItems.push({ id: 'pack', label: 'Pack by scan and weigh', icon: <Scale size={13} aria-hidden />, onSelect: () => { setPackFor(planId); toTop() } })
    else menuItems.push({ id: 'activity', label: 'Activity', onSelect: () => showSection('timeline') })
    if (acts.cancel) {
      menuItems.push({ id: 'sep', separator: true })
      menuItems.push(writeHeld
        ? { id: 'cancel', label: `${FBA_SEND_COPY.cancelPlan}…`, disabled: true, description: writeHeld }
        : { id: 'cancel', label: `${FBA_SEND_COPY.cancelPlan}…`, tone: 'danger', onSelect: () => { setAskError(null); setAsk({ kind: 'cancel' }) } })
    }
  }
  const headerActions = plan && menuItems.length ? (
    <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen}
      triggerProps={{ className: `nds-btn sm ${s.touch}`, 'aria-label': `More for ${head?.title ?? 'this plan'}` }} />
  ) : undefined

  // The footer (board F09): the second choice on the left, the one primary on the right. Cancel plan lives in ⋯.
  const left: ReactNode[] = []
  const right: ReactNode[] = []
  /** What the primary button does, said above it (nothing asks after it). */
  let before: { off: boolean; text: string } | null = null
  if (plan && acts?.draft && atPack) {
    // F52: back to the list · Close with 5 (1 short) / Reopen a box · the station's words.
    const parts = packFooter(station, s.touch)
    left.push(<Button key="back" className={s.touch} onClick={() => { setPackFor(null); toTop() }}><ChevronLeft size={14} aria-hidden /> Back</Button>, ...parts.left)
    right.push(...parts.right)
  } else if (plan && acts?.draft) {
    before = beforeWords(heldReason ?? draft.send.held, priceWords({ units: draft.send.units, from: draft.send.from, writesOn, saves: draft.send.saves }))
    left.push(<Button key="del" className={s.touch} variant="danger-outline" heldReason={writeHeld} onClick={() => { setAskError(null); setAsk({ kind: 'delete' }) }}>{FBA_SEND_COPY.deleteDraft}</Button>)
    right.push(<span key="saved" className={s.saved} role="status" aria-live="polite">{draft.saveWord}</span>)
    right.push(<Button key="price" className={s.touch} variant="primary" heldReason={writeHeld ?? draft.send.held} onClick={() => { void draft.sendNow().then((sent) => { if (!sent) toTop() }) }}>{draft.busy ?? PRICE_COPY.button}</Button>)
  }
  if (plan && REWEIGH_STATUSES.includes(plan.status)) {
    // FW-30: the real boxes can still go to Amazon before the pick; it then makes new options.
    left.push(packing
      ? <Button key="back" className={s.touch} onClick={() => { setBoxesFor(null); toTop() }}><ChevronLeft size={14} aria-hidden /> Back</Button>
      : <Button key="weigh" className={s.touch} onClick={() => { setBoxesFor(planId); setChangeFor(null); toTop() }}><Scale size={14} aria-hidden /> Pack &amp; weigh</Button>)
  }
  if (plan && packing && !isDraft) {
    // F52 at BOXES: the station's footer is the window's.
    const parts = packFooter(station, s.touch)
    left.push(...parts.left)
    right.push(...parts.right)
  }
  const again = () => {
    if (plan && askAgainAsk(plan, romeWhen)) { setAskError(null); setAsk({ kind: 'again' }) } else retry()
  }
  if (plan && plan.status === 'WAITING_FOR_CHOICE' && !packing) {
    // F53: the second choice on the left (POST …/retry). While the options stand it asks once: they are replaced. With
    // expired prices it is the one thing to do: the primary button.
    const expired = !!optionsEnded(plan, now)
    ;(expired ? right : left).push(
      <Button key="again" className={s.touch} variant={expired ? 'primary' : undefined} heldReason={writeHeld ?? (busy === 'retry' ? DRAWER_COPY.retrying : askAgainHeld(plan))} onClick={again}>
        <RotateCcw size={13} aria-hidden /> {PLACEMENT_COPY.askAgain}
      </Button>,
    )
  }
  if (plan && price) {
    before = beforeWords(price.label ? heldReason ?? price.held : null, price.before ? { off: false, text: price.before } : null)
    if (price.label) {
      right.push(
        <Button key="book" className={s.touch} variant="primary" heldReason={writeHeld ?? price.held} onClick={() => void book()}>
          <Truck size={13} aria-hidden /> {busy === 'choice' ? PRICE_COPY.booking : price.label}
        </Button>,
      )
    } else if (price.state === 'own' || price.state === 'pallet') {
      const kind = price.state === 'own' ? 'own' as const : 'pallet' as const
      const offeredHere = !!chosen && !!picking && carrierCards(plan, chosen, picking.picks).find((c) => c.kind === kind)
      right.push(
        <Button key="kind" className={s.touch} variant="primary" heldReason={offeredHere && !offeredHere.offered ? offeredHere.why : null} onClick={() => pickKind(kind)}>
          {kind === 'own' ? PRICE_CARD_COPY.ownCarrier : PRICE_CARD_COPY.pallet}
        </Button>,
      )
    }
  }
  if (plan && atLabels) {
    const printing = labelRun.busy ? LABELS_COPY.building : null
    // A phone has the second choice above the bar.
    if (!narrow) {
      left.push(labelRun.printed
        ? <Button key="reprint" className={s.touch} heldReason={writeHeld ?? printing ?? printHeld(labelRun.view)} onClick={() => { if (planId) setReprint({ planId, boxFirst: false }) }}><Printer size={13} aria-hidden /> {LABELS_COPY.reprint}</Button>
        : <Button key="pdf" className={s.touch} heldReason={writeHeld ?? printing ?? printHeld(labelRun.view, labelRun.left)} onClick={() => void labelRun.print({ as: 'file', what: LABELS_COPY.download })}><Download size={13} aria-hidden /> {LABELS_COPY.download}</Button>)
    }
  }
  if (plan && shipped) {
    before = beforeWords(heldReason ?? shipped.held, { off: false, text: shipped.words })
    // Labels printed another way (or no file store on the server) must not stop the send: Shipped is always here.
    right.push(
      <Button key="shipped" className={s.touch} variant={shipped.primary ? 'primary' : undefined} heldReason={writeHeld ?? shipped.held} onClick={() => void shipNow()}>
        <Truck size={13} aria-hidden /> {busy === 'shipped' ? SHIP_COPY.marking : SHIP_COPY.shipped}
      </Button>,
    )
    if (labelsView === 'print') {
      right.push(
        <Button key="print" className={s.touch} variant="primary" heldReason={writeHeld ?? (labelRun.busy ? LABELS_COPY.building : null) ?? printHeld(labelRun.view, labelRun.left)} onClick={() => void labelRun.print()}>
          <Printer size={13} aria-hidden /> {printWords(labelRun.view, labelRun.left)}
        </Button>,
      )
    }
  }
  if (plan && atAmazon && plan.status !== 'CANCELLED') {
    if (!counted?.all) left.push(<Button key="reconcile" className={s.touch} asChild><a href={RECONCILE_HREF} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden /> {RECEIVING_COPY.reconcile}</a></Button>)
    // F57: a close by hand has no server step (NEED F); the plan closes when Amazon closes receiving.
    if (plan.status !== 'CLOSED') right.push(<Button key="close" className={s.touch} variant="primary" heldReason={RECEIVING_COPY.closeHeld}><Check size={13} aria-hidden /> {RECEIVING_COPY.close}</Button>)
  }
  if (plan && (autoBooking(plan) || fbaAutoStop(plan).stage !== null)) {
    // F54: Auto within limits is booking (or on hold while booking); a person takes this one plan back.
    right.push(
      <Button key="stop" className={s.touch} variant="danger-outline" heldReason={writeHeld ?? fbaAutoStop(plan).held} onClick={() => { setAskError(null); setAsk({ kind: 'stopRun' }) }}>
        <CircleStop size={13} aria-hidden /> {TRANSPORT_COPY.stopRun}
      </Button>,
    )
  }
  const stoppedHere = plan ? stoppedBooking(plan) : null
  if (stoppedHere) {
    right.push(
      <Button key="book" className={s.touch} variant="primary" heldReason={writeHeld ?? (plan ? ownerFeeHeld(plan, plan.choice?.placementOptionId, isOwner) : null)} onClick={() => { setAskError(null); setAsk({ kind: 'bookStopped' }) }}>
        <Truck size={13} aria-hidden /> {stoppedHere.book.label}
      </Button>,
    )
  }
  const acceptFee = plan ? packingFeeStop(plan)?.accept : null
  if (acceptFee) {
    right.push(
      <Button key="packing-fee" className={s.touch} variant="primary" heldReason={writeHeld ?? packingFeeHeld(isOwner)} onClick={() => { setAskError(null); setAsk({ kind: 'packingFee', accept: acceptFee }) }}>
        <Check size={13} aria-hidden /> {acceptFee.label}
      </Button>,
    )
  }
  const footer = left.length || right.length ? (
    <div className={s.footer}>
      {before && <p className={before.off ? `${s.before} ${s.beforeOff}` : s.before}>{before.text}</p>}
      <span className={s.footerSide}>{left}</span>
      <span className={s.footerSide}>{right}</span>
    </div>
  ) : undefined

  const tabs = plan ? sendTabs(plan, { packedBoxes: packing ? station.view?.boxes.length ?? null : null }) : []
  const unknownHere = unknown && unknown.planId === planId ? unknown : null
  const body: ReactNode = !plan ? null : (
    <div className={s.scroll} ref={scrollRef}>
      <SendRail plan={plan} now={now} packing={packing} packingNote={packing ? packingSince(station.view, now) : null} labels={railLabels} receiving={atAmazon ? { note: receivingAge(plan, now) } : null} />
      {tabs.length > 0 && (
        <div className={s.sendTabs} data-send-tabs>
          <Tabs ariaLabel="Parts of this send" tabs={tabs} active={active} onChange={(id) => showSection(id as SendTab)} overflow="scroll" />
        </div>
      )}
      <section id={sendSectionId('overview')} className={s.section} aria-label="Now" tabIndex={-1}>
        <PlanNow
          plan={plan}
          now={now}
          readAt={readAt}
          refreshFailed={refreshFailed}
          onRefresh={onRetryRead}
          viewer={heldReason === NO_PERMISSION ? heldReason : null}
          unknown={unknownHere}
          error={planError}
          why={why}
          packing={packing ? (station.review ? 'review' : 'pack') : null}
          quantities={packing ? <SendPackWeigh station={station} narrow={narrow} placed={plan.shipments.length > 0} /> : isDraft ? draft.body : null}
          heldReason={writeHeld}
          onRetry={retry}
          retrying={busy === 'retry'}
          onReload={() => { setPlanError(null); onChanged() }}
          labelsView={labelsView}
          labels={atLabels ? <LabelsNow run={labelRun} plan={plan} narrow={narrow} now={now} heldReason={writeHeld} onReprint={(boxFirst) => { if (planId) setReprint({ planId, boxFirst }) }} /> : null}
          ship={atShip && (shipShown.length > 0 || !atLabels) ? (
            <SendShip plan={plan} cards={shipShown} typed={tracking} onTyped={(id, typed) => setTracking((prev) => ({ ...prev, [id]: typed }))}
              flag={aheadWords(plan) ?? boardCard(plan, { now, timeZone: 'Europe/Rome' }).flag?.text ?? null} narrow={narrow} now={now} heldReason={writeHeld} onScan={setScanFor} />
          ) : atAmazon ? (
            <ReceivingNow plan={plan} numbers={counted} reconciles={reconciles} narrow={narrow} now={now} heldReason={writeHeld} />
          ) : null}
          shipWords={atShip && !atLabels ? { title: shipTitle(plan, ship), right: checkedWords(plan, now) } : atAmazon ? { title: receivingTitle(plan, counted), right: receivingRight(plan, counted, now) } : null}
          price={price ? (
            <SendPrice plan={plan} price={price} option={chosen} picks={picking?.picks ?? {}} changing={changing} onChanging={(open) => setChangeFor(open ? planId : null)}
              onOption={(id) => { const o = offered.find((x) => x.placementOptionId === id); if (o) setChoice({ key: choiceKey, optionId: id, picks: cheapestPicks(o) }) }}
              onPicks={(picks) => { if (picking) setChoice({ key: choiceKey, optionId: picking.optionId, picks }) }} />
          ) : null}
          priceWarned={!!price?.warning}
          transport={failedBooked && booked ? <SendTransportBooked booked={booked} voidHeld={writeHeld ?? (onVoid ? null : 'Void now is not available here')} onVoid={cancelBooked} /> : null}
          booked={booked && !failedBooked ? <SendBookedLine booked={booked} heldReason={writeHeld ?? (onVoid ? null : 'Cancel it on the FBA page')} onCancel={cancelBooked} /> : null}
          cancelledShipments={cancelledLine(plan, now, 'Europe/Rome')}
          labelsNote={labels.note}
        />
      </section>
      {!isDraft && <>
      <section id={sendSectionId('skus')} className={s.section} aria-label="SKUs">
        <SendSkus plan={plan} />
      </section>
      <section id={sendSectionId('shipments')} className={s.section} aria-label="Boxes">
        <SendBoxes plan={plan} />
        {plan.shipments.length > 0 && (
          <PlanShipments plan={plan} />
        )}
      </section>
      <section id={sendSectionId('costs')} className={s.section} aria-label="Costs">
        <SendCosts plan={plan} />
      </section>
      <section id={sendSectionId('timeline')} className={s.section} aria-label="Activity">
        <PlanTimeline plan={plan} />
      </section>
      </>}
    </div>
  )
  const pill = plan ? sendPill(plan, { now, unknown: !!unknownHere, packing, labels: labelsView, receiving: arrivedPills?.state ?? null }) : null

  return (
    <>
      <DetailModal
        open={open}
        onClose={onClose}
        fixedHeight
        title={<span className={s.titleWrap}>{head?.title ?? PAGE_COPY.title}</span>}
        subtitle={plan ? windowLine(plan) : head?.subtitle}
        meta={pill ? (
          <>
            <Pill tone={pill.tone} dot>{pill.words}</Pill>
            {arrivedPills?.gap && <Pill tone="warning">{arrivedPills.gap}</Pill>}
          </>
        ) : undefined}
        actions={headerActions}
        nav={nav}
        loading={loading}
        error={error ?? undefined}
        onRetry={onRetryRead}
        footer={footer}
        returnFocusTo={returnFocusTo}
      >
        {body}
      </DetailModal>
      {plan && reprint && reprint.planId === planId && (
        <ReprintAsk run={labelRun} plan={plan} boxFirst={reprint.boxFirst} heldReason={writeHeld} onClose={() => setReprint(null)} />
      )}
      {scanCard && !ask && (
        <ScanAsk card={scanCard} typed={tracking[scanCard.id] ?? {}} onTyped={(typed) => setTracking((prev) => ({ ...prev, [scanCard.id]: typed }))} onClose={() => setScanFor(null)} />
      )}
      {plan && ask && (
        <AskModal
          ask={ask}
          plan={plan}
          error={askError}
          busy={working}
          onConfirm={() => void confirm()}
          onCancel={() => { if (!working) { setAsk(null); setAskError(null) } }}
        />
      )}
    </>
  )
}

/* ── the tabs ─────────────────────────────────────────────────────────────────────────────────── */

export function PlanOverview({ plan, error, heldReason, onRetry, retrying, choice, refusalShown = false }: {
  plan: FbaPlanView; error: Notice | null; heldReason: string | null; onRetry: () => void; retrying: boolean; choice: ReactNode
  /** FW-27: Now already shows Amazon's refusal in its own words. */
  refusalShown?: boolean
}) {
  const held = heldBanner(plan)
  return (
    <div className={s.body}>
      {error && <Banner tone={error.tone} title={error.title}>{error.description}</Banner>}
      {held && <Banner tone="warning" title={held.title}>{held.text}</Banner>}
      {plan.status === 'FAILED' && !refusalShown && (
        <Banner
          tone="danger"
          title="Amazon refused a step"
          action={plan.can.retry ? <Button size="sm" heldReason={heldReason ?? (retrying ? DRAWER_COPY.retrying : null)} onClick={onRetry}><RotateCcw size={13} aria-hidden /> {FBA_SEND_COPY.tryAgain}</Button> : undefined}
        >
          {failedWords(plan)}
        </Banner>
      )}
      {choice}
      <Card header="Plan">
        <KeyValue columns={3} items={overviewItems(plan)} />
      </Card>
      <Card header="Also in Nexus">
        <div className={s.row}>
          <Button size="sm" asChild><Link href={R4.stock.href}><Warehouse size={13} aria-hidden /> FBA stock at Amazon (Stock)</Link></Button>
          <Button size="sm" asChild><Link href={R4.restock.href}><RotateCcw size={13} aria-hidden /> What to send next (Replenishment)</Link></Button>
        </div>
      </Card>
      {plan.status === 'READY_TO_SHIP' && <p className={s.note}>{READY_NOTE}</p>}
    </div>
  )
}

/** The lines' product titles, read once per plan from Nexus (GET send-draft: a read, nothing changes). {} until it
 *  answers, and when it fails: the rows then show the SKU alone. */
const LINE_TITLES = new Map<string, Record<string, string>>()
function useLineTitles(plan: FbaPlanView): Record<string, string> {
  const ids = plan.lines.map((l) => l.productId).join(',')
  const from = plan.from?.code
  const market = plan.market ?? undefined
  const key = `${plan.id}|${ids}`
  const [titles, setTitles] = useState<{ key: string; byId: Record<string, string> } | null>(() => {
    const known = LINE_TITLES.get(key)
    return known ? { key, byId: known } : null
  })
  useEffect(() => {
    if (!ids) return
    const known = LINE_TITLES.get(key)
    if (known) { setTitles({ key, byId: known }); return }
    const ctrl = new AbortController()
    fetchSendDraft({ productIds: ids.split(','), from, market }, { signal: ctrl.signal })
      .then((draft) => {
        const byId = Object.fromEntries(draft.skus.map((sku) => [sku.productId, sku.name]))
        LINE_TITLES.set(key, byId)
        setTitles({ key, byId })
      })
      .catch(() => {})
    return () => ctrl.abort()
  }, [key, ids, from, market])
  return titles?.key === key ? titles.byId : (LINE_TITLES.get(key) ?? {})
}

export function PlanShipments({ plan }: { plan: FbaPlanView }) {
  const cards = shipmentCards(plan)
  if (cards.length === 0) {
    return <p className={s.note}>{plan.status === 'DRAFT' ? 'Not sent to Amazon yet: Amazon names the shipments after “Get Amazon’s price”.' : 'Amazon has not named the shipments yet.'}</p>
  }
  return (
    <div className={s.body}>
      {cards.map((c) => (
        <Card key={c.id} header={<span className={s.mono}>{c.title}</span>} headerAction={<Tag tone="neutral">{c.amazon}</Tag>}>
          <KeyValue columns={3} items={c.items} />
        </Card>
      ))}
    </div>
  )
}

export function PlanTimeline({ plan }: { plan: FbaPlanView }) {
  const steps: TimelineStep[] = activityItems(plan, { timeZone: 'Europe/Rome' }).map((item) => ({
    key: item.key,
    label: item.label,
    tone: timelineTone(item.state),
    at: item.at,
    // A step to come already reads "not yet" (the DS Timeline): no second "Not yet" under it.
    detail: item.detail ?? undefined,
  }))
  return <Timeline steps={steps} label={DRAWER_COPY.stepsLabel} />
}

/** The rail (FW-27): on top of Now only, so the other sections start high (F58). */
function SendRail({ plan, now, packing, packingNote, labels, receiving }: {
  plan: FbaPlanView; now: number; packing: boolean; packingNote: string | null
  labels: { at: boolean; note: string | null } | null
  receiving: { note: string | null } | null
}) {
  // A phone keeps the rail to one line ("Your turn · Step 3 of 6"), so the Now part is on screen.
  const narrow = useNarrow()
  return <MilestoneTracker layout={narrow ? 'compact' : undefined} hideStateWords steps={sendRail(plan, { now, timeZone: 'Europe/Rome', packing, packingNote, labels, receiving, stopped: stoppedNote(plan, now) })} label="Where it is" />
}

/** The Now part (F59): its title and live note, the state banners, then what this step asks for. */
function PlanNow({ plan, packing = null, now, readAt, refreshFailed, onRefresh, viewer, unknown, error, why, quantities, heldReason, onRetry, retrying, onReload, price, priceWarned, transport, booked, cancelledShipments, labelsNote, labels, labelsView, ship, shipWords }: {
  plan: FbaPlanView
  /** FW-30: the packing station is this Now (F52): packing the boxes, or every box closed. */
  packing?: 'pack' | 'review' | null
  /** A draft's one list, or the packing station (FW-30 F52); null for any other plan. */
  quantities: ReactNode
  now: number
  readAt: number | null
  refreshFailed: boolean
  onRefresh: () => void
  /** The person may look, not change (F59): the reason. */
  viewer: string | null
  unknown: { what: string; at: number } | null
  error: Notice | null
  /** Why the step's own button waits (a draft that cannot be sent yet): said here, not only on the button. */
  why: string | null
  heldReason: string | null
  onRetry: () => void
  retrying: boolean
  onReload: () => void
  /** Amazon's price: the card the button books, and the other options under "Change". */
  price: ReactNode
  /** The price already says why it needs a person: the run's own words about the same thing stay away. */
  priceWarned: boolean
  /** FW-32 (F54): a send that failed after Amazon booked it: the booking with its void window. */
  transport: ReactNode
  /** The booking in one line, while Amazon cancels it for free. */
  booked: ReactNode
  /** What Amazon cancelled of this send, and where its units are. */
  cancelledShipments: string | null
  /** Amazon's box labels (⋯): the link when the browser blocked the tab, or why they did not open. */
  labelsNote: { message: string; url: string | null } | null
  /** FW-33 (F55): the Labels step — the run to print, or printed. */
  labels: ReactNode
  labelsView: 'print' | 'printed' | null
  /** FW-34 (F56) the shipments, under the labels or alone, or FW-35 (F57) Receiving, with its title (null = the frame's) and the words on its right. */
  ship: ReactNode
  shipWords: { title: string | null; right: string | null } | null
}) {
  const kind = nowKind(plan)
  const cancelled = cancelledWords(plan, { now, timeZone: 'Europe/Rome' })
  // The packing station holds a plan at BOXES (F52): its boxes, not Amazon's wait card.
  const wait = packing || transport ? null : sendWait(plan, now)
  const refusal = sendRefusal(plan, { timeZone: 'Europe/Rome' })
  const ended = optionsEnded(plan, now)
  const stoppedRun = stoppedBooking(plan)
  const packingFee = packingFeeStop(plan)
  // F53: Auto within limits picked the placement (never a fee, every limit held): what and why, while Amazon confirms.
  const picked = autoPicked(plan, { now })
  // FB-21: the run's decision on this send: what stopped it (a person picks), or every limit it held.
  const limits = autoDecision(plan)
  const back = notBooked(plan)
  const stopped = ended || priceWarned ? null : runStoppedPick(plan, now) ?? autoStopped(plan)
  const retryHeld = heldReason ?? (retrying ? DRAWER_COPY.retrying : null)
  const noticeAction = error?.kind === 'conflict'
    ? <Button size="sm" onClick={onReload}><RotateCcw size={13} aria-hidden /> {STATE_COPY.conflictAction}</Button>
    : error?.kind === 'unknown'
      ? <Button size="sm" onClick={onReload}><RotateCcw size={13} aria-hidden /> {STATE_COPY.unknownAction}</Button>
      : undefined
  const notice = error ? (
    error.kind === 'unknown' && unknown
      ? (() => { const w = unknownWords(`“${unknown.what}” went through`, unknown.at); return <Banner tone="warning" title={w.title} action={noticeAction}>{w.text}</Banner> })()
      : <Banner tone={error.tone} title={error.title} action={noticeAction}>{error.description}</Banner>
  ) : null
  // One title row (F59): the step's words and the live note; the parts below keep only their own end words.
  return (
    <NowInWindow.Provider value>
    <div className={s.body}>
      <div className={s.nowHead}>
        <h3 className={s.nowTitle}>{shipWords?.title ?? sendNowTitle(plan, packing, labelsView)}</h3>
        <span className={s.nowRight}>
          {shipWords?.right}
          {kind === 'pick' && !ended && !packing && <OptionsCountdown plan={plan} />}
          <LiveNote updatedAt={readAt} live={!refreshFailed} failed={refreshFailed} reading={readAt === null} />
        </span>
      </div>
      {refreshFailed && readAt !== null && (
        <Banner tone="warning" title={STATE_COPY.refreshTitle} action={<Button size="sm" onClick={onRefresh}><RotateCcw size={13} aria-hidden /> {STATE_COPY.refreshAction}</Button>}>
          {refreshWords(readAt)}
        </Banner>
      )}
      {viewer && <Banner tone="info" title={STATE_COPY.viewerTitle}>{viewer}</Banner>}
      {notice}
      {labelsNote && (
        <Banner tone={labelsNote.url ? 'info' : 'danger'}>
          {labelsNote.message} {labelsNote.url && <a className="nds-cell-title-link" href={labelsNote.url} target="_blank" rel="noopener noreferrer">{DRAWER_COPY.labelsLink}</a>}
        </Banner>
      )}
      {cancelledShipments && <Banner tone="info">{cancelledShipments}</Banner>}
      {back && <Banner tone="warning" title={back.title}>{back.text}</Banner>}
      {picked && <Banner tone="success" title={picked.title}>{picked.text}</Banner>}
      {stopped && !transport && !packing && <Banner tone="warning" title={stopped.title}>{stopped.text}</Banner>}
      {limits && !transport && !ended && !packing && <SendAutoLimits decision={limits} />}
      {wait && (
        <Card header={<span className={s.waitTitle}>{wait.title}</span>} headerAction={<Tag tone="neutral">Waiting for Amazon</Tag>}>
          <p className={s.waitParts}>
            {wait.parts.map((p, i) => (
              <span key={p.words}>{i > 0 ? ' · ' : ''}{p.words}{p.state === 'done' ? ' ✓' : p.state === 'current' ? ' …' : ''}</span>
            ))}
          </p>
          <p className={s.note}>{wait.line}</p>
        </Card>
      )}
      {refusal && (
        <Banner tone="danger" title={refusal.title}
          action={plan.can.retry ? <Button size="sm" heldReason={retryHeld} onClick={onRetry}><RotateCcw size={13} aria-hidden /> {FBA_SEND_COPY.tryAgain}</Button> : undefined}>
          {refusal.text}
        </Banner>
      )}
      {stoppedRun && <Banner tone="warning" title={runStoppedTitle(plan, now) ?? stoppedRun.title}>{stoppedRun.text}</Banner>}
      {packingFee && <Banner tone="warning" title={packingFee.title}>{packingFee.text}</Banner>}
      {ended && !packing && (() => { const b = endedBanner(ended); return (
        <Banner tone="warning" title={b.title}>{b.text}</Banner>
      ) })()}
      {cancelled && <Banner tone="info" title={cancelled.title}>{cancelled.text}</Banner>}
      {why && <Banner tone="warning" title="Cannot send yet">{why}</Banner>}
      {autoBooking(plan) && <SendTransportAuto />}
      {!packing && booked}
      {packing && quantities ? quantities : transport ? transport : labels || ship ? <>{labels}{ship}</> : kind === 'other' ? (
        quantities ?? (!wait && <PlanOverview plan={plan} error={null} heldReason={heldReason} onRetry={onRetry} retrying={retrying} choice={null} refusalShown={!!refusal || !!stoppedRun || !!packingFee} />)
      ) : (
        <>
          {kind === 'pick' && !ended && (price ?? <Banner tone="warning">{DRAWER_COPY.noOptions}</Banner>)}
        </>
      )}
    </div>
    </NowInWindow.Provider>
  )
}

/** SKUs (F58): who preps, barcode, dangerous goods, cases (Amazon's prep category is in no read: no column of dashes). */
function SendSkus({ plan }: { plan: FbaPlanView }) {
  const titles = useLineTitles(plan)
  if (plan.lines.length === 0) return <p className={s.note}>Nexus has no SKU line for this plan.</p>
  const rows = sendSkuRows(plan).map((r) => ({
    id: r.id,
    cells: [
      <IdentityCell key="p" image={r.imageUrl} title={titles[r.id] ?? <span className="nds-cell-sku">{r.sku}</span>}
        sub={titles[r.id] ? <span className="nds-cell-sku">{r.sku}</span> : undefined} />,
      r.units, r.whoPreps, r.barcode, r.dangerous, r.cases,
    ],
  }))
  return (
    <div className={s.body}>
      <SummaryTable label={`${plan.lines.length} SKUs`} columns={SEND_SKU_COLUMNS} rows={rows} align={[undefined, 'right']} widths={['30%']} stackOnPhone />
      <p className={s.note}>{SEND_SKU_NOTE}</p>
    </div>
  )
}

/** Boxes (F58): every box — contents, FC, weighed, size, tracking (the plan's weights stand in Pack & weigh). */
function SendBoxes({ plan }: { plan: FbaPlanView }) {
  const all = sendBoxRows(plan)
  const [page, setPage] = useState(0)
  const size = 25
  if (all.length === 0) {
    return <p className={s.note}>{plan.status === 'DRAFT' ? 'Not sent to Amazon yet: Amazon names the shipments after “Get Amazon’s price”.' : 'Amazon has not named the shipments yet.'}</p>
  }
  const pages = Math.ceil(all.length / size)
  const at = Math.min(page, pages - 1)
  const rows = all.slice(at * size, at * size + size).map((r) => ({
    id: r.id,
    cells: [String(r.n), <span key="c" className={s.mono}>{r.contents}</span>, r.fc, r.weighed, r.size, <span key="t" className={s.mono}>{r.tracking}</span>],
  }))
  return (
    <div className={s.body}>
      <SummaryTable label={`${all.length} boxes`} columns={SEND_BOX_COLUMNS} rows={rows} align={['right', undefined, undefined, 'right']} stackOnPhone />
      {pages > 1 && (
        <div className={s.row}>
          <span className={s.note}>{`${at * size + 1}–${Math.min(all.length, at * size + size)} of ${all.length}`}</span>
          <Button size="sm" heldReason={at === 0 ? 'First page' : null} onClick={() => setPage(at - 1)}>Previous</Button>
          <Button size="sm" heldReason={at >= pages - 1 ? 'Last page' : null} onClick={() => setPage(at + 1)}>Next</Button>
        </div>
      )}
    </div>
  )
}

/** Costs (F58): at placement, booked, settled by Amazon (its settlement reports). */
function SendCosts({ plan }: { plan: FbaPlanView }) {
  const rows = sendCostRows(plan).map((r) => ({
    id: r.id,
    cells: r.total
      ? [<strong key="l">{r.label}</strong>, <strong key="p">{r.placement}</strong>, <strong key="b">{r.booked}</strong>, <strong key="s">{r.settled}</strong>]
      : [r.label, r.placement, r.booked, r.settled],
  }))
  const note = settledNote(plan)
  return (
    <>
      <SummaryTable label="Costs" columns={SEND_COST_COLUMNS} rows={rows} align={[undefined, 'right', 'right', 'right']} stackOnPhone />
      {note && <p className={s.note}>{note}</p>}
    </>
  )
}

/** Labels (F55): the previews carry the products' names. */
function LabelsNow(props: Omit<Parameters<typeof SendLabels>[0], 'titles'>) {
  return <SendLabels {...props} titles={useLineTitles(props.plan)} />
}

/** Receiving (F57): the rows carry the products' names. */
function ReceivingNow(props: Omit<Parameters<typeof SendReceiving>[0], 'titles'>) {
  return <SendReceiving {...props} titles={useLineTitles(props.plan)} />
}

/* ── the confirms (stacked over the window) ───────────────────────────────────────────────────── */

function AskModal({ ask, plan, error, busy, onConfirm, onCancel }: {
  ask: Ask
  plan: FbaPlanView
  error: Notice | null
  busy: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const busyWord = busy ? 'Working…' : null
  const errorBanner = error ? <Banner tone={error.tone} title={error.title}>{error.description}</Banner> : null
  let title: string
  let subtitle: string | undefined
  let content: ReactNode = null
  let confirmLabel: string
  let held: string | null = busyWord
  let danger = false
  // Every ask dismisses with "Cancel" (lead R7), except a cancel: then "Keep the plan", never "Cancel" beside Cancel plan
  // (R7 exception).
  let keep = 'Cancel'

  if (ask.kind === 'cancel') {
    const words = cancelAsk(plan)
    title = words.title
    subtitle = words.subtitle
    confirmLabel = FBA_SEND_COPY.cancelPlan
    keep = 'Keep the plan'
    danger = true
    content = <div className="nds-grid-confirm-aside">{words.aside}</div>
  } else if (ask.kind === 'delete') {
    title = DELETE_ASK.title
    subtitle = DELETE_ASK.subtitle
    confirmLabel = FBA_SEND_COPY.deleteDraft
    danger = true
  } else if (ask.kind === 'again') {
    const words = askAgainAsk(plan, romeWhen)
    title = words?.title ?? 'Ask Amazon for new options?'
    subtitle = words?.subtitle
    confirmLabel = PLACEMENT_COPY.askAgain
    content = words ? <div className="nds-grid-confirm-aside">{words.aside}</div> : null
  } else if (ask.kind === 'stopRun') {
    const stop = fbaAutoStop(plan)
    title = 'Stop the run for this plan?'
    subtitle = stop.stage === 'PLACED' ? 'Amazon has the placement already; that stays. No carrier is booked.' : 'Nothing is booked. The plan waits for a person to pick.'
    confirmLabel = 'Stop the run'
    held = busyWord ?? stop.held
    keep = 'Let it run'
    danger = true
    content = <div className="nds-grid-confirm-aside">Only this plan stops, and the run never takes it again. The other plans go on.</div>
  } else if (ask.kind === 'bookStopped') {
    const words = stoppedBooking(plan)
    if (!words) return null
    title = words.book.title
    subtitle = 'The carrier the run had picked'
    confirmLabel = words.book.label
    content = <div className="nds-grid-confirm-aside">{MONEY_NOTE}</div>
  } else if (ask.kind === 'packingFee') {
    title = ask.accept.title
    subtitle = PACKING_FEE_ASK.subtitle
    confirmLabel = ask.accept.label
    content = <div className="nds-grid-confirm-aside">{PACKING_FEE_ASK.aside}</div>
  } else {
    return null
  }

  return (
    <Modal
      open
      onClose={onCancel}
      title={title}
      subtitle={subtitle}
      size="md"
      closeHeld={busyWord}
      footer={(
        <>
          <Button className={s.touch} data-autofocus onClick={onCancel} heldReason={busyWord}>{keep}</Button>
          <Button className={s.touch} variant={danger ? 'danger' : 'primary'} heldReason={held} onClick={() => { if (!held) onConfirm() }}>{confirmLabel}</Button>
        </>
      )}
    >
      {errorBanner}
      {content}
    </Modal>
  )
}
