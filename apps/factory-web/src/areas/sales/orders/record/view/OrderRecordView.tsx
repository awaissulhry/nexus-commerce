'use client'

import { printIsNext } from '../before-print/model'
import { sentByCustomer } from '../overview/linked'
import { useEffect, useRef, useState, type ReactNode } from 'react' // F-OP-102: useRef · owb-of5: useState (the band's act window)
import { useBandSlot } from '../../../../../shell/office/band-slot' // owb-of-lm20
import { BandDoorsContext } from '../band/view/BandDoors' // owb-of-lm20: the band's former doors, placed on the Overview
import Link from 'next/link'
import { useSearchParams } from 'next/navigation' // F-OP-210: the tab links keep the dock's scope
import { CheckCheck, FileX, Printer, Send, ShieldOff, Truck, Warehouse } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, useToast, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { StepUpModal } from '../../../../../lib/i18n/ds-parts'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { OwnToasts } from '../../../../../lib/undo/place'
import { useSaidAtFoot } from '../../../../../lib/undo/said-at-foot'
import { WithMessages } from '../../../../../record-panels/i18n'
import { WithSalesCard, withSalesBandOf } from './WithSalesPage' // owr-s2-39a step 4: the ONE With-sales face (both pages)
import type { Order } from '../../api'
import { amendHeld, closeLinesHeld, copyHeld, reopenHeld } from '../../daily-model'
import { splitHeld } from '../../model' // F-OP-111
import { DOCK_DEFAULTS } from '../../model' // F-SA-263
import { cancelHeld, closeHeld, closeInMenuOf, dayInstant, depositStateOf, groupedMenu, isFinal, isMadeToMeasure, promiseHeld, readyHeld, recordTabs, tabCountOf, type MenuGroup } from '../../model'
import { ChangesTab } from '../changes/view/ChangesTab'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
import { OrderDialogs } from './Dialogs'
import { LinesTab } from './LinesTab'
import { LeaveConfirm } from './lines/LeaveConfirm' // F-OL-07
import { MoneyTab } from '../money/view/MoneyTab' // F-OM-101: the Money tab's layout (moved; one file per section)
import { MoneyDialogs } from '../money/view/MoneyDialogs' // F-OM-101: the payment plan's windows, mounted once
import { TakingOut } from '../money/view/FlowMoney' // owr-s2-4 step 4 (O15); gh-s1-money-tab (C9): on every tab
import { ProductionTab } from './ProductionTab'
import { ShipmentsTab } from './ShipmentsTab'
// ---- B-W2b-323 (orders in depth on screen) ----
import { depthMenuItems, DepthNotice, DepthPills, WaitingBanner } from '../../depth/view/DepthBand'
import { RefuseYesDialog } from '../../depth/view/DepthBand' // F-OP-101
// ---- F-OP-116: the page's work-order dialogs and the ONE decide window of a work-order change ----
import { WorkOrderActsDialogs } from '../../../../../lib/production/work-order-acts/view/WorkOrderActsDialogs'
import { NewWorkOrderDialog } from '../../../../production/work-orders/view/NewWorkOrderDialog' // F-OP-102
import { WorkOrderChangeReview } from '../../../../home/approvals/work-order-changes/view/WorkOrderChangeReview'
import { DepthDialogs } from '../../depth/view/DepthDialogs'
import { NAMESPACE as DEPTH } from '../../depth/model'
import { askHeld, openRequest, withdrawHeld } from '../../depth/model' // F-OP-102: the band's Ask / Take back
// ---- B-TH-214: the order on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { useRecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame' // F-OP-102: the owner door
import { makeHeldOf } from '../production' // F-OP-102
import { makeInMenu } from '../../model' // F-OP-102
import { linesNotInProduction } from '../../model' // F-OP-102
import { readOnlyOnPage } from '../../model' // F-OP-303 (walk #6)
import { bandMenuFor, bandStepOf } from '../../model' // F-OP-311 (oo-walk #10): Read-only sees no move in the band
import type { NextStep } from '../../model' // F-OS-101 (L10): the band's step on the Shipments tab
import type { NoticeWords } from '../record-model' // F-OS-204
import { planningHref } from '../../../../../lib/production/work-order-acts/model' // F-OP-102
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { tabHref } from '../../../../_shared/record-frame/address' // F-OP-210
import { TabLink } from '../../../../../lib/tab-link/TabLink' // F-OP-210
import { StepChip } from '../../step/StepChip' // N16 (Session 3): the step set by hand — the header chip and its Undo
import { StepWindow } from '../../step/StepWindow' // N16: Move to a step…
import { stepOffered } from '../../step/model' // N16
// ---- B-TH-256: what points at the order (its complaints and returns, planning's re-promises, the gates' refusals) ----
import { DeclineDialog, GateNotices, LinksSaid, RePromiseNotices } from '../links/view/OrderLinks'
import '../../orders.css'
// ---- F-SA-230: the band's health (Late / At risk only), the ⋯ People (the production lane's dialogs, reused in place) ----
import { AssignSupervisorDialog } from '../../../../_shared/production-supervisor/view/AssignSupervisorDialog'
import { SUPERVISOR_NS } from '../../../../_shared/production-supervisor/model'
import { NoteDialog } from '../../../../production/_shared/notes/view/NoteDialog'
import { NOTES_NS, openHeld as noteHeld } from '../../../../production/_shared/notes/model'
// ---- end F-SA-230
// ---- F-SA-232: Overview, the first tab; the band's health and the customer's urgency from the production read ----
import { BandHealth, BandUrgency, OverviewTab } from './OverviewTab'
import { FilesTab } from './FilesTab' // F-SA-237
// F-SA-243: the order page's doors to the ONE review window, its notices and Still to do.
import { RequestDoorNoticeBanner, RequestDoorWindow } from '../../../../home/approvals/requests/view/RequestReview'
import { RequestBandNotices } from './RequestsSection'
import { WaitActsContext, type WaitActs } from './RequestsSection' // owr-s2-f3: the windows a waiting row opens, mounted once here
import { ConfirmWaitingWindow } from '../../draft/ConfirmWaitingWindow'
import { bandMenuOf, factsMenuOf, offersTakeBack } from '../band/menu'
import { TakeBackWindow } from '../take-back/TakeBackWindow'
import { PrintAgainWindow } from '../print/PrintAgainWindow' // owr-s2-f3 (row 16): "Print again…" from a lost page's row
import { FloorDoneWindow } from './production/FloorAsks' // owr-s2-f3 (row 5): "Done — tell the worker…" from a floor ask's row
import { askWaitLinesOf } from '../overview/waits' // owr-s2-f3 (row 34): the lines that still wait count in the Files tab's tone
import { bandHealthOf, healthInputOf, readOf } from '../overview/model'
import { changesDotOf, orderNumberOf, orderWaitingOf } from '../overview/model' // F-OP-117: the Changes count, R-22 (F-OP-301: the ONE call)
import { createShipmentDoor } from '../shipments/model' // F-OP-121
import { answerHeldOf, OWNER_WORDS_NS } from '../overview/people' // F-OO-111 (BC-2): "Who answers the customer…" held in the card's words
import { orderPeopleOf } from '../overview/people' // owr-s2-42 (item 2): the people on the order — ONE rule for the band's faces and the People card
import { ZoomPage } from './overview/ZoomPage' // owr-s1-32: "Zoom…" from the file viewer (S2's BigPage)
// ---- F-PT-202: Planning's gate dialogs and a step's window, mounted once for the page ----
import { GateDialogs } from '../../../../planning/milestones/view/GateDialogs'
import { MilestoneDialog } from '../../../../planning/milestones/view/MilestoneDialog'
import { NAMESPACE as PLANNING } from '../../../../planning/milestones/model'
import type { MilestonesActions, MilestonesModel } from '../../../../planning/milestones/view-model'
// ---- end F-PT-202
import { askPresetOf, askStarterOf } from '../production/asks' // F-PT-103: the band's "Ask for an update…" is a ready ask
// ---- end F-SA-232
// ---- F-CO-K1 (the shared overview kit): PartState draws the kit's CardState. F-CO-K2: no stylesheet order decides a look any more
// (the two dead align-items went), so the kit's stylesheet may load before or after the order's own (Changes reaches it first). ----
import { CardState } from '../../../../../lib/record-overview/Overview'
// ---- end F-CO-K1
// ---- owb-of5 step 1 (design plan § 5i "ONE frame"): back that says where it goes · the picture · "number · subject" · ONE state chip (the
// base's StateChip on the order's life, L9) · tags · People · ONE main act (S3's windows by the base's stubs) ----
import { BandStateChip } from '../band/view/BandStateChip' // owr-a-f15 (W1): in production, the department of the basket furthest behind
import { useBackPlace } from '../../../../../lib/record-frame/use-back'
import { useRememberPlace } from '../../../../../lib/record-frame/place-names'
import { useChatPanel } from '../../../../../lib/record-frame/chat-panel' // owr-s1-14 (look r23): the band's People opens the chat info
import { isBandAct, type BandActKind } from '../../model'
import type { RecordTab } from '../../model' // owr-s2-27: the toned tab counts
import { bandTagsOf, designSendKey, designerSendsOf, lifeOfOrder, openNoticesOf, openProblemsOf } from '../band/model'
import { NeedTabLabel, type TabNeedTone } from '../../../customers/record/view/CustomerBandParts' // owr-s2-27: the customer tabs' toned count, one way
import { filesAnswerOfDesign } from '../files-answer' // owr-s2-27: the Files tab's tone
import { BandPeople, BandPicture, BandTags, useBackWords } from '../band/view/BandParts'
import { OrderActWindows } from '../band/ActWindows'
import { useFlowWords } from '../flow-words'
import { useMessageWords } from '../../../../../lib/order-message/words' // N15 (owner round 2026-12-17, Session 3)
import { pictureChangeOf } from '../../../../../lib/order-message/model' // N9
import { WaitsButton } from '../../../../../lib/order-waits/view/WaitsButton' // N14
import { WaitsWindow } from '../../../../../lib/order-waits/view/WaitsWindow'
import { waitCountsOf } from '../../../../../lib/order-waits/model'
import { orderTitleWith } from '../../../../../lib/order-cells/order-title' // owr-s2-36 step 2: the ONE "<number> · <subject>" rule
import { PeopleCard } from './overview/PeopleCard'
import { FloorChatDoor } from '../../../../_shared/chat-panel/FloorChatDoor' // session 5 N23
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-37a (S2's yes): the band's ref, the ONE rule of the customer's short name
import { LinkOnce } from '../../../../../lib/link-once/LinkOnce' // gh-s1-ask-links
// ---- end owb-of5

export type { OrderRecordActions, OrderRecordModel } from '../record-model'

/**
 * SCR-039 — the order studio (design sales.orders "Record: Sales order"; 00 §2.2; Owner L1: the tabs always in view), on RecordFrame
 * (B-TH-214; threads plan O-SAL-ORD-REC, picture 29). The band in the shell's band row: ‹ Orders, "<number> · <customer>", ONE status
 * pill, the customer PO and the quote it came from, the next step by state as the primary (Confirmed → Make work orders, never held
 * for the deposit; In production / Ready / Partly shipped → Change promise date; Shipped → Close order, held until
 * settled unless the person may close it anyway with a reason), the Thread button (⌘J), ⋯ with its Keyboard line. The thread is
 * docked beside every tab (40 %; one third on Lines under 1600 px); Activity's tools are in the thread's "⋯" (R-ACT), its files in
 * the Files view. The tabs 9 → 5: Lines (one size grid per style), Production & dates (the work orders, the
 * promise and its history, the brand tech pack in force), Shipments & invoices (the shipments; the deposit — request, the
 * bank-details page, the payment, the TD02 and its SDI state —, the invoices, the balance), Confirmation & changes (the order
 * confirmation and the accepted quote's evidence; the amendments), Margin (the margin grain only). ONE notice in the body column,
 * the most serious first, the rest behind "N more notices".
 * B-TH-256: Shipments & invoices also lists the order's complaints and returns; the notices hold the compliance gates' refusals that
 * still block its work orders or shipments and planning's re-promises (Accept / Decline).
 * F-SA-230 (sales page plan N2; 10-order-page §1, §2, §4): the tabs re-cut without losing anything — Lines · Production (the work
 * orders, the dates #dates, the tech pack) · Changes (the confirmation #confirmation, the amendments) · Money (totals, deposit,
 * payment schedule, invoices & credit notes #invoices, the margin #margin by its grain) · Shipments (left to ship, shipments,
 * deliveries, complaints & returns); every old `?tab=` lands on its new tab and section. The band: the health chip only for Late /
 * At risk (the Late banner went), the priority in words, Made to measure; ⋯ grouped (Next steps · Edit · People · Go to · Copy;
 * Cancel last) with Assign supervisor… and Ask the supervisor… (the production lane's dialogs); notices most serious first.
 */
// B-TH-214: `thread` the docked thread (the office's OfficeRecordThread, or a design case's). owr-s2-25: no print form of it (no print
// view, research A6). F-OS-104 (18-lead-settles L5): the Shipments tab's card "Delivered (from carrier)" went — each shipment row draws its delivery.
// F-OO-211 (11-design §8.1): `customFields` — the order's custom fields (the container's RecordCustomFields, built once), drawn by
// Overview beside Order facts (the 7 + 8 pair); the order page no longer fills the frame's `fields` slot (every other record page does).
export function OrderRecordView({ model, actions, thread, customFields, mailState }: { model: OrderRecordModel; actions?: OrderRecordActions; thread?: ReactNode; /* F-OO-211 */ customFields?: ReactNode; mailState?: ReactNode }) {
  // s3-steps: the page's toasts (a step moved, Undo, Copy the number, a leg's window) stand over every state of the page, so what was said
  // stays while the order is read again: the shell's one place for them, or its own where a design case draws the page with no shell.
  return (
    <OwnToasts>
      <WithMessages namespaces={['orders', 'sales', 'lists', 'records', DEPTH /* B-W2b-323 */, SUPERVISOR_NS, NOTES_NS /* F-SA-230 */, OWNER_WORDS_NS /* F-OO-111 */]}>
        <OrderRecord model={model} actions={actions} thread={thread} customFields={customFields} mailState={mailState} />
      </WithMessages>
    </OwnToasts>
  )
}

function OrderRecord({ model, actions, thread, customFields, mailState }: { model: OrderRecordModel; actions?: OrderRecordActions; thread?: ReactNode; customFields?: ReactNode; mailState?: ReactNode }) {
  const t = useT('orders')
  const withSalesWords = useFlowWords() // owr-s2-4 step 5 (O16)
  const listHref = `${model.prefix}/sales/orders`
  const loaded = model.order

  // owr-s2-16 (look round 2 S2-18; prototype office.js:109): a designer not on the order reads the design's page — the band "‹ Design desk ·
  // With sales" (no ⋯, no Print: nothing of the order to act on), the lock in a blue circle, "This order is with sales." and when she
  // sees it; no second way back (the band's Back is the one).
  const withSales = loaded.status === 'forbidden' && loaded.withSales
  if (loaded.status !== 'ready') {
    return (
      <RecordFrame
        recordType="SalesOrder"
        personId={model.personId ?? null}
        band={
          withSales
            ? withSalesBandOf(model.prefix, withSalesWords) /* owr-s2-39a step 4: the ONE With-sales face (WithSalesPage.tsx), the Sent page's too */
            : { back: <Link href={listHref}>{t('record.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('record.title'), moreLabel: t('record.more') }
        }
        thread={null}
        threadLabel={t('record.dockLabel')}
      >
        {loaded.status === 'loading' ? (
          <Card padded aria-busy="true">
            <p className="fw-so-hint" role="status">
              <Spinner size={14} /> {t('record.loading')}
            </p>
            <div className="fw-so-stack">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} height={22} />
              ))}
            </div>
          </Card>
        ) : withSales ? (
          <WithSalesCard />
        ) : (
          <Card padded>
            <EmptyState
              icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
              title={t(`record.state.${loaded.status}.title`)}
              description={loaded.status === 'error' ? t(loaded.problem) : t(`record.state.${loaded.status}.body`)}
              action={
                loaded.status === 'error' ? (
                  <Button size="sm" onClick={() => actions?.onRetry?.()}>
                    {t('common.retry')}
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link href={listHref}>{t('record.backToList')}</Link>
                  </Button>
                )
              }
            />
          </Card>
        )}
      </RecordFrame>
    )
  }
  return <ReadyRecord order={loaded.value} model={model} actions={actions} thread={thread} customFields={customFields} mailState={mailState} />
}

