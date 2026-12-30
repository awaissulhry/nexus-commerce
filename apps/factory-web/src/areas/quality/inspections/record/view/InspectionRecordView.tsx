'use client'

import { basketNameOf } from '../../../../../lib/production/basket-name'
import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { ExternalLink, FileText, PenLine, Undo2 } from 'lucide-react'
import { GateExplainer } from '@nexus/ui/components/GateExplainer/index'
import { Banner, EmptyState, SummaryTable, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, SegmentedControl, Spinner, Tag } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { TypedInput } from '../../../../../lib/typed-cell/TypedInput'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { StepUpState } from '../../../_shared/hooks'
import { evidenceAddress } from '../../../_shared/model'
import { dash, Facts, NoticeBanner, Section } from '../../../_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { RecordTabs } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { DefectBody, FinalCell, Inspection } from '../../api'
import { AssignDialog } from '../../view/AssignDialog'
import {
  assignedWords,
  checklistCounts,
  checklistGroups,
  dueState,
  recordAbilities,
  savedDefectIds,
  releaseFromThis,
  releaseHeld,
  releaseLabel,
  releaseMax,
  resultNow,
  reversedOf,
  secondPersonKeys,
  statusOf,
  whereKey,
  whoKey,
  type InspectionRecordModel,
  type PlanDraft,
  type RecordDialog,
  type RecordTab,
  type ReleaseDraft,
  type SignDraft,
} from '../../model'
import { CancelModal, PlanModal, ReleaseModal, resultReasons, SignModal } from './dialogs'
import { DefectsTab } from './DefectsTab'
// B-W2b-127: the W2b parts of the record — Sample & AQL, Measurements, the plan's checks, the serial and batch check, the photo
// set, Amendments with Amend signed result, the report window, the release gate as GateExplainer.
import type { ChartPoint, ResultBody } from '../../depth/api'
import { amendHeld, gateChecks, planRecordHeld, reportAddress, signHoldsOf } from '../../depth/model'
import { DepthMessages, DepthStepUp, useDepthT, useSay } from '../../depth/parts'
import type { ProfileDraft } from '../../depth/use-final-depth'
import { AmendmentsSection, type AmendmentsActions } from '../../depth/view/AmendmentsSection'
import { AqlTab } from '../../depth/view/AqlTab'
import { MeasurementsTab } from '../../depth/view/MeasurementsTab'
import { IdentitySection, PlanChecks } from '../../depth/view/PlanChecks'
import { PhotoSet } from '../../depth/view/PhotoSet'
import { sized } from '../../../../../lib/size'

/** B-W2b-127: the record's W2b state (the container's hooks) and the rights it reads. */
export type RecordDepth = NonNullable<InspectionRecordModel['depth']>

export interface RecordDepthActions extends AmendmentsActions {
  onUnit?: (unit: number) => void
  onAnswerResult?: (body: ResultBody) => void
  onMeasure?: (point: ChartPoint, unit: number, text: string) => void
  onChartPage?: (from: number) => void
  onChartSize?: (size: string) => void
  onCreateDefect?: (point: ChartPoint, unit: number, words: string) => void
  onRetrySheet?: () => void
  onRetryAql?: () => void
  onOpenProfile?: () => void
  onProfileDraft?: (draft: ProfileDraft | null) => void
  onSaveProfile?: () => void
}
import '../../inspections.css'

export interface InspectionRecordActions {
  onDialog?: (dialog: RecordDialog | null) => void
  onAnswer?: (code: string, change: { ok?: boolean | null; note?: string | null }) => void
  onSignDraft?: (draft: SignDraft) => void
  onSign?: () => void
  onReleaseDraft?: (draft: ReleaseDraft) => void
  onRelease?: () => void
  onPlanDraft?: (draft: PlanDraft) => void
  onSavePlan?: () => void
  // W2a (B-W2a-67): Defects & photos, Assign inspector, Place hold, Create NCR.
  onLines?: (lines: readonly DefectBody[]) => Promise<boolean>
  onPhoto?: (index: number, photo: Blob) => void
  onRetryDefects?: () => void
  onDismissDefects?: () => void
  onAssign?: () => void
  onAssignValue?: (value: string) => void
  onAssignSave?: () => void
  onAssignClose?: () => void
  onPlaceHold?: () => void
  onRaiseNcr?: () => void
  /** B-W2b-17: the defect lines picked on Defects & photos, and "Create NCR from N defects" (their saved ids). */
  onPickDefects?: (keys: readonly string[]) => void
  onRaiseNcrFrom?: (defectIds: readonly string[]) => void
  onCancelReason?: (reason: string) => void
  onCancel?: () => void
  onReload?: () => void
  onRetryFinal?: () => void
  onDismissNotice?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
  /** B-W2b-127. */
  depth?: RecordDepthActions
}

const TAB_KEYS: Record<RecordTab, string> = { checks: 'record.tab.checks', aql: 'tab.aql', measurements: 'tab.measurements', defects: 'record.tab.defects', decision: 'record.tab.decision' }
/** The tabs whose words are this step's catalogue. */
const DEPTH_TABS: ReadonlySet<RecordTab> = new Set(['aql', 'measurements'])

