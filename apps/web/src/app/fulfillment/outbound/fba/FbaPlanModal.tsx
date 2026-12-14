'use client'

/**
 * Outbound › FBA shipments — one plan's window (`?plan=<id>&tab=`, board O25: the DS DetailModal, centred on a desktop,
 * a full-screen sheet on a phone).
 *
 *   header  name · "Amazon DE · LEJ1 · from IT-MAIN" · status pill + FBA tag
 *           Ready to ship: Print FNSKU labels · Box labels (PDF) · ▲ n of N ▼ (K / J) · Close
 *   tabs    Overview (the plan card, "Also in Nexus", Held / Failed, the placement choice) · SKUs (a draft: the form with
 *           the quantities; sent: the lines) · Shipments (one card per Amazon shipment) · Timeline
 *   footer  Close · a draft: Delete draft, Send to Amazon · Cancel plan · Mark shipped
 *
 * Every write asks once (a DS Modal stacked over the window), then goes with an Idempotency-Key (`sendCommand`; the
 * POSTs are in the API's COMMAND_SCOPES). An answer that never came keeps the key and says "Outcome unknown": pressing
 * again cannot run it twice. The window shows the plan the server answered with, never a state it did not send.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import { Barcode, Check, MoreHorizontal, Printer, RotateCcw, Truck, Warehouse } from 'lucide-react'

import { FBA_SEND_COPY, type FbaPlacementOption, type FbaPlanView, type FbaShipmentView } from '@nexus/shared/fba-send'

import { Banner, Card, Disclosure, Field, KeyValue, Listbox, Menu, Modal, SummaryTable, Timeline, type MenuItemDef, type TimelineStep } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'

import {
  DRAWER_COPY, FBA_ROUTES, choiceHeld, choicePayload, commandSlot, fcOf, fillDown, isPartnered, offeredPlacements,
  placementLines, placementTitle, planProductIds, readLabelsAnswer, readPlanAnswer, shippedPayload, timelineTone,
  trackingHeld, trackingRows, transportText, windowText, windowsByStart, withTransport, withWindow, type ChoicePicks, type TrackingDraft,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { fetchSendDraft } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { useFbaDraftEditor } from './FbaDraftEditor'
import { PlanNowPick, PlanNowRail, PlanNowReady, PlanNowReceiving, PlanNowWay } from './FbaPlanNow'
import { cancelledWords, cheapestPicks, nowKind, optionCards, pickButtonLabel, windowLine } from './fbaPlanNowModel'
import {
  DELETE_ASK, NOTICES, PAGE_COPY, R4, READY_NOTE, SKU_COLUMNS, activityItems, cancelAsk, cardAskOnce, cardAskStep, failedWords, fnskuHref, heldBanner, overviewItems,
  planActions, planHead, planSections, sectionFor, sectionId, sendAsk, shipAsk, shipmentCards, skuRows, writeOutcome, type CardAsk, type Notice,
  type PlanTab,
} from './fbaShipments'
import s from './fbaShipments.module.css'

type Ask =
  | { kind: 'ship'; shipmentId: string }
  | { kind: 'cancel' }
  | { kind: 'send' }
  | { kind: 'delete' }
  | { kind: 'choice'; option: FbaPlacementOption; picks: ChoicePicks }

export interface FbaPlanModalProps {
  open: boolean
  plan: FbaPlanView | null
  loading: boolean
  error: string | null
  onRetryRead: () => void
  /** `?tab=` of an older address: the section the window scrolls to and opens (R-V9: one scroll, no tab row). */
  tab: PlanTab
  nav: DetailNav
  onClose: () => void
  /** Why the writes are held (no permission); null = they may be pressed. */
  heldReason: string | null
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
}