function ReadyRecord({ order, model, actions, thread, customFields, mailState }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; thread?: ReactNode; customFields?: ReactNode; mailState?: ReactNode }) {
  const t = useT('orders')
  const d = useT(DEPTH) // B-W2b-323
  const locale = useLocale()
  const { toast } = useToast() // gh-s1-words (A16): Copy the number says it
  const m = useMessageWords() // N15 (Session 3)
  const frameRef = useRef<RecordFrameState | null>(null) // F-OP-102: the frame's doors for the band's ⋯ (FrameBridge fills it)
  const [stepOpen, setStepOpen] = useState(false) // N16 (Session 3): Move to a step…
  const [backOpen, setBackOpen] = useState(false) // ⋯ › Take back…
  const [confirmOpen, setConfirmOpen] = useState(false) // the Confirm window of an order that waits for our yes
  const shellSlot = useBandSlot() // owb-of-lm20: the shell's Live, placed on the Overview by the design band's page (owr-s2-25: no Print)
  // owr-s1-14 (look r23; prototype chat.js:38 `peopleBtn` → app.js:119 `chatPeople`): inside the office chat panel's host the band's
  // People is the frame's faces slot (S1's BandPeopleFaces: the ONE people read, a press opens the ORDER CHAT INFO in the panel), never
  // a window; the People card stays on Overview. Without the panel (a window page, a design case) the band keeps its People window.
  const chatPanel = useChatPanel()
  // owr-s2-41 step 3 (lead 04's decision (a)): where the page draws its own People button (no chat panel: a window page, a design case),
  // its faces are the order chat's members too — S1's ONE people read, as BandPeopleFaces and the Overview card — once read; before it
  // (or with no flow read), the order read's names as before.
  const flowMembers = model.flow?.members ?? null
  // owr-s2-42 (item 2, look round 8 S2-41 ONE count; prototype rec.js:104 `membersOf`): the members through the card's own rule
  // (`orderPeopleOf`: each named, not hidden member once), so the band's number and the People card's count are ONE number.
  const bandPeople: readonly { readonly name: string }[] = flowMembers?.state === 'ready' ? orderPeopleOf(flowMembers.people, () => '') : order.people
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  useRememberPlace(recordHref, order.number) // owr-b-59 (row 2): Back to this order says its number
  // F-OP-210 (11-dock §4; RC4): every tab link keeps the dock's scope (`thread=`): a pick in the dock survives a change of tab.
  const search = useSearchParams()?.toString() ?? ''
  // F-OP-311 (oo-walk #10): Read-only on the page (the cards' own rule) sees no next step and no move in the ⋯; everyone else keeps
  // every move, held with its words.
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  // F-OS-101 (18-lead-settles L10): on the Shipments tab Create shipment… is drawn ONCE, on the Shipments head — the band skips its own
  // copy there (its primary and its ⋯ item); on every other tab it stays.
  const bandStep = bandStepOf(order, model.can, readOnly, model.flow?.legs ?? null) // owb-of5: S3's legs (It arrived / Send on)
  const shipmentsTab = model.tab === 'shipments'
  const step: NextStep = shipmentsTab && bandStep.kind === 'createShipment' ? { kind: null, held: null } : bandStep
  // F-OS-204: the one notice says words of the order page's catalogue or of the Shipments tab's own (`order-shipments`, L11).
  const os = useT('order-shipments')
  const noticeSay = (words: NoticeWords): string => (words.ns === 'order-shipments' ? os(words.key, words.params) : t(words.key, words.params))
  // An act that is done, with nothing more to read or to open, is said at the foot. All else stays at the top until it is read, and comes into sight.
  const done = model.notice?.tone === 'success' && !model.notice.door && !model.notice.told && !model.notice.linkOnce ? noticeSay(model.notice.words) : null
  useSaidAtFoot(done, actions?.onDismissNotice)
  const stays = done === null ? model.notice : null
  useEffect(() => {
    if (stays) document.querySelector('.fw-rcf-notices')?.scrollIntoView({ block: 'nearest' })
  }, [stays])
  const createDoor = createShipmentDoor(order, model.can, model.prefix, !!actions?.onCreateShipment) // F-OP-121
  // `?confirm=1` (the sheet's Confirm chip): the window opens once, and the address drops it, so a reload or Back never opens it again.
  const confirmAsked = new URLSearchParams(search).get('confirm') !== null
  const confirmHere = step.kind === 'confirmAgain'
  useEffect(() => {
    if (!confirmAsked) return
    if (confirmHere) setConfirmOpen(true)
    const address = new URL(window.location.href)
    address.searchParams.delete('confirm')
    window.history.replaceState(null, '', address)
  }, [confirmAsked, confirmHere])
  const stepHeld = step.held ? t(step.held.key, step.held.params?.date ? { ...step.held.params, date: formatDate(dayInstant(String(step.held.params.date)), { locale }) } : step.held.params) : model.busy ? t('held.busy') : null
  // ---- F-OP-102 (10-order-page §2.1): the primary by state, in place — Make work orders… opens its dialog here (F-OP-112); while the
  // order waits for a yes, the approver confirms it here (F-OP-101), anyone else asks for it or takes their request back (the depth's
  // own dialogs and holds). ⌘↵ runs the same.
  const approval = model.depth?.approval?.value ?? null
  const yesRequest = approval ? openRequest(approval) : null
  const yesWait = step.kind === 'askYes' && approval && model.depth ? (yesRequest ? withdrawHeld(approval, model.depth.can) : askHeld(approval, model.depth.can)) : null
  const primaryHeld = step.kind === 'askYes' ? (stepHeld ?? (yesWait ? d(yesWait.key) : !approval ? d('held.reading') : null)) : stepHeld
  // owb-of5: the band's acts that open S3's windows (Print and start the work…, Ship…, It arrived, Send on), mounted once below.
  const [actOpen, setActOpen] = useState<BandActKind | null>(null)
  // owr-s2-f3 (P rec.js:520-523): a waiting row's own windows — the band's Print / Ship, Print again…, Done — tell the worker….
  const [againOpen, setAgainOpen] = useState(false)
  const waitActs: WaitActs = {
    onAct: (act) => (act === 'printAgain' ? setAgainOpen(true) : setActOpen(act)),
    onFloorDone: (callId) => actions?.floorAsks?.onDoneOpen?.(callId),
    onGiveDesigner: (person) => actions?.floorAsks?.onGiveDesigner?.(person),
  }
  const f = useFlowWords()
  // owr-buildc-f5 (row 11; P office.js:62 officeNext): the designer's main act while the design is with them or the customer asked a
  // change — the ONE send of Changes › Agreement (its window when a check stops it is mounted by the container).
  const design = model.flow?.design ?? null
  const designerSends = designerSendsOf(model.can, design)
  const sendHeld = designerSends && design ? (design.busy ? f('design.busy') : design.held ? f(design.held) : null) : null
  const runPrimary = () => {
    if (designerSends) return actions?.flow?.onSendDesign?.()
    if (isBandAct(step.kind)) return setActOpen(step.kind)
    if (step.kind === 'makeWorkOrders') return actions?.makeWorkOrders?.onOpen?.()
    if (step.kind === 'confirmYes' && step.taskId) return actions?.yes?.onConfirm?.(step.taskId)
    if (step.kind === 'confirmAgain') return setConfirmOpen(true)
    if (step.kind === 'askYes') return actions?.depth?.onDialog?.(yesRequest ? { kind: 'withdraw' } : { kind: 'ask', note: '' })
    if (step.kind === 'createShipment') return actions?.onCreateShipment?.() // F-OP-121: in place
    if (step.kind === 'close' || step.kind === 'changePromise') actions?.onDialog?.({ kind: step.kind === 'close' ? 'close' : 'promise' })
  }
  const primaryLabel = step.kind === 'confirmYes' ? t('approval.confirm') : step.kind === 'confirmAgain' ? f('tb.confirmAgain') : step.kind === 'askYes' ? d(yesRequest ? 'wait.withdraw' : 'wait.ask') : isBandAct(step.kind) ? f(`act.${step.kind}`) : step.kind ? t(`step.${step.kind}`) : ''
  // ---- owb-of5 step 1: the band's life (L9: the base's orderLifeOf through the band's rule), its tags, Back's place ----
  const life = lifeOfOrder(order, model.flow?.legs ?? null)
  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; prototype rec.js:81): + Remake — the order read names the order it remakes (only when seen).
  const tags = bandTagsOf({ life: life.life, restricted: !!model.flow?.restrict.now, problems: openProblemsOf(model.asks?.value?.issues), design: model.flow?.design.state ?? null /* owb-of7 step 2 */, remake: !!order.remakeOf })
  const backPlace = useBackPlace({ prefix: model.prefix, here: recordHref, customer: order.party ? { id: order.partyId, name: order.party.legalName } : null })
  const backWords = useBackWords()
  const subject = model.flow?.subject ?? null
  // ---- end owb-of5
  // ---- end F-OP-102

  // Keys: ⌘↵ the next step (never while typing or inside a dialog). ⌘J is the frame's (the thread).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      if (target?.closest('[role="dialog"]') || model.dialog) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !typing && (designerSends ? !sendHeld : step.kind && !primaryHeld)) {
        event.preventDefault()
        // F-OP-121: Create shipment… without the container goes to Warehouse's New shipment with this order chosen.
        if (step.kind === 'createShipment' && createDoor?.kind === 'warehouse') window.location.assign(createDoor.href)
        else runPrimary() // F-OP-102: the primary, in place
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // F-OM-104 (M1-B13): Money's dot is an open deposit only (money: production never waits for it, owr-s2-f15dep), never the balance
  // before shipping's request.
  const depositWaits = depositStateOf(order).state === 'WAITING'
  // F-SA-230: the tabs re-cut (Lines · Production · Changes · Money · Shipments), each counting what it lists; Money's dot: a deposit open.
  // F-SA-232: Overview carries a mark while the order is late or at risk (the band's same chip, the same read).
  const production = readOf(model.production)
  const attention = bandHealthOf(healthInputOf(order, production?.headline ?? null, production?.dates ?? null))
  // ---- F-OP-117 (R-22): Changes counts the ONE waiting list's rows — the Overview card's own (null before the production read: no
  // number that is not true); its dot when one of them waits on this reader.
  // F-OP-301 (walk #1): the same call Overview's card and the Changes tab make (orderWaitingOf), so the three agree.
  const waiting = orderWaitingOf(order, model, locale)
  const waitingCard = production?.headline && waiting.status === 'ready' ? waiting.card : null
  // N14 (Session 3): the Changes tab counts the order's own waiting rows — the ones for this reader (yellow), else the ones that wait on
  // the customer (grey) — the same rows as the band's button, its window and the list's chip. An older answer without them: as before.
  const waitRows = model.page?.waits.rows ? waitCountsOf(model.page.waits.rows) : null
  const changesCount = orderNumberOf(waitRows, waitingCard)
  const changesDot = waitRows ? waitRows.forYou > 0 : waitingCard ? changesDotOf(waitingCard) : false
  // ---- end F-OP-117
  // ---- owr-s2-27 (look round 3 r3b; prototype rec.js:54 orderTabsOf + :22 recTabs): on the real page a count that NEEDS you is a chip
  // of the design's tone after the words — the customer tabs' own part (NeedTabLabel, owr-s2-29), one way for both pages: Changes yellow
  // while a waiting row is yours, Files red with a late ask / yellow while a file is asked or still to check, Production red while the
  // floor asks, Money yellow with the customer's open "I paid" notices (owr-s2-34: only those), Overview a red dot while late or
  // at risk. A count that needs nothing stays the DS grey pill; the older face (a design case) keeps its dots.
  const fileTone = model.files?.read && !model.files.problem ? filesAnswerOfDesign(model.files.read, askWaitLinesOf(order, model.flow?.legs).length /* owr-s2-f3 (row 34) */).tone : null
  const paidNotices = openNoticesOf(model.flow?.notices.rows)
  const floorAsks = model.floorAsks?.asks.value?.length ?? 0
  const needOf = (tab: RecordTab, count: number | null): { readonly tone: TabNeedTone; readonly tip: string; readonly count: number | null } | null => {
    if (!model.flow) return null
    if (tab === 'overview' && attention) return { tone: 'red', tip: t('tab.attention'), count: null }
    if (tab === 'changes' && changesDot) return { tone: 'yellow', tip: t('badge.yourTurn'), count }
    if (tab === 'files' && (fileTone === 'red' || fileTone === 'yellow' || fileTone === 'blue')) return { tone: fileTone === 'red' ? 'red' : 'yellow', tip: f('owr.tabNeed.files'), count }
    if (tab === 'production' && floorAsks > 0) return { tone: 'red', tip: f('owr.tabNeed.floor'), count }
    if (tab === 'money' && paidNotices > 0) return { tone: 'yellow', tip: f('owr.tabNeed.paid'), count: paidNotices }
    return null
  }
  // ---- end owr-s2-27
  const tabs: TabItem[] = recordTabs(model.can, order).map((tab) => ({
    id: tab,
    href: tabHref(recordHref, tab, search), // F-OP-210
    label:
      tab === 'overview' && attention ? (
        <span className="fw-so-tablabel">
          {t(`tab.${tab}`)}
          <span className="fw-so-dot" aria-label={t('tab.attention')} role="img" />
        </span>
      ) : tab === 'changes' && changesDot ? (
        // F-OP-117: one of the waiting rows is this reader's to do.
        <span className="fw-so-tablabel">
          {t(`tab.${tab}`)}
          <span className="fw-so-dot" aria-label={t('badge.yourTurn')} role="img" />
        </span>
      ) : tab === 'money' && depositWaits ? (
        <span className="fw-so-tablabel">
          {t(`tab.${tab}`)}
          <span className="fw-so-dot" aria-label={t('tab.depositOpen')} role="img" />
        </span>
      ) : (
        t(`tab.${tab}`)
      ),
    count: tab === 'files' ? (model.files?.read?.total ?? null) : tabCountOf(tab, order, { changes: changesCount /* F-OP-117 */, viewInvoices: model.can.viewInvoices /* F-OP-306 */ }), // F-SA-237: the files the reader may open
  }))
    .map((item) => ({ ...item, count: zeroHidden(model.flow ? 'flow' : null, item.count ?? null) })) // owb-of-lm2: no zero on a tab
    // owr-s2-34 (look round 5 r3b; prototype rec.js:59 orderTabsOf: Money's count is P.notices — "The customer says it paid", yellow — and
    // nothing else): on the real page Money counts ONLY the customer's open "I paid" notices (needOf above; the one rule openNoticesOf, as
    // the customer page's board count `saysPaid`); the grey count of invoices and deposit requests and the deposit's dot go. The older face
    // (a design case, no flow) keeps its own.
    .map((item) => (model.flow && item.id === 'money' ? { ...item, count: null } : item))
    .map((item) => {
      // owr-s2-27: a count that needs you takes the design's tone (NeedTabLabel); its words stay the tab's own.
      const need = needOf(item.id as RecordTab, item.count ?? null)
      return need ? { ...item, label: <NeedTabLabel label={t(`tab.${item.id}`)} count={need.count} tone={need.tone} tip={need.tip} />, count: null } : item
    })
  // F-SA-230: a section an old address named (`?tab=margin` → Money #margin) comes into view once its tab is drawn.
  // F-OM-fx5w (N8): on Money the sections above it draw after their reads (the plan, the settlement, the margin, the price check), so a
  // cold `#deposit` / `#schedule` landed short — it comes into view again once each of those reads is in (a key of their states).
  const moneyParts = model.tab === 'money' ? [model.schedule, model.settlement, model.margin?.part].map((part) => (!part ? '-' : part.value ? 'v' : part.problem ? 'p' : 'r')).join('') + (model.priceCheck?.read.state ?? '-') : ''
  useEffect(() => {
    const id = typeof window === 'undefined' ? '' : decodeURIComponent(window.location.hash.slice(1))
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }, [model.tab, moneyParts])

  // F-OP-102: one primary by state, every one in place (no page change).
  const primary = designerSends ? (
    <Button size="sm" variant="primary" heldReason={sendHeld} onClick={runPrimary} aria-keyshortcuts="Meta+Enter Control+Enter">
      <Send size={14} aria-hidden /> {f(designSendKey(model.flow?.design.toOffice))}
    </Button>
  ) :
    step.kind === 'createShipment' && createDoor?.kind === 'warehouse' ? (
      // F-OP-121: without the container (a design case), Warehouse's New shipment with this order chosen.
      <Button size="sm" variant="primary" asChild aria-keyshortcuts="Meta+Enter Control+Enter">
        <Link href={createDoor.href}>{t('action.createShipment')}</Link>
      </Button>
    ) : step.kind ? (
      // owr-buildc-f5 (row 12; P office.js:71): "The carrier says: delivered" is the design's plain button, every other act its primary.
      <Button size="sm" variant={step.kind === 'deliver' || (step.kind === 'printStart' && !printIsNext(model.beforePrint)) ? 'secondary' : 'primary'} heldReason={primaryHeld} onClick={runPrimary} aria-keyshortcuts="Meta+Enter Control+Enter">
        {/* owr-s2-16 (prototype office.js:63-70 officeNext): the design's icon on each band act — printer, truck, warehouse. */}
        {isBandAct(step.kind) ? <BandActIcon kind={step.kind} /> : null}
        {primaryLabel}
      </Button>
    ) : null

  // F-OO-112: a held phrase says its values too (Mark ready's "3 of 7 released"; before, the ⋯ dropped every phrase's values).
  const held = (phrase: { key: string; params?: Record<string, string | number> } | null) => (phrase ? t(phrase.key, phrase.params) : undefined)
  const promiseWait = promiseHeld(order, model.can)
  const readyWait = readyHeld(order, model.can)
  // B-W2a-50: the order every day — amend, close and reopen lines, cancel, copy as a new quote (each held with its reason).
  const amendWait = amendHeld(order, model.can)
  const closeLinesWait = closeLinesHeld(order, model.can)
  const reopenWait = reopenHeld(order, model.can)
  const cancelWait = cancelHeld(order, model.can)
  const copyWait = copyHeld(model.can)
  const splitWait = splitHeld(order, model.can) // F-OP-111
  // ---- F-SA-230: ⋯ grouped (Next steps · Edit · People · Go to · Copy; Cancel last), every item of today kept, each held with its reason.
  const sup = useT(SUPERVISOR_NS)
  const notes = useT(NOTES_NS)
  const people = model.people ?? null
  const askWait = people ? noteHeld(people.mayNote, 1) : null
  // ---- F-PT-103: the ready ask (its title, the starter question naming the promise, Needs an answer ticked), said in the page's words ----
  const askPreset = askPresetOf(t, askStarterOf({ number: order.number, promise: production?.headline?.promise.date ?? order.promiseDate }, (value) => formatDate(dayInstant(value), { locale })))
  // ---- end F-PT-103
  // ---- F-OO-111 (BC-2, 10-design §1.7): "Who answers the customer…" is held without threads.post — the People card's own rule and words
  // for the same door (answerHeldOf: choosing who answers needs the right to write in the conversation), never hidden.
  const head = useT(OWNER_WORDS_NS)
  const answerWait = answerHeldOf({ thread: !!thread, mayWrite: people ? people.mayNote : null })
  const answerWords = answerWait ? (answerWait.ns === OWNER_WORDS_NS ? head(answerWait.key, answerWait.params) : t(answerWait.key)) : undefined
  // ---- end F-OO-111
  // ---- F-OP-102 (10-order-page §2.2): the ⋯ re-cut — Make work orders… also while in production with lines not in work orders;
  // Change ship-to… (edit mode with Ship to focused: one edit path); Who answers the customer… (the conversation's owner door);
  // Open in Planning › (the first work order). "Ask the customer to re-confirm…" is deferred (F-OP-105): no item.
  const makeWait = makeHeldOf(model.can)
  const firstWorkOrder = order.chain.workOrders[0] ?? null
  const groups: Partial<Record<MenuGroup, MenuItemDef[]>> = {
    next: [
        ...(!isFinal(order) && step.kind !== 'changePromise' ? [{ id: 'promise', label: t('action.promise'), disabled: !!promiseWait, description: held(promiseWait), onSelect: () => actions?.onDialog?.({ kind: 'promise' }) }] : []),
        ...(order.status === 'IN_PRODUCTION' ? [{ id: 'ready', label: t('action.ready'), disabled: !!readyWait, description: held(readyWait), onSelect: () => actions?.onDialog?.({ kind: 'ready' }) }] : []),
        ...(makeInMenu(order, linesNotInProduction(order)) ? [{ id: 'make', label: t('bandMenu.makeWorkOrders'), disabled: !!makeWait, description: makeWait ? t(makeWait.key, makeWait.params?.date ? { date: formatDate(dayInstant(String(makeWait.params.date)), { locale }) } : makeWait.params) : undefined, onSelect: () => actions?.makeWorkOrders?.onOpen?.() }] : []),
        // F-OP-121: Create shipment… in place (as Change promise date…, not repeated here while it is the band's next step).
        ...(createDoor?.kind === 'inPlace' && step.kind !== 'createShipment' && !shipmentsTab /* F-OS-101 (L10) */ ? [{ id: 'ship', label: t('step.createShipment'), onSelect: () => actions?.onCreateShipment?.() }] : []),
        ...(createDoor?.kind === 'warehouse' && !shipmentsTab /* F-OS-101 (L10) */ ? [{ id: 'ship', label: t('action.createShipment'), href: createDoor.href }] : []),
        // F-OP-123 (order page N5): Record a shipment made elsewhere… (held with its words: the order's state, the rights).
        ...(model.elsewhere ? [{ id: 'elsewhere', label: t('elsewhere.title'), disabled: !!model.elsewhere.held, description: held(model.elsewhere.held), onSelect: () => actions?.onRecordElsewhere?.() }] : []),
        // owr-a-f15 (W8; no function lost): Close order… for a shipped-in-full order whose main act is not Close (a delivered one has none, as P).
        ...(closeInMenuOf(order, step) ? [{ id: 'close', label: t('step.close'), disabled: !!closeHeld(order, model.can), description: held(closeHeld(order, model.can)), onSelect: () => actions?.onDialog?.({ kind: 'close' }) }] : []),
        // N16 (owner round 2026-12-17, Session 3; D4): Move to a step… — orders.step (the Owner only for now), an order that may move.
        ...(stepOffered(!!model.can.step, order.status) ? [{ id: 'step', label: t('stepByHand.menu'), onSelect: () => setStepOpen(true) }] : []),
    ],
    edit: [
        ...(!isFinal(order) && model.can.manage
          ? [
              // F-OL-04 (Order LINES lane): "Amend order" → "Change the lines": the Lines tab, its first box focused (no edit mode).
              { id: 'lines', label: t('lineMenu.changeLines'), disabled: !!amendWait, description: held(amendWait), onSelect: () => actions?.linesTab?.onLand?.({ lineId: null, box: 'first' }) },
              // F-OL-04 (pick D7): Change ship-to… opens the Ship to window (the address alone, no edit mode).
              { id: 'shipTo', label: t('bandMenu.changeShipTo'), disabled: !!amendWait, description: held(amendWait), onSelect: () => actions?.onChangeShipTo?.() },
              // Their own number stands on every paper and box label: its small window, as beside the fact itself.
              { id: 'customerRef', label: t('bandMenu.changeCustomerRef'), disabled: !!amendWait, description: held(amendWait), onSelect: () => actions?.onCustomerRefChange?.() },
              // F-OP-111: Split into new orders… (the parts become orders of their own; the deposit stays here).
              { id: 'split', label: t('split.action'), disabled: !!splitWait, description: held(splitWait), onSelect: () => actions?.onDialog?.({ kind: 'split' }) },
              { id: 'closeLines', label: t('action.closeLines'), disabled: !!closeLinesWait, description: held(closeLinesWait), onSelect: () => actions?.onDialog?.({ kind: 'closeLines' }) },
              ...(order.lines.some((line) => line.closedShort) ? [{ id: 'reopenLines', label: t('action.reopenLines'), disabled: !!reopenWait, description: held(reopenWait), onSelect: () => actions?.onDialog?.({ kind: 'reopenLines' }) }] : []),
            ]
          : []),
        // B-W2b-323: Set priority…, Set season…
        ...depthMenuItems(order, model.depth, actions?.depth, d),
    ],
    people: [
        ...(people
          ? [
              { id: 'assignSupervisor', label: t('menu.assignSupervisor'), disabled: !people.mayAssign, description: people.mayAssign ? undefined : sup('held.noRight'), onSelect: () => actions?.people?.onAssign?.() },
              // F-PT-103: "Ask the supervisor…" → "Ask for an update…" — the same act, opened as a ready ask (Production now's own).
              { id: 'askSupervisor', label: t('productionTab.ask.menu'), disabled: !!askWait, description: askWait ? notes(askWait.key, askWait.params) : undefined, onSelect: () => actions?.people?.onAsk?.(askPreset) },
            ]
          : []),
        // F-OP-102 (N-1): who answers the customer is the order conversation's owner — its own dialog (the frame's door).
        ...(thread ? [{ id: 'whoAnswers', label: t('bandMenu.whoAnswers'), disabled: !!answerWait /* F-OO-111 */, description: answerWords, onSelect: () => frameRef.current?.openDoor?.('owner') }] : []),
    ],
    goTo: [
        ...(order.chain.quote && model.can.viewQuotes ? [{ id: 'quote', label: t('action.openQuote', { number: order.chain.quote.number }), href: `${model.prefix}/sales/quotes/${order.chain.quote.id}` }] : []),
        // B-W2b-180 (design conn "Portal › Orders & tracking"): the order as the customer sees it in their portal, read-only.
        ...(model.portal ? [{ id: 'portal', label: t('action.portal'), disabled: !!model.portal.held || model.portal.opening, description: model.portal.opening ? t('held.portalOpening') : held(model.portal.held), onSelect: () => actions?.onPortal?.() }] : []),
        // F-OP-102: Planning's board at the order's first work order (line, workshop, start and outside are Planning's).
        ...(firstWorkOrder && model.workOrderActs?.can.planning && !isFinal(order) ? [{ id: 'planning', label: t('wo.link.planning'), href: planningHref(model.prefix, firstWorkOrder.id) }] : []),
    ],
    copy: [
        // N15 (owner round 2026-12-17, Session 3): the reader's own mark — the order's row is bold again until they open it.
        ...(model.page?.mark ? [{ id: 'mark', label: m(model.page.unread ? 'mark.read' : 'mark.unread'), onSelect: () => model.page?.mark?.(!model.page.unread) }] : []),
        {
          id: 'copy',
          label: t('action.copyNumber'),
          onSelect: () => {
            // gh-s1-words (glitch hunt 12-07, A16): the copy says it went — or that it did not (before: nothing either way).
            const said = (ok: boolean) => toast(ok ? t('action.copiedNumber', { number: order.number }) : t('action.copyFailed'), ok ? 'success' : 'danger')
            if (!navigator.clipboard) said(false)
            else navigator.clipboard.writeText(order.number).then(() => said(true), () => said(false))
          },
        },
        ...(model.can.manageQuotes || model.can.viewQuotes ? [{ id: 'copyQuote', label: t('action.copyAsQuote'), disabled: !!copyWait, description: held(copyWait), onSelect: () => actions?.onDialog?.({ kind: 'copyQuote' }) }] : []),
    ],
  }
  const cancelItem: MenuItemDef[] = !isFinal(order) && model.can.manage ? [{ id: 'cancel', label: t('action.cancel'), tone: 'danger' as const, disabled: !!cancelWait, description: held(cancelWait), onSelect: () => actions?.onDialog?.({ kind: 'cancel' }) }] : []
  const shownMenu = bandMenuFor(readOnly, groups, cancelItem) // F-OP-311 (oo-walk #10)
  // The real page: the order's own acts in ONE ⋯ of the band, the same on every tab (menu.ts); what is about a line, a shipment or the production
  // stands there; what is about the order's facts opens from Order facts. An older face (a design case) keeps the whole list.
  const all: MenuItemDef[] = Object.values(shownMenu.groups).flatMap((items) => items ?? [])
  const own: MenuItemDef[] = readOnly
    ? []
    : [
        ...(people?.mayNote && order.status === 'IN_PRODUCTION'
          ? [{ id: 'stop', label: f('tb.stop'), disabled: !!askWait, description: askWait ? notes(askWait.key, askWait.params) : undefined, onSelect: () => actions?.people?.onAsk?.({ title: f('tb.stopTitle', { number: order.number }), body: f('tb.stopBody', { number: order.number }), needsAnswer: true, send: f('tb.stopSend') }) }]
          : []),
        ...(offersTakeBack(order, model.can) ? [{ id: 'takeBack', label: f('tb.menu'), description: f('tb.menuHint'), onSelect: () => setBackOpen(true) }] : []),
      ]
  const more: MenuItemDef[] = model.flow ? bandMenuOf([...all, ...own], shownMenu.danger) : groupedMenu(shownMenu.groups, shownMenu.danger, (group) => t(`menu.group.${group}`))
  const factsMenu: MenuItemDef[] = model.flow ? factsMenuOf(all) : []

  // ---- end F-SA-230

  // F-OO-111 (BC-1): the tab the yes banner shows on — every tab but Overview (its strips say it, with the same doors). owr-s2-f15dep: no
  // deposit banner (an open deposit is money, never a stop: P rec.js:458); Money's dot and the Money tab say it.
  const notOverview = model.tab !== 'overview'
  // F-OM-fx3 (W-04): on Money the tab's head is the one answer — the closed and cancelled notices step back there too (one place per
  // fact); on every other tab they stay.
  const notMoney = model.tab !== 'money'

  return (
    <>
      <RecordFrame
        recordType="SalesOrder"
        record={{ type: 'SalesOrder', id: order.id } /* F-OP-212: every ask that names no record is this order's */}
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        // F-OO-211: no `fields` here — the order's custom fields are Overview's card beside Order facts (the frame slot is the other pages').
        // F-SA-263: "hidden" kept for every order. F-OP-301 (walk #5): one dock width per viewport on every tab (DOCK_DEFAULTS), and a
        // width the person picks holds on every tab.
        defaultWidth={DOCK_DEFAULTS[model.tab]}
        dockTab={model.tab}
        // F-SA-244: the thread's ask cards open this page's ONE review window (the frame's answer door; the same `?open=` address).
        {...(model.requestDoor?.open ? { answer: { open: model.requestDoor.open, href: model.requestDoor.hrefOf } } : {})}
        band={{
          // owb-of5 (design § 5p point 2): Back says where it goes and goes there (the tab kept); nothing before: ‹ Orders.
          back: <Link href={backPlace?.href ?? ordersHref(model.prefix)}>{backWords(backPlace, t('record.back'))}</Link>,
          // owb-of5: "number · subject" (the subject the customer gave; none: the customer, as before — then the customer is not repeated).
          // owb-of-lm2 (LOOK MATCH; prototype rec.js orderBand): with the flow's reads "number · subject" (no subject: the number alone) and
          // the customer as plain words beside it, always.
          title: (
            <span className="fw-so-title">
              {model.flow ? (
                // owr-s2-30 (BASE's final look B-4; prototype rec.js:80 `officeNo(o) · (o.subject || 'New order')`): no subject → "New order".
                // owr-s2-36 step 2 (look round 6 B-4): the whole title is ONE bold run, as the design's band title (no lighter "· New order").
                orderTitleWith(order.number, subject)
              ) : (
                <>
                  {order.number} <span className="fw-so-title-sub">· {subject ?? order.party?.legalName ?? '—'}</span>
                </>
              )}
            </span>
          ),
          // owb-of5 (L9): ONE state chip — the order's life in the nine words (the base's StateChip), never a second word map.
          // N16 (Session 3; pictures 01–03): while a step set by hand stands, ONE chip says it in that place — "Shipped · set by hand",
          // Undo, "The facts say: …"; never a second chip beside the facts' own.
          status: order.stepByHand ? <StepChip order={order} may={!!model.can.step} onUndone={() => actions?.onReload?.()} /> : <BandStateChip life={life} baskets={model.flow?.baskets ?? null} />,
          ...(model.flow
            ? {
                picture: (
                  <BandPicture
                    source="order"
                    recordId={order.id}
                    number={order.number}
                    subject={subject}
                    version={order.version}
                    fileId={model.flow.picture.fileId}
                    read={model.flow.picture.read}
                    save={model.flow.picture.save}
                    choices={model.flow.picture.choices}
                    upload={model.flow.picture.upload ?? null /* owr-s2-13 (step 3) */}
                    onSaved={actions?.flow?.onPictureSaved}
                    changed={pictureChangeOf(order) /* N9 (Session 3) */}
                  />
                ),
              }
            : {}),
          ...(chatPanel
            ? {}
            : {
                people: (
                  <BandPeople count={bandPeople.length} number={order.number} faces={model.flow ? bandPeople.map((person) => person.name) : undefined /* owb-of-lm2: the faces, "4 people" */}>
                    <PeopleCard order={order} model={model} actions={actions} />
                  </BandPeople>
                ),
              }),
          meta: model.flow ? (
            // owb-of-lm2 (LOOK MATCH; prototype rec.js orderBand chips): the customer's name, then the design's tags only — Customer on hold ·
            // Design · Restricted · n problems · Remake — and Late (the health chip). The PO, the quote, the priority, the season and
            // "made to measure" live in Order facts and Linked records (one place per fact).
            <>
              <BandTags tags={tags} />
              <BandHealth order={order} model={model} />
            </>
          ) : (
            <>
              {/* owb-of5: the customer beside the subject (the title names the subject when the customer gave one). */}
              {subject && order.party ? <span className="fw-so-hint">{order.party.legalName}</span> : null}
              {/* owb-of5: the design band's tags — Restricted, n problems (Late is the health chip below). */}
              <BandTags tags={tags} />
              {/* F-SA-230 / F-SA-232: health only when it matters (Late, At risk, from the production read; the order read's
                  lateness until it comes), never "On track"; the customer's own urgency. */}
              <BandHealth order={order} model={model} />
              <BandUrgency model={model} />
              {order.customerRef && <Tag tone="neutral">{t('record.customerRef', { ref: order.customerRef })}</Tag>}
              {/* B-TH-228: an order made straight from a request names it (office only), else "Typed by the office". */}
              {!order.chain.quote && model.madeFrom && (
                <Link className="fw-so-link fw-so-hint" href={`${model.prefix}/sales/incoming/${encodeURIComponent(model.madeFrom.id)}`}>
                  {t('record.madeFrom', { number: model.madeFrom.number })}
                </Link>
              )}
              {!order.chain.quote && !model.madeFrom && !model.madeFromReading && !sentByCustomer(order) && <Tag tone="neutral">{t('record.typed')}</Tag>}
              {order.chain.quote &&
                (model.can.viewQuotes ? (
                  <Link className="fw-so-link fw-so-hint" href={`${model.prefix}/sales/quotes/${order.chain.quote.id}`}>
                    {t('record.fromQuote', { number: order.chain.quote.number, revision: order.chain.quote.revision })}
                  </Link>
                ) : (
                  <span className="fw-so-hint">{t('record.fromQuote', { number: order.chain.quote.number, revision: order.chain.quote.revision })}</span>
                ))}
              {/* B-W2b-323: priority (Top with its reason), season, the confirmation sent. */}
              {model.depth && <DepthPills model={model.depth} />}
              {/* F-SA-230: a made-to-measure line marks the order (the list's word). */}
              {isMadeToMeasure(order) && <Tag tone="neutral">{t('record.madeToMeasure')}</Tag>}
            </>
          ),
          // N14 (Session 3): first among the acts — "2 things wait for you", then "3 wait on <customer>"; both open the ONE window.
          ...(model.page ? { lead: <WaitsButton waits={model.page.waits.rows} side="office" other={model.page.waits.other} onOpen={model.page.waits.onShow} /> } : {}),
          // Session 5 N23 (Owner round 2026-12-17): "Chat with the floor" stands before the main button of the design's band.
          primary: model.flow ? (
            <span className="fw-flow-banddoors">
              <FloorChatDoor order={{ id: order.id, number: order.number, subject, party: order.party ? { id: order.partyId, name: customerNameOf(order.party) } : null }} />
              {primary}
            </span>
          ) : (
            primary
          ),
          more,
          moreLabel: t('record.more'),
          // owb-of-lm20 (LOOK MATCH; prototype rec.js orderBand + ui.js bandHTML): on the real page the design band — Back · picture ·
          // "number · subject" · the customer in plain words · the chips · Chat · People · the ONE main button, then the page's ONE ⋯. The
          // shell's Live stands in Where it is now, the acts on the facts alone under "Change…" in Order facts (BandDoors); no Print, no Keyboard
          // line. `chatInBand` — the design draws Chat in the order's band.
          // owr-s2-30 (BASE's final look B-4; prototype rec.js:80 `ref: custOf(o).name`): the customer's SHORT name (its trade name), else its legal name.
          // The one head of an order: the made-up cases draw it too.
          design: true,
          chatInBand: true,
          ref: order.party ? customerNameOf(order.party) : undefined /* owr-s2-37a: the ONE rule */,
        }}
      >
        <BandDoorsContext.Provider value={model.flow ? { live: shellSlot.status, more: factsMenu, moreLabel: f('tb.factsMenu'), label: f('tb.change') } : null}>
        <WaitActsContext.Provider value={waitActs /* owr-s2-f3 */}>
        {/* F-OP-102: the band's ⋯ reaches the frame's doors through this (the band's items are built outside the frame). */}
        <FrameBridge into={frameRef} />
        {/* F-OP-210: the factory's TabLink (no prefetch: a pick re-writes every tab's href). */}
        <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" linkAs={TabLink} />

        {/* B-TH-214: ONE notice in the body column; F-SA-230: the most serious first, the rest behind "N more notices". */}
        <RecordNotices>
          {/* owr-s2-4 step 4 (O15; prototype rec.js qUndoToast): "Taking out… · Undo" for 6 s — nothing is sent before; Undo sends nothing.
              gh-s1-money-tab (glitch hunt 12-07, C9): in the page's notices, so Undo stays in sight on every tab while the 6 s run. */}
          {model.takingOut ? <TakingOut onUndo={actions?.onTakeOutUndo} /> : null}
          {model.notice && (
            <Banner
              tone={model.notice.tone}
              title={noticeSay(model.notice.words)}
              action={
                model.notice.door || actions?.onDismissNotice ? (
                  <>
                    {/* F-OP-121: the door a notice offers (Pack and ship it in Warehouse ›) */}
                    {model.notice.door && (
                      <Button size="sm" asChild>
                        <Link href={model.notice.door.href}>{noticeSay(model.notice.door.words)}</Link>
                      </Button>
                    )}
                    {actions?.onDismissNotice && (
                      <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                        {t('common.dismiss')}
                      </Button>
                    )}
                  </>
                ) : undefined
              }
            >
              {/* F-OS-204: where the customer sees it, what they were told (no e-mail by default). */}
              {model.notice.told ? noticeSay(model.notice.told) : null}
              {/* gh-s1-ask-links (glitch hunt B1): the ask's link, once, when no e-mail carried it. */}
              {model.notice.linkOnce ? <LinkOnce url={model.notice.linkOnce} /> : null}
            </Banner>
          )}
          {/* The mail with the confirmation waits, or did not go: where the confirmation is said, and on Overview. */}
          {model.tab === 'overview' || model.tab === 'changes' ? mailState : null}
          {/* B-TH-256: the result of an Accept / Decline of a re-promise. */}
          <LinksSaid model={model.links} actions={actions?.links} />
          {model.depth && <DepthNotice model={model.depth} actions={actions?.depth} />}
          {order.status === 'CANCELLED' && notMoney && <Banner tone="danger" title={t('record.cancelled', { reason: order.cancelReason ?? '—' })} />}
          {/* F-OO-111 (BC-1, Owner D5): on Overview the deposit and the yes banners step back — section 1's strips say the same with the
              same doors (one place per fact); on every other tab they stay. Every band tag stays.
              owr-s2-42 (item 1, look round 8 r10; prototype rec.js orderBody "ONE notice, and only on Overview"): on the real page (the flow's
              face) no deposit banner over a tab either — Overview's deposit strip and the Money tab (its dot, its answer line) say it with the
              same doors; this was the "1 more notice" fold over Lines. The older face keeps them on every tab but Overview and Money. */}
          {/* B-TH-256: a compliance gate still blocks a work order or a shipment of this order (the gate's own words).
              owr-s2-27 (look round 3 M-48; the design draws no notice above a tab's sections): on the real page (the flow's face) the notice
              stands on Overview only — Production › Problems & holds lists the same gates as rows (GateRows), one place per tab. */}
          {!model.flow || model.tab === 'overview' ? <GateNotices model={model.links} prefix={model.prefix} /> : null}
          {/* B-W2b-323: the yes the order waits for. */}
          {/* F-OP-101: the approver decides it here (the order read's open yes). */}
          {/* owr-s2-39a (S1's look L9 / r10; prototype rec.js orderBody: "ONE notice, and only on Overview" — every other tab starts with its own
              answer line): on the real page (the flow's face) the yes the order waits for is not a banner over Lines, Production…; Overview's
              "Where it is now" strip says it with the same doors (F-OO-111), Changes › Waiting and Agreement say it too ("Waits for the customer
              to accept"); the design's band chip is the DESIGN's state ("Waits for the customer's approval", BandTags DESIGN_WAITS). */}
          {model.depth && notOverview /* F-OO-111 */ && !model.flow && <WaitingBanner model={model.depth} actions={actions?.depth} prefix={model.prefix} yes={{ approvals: order.openApprovals, busy: model.busy }} onYes={actions?.yes} />}
          {/* F-SA-243: after an answer the window's own notice; "<Customer> asks: … · Answer…" and "Change of hh:mm: N steps need a
              decision · Open" (only while a row asks this reader) — one banner place, the most serious first. */}
          {model.requestDoor && <RequestDoorNoticeBanner door={model.requestDoor.parts} />}
          {/* owr-s2-41 step 4 (BASE's answer 2026-12-01 09:36; prototype rec.js:86-87 orderBody "ONE notice, and only on Overview"): on the
              real page (the flow's face) "<Customer> asks: … · Answer…" stands on Overview only — Changes › Waiting lists the same
              request with its Answer… door (the amber strip over the Waiting card went); the older face keeps it on every tab. */}
          {!model.flow || model.tab === 'overview' ? <RequestBandNotices order={order} model={model} /> : null}
          {/* B-W2b-368: the made-to-measure units the order waits for, each with its factory review. */}
          {model.reviewBanner}
          {/* owr-s2-42 (item 1, look round 8 r10; prototype rec.js orderBody "ONE notice, and only on Overview" — every other tab starts with
              its own answer line): on the real page (the flow's face) "Waiting for the customer to accept the change · Amended · rev n" stands
              on Overview only; Changes › Agreement says it on its own tab. The older face keeps it on every tab.
              owr-s2-44 (item 1, look round 9 r10): not on Overview either — the design's office draws no notice for it (rec.js:88-89: the
              office's notices are only "The customer asks for N changes" and "This order came as text"; :88's accept note is the PORTAL's),
              and its office band no chip (rec.js:81). The office says the wait where the design does: Overview's Asks & changes row
              ("The changed order waits for the customer to accept it", rec.js:510 — the open REVISED_ORDER ask's row) and Changes ›
              Agreement (rec.js:579-588, from reapprovalNeededAt). The older face keeps it on every tab. */}
          {order.reapprovalNeededAt && !isFinal(order) && !model.flow && (
            <Banner
              tone="warning"
              title={t('record.reapproval')}
              action={
                order.amendments.count > 0 && order.amendments.latestRevision !== null ? (
                  <Button size="sm" variant="quiet" asChild>
                    <TabLink href={`${tabHref(recordHref, 'changes', search)}#confirmation` /* F-OP-210 · F-OC-203: the Customer's agreement */}>{t('record.amended', { revision: order.amendments.latestRevision })}</TabLink>
                  </Button>
                ) : undefined
              }
            />
          )}
          {/* B-TH-256: planning proposes new dates: Accept / Decline (orders.manage, never the proposer), "Tell the customer" only ticked. */}
          {/* F-PT-201: on Production the proposals live in Dates & plan (Accept / Decline… there); on every other tab here. */}
          {model.tab !== 'production' && <RePromiseNotices model={model.links} actions={actions?.links} />}
          {model.changed && (
            <Banner
              tone="info"
              title={model.changed.by ? t('record.changedBy', { name: model.changed.by, time: formatTime(model.changed.at, { locale }) }) : t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
              action={
                <Button size="sm" onClick={() => actions?.onReload?.()}>
                  {t('record.reload')}
                </Button>
              }
            />
          )}
          {order.status === 'CLOSED' && notMoney && <Banner tone="info" title={order.closedAt ? t('record.closed', { date: formatDate(order.closedAt, { locale }) }) : t('record.closedNoDate')} />}
          {/* F-OP-303 (walk #6): only for a reader who can change nothing here (shipping, invoices, a quote copy … counted too). */}
          {/* owb-of-lm12 (B9/B10; prototype: the designer's order page has no read-only notice — her scope is the order she is on) */}
          {readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold }) && !isFinal(order) && !model.can.viewOwn && <Banner tone="info" title={t('record.readOnly')} />}
        </RecordNotices>

        <div className="fw-so-main">
          {model.tab === 'overview' && <OverviewTab order={order} model={model} actions={actions} customFields={customFields /* F-OO-211 */} />}
          {model.tab === 'lines' && <LinesTab order={order} model={model} actions={actions} />}
          {/* F-SA-230 / F-SA-234 / F-SA-235: Production — the work orders with the order's own pieces, the dates and milestones (#dates),
              holds, quality & problems, the specs in force (the tech pack), the customer's materials. */}
          {model.tab === 'production' && (
            <div className="fw-so-merged">
              <ProductionTab order={order} model={model} actions={actions} />
            </div>
          )}
          {/* F-SA-230 / F-SA-236: Changes — one newest-first story: waiting on us / on the customer, the confirmation and the customer's
              yes (#confirmation), the history, what can still change. */}
          {model.tab === 'changes' && <ChangesTab order={order} model={model} actions={actions} />}
          {/* F-OM-101: Money — the answer line, then Totals · Payments (the one plan) · Invoices & credit notes · Price check · Margin. */}
          {model.tab === 'money' && <MoneyTab order={order} model={model} actions={actions} />}
          {/* F-SA-230: Shipments — left to ship, shipments, deliveries, complaints & returns; the money is on Money. */}
          {model.tab === 'shipments' && <ShipmentsTab order={order} model={model} actions={actions} />}
          {/* F-SA-237: Files — every file of the order by where it comes from (the thread's Files window draws the same body). */}
          {model.tab === 'files' && <FilesTab order={order} model={model} actions={actions} />}
        </div>
        </WaitActsContext.Provider>
        </BandDoorsContext.Provider>
      </RecordFrame>

      <OrderDialogs order={order} model={model} actions={actions} />
      {/* owb-of5 step 1: the band's ONE act opens S3's window (the base's stubs, mounted once for the page). */}
      <OrderActWindows open={actOpen} onClose={() => setActOpen(null)} companyId={order.companyId} orderId={order.id} onPrintStarted={actions?.onPrintStarted} {...(actions?.onReload ? { onDone: actions.onReload } : {})} deliver={step.kind === 'deliver' && step.shipmentId ? { shipmentId: step.shipmentId, onChanged: actions?.onReload, onMarkDelivered: () => actions?.shipmentsTab?.onAct?.(step.shipmentId as string, 'delivered') } : null} />
      {/* owr-buildc-f5 (row 12): over a carrier's labels the server asks why — the Shipments tab's own delivered window opens wherever the
          band's "The carrier says: delivered" was pressed (on Shipments its row draws it). */}
      {model.tab !== 'shipments' ? (model.shipmentDoor ?? null) : null}
      {/* owr-s2-f3 (rows 5, 16): a waiting row's Print again… (S3's ONE window, the order's: every page and card ticked) and the design
          desk's "Done — tell the worker", mounted once for the page. */}
      <PrintAgainWindow open={againOpen} onClose={() => setAgainOpen(false)} companyId={order.companyId} orderId={order.id} />
      {/* N16 (Session 3): Move to a step… — the ONE window (the ⋯ opens it), mounted once for the page. */}
      {stepOpen && (
        <StepWindow
          open
          onClose={() => setStepOpen(false)}
          orders={[{ id: order.id, number: order.number, status: order.status, version: order.version, hand: order.stepByHand?.step ?? null, subject }]}
          customers={order.party ? [customerNameOf(order.party)] : []}
          prefix={model.prefix}
          onDone={(words) => {
            setStepOpen(false)
            toast(words, 'success')
            actions?.onReload?.()
          }}
        />
      )}
      {backOpen ? <TakeBackWindow orderId={order.id} number={order.number} onClose={() => setBackOpen(false)} onDone={() => actions?.onReload?.()} /> : null}
      {confirmOpen ? (
        <ConfirmWaitingWindow
          orderId={order.id}
          subtitle={[orderTitleWith(order.number, subject), order.party ? customerNameOf(order.party) : null].filter(Boolean).join(' · ')}
          requested={order.requestedDate ?? null}
          onClose={() => setConfirmOpen(false)}
          onConfirmed={() => actions?.onReload?.()}
        />
      ) : null}
      <FloorDoneWindow model={model.floorAsks} actions={actions?.floorAsks} />
      {/* N14 (owner round 2026-12-17, Session 3): "Things that wait" — the ONE window, mounted once for the page. */}
      {model.page ? (
        <WaitsWindow
          model={{ open: model.page.waits.open, side: 'office', order: order.number, subject, other: model.page.waits.other, waits: model.page.waits.rows }}
          actions={{ onClose: model.page.waits.onClose, doors: model.page.waits.doors, ...(model.page.waits.onAllChanges ? { onAllChanges: model.page.waits.onAllChanges } : {}) }}
        />
      ) : null}
      {/* F-OM-101 / 201: the payment plan's windows (Waive…, Open for payment, every hand act, Undo this payment…), mounted ONCE for the
          page — the GateDialogs pattern. */}
      <MoneyDialogs order={order} model={model} actions={actions} />
      {/* F-OO-111 (W07's follow-up): Record a shipment made elsewhere… — its container's dialog while open, mounted ONCE for the page, so
          the band's ⋯ item opens it on every tab (Overview's More ▾ and the Shipments card head open the same one). */}
      {model.elsewhere?.dialog}
      {/* F-OL-04: a line's options window (the line ⋯ of Lines and of Overview open it), mounted once for the page. */}
      {model.linesTab?.options}
      {/* F-OL-07: leaving the order by an in-app link with changes not saved asks first — on every tab, once for the page. */}
      <LeaveConfirm tab={model.linesTab} actions={actions?.linesTab} />
      {/* F-OP-101: Refuse… of an open yes (the page's one dialog slot). */}
      {model.dialog?.kind === 'refuseYes' && <RefuseYesDialog order={order} model={model} actions={{ onDialog: () => actions?.onDialog?.(null), yes: actions?.yes }} />}
      {/* F-SA-243: the ONE review window (Home › Approvals' own) opened on this page from its doors; Esc returns to the same tab. */}
      {model.requestDoor && <RequestDoorWindow door={model.requestDoor.parts} />}
      {model.depth && <DepthDialogs order={order} model={model.depth} actions={actions?.depth} prefix={model.prefix} />}
      {/* owr-s1-32 (the full list's row 2): "Zoom…" from the file viewer — the design's big page window at that design page, any tab. */}
      {model.zoomAt && model.mockupPages ? <ZoomPage pagesRead={model.mockupPages} fileId={model.zoomAt} onClose={() => actions?.onZoomClose?.()} /> : null}
      {/* F-OP-116: the work-order rows' dialogs, once for the page (a row's ⋯, the waiting list's "Lift the customer's pause…"), and
          the ONE decide window of a work-order change (Approvals' own; opened by the page's state, Esc returns here). */}
      {model.workOrderActs && <WorkOrderActsDialogs model={model.workOrderActs} actions={actions?.workOrderActs} />}
      {/* F-OP-102 (F-OP-112): Make work orders… — the band's primary, the ⋯ and Production's card open the one dialog here. */}
      {/* op-fx4: the dialog is production's (useT('production')): the page brings that catalogue with it, as ProductionTab does —
          without it the dialog showed its keys (new.title, new.create). */}
      {model.makeWorkOrders?.dialog && (
        <WithMessages namespaces={['production']}>
          <NewWorkOrderDialog model={model.makeWorkOrders.dialog} can={model.makeWorkOrders.can} actions={actions?.makeWorkOrders?.dialog} />
        </WithMessages>
      )}
      {model.orderChanges?.review && (
        <WorkOrderChangeReview
          review={model.orderChanges.review}
          prefix={model.prefix}
          offline={model.liveState === 'offline'}
          busy={model.orderChanges.busy}
          nav={{ ids: (model.orderChanges.list?.value ?? []).filter((change) => change.status === 'PROPOSED').map((change) => change.id), onOpen: actions?.orderChanges?.onOpen }}
          actions={actions?.orderChanges}
        />
      )}
      <DeclineDialog model={model.links} actions={actions?.links} />
      {/* F-PT-202: Planning's own gate dialogs and a step's window (MilestoneDialog), mounted ONCE for the page — Overview › Next dates
          and Production › Dates & plan open the same ones (use-gate-acts' one-order model). */}
      {model.gateActs && (model.gateActs.dialog || model.gateActs.controls.open) ? <GateWindows model={model.gateActs} actions={actions?.gateActs} /> : null}
      {/* F-SA-230: the production lane's own dialogs, mounted as they are. */}
      {model.people?.assign && <AssignSupervisorDialog model={model.people.assign} actions={actions?.people?.assign} />}
      {model.people?.note && <NoteDialog model={model.people.note} actions={actions?.people?.note} />}
      {/* W1 browser repair: no labels here — ds-parts' StepUpModal takes the DS words itself (this page loads no ds-words catalogue). */}
      <StepUpModal
        open={model.stepUp.open}
        title={t('stepUp.title')}
        sentence={model.stepUp.sentence ? t(model.stepUp.sentence) : ''}
        busy={model.stepUp.busy}
        error={model.stepUp.problem ? t(model.stepUp.problem) : null}
        onSubmit={(code) => actions?.onStepUpSubmit?.(code)}
        onClose={() => actions?.onStepUpCancel?.()}
        confirmLabel={t('stepUp.confirm')}
      />
    </>
  )
}