/**
 * SCR-076 the inspection record (design quality.inspections "Inspection" record, 00 §2.2): the DESIGN band of the shared record frame
 * (owr-b-6b, D12; prototype ui.js:164-168 bandHTML: ‹ Inspections · "Final inspection <label>" · ONE pill — its state — · at most 2
 * flags (owr-b-22b: amended, overdue) · ONE main by state — Sign result while
 * open, Release to ship once passed — · ⋯ Assign, Place hold, Create NCR, Evidence trail, Amend, the report and its share link,
 * Cancel, Copy, the shell's Print, the Keyboard line with the record's own keys first), the link tabs Checks & results (the plan, the 12 checks answered per row with their save
 * state, the defects, and "Result now" with the rule in words and the maker check) and Decision & signature (the
 * result and its signature, who signs and why, the release per cell with the gate in words, this inspection's
 * releases). Fetches nothing: InspectionRecord.tsx reads and writes. Activity is absent: an inspection has no record
 * thread yet (the API's thread resolvers do not name it).
 */
export function InspectionRecordView({ model, actions, stepUp, alone, amendAlone }: { model: InspectionRecordModel; actions?: InspectionRecordActions; stepUp?: StepUpState; /** Beside one's own garments that nobody else could check (lib/alone/Alone). */ alone?: ReactNode; /** Their own correction that nobody else could sign (lib/alone). */ amendAlone?: ReactNode }) {
  return (
    <DepthMessages>
      <Record model={model} actions={actions} stepUp={stepUp} alone={alone} amendAlone={amendAlone} />
    </DepthMessages>
  )
}