export function FbaPlanModal(props: FbaPlanModalProps) {
  const { open, plan, loading, error, onRetryRead, tab, nav, onClose, heldReason, onApplied, onChanged, onGone, onNotice, returnFocusTo, ask: cardAsk, onAskTaken } = props
  const [ask, setAsk] = useState<Ask | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [askError, setAskError] = useState<Notice | null>(null)
  const [planError, setPlanError] = useState<Notice | null>(null)
  const [tracking, setTracking] = useState<Readonly<Record<string, TrackingDraft>>>({})
  const [labels, setLabels] = useState<{ busy: string | null; note: { message: string; url: string | null } | null }>({ busy: null, note: null })
  const [choice, setChoice] = useState<{ key: string; optionId: string; picks: ChoicePicks } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const planId = plan?.id ?? null
  // The rail's ages and the hold bar: a minute clock is enough.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  useEffect(() => { setAsk(null); setAskError(null); setPlanError(null); setLabels({ busy: null, note: null }) }, [planId])

  const isDraft = plan?.status === 'DRAFT'
  const draft = useFbaDraftEditor({
    plan: isDraft ? plan : null,
    onSent: () => { onNotice(NOTICES.sent()); onChanged() },
    onDeleted: () => { onNotice(NOTICES.deleted()); onGone() },
    onSaved: onChanged,
  })

  /* ── the sections (one scroll): which are open, and the one to bring into view ───────────────── */

  // A draft opens with its Lines open (the quantities are the work); a `?tab=` opens its section.
  const [opened, setOpened] = useState<{ planId: string | null; ids: ReadonlySet<PlanTab> }>({ planId: null, ids: new Set() })
  const openIds = opened.planId === planId ? opened.ids : new Set<PlanTab>(isDraft ? ['skus'] : [])
  const setSection = useCallback((id: PlanTab, on: boolean) => {
    setOpened((prev) => {
      const base = prev.planId === planId ? prev.ids : new Set<PlanTab>(isDraft ? ['skus'] : [])
      if (base.has(id) === on) return prev.planId === planId ? prev : { planId, ids: base }
      const ids = new Set(base)
      if (on) ids.add(id); else ids.delete(id)
      return { planId, ids }
    })
  }, [planId, isDraft])
  const showSection = useCallback((id: PlanTab) => {
    if (id !== 'overview') setSection(id, true)
    // After the section opened: bring it into view inside the window's own scroll.
    requestAnimationFrame(() => document.getElementById(sectionId(id))?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [setSection])
  const target = plan ? sectionFor(plan, tab) : 'overview'
  useEffect(() => {
    if (planId && target !== 'overview') showSection(target)
  }, [planId, target, showSection])

  /* ── the keyed writes ────────────────────────────────────────────────────────────────────────── */

  const post = useCallback(async (verb: 'choice' | 'cancel' | 'retry' | 'shipped', id: string, url: string, body: unknown, label: string): Promise<FbaPlanView | null> => {
    if (!plan) return null
    setBusy(verb); setAskError(null); setPlanError(null)
    const fail = (notice: Notice) => (ask ? setAskError(notice) : setPlanError(notice))
    try {
      const { response, body: answer, conflict } = await sendCommand(commandKeyFor(commandSlot(verb, id)), `${getBackendUrl()}${url}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
      })
      // A lost answer keeps the key: the write may have run, so the words never say it did not.
      if (writeOutcome(response.status, answer) === 'unknown') {
        fail(NOTICES.unknown(label))
        return null
      }
      const result = readPlanAnswer(response.status, answer, conflict)
      if (!result.ok) {
        fail({ tone: 'danger', title: DRAWER_COPY.failedTitle, description: [result.message, ...result.problems].join(' · ') })
        onChanged()
        return null
      }
      onApplied(result.plan)
      // The Matrix and the stock pages read again (holds made, released or shipped): the same hint the event bridge gives.
      for (const productId of planProductIds(result.plan)) {
        emitInvalidation({ type: 'inventory.stock_changed', id: productId, meta: { source: 'fba-shipments-page', subtype: 'fba-plan', planId: result.plan.id, productId } })
      }
      return result.plan
    } catch {
      fail(NOTICES.unknown(label))
      return null
    } finally {
      setBusy(null)
    }
  }, [plan, ask, onApplied, onChanged])

  const confirm = useCallback(async () => {
    if (!plan || !ask) return
    if (ask.kind === 'send') {
      const sent = await draft.sendNow()
      setAsk(null)
      if (!sent) showSection('skus') // the Lines show why it did not go, next to the numbers to fix
      return
    }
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
    if (ask.kind === 'choice') {
      const next = await post('choice', plan.id, FBA_ROUTES.choice(plan.id), choicePayload(ask.option, ask.picks), FBA_SEND_COPY.confirm)
      if (next) { setAsk(null); setChoice(null) }
      return
    }
    const shipment = plan.shipments.find((x) => x.id === ask.shipmentId)
    if (!shipment) { setAsk(null); return }
    const next = await post('shipped', shipment.id, FBA_ROUTES.shipped(shipment.id), shippedPayload(shipment, tracking[shipment.id] ?? {}), FBA_SEND_COPY.markShipped)
    if (next) {
      setAsk(null)
      setTracking((prev) => { const copy = { ...prev }; delete copy[shipment.id]; return copy })
      onNotice(NOTICES.shipped(shipment))
    }
  }, [plan, ask, draft, post, tracking, onNotice, showSection])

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
  const picking = useMemo(() => {
    if (choice && choice.key === choiceKey && offered.some((o) => o.placementOptionId === choice.optionId)) return choice
    // The cheapest first (board F09: Option A, Cheapest, is picked), else Amazon's first; its carriers are the quotes the
    // card's total counts, so the button's price is what the pick buys.
    const cheapestId = plan?.costs?.options.find((o) => o.cheapest)?.placementOptionId
    const first = offered.find((o) => o.placementOptionId === cheapestId) ?? offered[0]
    return first ? { key: choiceKey, optionId: first.placementOptionId, picks: cheapestPicks(first) } : null
  }, [choice, choiceKey, offered, plan])
  const chosen = picking ? offered.find((o) => o.placementOptionId === picking.optionId) ?? null : null

  /* ── the parts ───────────────────────────────────────────────────────────────────────────────── */

  const head = plan ? planHead(plan) : null
  const acts = plan ? planActions(plan) : null
  const working = busy ?? draft.busy
  const writeHeld = heldReason ?? (working ? 'Working…' : null)

  // A board card's action ("Send to Amazon", "Delete draft", "Confirm shipped") asks here, the same confirm as the footer's
  // button, ONCE per (plan, action) — `cardAskOnce`; the old effect asked again on every render until the address
  // dropped `do`, and crashed the page. One that cannot ask says why (a send held: the Lines open with the reason).
  const askTaken = useRef<string | null>(null)
  const [cardWhy, setCardWhy] = useState<{ planId: string; why: string } | null>(null)
  const sendHeld = draft.send.held
  // A send waits until the draft's facts are read, so its reason (if any) is the real one, not "Reading…".
  const waitForDraft = cardAsk === 'send' && isDraft && !draft.send.settled
  useEffect(() => {
    if (waitForDraft) return
    const once = cardAskOnce(askTaken.current, plan?.id ?? null, cardAsk)
    askTaken.current = once.taken
    if (!once.act || !plan || !cardAsk) return
    const step = cardAskStep(cardAsk, plan, { heldReason, sendHeld })
    if (step.ask) { setAskError(null); setAsk(step.ask) }
    if (step.section) showSection(step.section)
    setCardWhy(step.why ? { planId: plan.id, why: step.why } : null)
    onAskTaken?.()
  }, [cardAsk, plan, heldReason, sendHeld, waitForDraft, showSection, onAskTaken])
  const why = cardWhy && cardWhy.planId === planId ? cardWhy.why : null

  const menuItems: MenuItemDef[] = []
  if (plan && acts) {
    if (acts.fnsku) menuItems.push({ id: 'fnsku', label: 'Print FNSKU labels', icon: <Barcode size={13} aria-hidden />, href: workspaceHref(browserWorkspaceId(), fnskuHref(plan.id)) })
    if (acts.boxLabels) {
      const first = acts.boxLabels
      menuItems.push(labels.busy
        ? { id: 'boxes', label: 'Box labels (PDF)', icon: <Printer size={13} aria-hidden />, disabled: true, description: DRAWER_COPY.labelsOpening }
        : { id: 'boxes', label: 'Box labels (PDF)', icon: <Printer size={13} aria-hidden />, onSelect: () => void openLabels(first) })
    }
    menuItems.push({ id: 'activity', label: 'Activity', onSelect: () => showSection('timeline') })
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

  // The footer (board F09): the second choice on the left, the one primary on the right. Cancel plan lives in ⋯; the
  // ready step's Mark / Confirm shipped sit with their boxes in Now.
  const left: ReactNode[] = []
  const right: ReactNode[] = []
  if (plan && acts?.draft) {
    left.push(<Button key="del" className={s.touch} variant="danger-outline" heldReason={writeHeld} onClick={() => { setAskError(null); setAsk({ kind: 'delete' }) }}>{FBA_SEND_COPY.deleteDraft}</Button>)
    right.push(<span key="saved" className={s.saved} role="status" aria-live="polite">{draft.saveWord}</span>)
    right.push(<Button key="send" className={s.touch} variant="primary" heldReason={writeHeld ?? draft.send.held} onClick={() => { setAskError(null); setAsk({ kind: 'send' }) }}>{draft.send.label}</Button>)
  }
  if (plan && plan.status === 'WAITING_FOR_CHOICE' && plan.can.newOptions) {
    left.push(<Button key="again" className={s.touch} heldReason={writeHeld ?? (busy === 'retry' ? DRAWER_COPY.retrying : null)} onClick={retry}><RotateCcw size={13} aria-hidden /> Ask Amazon again</Button>)
  }
  if (plan && plan.status === 'WAITING_FOR_CHOICE' && plan.can.choose && chosen && picking) {
    right.push(
      <Button key="pick" className={s.touch} variant="primary" heldReason={writeHeld ?? choiceHeld(chosen, picking.picks)}
        onClick={() => { setAskError(null); setAsk({ kind: 'choice', option: chosen, picks: picking.picks }) }}>
        <Check size={13} aria-hidden /> {pickButtonLabel(plan, chosen, picking.picks)}
      </Button>,
    )
  }
  const footer = left.length || right.length ? (
    <div className={s.footer}>
      <span className={s.footerSide}>{left}</span>
      <span className={s.footerSide}>{right}</span>
    </div>
  ) : undefined

  const sections = plan ? planSections(plan) : []
  const sectionBody = (id: Exclude<PlanTab, 'overview'>): ReactNode => {
    if (!plan) return null
    if (id === 'skus') return isDraft ? draft.body : <PlanSkus plan={plan} />
    if (id === 'shipments') {
      return (
        <PlanShipments
          plan={plan}
          heldReason={writeHeld}
          onShip={(shipment) => { setAskError(null); setAsk({ kind: 'ship', shipmentId: shipment.id }) }}
          onLabels={(shipment) => void openLabels(shipment)}
          labelsBusy={labels.busy}
          labelsNote={labels.note}
        />
      )
    }
    return <PlanTimeline plan={plan} />
  }

  const body: ReactNode = !plan ? null : (
    <div className={s.scroll}>
      <section id={sectionId('overview')} aria-label="Now">
        <PlanNow
          plan={plan}
          now={now}
          error={planError}
          why={why ?? (isDraft ? draft.send.held : null)}
          heldReason={writeHeld}
          onRetry={retry}
          retrying={busy === 'retry'}
          chosenId={picking?.optionId ?? null}
          onChoose={(id) => { const o = offered.find((x) => x.placementOptionId === id); if (o) setChoice({ key: choiceKey, optionId: id, picks: cheapestPicks(o) }) }}
          carriers={plan.status === 'WAITING_FOR_CHOICE' && plan.can.choose && chosen ? (
            <CarrierPicks chosen={chosen} picks={picking?.picks ?? {}} onPicks={(picks) => picking && setChoice({ ...picking, picks })} />
          ) : null}
          onShip={(shipment) => { setAskError(null); setAsk({ kind: 'ship', shipmentId: shipment.id }) }}
          onLabels={(shipment) => void openLabels(shipment)}
          labelsBusy={labels.busy}
        />
      </section>
      {sections.map((sec) => (
        <Disclosure
          key={sec.id}
          id={sectionId(sec.id)}
          className={s.section}
          open={openIds.has(sec.id)}
          onToggle={(event) => setSection(sec.id, (event.currentTarget as HTMLDetailsElement).open)}
          summary={sec.summary}
        >
          {openIds.has(sec.id) ? sectionBody(sec.id) : null}
        </Disclosure>
      ))}
    </div>
  )

  return (
    <>
      <DetailModal
        open={open}
        onClose={onClose}
        title={<span className={s.titleWrap}>{head?.title ?? PAGE_COPY.title}</span>}
        subtitle={plan ? windowLine(plan) : head?.subtitle}
        meta={head && plan ? (plan.amazonAhead ? <Pill tone="warning" dot>Amazon is ahead</Pill> : <Pill tone={head.tone} dot={head.dot}>{head.status}</Pill>) : undefined}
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
      {plan && ask && (
        <AskModal
          ask={ask}
          plan={plan}
          error={askError}
          busy={working}
          tracking={ask.kind === 'ship' ? tracking[ask.shipmentId] ?? {} : {}}
          onTracking={(typed) => ask.kind === 'ship' && setTracking((prev) => ({ ...prev, [ask.shipmentId]: typed }))}
          send={draft.send}
          onConfirm={() => void confirm()}
          onCancel={() => { if (!working) { setAsk(null); setAskError(null) } }}
        />
      )}
    </>
  )
}

/* ── the tabs ─────────────────────────────────────────────────────────────────────────────────── */

export function PlanOverview({ plan, error, heldReason, onRetry, retrying, choice }: {
  plan: FbaPlanView; error: Notice | null; heldReason: string | null; onRetry: () => void; retrying: boolean; choice: ReactNode
}) {
  const held = heldBanner(plan)
  return (
    <div className={s.body}>
      {error && <Banner tone={error.tone} title={error.title}>{error.description}</Banner>}
      {held && <Banner tone="warning" title={held.title}>{held.text}</Banner>}
      {plan.status === 'FAILED' && (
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

export function PlanSkus({ plan }: { plan: FbaPlanView }) {
  const titles = useLineTitles(plan)
  if (plan.lines.length === 0) return <p className={s.note}>Nexus has no SKU line for this plan.</p>
  const rows = skuRows(plan, titles).map((r) => ({
    id: r.id,
    cells: [
      <IdentityCell key="p" noImage title={r.product.title ?? <span className="nds-cell-sku">{r.product.sku}</span>}
        sub={r.product.title ? <span className="nds-cell-sku">{r.product.sku}</span> : undefined} />,
      ...r.cells,
    ],
  }))
  return (
    <Card>
      <SummaryTable label={`${plan.lines.length} SKUs`} columns={SKU_COLUMNS} rows={rows} align={[undefined, undefined, undefined, undefined, undefined, 'right']} widths={['36%']} stackOnPhone />
    </Card>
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

export function PlanShipments({ plan, heldReason, onShip, onLabels, labelsBusy, labelsNote }: {
  plan: FbaPlanView
  heldReason: string | null
  onShip: (shipment: FbaShipmentView) => void
  onLabels: (shipment: FbaShipmentView) => void
  labelsBusy: string | null
  labelsNote: { message: string; url: string | null } | null
}) {
  const cards = shipmentCards(plan)
  if (cards.length === 0) {
    return <p className={s.note}>{plan.status === 'DRAFT' ? 'Not sent to Amazon yet: Amazon names the shipments after Send to Amazon.' : 'Amazon has not named the shipments yet.'}</p>
  }
  return (
    <div className={s.body}>
      {labelsNote && (
        <Banner tone={labelsNote.url ? 'info' : 'danger'}>
          {labelsNote.message} {labelsNote.url && <a className="nds-cell-title-link" href={labelsNote.url} target="_blank" rel="noopener noreferrer">{DRAWER_COPY.labelsLink}</a>}
        </Banner>
      )}
      {cards.map((c) => {
        const shipment = plan.shipments.find((x) => x.id === c.id)!
        return (
          <Card
            key={c.id}
            header={<span className={s.mono}>{c.title}</span>}
            headerAction={<Tag tone="neutral">{c.amazon}</Tag>}
          >
            <KeyValue columns={3} items={c.items} />
            {(c.canLabels || c.canShip) && (
              <div className={s.row}>
                {c.canLabels && <Button size="sm" heldReason={labelsBusy ? DRAWER_COPY.labelsOpening : null} onClick={() => onLabels(shipment)}><Printer size={13} aria-hidden /> Box labels (PDF)</Button>}
                {c.canShip && <Button size="sm" variant="primary" heldReason={heldReason} onClick={() => onShip(shipment)}><Truck size={13} aria-hidden /> {plan.amazonAhead?.shipmentId === c.id ? 'Confirm shipped' : FBA_SEND_COPY.markShipped}</Button>}
              </div>
            )}
          </Card>
        )
      })}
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

/** WAITING_FOR_CHOICE: Amazon's placement options; one "Confirm with Amazon" (final) after the pick. */
/** The Now tab (board F09): the wide rail, then what this step asks for; other steps keep the plan card. */
function PlanNow({ plan, now, error, why, heldReason, onRetry, retrying, chosenId, onChoose, carriers, onShip, onLabels, labelsBusy }: {
  plan: FbaPlanView
  now: number
  error: Notice | null
  /** Why the step's own button waits (a draft that cannot be sent yet): said here, not only on the button. */
  why: string | null
  heldReason: string | null
  onRetry: () => void
  retrying: boolean
  chosenId: string | null
  onChoose: (id: string) => void
  carriers: ReactNode
  onShip: (shipment: FbaShipmentView) => void
  onLabels: (shipment: FbaShipmentView) => void
  labelsBusy: string | null
}) {
  const kind = nowKind(plan)
  const cancelled = cancelledWords(plan, { now, timeZone: 'Europe/Rome' })
  return (
    <div className={s.body}>
      <PlanNowRail plan={plan} now={now} />
      {cancelled && <Banner tone="info" title={cancelled.title}>{cancelled.text}</Banner>}
      {why && <Banner tone="warning" title="Cannot send yet">{why}</Banner>}
      {kind === 'other' ? (
        <PlanOverview plan={plan} error={error} heldReason={heldReason} onRetry={onRetry} retrying={retrying} choice={null} />
      ) : (
        <>
          {error && <Banner tone={error.tone} title={error.title}>{error.description}</Banner>}
          {kind === 'pick' && plan.can.newOptions && <Banner tone="warning" title={FBA_SEND_COPY.optionsExpired} />}
          {kind === 'pick' && (optionCards(plan).length ? (
            <PlanNowPick plan={plan} chosenId={chosenId} onChoose={onChoose} below={carriers} />
          ) : <Banner tone="warning">{DRAWER_COPY.noOptions}</Banner>)}
          {kind === 'ready' && <PlanNowReady plan={plan} now={now} heldReason={heldReason} onShip={onShip} onLabels={onLabels} labelsBusy={labelsBusy} />}
          {kind === 'receiving' && <ReceivingNow plan={plan} now={now} />}
          {kind === 'way' && <PlanNowWay plan={plan} now={now} />}
        </>
      )}
    </div>
  )
}

function ReceivingNow({ plan, now }: { plan: FbaPlanView; now: number }) {
  const titles = useLineTitles(plan)
  return <PlanNowReceiving plan={plan} now={now} titles={titles} />
}

/** The chosen option's carriers and windows, when Amazon offers more than one (the cheapest is picked first). */
function CarrierPicks({ chosen, picks, onPicks }: { chosen: FbaPlacementOption; picks: ChoicePicks; onPicks: (picks: ChoicePicks) => void }) {
  const rows = chosen.shipments.map((shipment) => {
    const pick = picks[shipment.shipmentId]
    const transport = pick ? shipment.transport.find((t) => t.transportationOptionId === pick.transportationOptionId) : undefined
    const windows = windowsByStart(shipment)
    const carrier = shipment.transport.length > 1
    const window = !!transport && !isPartnered(transport) && windows.length > 1
    if (!carrier && !window) return null
    return (
      <div key={shipment.shipmentId} className={s.pair}>
        {carrier && (
          <Field label={DRAWER_COPY.carrier(fcOf(shipment))}>
            <Listbox size="sm" options={shipment.transport.map((t) => ({ value: t.transportationOptionId, label: transportText(t) }))} value={pick?.transportationOptionId}
              onChange={(value) => onPicks(withTransport(picks, chosen, shipment.shipmentId, value))} />
          </Field>
        )}
        {window && (
          <Field label={DRAWER_COPY.window(fcOf(shipment))}>
            <Listbox size="sm" options={windows.map((w) => ({ value: w.deliveryWindowOptionId, label: windowText(w) }))} value={pick?.deliveryWindowOptionId ?? undefined}
              onChange={(value) => onPicks(withWindow(picks, chosen, shipment.shipmentId, value))} />
          </Field>
        )}
      </div>
    )
  }).filter(Boolean)
  return rows.length ? <>{rows}</> : null
}

/* ── the confirms (stacked over the window) ───────────────────────────────────────────────────── */

function AskModal({ ask, plan, error, busy, tracking, onTracking, send, onConfirm, onCancel }: {
  ask: Ask
  plan: FbaPlanView
  error: Notice | null
  busy: string | null
  tracking: TrackingDraft
  onTracking: (typed: TrackingDraft) => void
  send: { units: number; skus: number; from: string | null; market: string | null; label: string; held: string | null }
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

  if (ask.kind === 'ship') {
    const shipment = plan.shipments.find((x) => x.id === ask.shipmentId)
    if (!shipment) return null
    const words = shipAsk(plan, shipment)
    const rows = trackingRows(shipment, tracking)
    const boxIds = shipment.boxes.map((b) => b.boxId)
    const onPaste = (boxId: string) => (event: ClipboardEvent<HTMLInputElement>) => {
      const next = fillDown(boxIds, boxId, event.clipboardData.getData('text'), tracking)
      if (!next) return
      event.preventDefault()
      onTracking(next)
    }
    title = words.title
    subtitle = words.subtitle
    confirmLabel = FBA_SEND_COPY.markShipped
    held = busyWord ?? trackingHeld(shipment, tracking)
    content = (
      <>
        {words.lines.length > 0 && <ul className="nds-grid-confirm-list">{words.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
        <div className={s.body}>
          {rows.map((row) => (
            <Field key={row.boxId} label={`Tracking number · ${row.label}`} hint={row.content || undefined} required>
              <Input size="sm" value={row.value} autoComplete="off" spellCheck={false} onChange={(e) => onTracking({ ...tracking, [row.boxId]: e.target.value })} onPaste={onPaste(row.boxId)} />
            </Field>
          ))}
        </div>
        <div className="nds-grid-confirm-aside spaced">{words.aside}</div>
      </>
    )
  } else if (ask.kind === 'cancel') {
    const words = cancelAsk(plan)
    title = words.title
    subtitle = words.subtitle
    confirmLabel = FBA_SEND_COPY.cancelPlan
    keep = 'Keep the plan'
    danger = true
    content = <div className="nds-grid-confirm-aside">{words.aside}</div>
  } else if (ask.kind === 'send') {
    const words = sendAsk(send.units, send.skus, send.from, send.market)
    title = words.title
    subtitle = words.subtitle
    confirmLabel = send.label
    held = busyWord ?? send.held
    content = <div className="nds-grid-confirm-aside">{words.aside}</div>
  } else if (ask.kind === 'delete') {
    title = DELETE_ASK.title
    subtitle = DELETE_ASK.subtitle
    confirmLabel = FBA_SEND_COPY.deleteDraft
    danger = true
  } else {
    title = DRAWER_COPY.confirmTitle
    subtitle = placementTitle(ask.option)
    confirmLabel = FBA_SEND_COPY.confirm
    content = (
      <>
        <ul className="nds-grid-confirm-list">{placementLines(ask.option, ask.picks).map((line) => <li key={line}>{line}</li>)}</ul>
        <div className="nds-grid-confirm-aside">{FBA_SEND_COPY.confirmFinal}</div>
      </>
    )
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