const ordersHref = (prefix: string) => `${prefix}/sales/orders`

/** F-PT-202: Planning's dialogs in Planning's own words (its catalogue), for the page's one gate model (exported for its tests). */
export function GateWindows({ model, actions }: { model: MilestonesModel; actions?: MilestonesActions }) {
  return (
    <WithMessages namespaces={[PLANNING]}>
      <GateWindowsInner model={model} actions={actions} />
    </WithMessages>
  )
}

function GateWindowsInner({ model, actions }: { model: MilestonesModel; actions?: MilestonesActions }) {
  const p = useT(PLANNING)
  const locale = useLocale()
  return (
    <>
      <GateDialogs model={model} actions={actions} words={{ t: p, locale }} />
      <MilestoneDialog model={model} actions={actions} words={{ t: p, locale }} />
    </>
  )
}

/** owb-of-lm2 (prototype rec.js recTabs: "a zero is not shown"): with the flow's reads a tab with nothing to count shows no number. */
function zeroHidden(flow: 'flow' | null, count: number | null): number | null {
  return flow && count === 0 ? null : count
}

/** F-OP-102: hands the frame around the page to the band's ⋯ (its items are made outside the frame's context); draws nothing. */
function FrameBridge({ into }: { into: { current: RecordFrameState | null } }) {
  const frame = useRecordFrame()
  into.current = frame
  return null
}

/**
 * A tab's part while it loads, or when its read failed (never drawn as empty): with Try again.
 * F-CO-K1 (settle S2): the card is the shared overview kit's `CardState`, which takes WORDS — this is the order's adapter: it says the
 * problem's KEY in the order's own words and hands them on (the kit says "Loading…", "Couldn't load…" and "Try again" itself).
 */
export function PartState({ problem, onRetry, label }: { problem: string | null; onRetry?: () => void; label: string }) {
  const t = useT('orders')
  return <CardState part={label} problem={problem ? t(problem) : null} onRetry={onRetry} />
}

/** owr-s2-16 (prototype office.js officeNext): the band act's icon — Print and start the work… a printer, Ship… and Send on a truck, It arrived a warehouse. */
const BAND_ACT_ICON = { printStart: Printer, ship: Truck, arrived: Warehouse, sendOn: Truck, deliver: CheckCheck /* owr-buildc-f5 (row 12): the design's `checks` */ } as const
function BandActIcon({ kind }: { kind: keyof typeof BAND_ACT_ICON }) {
  const Icon = BAND_ACT_ICON[kind]
  return <Icon size={14} aria-hidden />
}
