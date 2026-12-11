'use client'

/**
 * Outbound › FBA automation › Review draft (`…/fba/automation/drafts/<planId>`, plan U12 PR 3; boards F05FbaDraftReview,
 * F05FbaDraftReviewPhone). Today half: a person's (or Claude's, for a person) draft, reviewed and sent by a person.
 *
 *   header   Back to FBA automation
 *   above    Today banner · a notice · the open drafts as link tabs (1–9)
 *   draft    made by · Draft · Discard · Send to Amazon… — tiles Units · Boxes · Weight · Cost price (the board's Value, Owner 12-11) — Compare packing (held)
 *            left: Lines (FBA shipments' own draft form: cases, loose, Add SKUs; saved as typed) · At Amazon
 *            right: Box plan · After Send to Amazon (See the placement step held · FBA shipments)
 *   phone    the same in one column; Discard · Send to Amazon… then FBA shipments · FNSKU labels as 44 px buttons
 *
 * Reads (GET): the plan, the open drafts, the FBA numbers of its market. Writes: ONLY FBA shipments' draft editor
 * (`useFbaDraftEditor`: save as typed, delete, the keyed send), the same keys and unknown-outcome rule.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, Send, Trash2 } from 'lucide-react'

import { Banner, Card, EmptyState, Modal, Tabs } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import { GridKeyHint } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'

import { FBA_ROUTES, isFbaPlanEvent, planName, readOnePlanAnswer, readPlanListAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { OutboundFrame } from '../../../_shell/OutboundShell'
import { outboundHref } from '../../../_lib/outboundRoutes'
import { useFbaDraftEditor } from '../../FbaDraftEditor'
import { NOTICES, NO_PERMISSION, type Notice } from '../../fbaShipments'
import { useGet } from '../useGet'
import { PLAN_PAGE, READS, readSkuAnswer, type SkuRead } from '../fbaAutoModel'
import { AfterSendCard, AtAmazonCard, BoxPlanCard, ComparePacking, FnskuLink, ReviewTiles, TodayDraftBanner } from './DraftReviewParts'
import {
  GONE, KEY_HINTS, NOTICE_DISCARDED, NOTICE_SENT, REVIEW_COPY, SENT_STATE, afterDiscard, atAmazonRows, boxLines, discardAsk, draftForKey, draftTabs,
  linesTitle, madeLine, movedState, reviewLinks, reviewState, sendAsk, typingIn,
} from './draftReviewModel'
import s from '../automationPages.module.css'

type Ask = 'send' | 'discard' | null

const readPlan = (status: number, body: unknown) => ({ plan: readOnePlanAnswer(status, body) })

/**
 * The notices, per draft, for the session: an "Outcome unknown" stays with its draft when the person walks to another
 * draft (keys 1–9) and back; "Draft discarded" is waiting on the draft Discard went to.
 */
const NOTICES_BY_PLAN = new Map<string, Notice>()

