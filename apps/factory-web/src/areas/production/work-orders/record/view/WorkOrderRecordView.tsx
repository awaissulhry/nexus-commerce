'use client'

import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { Clock, FileX, PackageCheck, PauseCircle, ShieldOff, Unlock, Zap } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useScopedT, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { WorkOrder } from '../../../_shared/api'
import { DOCK_DEFAULT, mayCancel, nextStep, openChecks, RECORD_TABS, STATUS_TONE, type RecordTab } from '../../../_shared/model' // F-OP-316: DOCK_DEFAULT
// ---- F-PR-06: the tabs 7 → 6 — Cutting & bundles (one tab; the Cut record merged in), Operations & WIP (one table) ----
import { CuttingTab } from '../../cutting/view/CuttingTab'
import { cuttingTabCount } from '../../cutting/model'
import { OperationsTab } from '../../progress/view/OperationsTab'
// ---- end F-PR-06
import type { WorkOrderRecordActions, WorkOrderRecordModel } from '../record-model'
import { RecordDialogs } from './Dialogs'
import { DAILY_NAMESPACE, holdHeld, holdReasonWords, /* F-PR-05b */ plainHoldsOf, plainHoldWords, releaseTargetHeld, releaseTargetOf } from '../../daily/model'
import { DailyDialogs } from '../../daily/view/DailyDialogs'
import { say } from '../../daily/view/DailyParts'
import { MaterialsTab } from './MaterialsTab'
import { OverviewTab } from './OverviewTab'
import { QualityTab } from './QualityTab'
import { LabourTab } from '../../labour/view/LabourTab'
import { documentDoors, minutesOf, SHIFT_NAMESPACE, splitHeld } from '../../every-shift/model'
import { SplitDialog } from '../../every-shift/view/SplitDialog'
import '../../../_shared/production.css'
// B-W2b-245: Spec differences and Change request (design pop:wo-diff, pop:wo-change).
import { SpecDialogs } from '../../spec/view/SpecParts'
import { requestHeld, SPEC_NS } from '../../spec/model'
// B-W2b-424: Close work order (design pop:wo-close), its Undo, a closed work order's close and Reopen; the variance at close.
import { CLOSE_NS } from '../../close/model'
import { CloseBanners, CloseParts } from '../../close/view/CloseParts'
import { VarianceAtClose } from '../../labour/variance/view/VarianceAtClose'
// ---- B-TH-265: the work order on RecordFrame (the band in the shell's row, the docked thread, one notice) and "Order files (n)" ----
import { RecordFrame, useRecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { OrderFilesDialog, orderFilesLine, orderThreadLines } from '../order-files/view/OrderFiles' // owr-b-5a: Order files and Order thread as ⋯ lines
// ---- end B-TH-265
// ---- F-PR-05a: the band facts (customer, sales orders and POs, % done, health, waiting on), Report finished as the main step, Preview ----
import { finishHeld } from '../../daily/model'
import { previewHeld, reportFirst, customerFactOf } from '../overview/model'
import { BandCustomer, BandFacts } from './BandFacts' // owr-b-14 (14.1): the customer is the band's words (ref)
// F-PR-21: THE assign dialog (the band's Change…).
import { AssignSupervisorDialog } from '../../../../_shared/production-supervisor/view/AssignSupervisorDialog'
// ---- end F-PR-05a
// F-PR-22: Ask the supervisor (the band's ⋯ and the supervisor fact's Ask) — THE note dialog.
import { NOTES_NS, openHeld } from '../../../_shared/notes/model'
import { NoteDialog } from '../../../_shared/notes/view/NoteDialog'
// owr-b-12 (12.4): the band's picture (the work order's style, the shared part and its walled batch read) and the supervisor's ⋯ line.
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { SUPERVISOR_NS, supervisorFactOf } from '../../../../_shared/production-supervisor/model'
// F-SA-245: the work-order changes waiting on it — ONE band notice, and the ONE decide window (Home › Approvals' too).
import { bandNoticeOf } from '../../../../home/approvals/work-order-changes/model'
import { WorkOrderChangeReview } from '../../../../home/approvals/work-order-changes/view/WorkOrderChangeReview'

export type { WorkOrderRecordActions, WorkOrderRecordModel } from '../record-model'

/**
 * SCR-070 — the work order studio (design production.workorders "Record: Work order"; 00 §2.2; Owner L1: the tabs always in view), on
 * RecordFrame (B-TH-265; the rule of picture 38): the band in the shell's band row (‹ Work orders, "<number> · <style>", ONE status
 * pill, rush, split from, batch number, revision and due date, the site and customers, "Order files (n)"; the next step as the primary
 * — Release → Start → Complete → Close, held with its reason — beside Put on hold / Release the hold; the thread (⌘J); ⋯ Split, Print
 * traveller, the style revision, Change request, Cancel, Copy number and the Keyboard line), the work order's thread docked beside
 * every tab (its own notes, never shareable with a customer, a note may go to the floor; one of its orders' threads picked beside it;
 * Activity's tools in the thread's "⋯", R-ACT), ONE notice in the body column, and the tabs 9 → 7 → 6 (F-PR-06): Overview (release
 * check or frozen spec, facts, the size run with cut / bundled / sewn / finished per cell), Materials (planned and issued, the pick
 * list), Cutting & bundles (SCR-071: Cutting and Bundles as one tab, the Cut record merged in), Operations & WIP (SCR-072, one
 * table), Quality (the one scrap home), Labour & cost. Documents went into the band's ⋯ (R-7), Activity into the docked thread;
 * every old ?tab= keeps working (R-8; ?tab=bundles opens Cutting & bundles). Totals per work order, operation or line only; no money.
 * owr-b-5a (plan § 3 D12, sample band 3): the record frame's design band — the number, its orders and product as its words, ONE pill, the
 * facts as chips, ONE main (Report finished or the next step); the hold, "Order files (n)" and "Order thread" are lines of the ⋯.
 */
// B-TH-265: `thread` is the docked thread (the container's WorkOrderThreads with the office's OfficeRecordThread, or a design case's);
// `printThread` what the print view shows of it.
export function WorkOrderRecordView({ model, actions, thread, printThread, fields }: { model: WorkOrderRecordModel; actions?: WorkOrderRecordActions; thread?: ReactNode; printThread?: ReactNode; /** B-TH-280: the custom fields (Overview & release only). */ fields?: ReactNode }) {
  return (
    <WithMessages namespaces={['production', DAILY_NAMESPACE, SHIFT_NAMESPACE, 'lists', 'records', /* B-W2b-245 */ SPEC_NS, /* B-W2b-424 */ CLOSE_NS, /* F-PR-22 */ NOTES_NS, /* owr-b-12 */ SUPERVISOR_NS]}>
      <WorkOrderRecord model={model} actions={actions} thread={thread} printThread={printThread} fields={fields} />
    </WithMessages>
  )
}

function WorkOrderRecord({ model, actions, thread, printThread, fields }: { model: WorkOrderRecordModel; actions?: WorkOrderRecordActions; thread?: ReactNode; printThread?: ReactNode; fields?: ReactNode }) {
  const t = useT('production')
  const listHref = `${model.prefix}/production/work-orders`
  const loaded = model.workOrder

  if (loaded.status !== 'ready') {
    // Loading, not found, no right, a failed read: the band and its state inside the frame, no thread yet.
    return (
      <RecordFrame
        recordType="WorkOrder"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={null}
        // owr-b-5a (D12): the states before the read draw the same design band (no jump to another band once the work order is read).
        band={{ back: <Link href={listHref}>{t('record.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={260} height={22} /> : t('record.title'), moreLabel: t('record.more'), design: true }}
      >
        <div className="fw-pr-main">
          {loaded.status === 'loading' ? (
            <Card padded aria-busy="true">
              <p className="fw-pr-hint" role="status">
                <Spinner size={14} /> {t('record.loading')}
              </p>
              <div className="fw-pr-stack">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} height={22} />
                ))}
              </div>
            </Card>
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
        </div>
      </RecordFrame>
    )
  }
  return <ReadyRecord workOrder={loaded.value} model={model} actions={actions} thread={thread} printThread={printThread} fields={fields} />
}

function ReadyRecord({ workOrder, model, actions, thread, printThread, fields }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions; thread?: ReactNode; printThread?: ReactNode; fields?: ReactNode }) {
  const t = useT('production')
  const locale = useLocale()
  const recordHref = `${model.prefix}/production/work-orders/${workOrder.id}`
  const step = nextStep(workOrder, model.can, model.check.value, model.wip.value)
  const stepHeld = step.held ? t(step.held.key, step.held.params) : model.busy ? t('held.busy') : null
  // B-W2b-424: Close opens Close work order (planned against actual, a reason beyond the tolerance); the others their confirm.
  const openStep = () => {
    if (step.kind === 'release') actions?.onDialog?.({ kind: 'release' })
    else if (step.kind === 'close') actions?.close?.onOpen?.()
    else if (step.kind) actions?.onDialog?.({ kind: 'move', move: step.kind })
  }

  // Keys: ⌘↵ the next step's dialog (never while typing or inside a dialog). B-TH-265: ⌘J is the record frame's (the thread).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      if (target?.closest('[role="dialog"]') || model.dialog || model.close?.dialog || model.orderFiles?.open || model.health?.dialog || model.daily?.dialog || model.supervisor?.assign || /* F-PR-22 */ model.note?.dialog || /* F-PR-05b */ model.customerCard?.dialog || /* F-SA-245 */ model.changes?.review) return
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter' || typing) return
      // F-PR-05a: ⌘↵ takes the band's primary — Report finished while released garments wait, else the next step.
      if (reportPrimary) {
        if (finishWait) return
        event.preventDefault()
        actions?.daily?.onDialog?.({ kind: 'finish' })
      } else if (step.kind && !stepHeld) {
        event.preventDefault()
        openStep()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const checksOpen = workOrder.status === 'DRAFT' ? openChecks(model.check.value) : 0
  const tabCount = (tab: RecordTab): number | null => {
    if (tab === 'materials') return workOrder.spec.materials.length
    // ---- F-PR-06: Cutting & bundles counts the bundles live on the floor (the cut log is a history: no count of its own).
    if (tab === 'cutting') return cuttingTabCount(model.bundles.value)
    // ---- end F-PR-06
    if (tab === 'operations') return workOrder.spec.operations.length
    if (tab === 'quality') return model.quality?.value?.inspections.length ?? null
    return null
  }
  const tabs: TabItem[] = RECORD_TABS.map((tab) => ({
    id: tab,
    href: `${recordHref}?tab=${tab}`,
    label:
      tab === 'overview' && checksOpen > 0 ? (
        <span className="fw-pr-tablabel">
          {t(`tab.${tab}`)}
          <span className="fw-pr-dot" aria-label={t('tab.problems', { count: checksOpen })} role="img" />
        </span>
      ) : (
        t(`tab.${tab}`)
      ),
    count: tabCount(tab),
  }))

  const stepButton = step.kind ? (
    <Button
      size="sm"
      variant="primary"
      heldReason={stepHeld}
      onClick={openStep}
      aria-keyshortcuts="Meta+Enter Control+Enter"
    >
      {step.kind === 'release' && checksOpen > 0 ? t('step.releaseOpen', { count: checksOpen }) : t(`step.${step.kind}`)}
    </Button>
  ) : null

  // B-W2b-59: Split work order (⋯, held with its reason). B-TH-265: Documents' doors (the traveller, the style revision) in the ⋯ (R-7).
  const ts = useT(SHIFT_NAMESPACE)
  // B-W2b-245: the ⋯ "Change request…".
  const tspec = useT(SPEC_NS)
  const heldWords = useScopedT('production')
  const splitWait = splitHeld(workOrder, model.can)
  // ---- F-PR-05a: while released garments wait to go into stock, Report finished is the band's primary and the next step moves to
  // the ⋯ (first line, held with its reason); "Preview as <customer>" opens its portal as it sees it (partners.preview).
  const tw = useT(DAILY_NAMESPACE)
  const daily = model.daily ?? null
  const finished = daily?.finished?.value ?? null
  const reportPrimary = !!daily && reportFirst(workOrder, finished)
  const finishWait = daily && reportPrimary ? say(tw, finishHeld(workOrder, finished, daily.can)) : null
  const fact = customerFactOf(workOrder)
  const previewWait = model.preview ? previewHeld(fact, model.preview.can, model.preview.busy) : null
  const stepLine: MenuItemDef[] =
    reportPrimary && step.kind
      ? [{ id: 'step', label: step.kind === 'release' && checksOpen > 0 ? t('step.releaseOpen', { count: checksOpen }) : t(`step.${step.kind}`), disabled: stepHeld !== null, ...(stepHeld ? { description: stepHeld } : {}), onSelect: openStep }]
      : []
  const previewLine: MenuItemDef[] = model.preview
    ? [{ id: 'preview', label: t('band.preview', { name: fact.kind === 'customer' ? (model.partiesView ? fact.name : fact.code) : t('band.theCustomer') }), disabled: previewWait !== null, description: previewWait ? t(previewWait.key, previewWait.params) : t('band.previewHint'), onSelect: () => actions?.onPreview?.() }]
    : []
  // ---- end F-PR-05a
  // ---- F-PR-22: Ask the supervisor — an office note on this work order (or its sales orders), each one's supervisor asked; held in
  // words without threads.post. The supervisor fact's "Ask" opens the same dialog.
  const tn = useT(NOTES_NS)
  const askWait = model.note ? openHeld(model.note.can, 1) : null
  const askWaitWords = askWait ? tn(askWait.key, askWait.params) : null
  const askLine: MenuItemDef[] = model.note ? [{ id: 'askSupervisor', label: tn('open.ask'), disabled: askWaitWords !== null, description: askWaitWords ?? tn('open.askHint'), onSelect: () => actions?.note?.onOpen?.() }] : []
  // ---- end F-PR-22
  // ---- owr-b-12 (12.4; the Owner, 2026-11-30: "the supervisor = a plain chip; Change… and Ask move into the ⋯"): the supervisor fact's
  // Change… is a line of the ⋯ (THE assign dialog, held in words without production.brand.manage, as the fact's button was); its Ask is
  // the ⋯'s "Ask the supervisor" already (askLine). None for a work order of no customer order (the fact draws nothing there either).
  const tsv = useT(SUPERVISOR_NS)
  const supervisorLine: MenuItemDef[] =
    model.supervisor && supervisorFactOf(workOrder).kind !== 'none'
      ? [{ id: 'changeSupervisor', label: tsv('fact.changeLine'), disabled: !model.supervisor.can, ...(model.supervisor.can ? {} : { description: tsv('held.noRight') }), onSelect: () => actions?.supervisor?.onOpen?.() }]
      : []
  // ---- end owr-b-12

  // B-W2a-46 (wo-hold "band second action"): Put on hold, or Release the hold while it is held.
  // A notice's key may name its catalogue (`production-work-orders:notice.held`); else it is the area's.
  const notices = useScopedT('production')
  const activeHolds = (daily?.holds?.value ?? []).filter((hold) => hold.status === 'ACTIVE')
  // F-PR-05b: Release the hold opens what the work order is held under — a quality hold (Quality's release, its checks, a fresh
  // code) or a plain hold (lifted here with why, workorders.hold); a hold of another record (an NCR) is that record's to lift.
  const releaseTarget = releaseTargetOf(workOrder, daily?.holds?.value ?? null, daily?.productionHolds?.value ?? null)
  const releaseWait = daily ? say(tw, releaseTargetHeld(releaseTarget, daily.can)) : null
  // owr-b-5a (plan § 3 D12, sample band 3): Put on hold / Release the hold — the band's second action until now — is a line of the ⋯ (the
  // design band keeps ONE main button), held with its words as the button was.
  const holdWait = daily && ['DRAFT', 'RELEASED', 'IN_PROGRESS'].includes(workOrder.status) ? say(tw, holdHeld(workOrder, daily.can, daily.busy)) : null
  const holdLine: MenuItemDef[] = !daily
    ? []
    : workOrder.status === 'ON_HOLD'
      ? [
          {
            id: 'releaseHold',
            label: tw('holds.release'),
            icon: <Unlock size={15} aria-hidden />,
            disabled: releaseWait !== null,
            ...(releaseWait ? { description: releaseWait } : {}),
            onSelect: () => {
              if (releaseTarget.kind === 'quality') actions?.daily?.onDialog?.({ kind: 'releaseHold', holdId: releaseTarget.holdId })
              else if (releaseTarget.kind === 'plain') actions?.daily?.onDialog?.({ kind: 'liftHold', holdId: releaseTarget.holdId })
            },
          },
        ]
      : ['DRAFT', 'RELEASED', 'IN_PROGRESS'].includes(workOrder.status)
        ? [{ id: 'hold', label: tw('holds.put'), icon: <PauseCircle size={15} aria-hidden />, disabled: holdWait !== null, ...(holdWait ? { description: holdWait } : {}), onSelect: () => actions?.daily?.onDialog?.({ kind: 'hold', workOrderIds: [workOrder.id], numbers: [workOrder.number] }) }]
        : []
  // owr-b-5a: "Order files (n)" (the window) and "Order thread" (the order's thread in the dock) — buttons among the band's facts until
  // now — are lines of the ⋯ too; the frame's showThread reaches the lines through FrameDoors (they are built outside the frame).
  const frameDoors = useRef<RecordFrameState | null>(null)
  const filesLine = model.orderFiles ? orderFilesLine(t, model.orderFiles, actions?.orderFiles) : null
  const threadLines = model.orderFiles
    ? orderThreadLines(t, model.threadChoices ?? [], (orderId) => {
        actions?.orderFiles?.onThread?.(orderId)
        frameDoors.current?.showThread?.()
      })
    : []
  const more: MenuItemDef[] = [
    ...stepLine,
    ...holdLine, // owr-b-5a
    ...(filesLine ? [filesLine] : []), // owr-b-5a
    ...threadLines, // owr-b-5a
    ...supervisorLine, // owr-b-12
    ...askLine, // F-PR-22
    { id: 'split', label: ts('split.open'), disabled: splitWait !== null, ...(splitWait ? { description: heldWords(splitWait.key, splitWait.params) } : {}), onSelect: () => actions?.onOpenSplit?.() },
    ...documentDoors(workOrder, model.prefix).map((door) => ({ id: door.id, label: ts(door.label.key, door.label.params), description: ts(door.description.key), href: door.href, target: '_blank' as const })),
    // B-W2b-245 (design pop:wo-change "⋯"): a change to this work order's spec is a change request.
    ...(model.spec ? [{ id: 'changeRequest', label: tspec('wo.changeOpen'), disabled: requestHeld(model.spec.can) !== null, ...(requestHeld(model.spec.can) ? { description: tspec(requestHeld(model.spec.can)!) } : {}), onSelect: () => actions?.spec?.onOpen?.({ kind: 'change' }) }] : []),
    {
      id: 'copy',
      label: t('action.copyNumber'),
      onSelect: () => {
        void navigator.clipboard?.writeText(workOrder.number).catch(() => undefined)
      },
    },
    ...previewLine,
    // Danger last, never beside the primary.
    ...(mayCancel(workOrder, model.can) ? [{ id: 'cancel', label: t('action.cancel'), tone: 'danger' as const, onSelect: () => actions?.onDialog?.({ kind: 'cancel' }) }] : []),
  ]
  // The banner's reason: the hold the work order is held under, in the person's words (else the work order's own reason).
  const heldUnder = releaseTarget.kind === 'plain' || releaseTarget.kind === 'quality' ? releaseTarget.holdId : null
  const plainRecord = releaseTarget.kind === 'plain' ? (plainHoldsOf(daily?.productionHolds?.value ?? null).standing.find((hold) => hold.id === heldUnder) ?? null) : null
  const qualityRecord = releaseTarget.kind === 'quality' ? (activeHolds.find((hold) => hold.id === heldUnder) ?? null) : null
  const recordWords = plainRecord ? (plainRecord.kind === 'BRAND' ? tw('holds.customerPause') : plainHoldWords(plainRecord, daily?.reasons ?? null, locale)) : qualityRecord ? holdReasonWords(qualityRecord.reasonCode, daily?.reasons ?? null, locale) : null
  const holdWords = workOrder.hold ? (recordWords ?? workOrder.hold.reason ?? '—') : null

  // F-SA-245: the changes waiting on it, the oldest first (null: none, or not read).
  const changeBand = bandNoticeOf(model.changes?.waiting ?? null)
  // F-PR-05a: Report finished (moved out of the Bundles tab) while released garments wait; else the next step.
  const reportButton = reportPrimary ? (
    <Button size="sm" variant="primary" heldReason={finishWait} onClick={() => actions?.daily?.onDialog?.({ kind: 'finish' })} aria-keyshortcuts="Meta+Enter Control+Enter">
      <PackageCheck size={14} aria-hidden /> {tw('finished.report', { count: finished?.garments.canReport ?? 0 })}
    </Button>
  ) : null
  // owr-b-5a (plan § 3 D12, sample band 3): the band's ONE main — Report finished while released garments wait, else the next step; the
  // hold went into the ⋯ (holdLine).
  // owr-b-14 (14.1; BASE look B-9): a held main says why in ITS OWN tooltip and aria-description (the DS Button's heldReason), never in
  // words beside it — the design draws no held words in any band (prototype js/*.js draw no `heldtxt`; base.css:122 and :166 only style
  // and hide one). owr-b-12's held words (~260 px) were what sent the main and its ⋯ to a second row at 1440.
  const mainButton = reportButton ?? stepButton
  const primary = mainButton ?? undefined
  // owr-b-5a: the record's plain words after its number — its orders (each a link with orders.view, its customer PO beside it).
  // owr-b-12 (12.4): the product line (style code and name, its colourways) left them for the Overview (Facts: style; the size run).
  const orders = workOrder.orders.filter((order, index) => workOrder.orders.findIndex((other) => other.id === order.id) === index)
  const customer = fact.kind === 'customer' // owr-b-14 (14.1): the ref names the customer before its orders

  return (
    <RecordFrame
      recordType="WorkOrder"
      record={{ type: 'WorkOrder', id: workOrder.id } /* F-OP-212: every ask that names no record is this work order's */}
      personId={model.personId ?? null}
      threadLabel={t('record.dockLabel')}
      thread={thread ?? null}
      printThread={printThread}
      fields={fields /* B-TH-280 */}
      defaultWidth={DOCK_DEFAULT /* F-SA-263; F-OP-316 (order page follow-up 12): one width per viewport on every tab */}
      band={{
        back: <Link href={`${model.prefix}/production/work-orders`}>{t('record.back')}</Link>,
        // owr-b-5a (plan § 3 D12, sample band 3; R2 § 3 F3): the design band — ‹ Work orders · (owr-b-12: its picture ·) the number · its
        // orders in plain words (owr-b-12: the product left for the Overview) · ONE pill · the chips (owr-b-14: the flags only — Late, rush, Mixed customers — and the supervisor as a plain chip; the customer leads the words — ONE row on a PC) · ONE
        // main · ⋯ (the step while Report finished leads, the hold, Order files (n), Order thread, Change the supervisor…, Ask the supervisor, Split,
        // the traveller and the style revision, Change request, Copy number, Preview, Cancel, the shell's Print INSIDE it, the Keyboard
        // line). No Chat drawn for it (the design draws none), no Live (W12).
        title: <span className="fw-pr-title">{workOrder.number}</span>,
        // owr-b-14 (14.1; prototype rec.js:80 the office order band's `ref` = its customer's name, then the order's words): the customer
        // first (a link with parties.view, else its code), then its orders and POs; the design hides the ref on a phone (v2.css:396).
        ref: (
          <span>
            {customer ? (
              <>
                <BandCustomer workOrder={workOrder} model={model} />
                {orders.length > 0 ? ' · ' : null}
              </>
            ) : null}
            {orders.map((order, index) => (
              <span key={order.id}>
                {index > 0 ? ', ' : null}
                {model.can.orders ? (
                  <Link className="fw-pr-link" href={`${model.prefix}/sales/orders/${encodeURIComponent(order.id)}`}>
                    {order.number}
                  </Link>
                ) : (
                  order.number
                )}
                {order.customerRef ? ` ${t('list.po', { po: order.customerRef })}` : null}
              </span>
            ))}
          </span>
        ),
        // owr-b-12 (12.4; BASE look B-9 (2); the design's band rule: the picture before the title, prototype rec.js:80 / prod.js:64 `bandpic`):
        // the work order's style picture through the shared part and its walled batch read (F-SA-283, as the work order list); the same
        // size as the order band's (BandParts `line`; the design's 32 px has no size of the part's). No read given: its placeholder.
        picture: <RecordPicture source="workorder" recordId={workOrder.id} number={workOrder.number} size="line" read={actions?.readPictures} />,
        status: <Pill tone={STATUS_TONE[workOrder.status]}>{t(`status.${workOrder.status}`)}</Pill>,
        meta: (
          <>
            {/* owr-b-14 (14.1; the design's band rule: ONE status + its flags — prototype rec.js:81, ui.js:49): after the pill only flags. Late
                first, as the design's lateFlag (a clock, "Late"; only when late — the due date itself is a fact of the Overview), then rush,
                then Mixed customers and the Owner's plain supervisor chip (BandFacts). */}
            {workOrder.daysLate && workOrder.daysLate > 0 ? (
              <Tag tone="danger">
                <Clock size={11} aria-hidden /> {t('band.late')}
              </Tag>
            ) : null}
            {workOrder.rush && (
              <Tag tone="danger">
                <Zap size={11} aria-hidden /> {ts('rush.word')}
              </Tag>
            )}
            <BandFacts workOrder={workOrder} model={model} />
            {/* owr-b-12 (12.4; BASE look B-9 (1)): split from, batch, revision and site left the chips (ONE row on a PC) — the Overview holds
                them (Facts: style + revision, site, split from, batch before the release; Frozen spec: revision, batch). owr-b-14: % done and
                the due date too (the size run; Facts: Due date). */}
          </>
        ),
        primary,
        more,
        moreLabel: t('record.more'),
        design: true, // owr-b-5a
      }}
    >
      {/* owr-b-5a: the frame's doors for the band's ⋯ lines (Order thread shows the thread through the frame). */}
      <FrameDoors into={frameDoors} />
      <div className="fw-pr-main">
        <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />

        {/* B-TH-265: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
        <RecordNotices>
          {model.notice && (
            <Banner
              tone={model.notice.tone}
              title={notices(model.notice.words.key, model.notice.words.params)}
              action={
                actions?.onDismissNotice ? (
                  <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                    {t('common.dismiss')}
                  </Button>
                ) : undefined
              }
            />
          )}
          {workOrder.status === 'CANCELLED' && <Banner tone="danger" title={t('record.cancelled', { reason: workOrder.cancelReason ?? '—' })} />}
          {workOrder.status === 'ON_HOLD' && workOrder.hold && (
            <Banner tone="danger" title={tw('holds.banner', { reason: holdWords ?? '—', back: tw(`status.${workOrder.hold.fromStatus ?? 'DRAFT'}`) })}>
              {tw('holds.floorRefuses')}
            </Banner>
          )}
          {/* F-SA-245: the work-order change(s) an accepted change of its orders proposed — Open: the decide window on this page. */}
          {changeBand && (
            <Banner
              tone="warning"
              title={tw('changes.notice', { count: changeBand.count, cells: changeBand.first.words.cells, order: changeBand.first.salesOrder.number })}
              action={
                model.changes?.firstHref ? (
                  <Button size="sm" asChild>
                    <Link href={model.changes.firstHref} scroll={false}>
                      {tw('changes.open')}
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          )}
          {model.changed && (
            <Banner
              tone="info"
              title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
              action={
                <Button size="sm" onClick={() => actions?.onReload?.()}>
                  {t('record.reload')}
                </Button>
              }
            />
          )}
          {/* The shell's band says the tab's live state; offline, the page says its figures may be old. */}
          {model.live === 'offline' && <Banner tone="warning" title={t('live.offline')} />}
          {/* B-W2b-424: the Undo after a close; a closed work order's close (who, when, why) with Reopen…. */}
          {model.close ? <CloseBanners workOrder={workOrder} model={model.close} actions={actions?.close} /> : workOrder.status === 'CLOSED' && <Banner tone="info" title={t('record.closed')} />}
          {!model.can.manage && !model.can.release && <Banner tone="info" title={t('record.readOnly')} />}
          {/* F-PR-05a (L8): a work order made before the one-customer rule says so once. */}
          {fact.kind === 'mixed' && <Banner tone="warning" title={t('band.mixedBanner')} />}
        </RecordNotices>

        {model.tab === 'overview' && <OverviewTab workOrder={workOrder} model={model} actions={actions} />}
        {model.tab === 'materials' && <MaterialsTab workOrder={workOrder} model={model} actions={actions} />}
        {/* ---- F-PR-06: Cutting & bundles is ONE tab (an old ?tab=bundles lands here) ---- */}
        {model.tab === 'cutting' && <CuttingTab workOrder={workOrder} model={model} actions={actions} />}
        {/* ---- end F-PR-06 */}
        {model.tab === 'operations' && <OperationsTab workOrder={workOrder} model={model} actions={actions} />}
        {model.tab === 'quality' && <QualityTab workOrder={workOrder} model={model} actions={actions} />}
        {model.tab === 'labour' && (
          <LabourTab
            labour={model.labour}
            prefix={model.prefix}
            workOrderId={workOrder.id}
            draft={workOrder.status === 'DRAFT'}
            onRetry={actions?.onRetryLabour}
            minutes={minutesOf(workOrder, model.wip.value)}
            labourHref={model.can.labour ? `${model.prefix}/production/labour` : null}
            variance={model.variance ? <VarianceAtClose model={model.variance} onRetry={actions?.onRetryVariance} /> : null}
            qualityHref={`${recordHref}?tab=quality` /* F-PR-06: the one scrap value line's door to the scrap home */}
          />
        )}
      </div>

      <RecordDialogs workOrder={workOrder} model={model} actions={actions} />
      {model.split && <SplitDialog workOrder={workOrder} model={model.split} actions={actions?.split} />}
      {daily && <DailyDialogs workOrder={workOrder} daily={daily} actions={actions?.daily} pick={model.pick?.value ?? null} bundles={model.bundles.value} />}
      {/* B-W2b-245 */}
      {model.spec && <SpecDialogs workOrder={workOrder} model={model.spec} prefix={model.prefix} actions={actions?.spec} />}
      {/* B-W2b-424 */}
      {model.close && <CloseParts workOrder={workOrder} model={model.close} actions={actions?.close} />}
      {/* B-TH-265 */}
      {model.orderFiles && <OrderFilesDialog number={workOrder.number} model={model.orderFiles} choices={model.threadChoices ?? []} actions={actions?.orderFiles} />}
      {/* F-PR-21 */}
      {model.supervisor?.assign && <AssignSupervisorDialog model={model.supervisor.assign} actions={actions?.supervisor} />}
      {/* F-PR-22 */}
      {model.note?.dialog && <NoteDialog model={model.note.dialog} actions={actions?.note} />}
      {/* F-SA-245: the decide window; its ‹ › walk the changes waiting on this work order. */}
      {model.changes?.review && (
        <WorkOrderChangeReview review={model.changes.review} prefix={model.prefix} offline={model.live === 'offline'} busy={model.changes.busy} nav={{ ids: (model.changes.waiting ?? []).filter((change) => change.status === 'PROPOSED').map((change) => change.id), onOpen: actions?.changes?.onOpen }} actions={actions?.changes} />
      )}
    </RecordFrame>
  )
}

/**
 * owr-b-5a (D12 sample band 3): the band's ⋯ lines are built outside the frame, so a child of the frame hands them the frame's doors (its
 * showThread for the Order thread lines). Draws nothing.
 */
function FrameDoors({ into }: { into: RefObject<RecordFrameState | null> }): null {
  const frame = useRecordFrame()
  useEffect(() => {
    into.current = frame
  })
  return null
}

/** A tab's part while it loads, or when its read failed (never drawn as empty): with Try again. */
export function PartState({ problem, onRetry, label }: { problem: string | null; onRetry?: () => void; label: string }) {
  const t = useT('production')
  if (problem) {
    return (
      <Card padded>
        <EmptyState
          title={t('part.failed', { part: label })}
          description={t(problem)}
          action={
            onRetry ? (
              <Button size="sm" onClick={onRetry}>
                {t('common.retry')}
              </Button>
            ) : undefined
          }
        />
      </Card>
    )
  }
  return (
    <Card padded aria-busy="true">
      <p className="fw-pr-hint" role="status">
        <Spinner size={14} /> {t('part.loading', { part: label })}
      </p>
    </Card>
  )
}

/** A tab that shows nothing before the release (the floor cuts, bundles and scans a released work order). */
export function NotReleased({ what }: { what: string }) {
  const t = useT('production')
  return (
    <Card padded>
      <EmptyState title={t('part.notReleased.title')} description={t('part.notReleased.body', { what })} />
    </Card>
  )
}