function Record({ model, actions, stepUp, alone, amendAlone }: { model: InspectionRecordModel; actions?: InspectionRecordActions; stepUp?: StepUpState; alone?: ReactNode; amendAlone?: ReactNode }) {
  const t = useT('quality')
  const td = useDepthT()
  const say = useSay()
  const locale = useLocale()
  const { read, can } = model
  const inspection = read.inspection
  const depth = model.depth ?? null
  const onPlan = inspection.planVersion !== null
  const sheet = depth?.final.sheet ?? null
  const w1Abilities = recordAbilities(read, can)
  // B-W2b-127: on a plan the checklist is the plan's results (W1's twelve rows do not hold its signature): the sheet's facts do.
  const planHolds = onPlan && sheet?.value && inspection.status === 'OPEN' ? signHoldsOf(sheet.value, locale) : []
  const planSignHeld = !onPlan ? null : w1Abilities.recordHeld ? null : read.maker.made ? null : !sheet?.value ? 'checks.held.reading' : sheet.value.result.resultNow === 'PASS' && planHolds.length > 0 ? 'hold.signPass' : null
  const abilities = onPlan ? { ...w1Abilities, signHeld: w1Abilities.recordHeld ?? (read.maker.made ? 'held.maker' : null) } : w1Abilities
  const signHeldWords = planSignHeld ? (planSignHeld === 'hold.signPass' ? td('hold.signPass', { holds: planHolds.map(say).join(' · ') }) : td(planSignHeld)) : abilities.signHeld ? t(abilities.signHeld) : null
  const amendments = depth?.amendments ?? null
  const amended = amendments?.read?.value?.record.amended ?? false
  const signed = inspection.status === 'PASSED' || inspection.status === 'FAILED'
  // The lot's sizes (the work order's cells): the chart measures a point the plan does not size in the one picked.
  const chartSizes = [...new Set((model.final.value?.cells ?? []).map((cell) => cell.size))]
  const dialog = model.dialog ?? null
  const open = (next: RecordDialog | null) => actions?.onDialog?.(next)
  const status = statusOf({ status: inspection.status, overridden: inspection.overridden, onHold: false, reversed: 0 })
  const base = `${model.prefix}/quality/inspections/${encodeURIComponent(inspection.id)}`
  const final = model.final.value
  const fromThis = final?.inspectionId === inspection.id
  const releasableCells = fromThis ? (final?.cells ?? []).filter((cell) => cell.releasable > 0) : []
  const evidence = evidenceAddress(model.prefix, { batch: read.workOrder.batchNumber })
  // owr-ov-d (BLOCKS D9, D11): the cells as this inspection releases them (an OPEN or FAILED one's room worked out here, for who may).
  const release = final ? releaseFromThis(final, inspection, can) : null
  const releaseCell = dialog?.kind === 'release' ? ((release?.cells ?? final?.cells ?? []).find((cell) => cell.workOrderSizeId === dialog.workOrderSizeId) ?? null) : null

  // s: Sign result (when it may be signed); the record's own keys skip fields, menus and dialogs.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || dialog) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="radiogroup"]') || target.isContentEditable)) return
      if (event.key === 's' && !signHeldWords && inspection.status === 'OPEN') {
        event.preventDefault()
        open({ kind: 'sign' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const primary =
    inspection.status === 'OPEN' ? (
      <Button size="sm" variant="primary" onClick={() => open({ kind: 'sign' })} heldReason={signHeldWords}>
        <PenLine size={14} aria-hidden /> {t('record.sign')}
      </Button>
    ) : inspection.status === 'PASSED' && releasableCells.length > 0 ? (
      <Button size="sm" variant="primary" asChild>
        <Link href={`${base}?tab=decision`}>{t('record.releaseToShip')}</Link>
      </Button>
    ) : null
  const assignHeldKey = !can.inspectionsRecord ? 'assign.held.noRight' : inspection.status !== 'OPEN' ? 'assign.held.notOpen' : null
  const holdHeldKey = !can.holdsPlace ? 'held.noHoldPlace' : null
  const ncrHeldKey = !can.ncrRaise ? 'raiseNcr.held.noRight' : null
  const menu: MenuItemDef[] = [
    { id: 'assign', label: t('assign.menu'), onSelect: () => actions?.onAssign?.(), disabled: assignHeldKey !== null, description: assignHeldKey ? t(assignHeldKey) : undefined },
    { id: 'hold', label: t('row.placeHold'), onSelect: () => actions?.onPlaceHold?.(), disabled: holdHeldKey !== null, description: holdHeldKey ? t(holdHeldKey) : undefined },
    { id: 'ncr', label: t('row.createNcr'), onSelect: () => actions?.onRaiseNcr?.(), disabled: ncrHeldKey !== null, description: ncrHeldKey ? t(ncrHeldKey) : undefined },
    { id: 'sep0', separator: true },
    ...(evidence
      ? [{ id: 'evidence', label: t('record.evidence'), href: evidence, target: '_blank' as const, icon: <ExternalLink size={14} aria-hidden /> }]
      : [{ id: 'evidence-none', label: t('record.evidence'), disabled: true, description: t('held.noBatch') }]),
    // B-W2b-127 (design pop:ins-amend, tab:qi-report-pdf): Amend signed result, the report and its share link (new tabs).
    ...(depth
      ? (() => {
          const heldKey = amendHeld(amendments?.read?.value ?? null, depth.can)
          const reportHeldKey = signed ? null : 'report.held.notSigned'
          return [
            { id: 'sep-w2b', separator: true },
            { id: 'amend', label: td('amend.menu'), onSelect: () => actions?.depth?.onOpen?.({ kind: 'amend' }), disabled: heldKey !== null, description: heldKey ? td(heldKey) : undefined },
            reportHeldKey
              ? { id: 'report', label: td('row.report'), disabled: true, description: td(reportHeldKey), icon: <FileText size={14} aria-hidden /> }
              : { id: 'report', label: td('row.report'), href: reportAddress(model.prefix, inspection.id), target: '_blank' as const, icon: <FileText size={14} aria-hidden /> },
            reportHeldKey ? { id: 'share', label: td('row.share'), disabled: true, description: td(reportHeldKey) } : { id: 'share', label: td('row.share'), href: reportAddress(model.prefix, inspection.id, { share: true }), target: '_blank' as const },
            { id: 'sep-w2b-end', separator: true },
          ]
        })()
      : []),
    { id: 'cancel', label: t('record.cancel'), onSelect: () => open({ kind: 'cancel' }), disabled: !!abilities.cancelHeld, description: abilities.cancelHeld ? t(abilities.cancelHeld) : undefined },
    { id: 'copy', label: t('row.copyNumber'), onSelect: () => void navigator.clipboard?.writeText(inspection.label) },
    // owr-b-6b (R10): the page's own "Keyboard shortcuts" line left — its keys are the band's `keys`, first in the frame's ONE Keyboard line.
  ]
  const due = inspection.dueAt && (inspection.status === 'OPEN' || inspection.overdue) ? dueState(inspection) : null
  // owr-b-6b (D12, R3, R4) → owr-b-22b (B2/B3; brief owr-b-22, the work order model): ONE pill — the state ("Passed (override)" says an
  // override) — and at most 2 STATE flags, each only while it is true, outlined in its own tone (band-chip.ts), in the list row's order
  // (InspectionsView StatusCell, DueCell): Amended (the version word) and Overdue. The overridden mark, the plan version, the work order,
  // batch, style, who is assigned and the due time left the band: the Checks tab says them (ChecksTab — the plan version in "Sampling
  // plan"; the rest added to "Result now").
  const statusPill = (
    <Pill tone={status.tone} dot className={chipClassOf(status.tone)}>
      {t(status.key)}
    </Pill>
  )
  const meta = (
    <>
      {amended && (
        <Tag tone="info" className={chipClassOf('info')}>
          {td('status.AMENDED')}
        </Tag>
      )}
      {due?.tone === 'danger' && (
        <Tag tone="danger" className={chipClassOf('danger')}>
          {t('due.overdueTag')}
        </Tag>
      )}
    </>
  )

  return (
    <RecordFrame
      recordType="Inspection"
      personId={model.me}
      thread={null}
      threadLabel={t('record.title', { label: inspection.label })}
      band={{
        back: <Link href={`${model.prefix}/quality/inspections`}>{t('record.back')}</Link>,
        // owr-b-28 (28.2b; look B-20, B5): "Final inspection <number>" could not share the phone's first row with "‹ Inspections" (4 rows)
        // — the number is the title, the kind its ONE plain line (the inline check's way: what it is, then where).
        title: inspection.label,
        ref: t('record.kind'),
        status: statusPill,
        meta,
        primary: primary ?? undefined,
        more: menu,
        moreLabel: t('record.more'),
        // The record's own keys (were its ⋯ › Keyboard shortcuts banner), first in the frame's Keyboard window.
        keys: [
          { keys: ['s'], label: t('keys.sign') },
          { keys: ['⌘', '↵'], label: t('keys.save') },
          { keys: ['Tab'], label: t('keys.tabs') },
        ],
        design: true, // owr-b-6b (D12)
      }}
    >
      <RecordTabs ns="quality" tabs={(['checks', 'aql', 'measurements', 'defects', 'decision'] as const).map((tab) => ({ id: tab, label: DEPTH_TABS.has(tab) ? td(TAB_KEYS[tab]) : t(TAB_KEYS[tab]) }))} active={model.tab} tabHref={(tab) => `${base}?tab=${tab}`} />
      <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {model.stale && (
        <Banner
          tone="info"
          title={t('record.stale', { time: model.stale })}
          action={
            <Button size="sm" onClick={() => actions?.onReload?.()}>
              {t('record.reload')}
            </Button>
          }
        />
      )}
      {inspection.status !== 'OPEN' && inspection.status !== 'CANCELLED' && inspection.decidedAt && (
        <Banner tone="neutral" title={t('record.locked', { where: t(whereKey(inspection.inspector, model.me)), date: formatDateTime(inspection.decidedAt, { locale }) })} />
      )}
      {inspection.status === 'CANCELLED' && <Banner tone="neutral" title={t('record.cancelledBanner')} />}
      {model.tab === 'checks' ? (
        <ChecksTab model={model} actions={actions} recordHeld={abilities.recordHeld} signHeld={signHeldWords} planHolds={planHolds.map(say)} alone={alone} />
      ) : model.tab === 'aql' ? (
        <AqlTab
          model={{
            aql: depth?.final.aql ?? null,
            sheet,
            changeHeld: !can.inspectionsRecord ? 'aql.held.noRight' : null,
            profiles: depth?.final.profiles ?? null,
            profileDraft: depth?.final.profileDraft ?? null,
            profileBusy: depth?.final.profileBusy ?? false,
            profileProblem: depth?.final.profileProblem ?? null,
          }}
          actions={{ onRetry: actions?.depth?.onRetryAql, onOpenProfile: actions?.depth?.onOpenProfile, onProfileDraft: actions?.depth?.onProfileDraft, onSaveProfile: actions?.depth?.onSaveProfile }}
        />
      ) : model.tab === 'measurements' ? (
        <MeasurementsTab
          model={{ sheet: onPlan ? sheet : null, marks: depth?.final.marks ?? {}, held: abilities.recordHeld ? 'chart.held.record' : planRecordHeld(sheet?.value ?? null, null), from: depth?.chartFrom ?? 1, defectHeld: abilities.recordHeld ? 'chart.held.defects' : null, sizes: chartSizes, size: depth?.chartSize ?? chartSizes[0] ?? null }}
          actions={{ onSize: actions?.depth?.onChartSize, onMeasure: actions?.depth?.onMeasure, onPage: actions?.depth?.onChartPage, onCreateDefect: actions?.depth?.onCreateDefect, onRetry: actions?.depth?.onRetrySheet }}
        />
      ) : model.tab === 'defects' ? (
        <DefectsTab
          model={model.defects ?? { lines: [], saving: 'idle', library: { value: null, problem: null }, photos: { value: null, problem: null }, photoSrc: {} }}
          cells={final?.cells ?? []}
          sampleSize={inspection.plan.sampleSize}
          held={abilities.recordHeld}
          canRaise={can.ncrRaise}
          saved={savedDefectIds(inspection)}
          dialog={dialog?.kind === 'pick' || dialog?.kind === 'zone' || dialog?.kind === 'photo' ? dialog : null}
          causes={depth?.final.causes ?? null}
          actions={{
            onLines: actions?.onLines,
            onPhoto: actions?.onPhoto,
            onRetry: actions?.onRetryDefects,
            onDismiss: actions?.onDismissDefects,
            onRaiseNcr: () => actions?.onRaiseNcr?.(),
            onSelect: actions?.onPickDefects,
            onRaiseNcrFrom: actions?.onRaiseNcrFrom,
            onDialog: (next) => open(next),
          }}
        />
      ) : (
        <DecisionTab model={model} actions={actions} signHeld={signHeldWords} alone={alone} amendAlone={amendAlone} />
      )}
      {model.tab === 'defects' && <PhotoSet sheet={onPlan ? sheet : null} photoSrc={depth?.final.photoSrc ?? {}} />}

      <SignModal
        open={dialog?.kind === 'sign'}
        inspection={inspection}
        draft={model.signDraft ?? { result: resultNow(inspection).result, overrideReason: '', statement: inspection.notMakerStatement, note: '' }}
        statementNeeded={read.statementNeeded}
        canOverrideChecklist={can.overrideChecklist}
        busy={model.busy}
        problem={dialog?.kind === 'sign' ? model.dialogProblem : null}
        lines={model.dialogLines}
        onDraft={(draft) => actions?.onSignDraft?.(draft)}
        onSign={() => actions?.onSign?.()}
        onClose={() => open(null)}
      />
      <ReleaseModal
        open={dialog?.kind === 'release'}
        cell={releaseCell}
        draft={model.releaseDraft ?? { quantity: '', serialIds: [], note: '' }}
        overridden={inspection.overridden}
        canRelease={model.can.garmentsRelease}
        canPassPapers={model.can.passPapers}
        canReleaseOvers={model.can.releaseOvers}
        from={release?.from ?? null}
        busy={model.busy}
        problem={dialog?.kind === 'release' ? model.dialogProblem : null}
        lines={model.dialogLines}
        onDraft={(draft) => actions?.onReleaseDraft?.(draft)}
        onRelease={() => actions?.onRelease?.()}
        onClose={() => open(null)}
      />
      <PlanModal
        open={dialog?.kind === 'plan'}
        byBasket={(inspection.baskets?.length ?? 0) > 0}
        draft={model.planDraft ?? { lotSize: '', sampleSize: '', inspectionLevel: '', aqlMajor: '', aqlMinor: '', acceptMajor: '', acceptMinor: '' }}
        busy={model.busy}
        problem={dialog?.kind === 'plan' ? model.dialogProblem : null}
        onDraft={(draft) => actions?.onPlanDraft?.(draft)}
        onSave={() => actions?.onSavePlan?.()}
        onClose={() => open(null)}
      />
      <CancelModal
        open={dialog?.kind === 'cancel'}
        reason={model.cancelReason ?? ''}
        busy={model.busy}
        problem={dialog?.kind === 'cancel' ? model.dialogProblem : null}
        onReason={(reason) => actions?.onCancelReason?.(reason)}
        onCancel={() => actions?.onCancel?.()}
        onClose={() => open(null)}
      />
      <AssignDialog state={model.assign ?? null} onValue={(value) => actions?.onAssignValue?.(value)} onSave={() => actions?.onAssignSave?.()} onClose={() => actions?.onAssignClose?.()} />
      {stepUp && <DepthStepUp state={stepUp} onSubmit={(code) => actions?.onStepUpSubmit?.(code)} onCancel={() => actions?.onStepUpCancel?.()} />}
    </RecordFrame>
  )
}

// ---- Checks & results -----------------------------------------------------------------------------------------------------------

function ChecksTab({ model, actions, recordHeld, signHeld, planHolds, alone }: { alone: ReactNode; model: InspectionRecordModel; actions?: InspectionRecordActions; recordHeld: string | null; signHeld: string | null; planHolds: readonly string[] }) {
  const t = useT('quality')
  const td = useDepthT()
  const locale = useLocale()
  const read = model.read
  const inspection = read.inspection
  // owr-b-22b (B3): the facts that left the band, read as the band read them.
  const style = model.style?.value ?? null
  const assigned = assignedWords(inspection.assigned, model.me, true)
  const due = inspection.dueAt && (inspection.status === 'OPEN' || inspection.overdue) ? dueState(inspection) : null
  // B-W2b-127: on a plan the checks are the plan version's (B-W2b-97's sheet); W1's twelve rows stay for W1 inspections.
  const onPlan = inspection.planVersion !== null
  const sheet = model.depth?.final.sheet ?? null
  const rows = model.checklist
  const counts = checklistCounts(rows)
  const editable = recordHeld === null
  const computed = resultNow({ ...inspection, checklist: rows.filter((row) => row.answered).map((row) => ({ code: row.code, ok: row.ok, note: row.note })) })
  const reasons = resultReasons({ ...inspection, checklist: rows.filter((row) => row.answered) })
  const final = model.final.value
  return (
    <div className="fw-q-main-side">
      <div className="fw-q-stack">
        <Section
          id="plan"
          title={t('plan.heading')}
          sub={t('plan.sub')}
          actions={
            <Button size="sm" onClick={() => actions?.onDialog?.({ kind: 'plan' })} heldReason={onPlan ? td('plan.bound') : recordHeld ? t(recordHeld) : null}>
              {t('plan.edit')}
            </Button>
          }
        >
          <Facts
            items={[
              ...(inspection.planVersion ? [{ label: td('plan.label'), value: td('plan.version', { code: inspection.planVersion.code, number: inspection.planVersion.number }) }] : []),
              ...(inspection.codeLetter ? [{ label: td('plan.letter'), value: inspection.codeLetter }] : []),
              { label: t('plan.lot'), value: inspection.plan.lotSize },
              ...(inspection.baskets?.length ? [{ label: t('plan.baskets'), value: inspection.baskets.map((basket) => `${basket.code ? basketNameOf(basket.code) : '–'} (${basket.garments})`).join(', ') }] : []),
              { label: t('plan.sample'), value: inspection.plan.hundredPercent ? t('plan.hundred', { count: inspection.plan.sampleSize }) : inspection.plan.sampleSize },
              { label: t('plan.level'), value: inspection.plan.inspectionLevel },
              { label: t('plan.aqlMajor'), value: t('plan.aqlAccept', { aql: inspection.plan.aqlMajor, accept: inspection.plan.acceptMajor }) },
              { label: t('plan.aqlMinor'), value: t('plan.aqlAccept', { aql: inspection.plan.aqlMinor, accept: inspection.plan.acceptMinor }) },
            ]}
          />
        </Section>
        {onPlan ? (
          <PlanChecks
            sheet={sheet}
            unit={model.depth?.final.unit ?? 1}
            marks={model.depth?.final.marks ?? {}}
            held={recordHeld ? null : planRecordHeld(sheet?.value ?? null, null)}
            prefix={model.prefix}
            onUnit={actions?.depth?.onUnit}
            onAnswer={actions?.depth?.onAnswerResult}
            onRetry={actions?.depth?.onRetrySheet}
          />
        ) : (
        <Section id="checklist" title={t('checklist.heading')} sub={t('checklist.counts', { answered: counts.answered, total: counts.total, failed: counts.failed })}>
          {recordHeld && inspection.status === 'OPEN' && <p className="fw-q-hint">{t(recordHeld)}</p>}
          {checklistGroups(rows).map(({ group, rows: groupRows }) => (
            <div key={group}>
              <h3 className="fw-q-group-title">{t(`checklist.group.${group}`)}</h3>
              <ul className="fw-q-checkrows">
                {groupRows.map((row) => {
                  const value = !row.answered ? 'unset' : row.ok === true ? 'pass' : row.ok === false ? 'fail' : 'na'
                  const saving = model.saving?.[row.code]
                  return (
                    <li key={row.code} className="fw-q-checkrow">
                      <span className="fw-q-cell">
                        <span>{t(`checklist.item.${row.code}`)}</span>
                        {saving && (
                          <span className="fw-q-hint" role="status">
                            {saving === 'saving' ? (
                              <>
                                <Spinner size={10} /> {t('checklist.saving')}
                              </>
                            ) : (
                              t(`checklist.${saving}`)
                            )}
                          </span>
                        )}
                      </span>
                      {editable ? (
                        <SegmentedControl
                          size="sm"
                          ariaLabel={t('checklist.answerFor', { check: t(`checklist.item.${row.code}`) })}
                          value={value}
                          onChange={(next) => actions?.onAnswer?.(row.code, { ok: next === 'pass' ? true : next === 'fail' ? false : null })}
                          options={[
                            { value: 'pass', label: t('checklist.pass') },
                            { value: 'fail', label: t('checklist.fail') },
                            { value: 'na', label: t('checklist.na') },
                          ]}
                        />
                      ) : (
                        <Tag tone={value === 'pass' ? 'success' : value === 'fail' ? 'danger' : 'neutral'}>{t(`checklist.answer.${value}`)}</Tag>
                      )}
                      {editable && row.answered && row.ok === false ? (
                        <TypedInput
                          of={`${row.code}:note`}
                          size="sm"
                          what={t('checklist.noteFor', { check: t(`checklist.item.${row.code}`) })}
                          placeholder={t('checklist.notePlaceholder')}
                          says={row.note ?? ''}
                          failed={saving === 'failed'}
                          onWrite={(text) => actions?.onAnswer?.(row.code, { note: text.trim() || null })}
                        />
                      ) : (
                        <span className="fw-q-hint">{row.note ?? ''}</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </Section>
        )}
        <Section
          id="defects"
          title={t('defects.heading')}
          sub={t('defects.counts', { critical: inspection.counts.critical, major: inspection.counts.major, minor: inspection.counts.minor })}
          actions={
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/quality/inspections/${encodeURIComponent(inspection.id)}?tab=defects`}>{t('defects.openTab')}</Link>
            </Button>
          }
        >
          {inspection.defects.length === 0 ? (
            <p className="fw-q-hint">{t('defects.none')}</p>
          ) : (
            <SummaryTable
              label={t('defects.heading')}
              columns={[t('defects.classLabel'), t('defects.code'), t('defects.quantity'), t('defects.cell'), t('defects.note')]}
              rows={inspection.defects.map((defect) => {
                const cell = final?.cells.find((entry) => entry.workOrderSizeId === defect.workOrderSizeId)
                return {
                  id: defect.id,
                  cells: [
                    <Tag key="c" tone={defect.defectClass === 'CRITICAL' ? 'danger' : defect.defectClass === 'MAJOR' ? 'warning' : 'neutral'}>
                      {t(`defects.class.${defect.defectClass}`)}
                    </Tag>,
                    <span key="d" className="fw-q-code">
                      {defect.code}
                    </span>,
                    defect.quantity,
                    cell ? `${cell.colourwayCode} ${sized(cell.size)}` : '—',
                    dash(defect.note),
                  ],
                }
              })}
              align={[undefined, undefined, 'right']}
              stackOnPhone
            />
          )}
        </Section>
        <IdentitySection sheet={onPlan ? sheet : null} workOrderHref={model.can.workOrdersView ? `${model.prefix}/production/work-orders/${encodeURIComponent(inspection.workOrderId)}?tab=cutting` : null} />
      </div>
      <Section id="now" title={t('result.heading')}>
        {/* owr-b-22b (B3): the inspection's facts that left the band (only the state and its flags stay there): what is inspected, who
            inspects it and by when; an overridden result in words. */}
        <Facts
          items={[
            { label: t('col.workOrder'), value: read.workOrder.batchNumber ? `${read.workOrder.number} · ${t('record.batch', { batch: read.workOrder.batchNumber })}` : read.workOrder.number },
            ...(style ? [{ label: t('evidence.style'), value: `${style.code} ${style.name}` }] : []),
            ...(inspection.status === 'OPEN' ? [{ label: t('col.assigned'), value: t(assigned.key, assigned.params) }] : []),
            ...(due && inspection.dueAt ? [{ label: t('col.due'), value: t(due.key, { at: formatDateTime(inspection.dueAt, { locale }) }) }] : []),
          ]}
        />
        {inspection.overridden && <p className="fw-q-hint">{t('record.overridden')}</p>}
        {onPlan && sheet?.value && inspection.status === 'OPEN' ? (
          <Banner tone={sheet.value.result.resultNow === 'FAIL' ? 'danger' : planHolds.length > 0 ? 'info' : 'success'} title={td(`result.plan.${sheet.value.result.resultNow}`)}>
            <ul className="fw-q-lines">
              <li>{td('checks.now', { answered: sheet.value.checksNow.answered, total: sheet.value.checksNow.outOf, failed: sheet.value.checksNow.failed.length, critical: sheet.value.checksNow.failedCritical.length > 0 ? sheet.value.checksNow.failedCritical.join(', ') : td('checks.criticalNone') })}</li>
              {planHolds.map((hold) => (
                <li key={hold}>{hold}</li>
              ))}
            </ul>
          </Banner>
        ) : (
        <Banner
          tone={inspection.status === 'OPEN' && counts.answered < counts.total ? (computed.result === 'FAIL' ? 'danger' : 'info') : computed.result === 'PASS' ? 'success' : 'danger'}
          title={
            inspection.status === 'OPEN' && counts.answered < counts.total
              ? t(computed.result === 'FAIL' ? 'result.incompleteFail' : 'result.incomplete', { count: counts.total - counts.answered })
              : t(inspection.status === 'OPEN' ? `result.computed.${computed.result}` : `result.decided.${inspection.status}`)
          }
        >
          {reasons.length === 0 ? (
            t('result.passWords')
          ) : (
            <ul className="fw-q-lines">
              {reasons.map((reason) => (
                <li key={reason.key}>{t(reason.key, reason.params)}</li>
              ))}
            </ul>
          )}
        </Banner>
        )}
        {alone ?? (inspection.saidAlone ? null : <p className="fw-q-hint">{t(model.read.maker.made ? 'result.makerYes' : 'result.makerNo')}</p>)}
        {model.read.statementNeeded && <p className="fw-q-hint">{t('result.statementNeeded')}</p>}
        {final && <CertificateLine cells={final.cells} />}
        {inspection.status === 'OPEN' && (
          <Button size="sm" variant="primary" onClick={() => actions?.onDialog?.({ kind: 'sign' })} heldReason={signHeld}>
            {t('record.sign')}
          </Button>
        )}
      </Section>
    </div>
  )
}

/** The certificate gate in one line (its sentence for the first cell; every cell's on Decision). */
function CertificateLine({ cells }: { cells: readonly FinalCell[] }) {
  const t = useT('quality')
  const checks = cells.flatMap((cell) => cell.checks.filter((check) => check.code === 'CERTIFICATE'))
  if (checks.length === 0) return null
  const open = checks.filter((check) => check.state === 'OPEN').length
  return (
    <p className="fw-q-hint">
      {open === 0 ? t('result.certificateOk', { count: checks.length }) : t('result.certificateOpen', { count: open })} <span>{checks[0]!.message}</span>
    </p>
  )
}

// ---- Decision & signature ----------------------------------------------------------------------------------------------------------

function DecisionTab({ model, actions, signHeld, alone, amendAlone }: { alone: ReactNode; amendAlone?: ReactNode; model: InspectionRecordModel; actions?: InspectionRecordActions; signHeld: string | null }) {
  const t = useT('quality')
  const td = useDepthT()
  const ds = useDsWords()
  const locale = useLocale()
  const inspection: Inspection = model.read.inspection
  const final = model.final.value
  // owr-ov-d (BLOCKS D9, D11): the cells this inspection releases — the newest passed one's; an OPEN or FAILED one's for who may
  // release before it passes (each cell's room worked out here); null: it releases nothing (today's words say why).
  const releasing = final ? releaseFromThis(final, inspection, model.can) : null
  const newest = final?.inspections.find((entry) => entry.id === final.inspectionId) ?? null
  const ownReleases = (model.releases.value ?? []).filter((release) => release.inspectionId === inspection.id)
  const secondNeeded = inspection.overridden || (final?.cells.some((cell) => cell.secondPersonReasons.length > 0) ?? false)
  return (
    <div className="fw-q-stack">
      <div className="fw-q-two">
        <Section id="result" title={t('decision.result')}>
          {inspection.status === 'OPEN' ? (
            <>
              <p className="fw-q-hint">{t('decision.notSigned')}</p>
              <span>
                <Button size="sm" variant="primary" onClick={() => actions?.onDialog?.({ kind: 'sign' })} heldReason={signHeld}>
                  {t('record.sign')}
                </Button>
              </span>
            </>
          ) : inspection.status === 'CANCELLED' ? (
            <p className="fw-q-hint">{t('record.cancelledBanner')}</p>
          ) : (
            <Facts
              items={[
                { label: t('decision.decided'), value: t(`result.decided.${inspection.status}`) },
                { label: t('decision.computed'), value: t(`result.short.${inspection.computed.result}`) },
                { label: t('decision.override'), value: inspection.overridden ? dash(inspection.overrideReason) : t('decision.noOverride') },
                { label: t('decision.signedAt'), value: inspection.decidedAt ? formatDateTime(inspection.decidedAt, { locale }) : '—' },
                { label: t('decision.signature'), value: <span className="fw-q-code">{inspection.signatureSha256 ? `${inspection.signatureSha256.slice(0, 16)}…` : '—'}</span> },
              ]}
            />
          )}
        </Section>
        <Section id="who" title={t('decision.who')}>
          <ol className="fw-q-lines fw-q-steps">
            <li>
              {inspection.status === 'OPEN'
                ? t('decision.step1Waiting')
                : inspection.decidedAt
                  ? t('decision.step1Done', { where: t(whereKey(inspection.inspector, model.me)), method: t(inspection.inspector.kind === 'FLOOR' ? 'decision.pin' : 'decision.code'), date: formatDateTime(inspection.decidedAt, { locale }) })
                  : t('decision.step1None')}
            </li>
            <li>{secondNeeded ? t('decision.step2Second') : t('decision.step2Alone')}</li>
          </ol>
          {inspection.saidAlone && <p className="fw-q-hint">{t('decision.saidAlone')}</p>}
          {inspection.overridden && !inspection.saidAlone && <p className="fw-q-hint">{t('secondPerson.OVERRIDE')}</p>}
          {alone ?? (inspection.saidAlone ? null : <p className="fw-q-hint">{t(model.read.maker.made ? 'result.makerYes' : 'result.makerNo')}</p>)}
          {final && <p className="fw-q-hint">{t('decision.ruleNow', { rule: t(`rules.rule.${final.rule.rule}`) })}</p>}
        </Section>
      </div>

      <Section id="release" title={t('decision.release')} sub={inspection.status === 'PASSED' ? t('decision.releaseSub') : undefined}>
        {model.final.problem ? (
          <EmptyState
            title={t('decision.finalFailed')}
            description={t(model.final.problem)}
            action={
              <Button size="sm" onClick={() => actions?.onRetryFinal?.()}>
                {t('common.retry')}
              </Button>
            }
          />
        ) : final === null ? (
          <p className="fw-q-loading" role="status">
            <Spinner size={14} /> {t('common.loading')}
          </p>
        ) : releasing === null && inspection.status === 'OPEN' ? (
          <p className="fw-q-hint">{t('decision.releaseAfterSign')}</p>
        ) : releasing === null && inspection.status === 'FAILED' ? (
          <p className="fw-q-hint">{t('decision.failedNoRelease')}</p>
        ) : inspection.status === 'CANCELLED' ? (
          <p className="fw-q-hint">{t('record.cancelledBanner')}</p>
        ) : releasing === null ? (
          <p className="fw-q-hint">
            {t('decision.notNewest')}{' '}
            {newest && (
              <Link className="fw-q-link" href={`${model.prefix}/quality/inspections/${encodeURIComponent(newest.id)}?tab=decision`}>
                {newest.label}
              </Link>
            )}
          </p>
        ) : (
          <>
            {releasing.from.unpassed && <p className="fw-q-hint">{t('decision.releaseUnpassed')}</p>}
            <SummaryTable
              label={t('decision.release')}
              columns={[t('decision.cell'), t('decision.pieces'), t('decision.released'), t('decision.releasable'), t('decision.gate'), '']}
              rows={releasing.cells.map((cell) => {
                const held = releaseHeld(cell, model.can, releasing.from)
                const open = cell.checks.filter((check) => check.state === 'OPEN' && check.code !== 'QUANTITY').length
                // owr-ov-d (BLOCKS D11): who may release overs may release a cell's overs within the lot's room.
                const max = releaseMax(cell, model.can, releasing.from)
                return {
                  id: cell.workOrderSizeId,
                  cells: [
                    `${cell.colourwayCode} ${sized(cell.size)}`,
                    cell.pieces,
                    cell.released,
                    cell.releasable,
                    open > 0 ? (
                      // B-W2b-127 (design qi-gate): the gate in words — each check, who can clear it — opened from the cell.
                      <GateExplainer
                        key="g"
                        form="popover"
                        title={td('gate.title', { cell: `${cell.colourwayCode} ${sized(cell.size)}` })}
                        rule={td('gate.rule')}
                        checks={gateChecks(cell).map((check) => ({ id: check.id, label: t(`gate.${check.code}`), state: check.state, stateLabel: td(`gate.state.${check.state}`), reason: check.state === 'fail' ? td(`gate.open.${check.code}`) : undefined, who: check.state === 'fail' ? td(`gate.who.${check.code}`) : undefined }))}
                        labels={ds.gateExplainer}
                        lawLabels={ds.lawRef}
                      />
                    ) : cell.releasable === 0 ? (
                      <Tag key="g" tone="neutral">
                        {t('decision.gateDone')}
                      </Tag>
                    ) : (
                      <Tag key="g" tone="success">
                        {t('decision.gateReady')}
                      </Tag>
                    ),
                    max > 0 || open > 0 ? (
                      <Button key="r" size="sm" onClick={() => actions?.onDialog?.({ kind: 'release', workOrderSizeId: cell.workOrderSizeId })}>
                        {held !== null ? t('decision.seeGate') : releasing.from.unpassed ? t('decision.releaseUnpassedCell') : t('decision.releaseCell')}
                      </Button>
                    ) : (
                      <span key="r" className="fw-q-hint">
                        {t('decision.nothingLeft')}
                      </span>
                    ),
                  ],
                }
              })}
              align={[undefined, 'right', 'right', 'right']}
              stackOnPhone
            />
          </>
        )}
      </Section>

      <Section id="releases" title={t('decision.releases')} sub={t('decision.releasesSub')}>
        {model.releases.problem ? (
          <p className="fw-q-hint">{t(model.releases.problem)}</p>
        ) : model.releases.value === null ? (
          <p className="fw-q-loading" role="status">
            <Spinner size={14} /> {t('common.loading')}
          </p>
        ) : ownReleases.length === 0 ? (
          <p className="fw-q-hint">{t('decision.noReleases')}</p>
        ) : (
          <SummaryTable
            label={t('decision.releases')}
            columns={[t('col.release'), t('decision.garments'), t('col.takenBack'), t('col.releasedBy'), t('decision.at'), '']}
            rows={ownReleases.map((release) => {
              const label = releaseLabel(release)
              const by = whoKey(release.releasedBy, model.me)
              return {
                id: release.id,
                cells: [
                  <span key="n" className="fw-q-code">
                    {t(label.key, label.params)}
                  </span>,
                  release.quantity,
                  reversedOf(release) > 0 ? (
                    <span key="b" className="fw-q-cell-row">
                      <Undo2 size={12} aria-hidden /> {reversedOf(release)}
                    </span>
                  ) : (
                    0
                  ),
                  t(by.key),
                  formatDateTime(release.releasedAt, { locale }),
                  <Link key="o" className="fw-q-link" href={`${model.prefix}/quality/inspections?open=${encodeURIComponent(release.id)}`}>
                    {t('decision.openRelease')}
                  </Link>,
                ],
              }
            })}
            align={[undefined, 'right', 'right']}
            stackOnPhone
          />
        )}
        {ownReleases.some((release) => release.secondPerson.alone) && <p className="fw-q-hint">{t('decision.releasedAlone')}</p>}
        {ownReleases.some((release) => release.secondPerson.reasons.length > 0 && !release.secondPerson.alone) && (
          <ul className="fw-q-lines">
            {[...new Set(ownReleases.filter((release) => !release.secondPerson.alone).flatMap((release) => secondPersonKeys(release.secondPerson.reasons)))].map((key) => (
              <li key={key} className="fw-q-hint">
                {t(key)}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* B-W2b-127 (design dec-amend): corrections after signing, each with its second signature. */}
      {model.depth && (inspection.status === 'PASSED' || inspection.status === 'FAILED') && (
        <AmendmentsSection state={model.depth.amendments} can={model.depth.can} causes={model.depth.final.causes} actions={actions?.depth} alone={amendAlone} />
      )}
      {model.depth && inspection.status === 'OPEN' && (
        <Section id="amendments" title={td('amend.heading')}>
          <p className="fw-q-hint">{td('amend.notSigned')}</p>
        </Section>
      )}
    </div>
  )
}