export default function DraftReviewClient({ planId }: { planId: string }) {
  useListingEvents()
  const router = useRouter()
  const phone = useCardList()
  const { status: authStatus, has } = useAuth()
  const held = authStatus !== 'authed' || has('inbound.manage') ? null : NO_PERMISSION

  // ── The reads (all GET) ──
  // `{ plan: null }` = 404 (not there); no data yet = still reading.
  const planRead = useGet(FBA_ROUTES.plan(planId), readPlan)
  const drafts = useGet(FBA_ROUTES.list('drafts', null, PLAN_PAGE), readPlanListAnswer)
  const plan = planRead.data ? planRead.data.plan : undefined
  // The FBA numbers wait for the draft's market ("Amazon says" is per market): never a read for no market.
  const skus = useGet<SkuRead>(plan?.market ? READS.skus(plan.market) : null, readSkuAnswer)

  const [deleted, setDeleted] = useState(false)
  const [sent, setSent] = useState(false)
  const [notice, setNoticeState] = useState<Notice | null>(() => NOTICES_BY_PLAN.get(planId) ?? null)
  const [ask, setAsk] = useState<Ask>(null)
  const [askError, setAskError] = useState<Notice | null>(null)
  useEffect(() => { setDeleted(false); setSent(false); setAsk(null); setNoticeState(NOTICES_BY_PLAN.get(planId) ?? null) }, [planId])
  const setNotice = useCallback((next: Notice | null) => {
    if (next) NOTICES_BY_PLAN.set(planId, next)
    else NOTICES_BY_PLAN.delete(planId)
    setNoticeState(next)
  }, [planId])

  const reloadPlan = planRead.reload
  const reloadDrafts = drafts.reload
  const reloadSkus = skus.reload
  // A plan event: this draft (sent or discarded in another tab) → read it again; any other → the tabs.
  useInvalidationChannel('inventory.stock_changed', (event) => {
    if (!isFbaPlanEvent(event)) return
    if (event.meta?.planId === planId) reloadPlan()
    reloadDrafts()
  })

  const tabs = useMemo(() => draftTabs(drafts.data?.plans ?? [], plan ?? null), [drafts.data, plan])
  const links = reviewLinks(planId)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs

  // ── FBA shipments' own draft editor: the only writes on this page ──
  const onSaved = useCallback(() => { reloadDrafts() }, [reloadDrafts])
  const onSent = useCallback(() => { setSent(true); setNotice(NOTICE_SENT); reloadPlan(); reloadDrafts(); reloadSkus() }, [setNotice, reloadPlan, reloadDrafts, reloadSkus])
  // No clear answer: the send may have run — the plan is read again at once, and the words stay with this draft.
  const onUnknown = useCallback((n: Notice) => { setNotice(n); reloadPlan() }, [setNotice, reloadPlan])
  const onDeleted = useCallback(() => {
    setDeleted(true)
    const next = afterDiscard(tabsRef.current, planId, links.home)
    if (next !== links.home) NOTICES_BY_PLAN.set(next.split('/').pop() ?? '', NOTICE_DISCARDED)
    NOTICES_BY_PLAN.delete(planId)
    router.replace(next)
  }, [planId, links.home, router])
  const editor = useFbaDraftEditor({
    plan: plan && plan.status === 'DRAFT' && !deleted && !sent ? plan : null,
    onSent, onDeleted, onSaved, onUnknown,
  })

  const state = planRead.error && !planRead.data ? 'failed' : reviewState(plan, deleted, sent)
  const name = plan ? planName(plan) : ''
  const summary = editor.summary
  // The cost tile follows each save: the drafts list is read again after a save (onSaved), the plan read is not.
  const cost = drafts.data?.plans.find((p) => p.id === planId) ?? plan ?? null
  const answer = skus.data?.ok ? skus.data.answer : null
  const atAmazon = plan ? atAmazonRows(answer, plan) : []
  const atAmazonNote = skus.data && !skus.data.ok ? skus.data.message : skus.error ? `${skus.error} Nothing was changed.` : !answer ? 'Reading the FBA numbers…' : null

  // ── Keys 1–9: the n-th draft (never while typing, choosing in a popup, or in a dialog) ──
  useEffect(() => {
    if (phone) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const i = draftForKey(event.key, tabs.length)
      if (i === null || typingIn(event.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      router.push(tabs[i].href)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phone, tabs, router])

  // ── The confirms ──
  const busy = editor.busy
  const confirmSend = async () => {
    setAskError(null)
    await editor.sendNow() // refused: the lines say why; unknown: onUnknown read the plan again
    setAsk(null)
  }
  const confirmDiscard = async () => {
    setAskError(null)
    const fail = await editor.deleteNow()
    if (fail) {
      setAskError(fail)
      // No clear answer: it may be gone — read it again, and keep the words with this draft.
      if (fail.title === NOTICES.unknown('').title) { setNotice(fail); reloadPlan() }
      return
    }
    setAsk(null)
  }
  const askWords = plan && ask === 'send' ? sendAsk(name, editor.send, summary) : null
  const discardWords = plan && ask === 'discard' ? discardAsk(name) : null

  const back = <Button size="sm" asChild><Link href={links.home}><ChevronLeft size={13} aria-hidden /> {REVIEW_COPY.back}</Link></Button>
  const sendHeld = held ?? busy ?? editor.send.held
  const actions = (
    <>
      <Button variant="danger-outline" heldReason={held ?? busy} onClick={() => { setAskError(null); setAsk('discard') }}><Trash2 size={14} aria-hidden /> {REVIEW_COPY.discard}</Button>
      <Button variant="primary" heldReason={sendHeld} onClick={() => { setAskError(null); setAsk('send') }}><Send size={14} aria-hidden /> {REVIEW_COPY.sendAsk}</Button>
    </>
  )

  const noticeBanner = notice ? <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner> : null
  const tabBar = tabs.length > 0
    ? <Tabs ariaLabel={REVIEW_COPY.tabsLabel} tabs={tabs} active={planId} linkAs={Link} overflow="scroll" />
    : null

  let body: ReactNode
  if (state === 'reading') {
    body = <Card><p className={s.muted} role="status">Reading the draft…</p></Card>
  } else if (state === 'failed') {
    body = <EmptyState title="The draft could not be read" description={`${planRead.error} Nothing was changed.`} action={<Button size="sm" onClick={reloadPlan}>Try again</Button>} />
  } else if (state === 'gone') {
    body = (
      <EmptyState
        title={GONE.title}
        description={GONE.text}
        action={<span className={s.row}>{back}<Button size="sm" asChild><Link href={links.fbaShipments}>{REVIEW_COPY.fbaShipments}</Link></Button></span>}
      />
    )
  } else if (state === 'sent') {
    body = (
      <EmptyState
        title={SENT_STATE.title}
        description={SENT_STATE.text}
        action={<Button variant="primary" asChild><Link href={outboundHref('fbaShipments', { view: 'active', plan: planId })}>{REVIEW_COPY.fbaShipments}</Link></Button>}
      />
    )
  } else if (state === 'moved' && plan) {
    const moved = movedState(plan)
    body = <EmptyState title={moved.title} description={moved.text} action={<Button variant="primary" asChild><Link href={moved.href}>{REVIEW_COPY.fbaShipments}</Link></Button>} />
  } else if (plan) {
    const lines = (
      <Card
        header={linesTitle(summary)}
        headerAction={<span className={s.row}>{editor.saveWord && <span className={s.muted} role="status">{editor.saveWord}</span>}<FnskuLink href={links.fnsku} /></span>}
      >
        {editor.body}
        <div className={s.footer}>
          {!phone && <GridKeyHint placement="pager" hints={[...KEY_HINTS]} />}
          <span className={s.grow} />
          <span className={s.muted}>{REVIEW_COPY.linesFoot}</span>
        </div>
      </Card>
    )
    const boxes = <BoxPlanCard boxes={boxLines(summary?.plan ?? null)} count={summary ? summary.boxes : null} />
    const at = <AtAmazonCard rows={atAmazon} note={atAmazonNote} />
    body = phone ? (
      <div className={s.stack}>
        <p className={s.muted}>{madeLine(plan)}</p>
        <ReviewTiles summary={summary} cost={cost} />
        <div className={s.row}><ComparePacking /></div>
        {lines}
        {boxes}
        {at}
        <div className={s.phoneActions}>{actions}</div>
        <div className={s.phoneActions}>
          <Button asChild><Link href={links.fbaShipments}>{REVIEW_COPY.fbaShipments}</Link></Button>
          <Button asChild><Link href={links.fnsku}>{REVIEW_COPY.fnsku}</Link></Button>
        </div>
      </div>
    ) : (
      <div className={s.stack}>
        <div className={s.spread}>
          <span className={s.row}><span className={s.muted}>{madeLine(plan)}</span><Tag tone="neutral">Draft</Tag></span>
          <span className={s.row}>{actions}</span>
        </div>
        <ReviewTiles summary={summary} cost={cost} />
        <div className={s.row}><ComparePacking /></div>
        <div className={s.split}>
          <div className={s.stack}>{lines}{at}</div>
          <div className={s.stack}>{boxes}<AfterSendCard fbaShipmentsHref={links.fbaShipments} /></div>
        </div>
      </div>
    )
  }

  return (
    <OutboundFrame kind="page" title={REVIEW_COPY.title} subtitle={REVIEW_COPY.subtitle} actions={phone ? undefined : back}>
      <div className={s.page}>
        <TodayDraftBanner />
        {noticeBanner}
        {planRead.error && planRead.data && (
          <Banner tone="warning" title="The draft could not be read again" action={<Button size="sm" onClick={reloadPlan}>Try again</Button>}>{planRead.error} What shows is from the last read.</Banner>
        )}
        {held && state === 'draft' && <Banner tone="warning" title="You cannot change this draft">{held}</Banner>}
        {tabBar}
        {body}
      </div>

      {plan && askWords && (
        <Modal
          open
          onClose={() => setAsk(null)}
          title={askWords.title}
          subtitle={askWords.subtitle}
          size="md"
          closeHeld={busy}
          footer={(
            <>
              <Button data-autofocus onClick={() => setAsk(null)} heldReason={busy}>Cancel</Button>
              <Button variant="primary" heldReason={sendHeld} onClick={() => { if (!sendHeld) void confirmSend() }}>{editor.send.label}</Button>
            </>
          )}
        >
          <ul className="nds-grid-confirm-list">{askWords.lines.map((line) => <li key={line}>{line}</li>)}</ul>
        </Modal>
      )}
      {plan && discardWords && (
        <Modal
          open
          onClose={() => setAsk(null)}
          title={discardWords.title}
          subtitle={discardWords.subtitle}
          size="md"
          closeHeld={busy}
          footer={(
            <>
              <Button data-autofocus onClick={() => setAsk(null)} heldReason={busy}>Cancel</Button>
              <Button variant="danger" heldReason={held ?? busy} onClick={() => { if (!(held ?? busy)) void confirmDiscard() }}>Discard draft</Button>
            </>
          )}
        >
          {askError && <Banner tone={askError.tone} title={askError.title}>{askError.description}</Banner>}
        </Modal>
      )}
    </OutboundFrame>
  )
}
