'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { FileX, Plus, ShieldOff, ShieldPlus } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { DueCell } from '@nexus/ui/components/DueCell/index'
import { Button, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { WithMessages } from '../../../../../record-panels/i18n'
import { isListKey } from '../../../../../list-frame/model'
import { dvrHref, newVersionHeld, planPrintHref, RECORD_TABS, roleSheetsHref, versionNo, type RecordTab } from '../../model'
import type { RiskRecordActions, RiskRecordModel } from '../../view-model'
import '../../risk.css'
import { MeasureDialog, MoveDialog } from '../../view/MeasureParts'
import { InForcePill, PAGE_KEYS, RISK_NAMESPACES, StepUpDialog, useDay, useWords } from '../../view/parts'
import { NewSheetDialog } from '../../view/SheetCard'
import { VersionDialog } from '../../view/VersionDialog'
import { PlanTab } from './PlanTab'
import { EditAssessmentDialog, SignDialog, WithdrawDialog } from './RecordDialogs'
import { RolesTab } from './RolesTab'
import { VersionsTab } from './VersionsTab'
// ---- owr-b-6c (plan § 3 D12, pattern M): the assessment on the shared record frame (the design band in the shell's band row) ----
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { FrameDoors } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts

export type { RiskRecordActions, RiskRecordModel } from '../../view-model'

/**
 * SCR-209-record — one Risk assessment (design plant.risk rec "Risk assessment", the new tab "⌘-click a site"): the band
 * (‹ Risk assessment, the assessment's name, the version in force with its certain date, a version waiting, the next review;
 * Add measure `c`, New DVR version; ⋯ the frozen PDF, the plan and the role sheets to print, the assessment's facts, the
 * keys) and its tabs in the band (Owner answer L1): Role sheets, Improvement plan, Versions. Hazards (structured hazards, the
 * risk matrix) stay Later and are not drawn. One view model, nothing fetched.
 */
export function RecordView({ model, actions }: { model: RiskRecordModel; actions?: RiskRecordActions }) {
  return (
    <WithMessages namespaces={RISK_NAMESPACES}>
      <Record model={model} actions={actions} />
    </WithMessages>
  )
}

function Record({ model, actions }: { model: RiskRecordModel; actions?: RiskRecordActions | undefined }) {
  const t = useWords()
  const ds = useDsWords()
  const day = useDay()
  // owr-b-6c (pattern M): the shared frame's doors — `?` and the plan tab's help open the frame's ONE Keyboard window.
  const frameDoors = useRef<RecordFrameState | null>(null)
  const { address } = model
  const record = model.record.status === 'ready' ? model.record.value : null
  const dialogOpen = !!address.add || !!address.sign || !!address.withdraw || !!model.move || !!model.measure || (address.mode === 'edit' && !!address.sheet)
  const measureHeld = !record ? t('common.reading') : record.may.manage ? null : t('held.manage')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (dialogOpen || !isListKey(event, event.target as HTMLElement | null)) return
      if (event.key === 'c' && !measureHeld) {
        event.preventDefault()
        actions?.onAddress?.({ add: 'measure' })
        return
      }
      if (event.key === '?') {
        event.preventDefault()
        frameDoors.current?.openKeys?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // owr-b-6c (plan § 3 D12, pattern M; brief owr-b-6 § 5 row 36): the assessment moves onto the shared record frame — its band in the
  // shell's band row (the design band, prototype ui.js:164-168 bandHTML), its tabs and body below. The states before the read draw the
  // same design band (‹ Risk assessment, the record's word or a Skeleton) with today's card.
  const back = <Link href={`${model.prefix}/plant/risk`}>{t('band.label')}</Link>
  if (!model.can.view || model.record.status !== 'ready') {
    const status = model.record.status
    const problem = status === 'error' ? model.record.problem : null
    const forbidden = !model.can.view || problem === 'problem.forbidden'
    return (
      <RecordFrame recordType="RiskAssessment" personId={null} thread={null} threadLabel={t('record.noun')} band={{ back, title: status === 'loading' && model.can.view ? <Skeleton width={260} height={22} /> : t('record.noun'), moreLabel: t('band.more'), design: true }}>
        <div className="fw-rk">
          <Card padded aria-busy={status === 'loading'}>
            {status === 'loading' && model.can.view ? (
              <p className="fw-rk-muted" role="status">
                <Spinner size={14} /> {t('record.loading')}
              </p>
            ) : (
              <EmptyState
                icon={forbidden ? <ShieldOff size={22} aria-hidden /> : <FileX size={22} aria-hidden />}
                title={forbidden ? t('access.title') : problem === 'problem.notFound' ? t('record.notFound') : t('record.failed')}
                description={forbidden ? t('access.body') : problem === 'problem.notFound' ? t('record.notFoundBody') : t(problem ?? 'problem.read')}
                action={
                  forbidden || problem === 'problem.notFound' ? (
                    <Button size="sm" asChild>
                      <Link href={`${model.prefix}/plant/risk`}>{t('record.back')}</Link>
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => actions?.onRetry?.()}>
                      {t('common.retry')}
                    </Button>
                  )
                }
              />
            )}
          </Card>
        </div>
      </RecordFrame>
    )
  }

  const value = model.record.value
  const a = value.assessment
  const versionHeld = newVersionHeld(value)
  const inForce = value.versions.find((version) => version.inForce) ?? null
  const waiting = value.versions.find((version) => version.status === 'AWAITING_SIGNATURES') ?? null
  // owr-b-22b (B2): the next review in its due words (the list's ReviewCell); late while the server says it is overdue.
  const review = <DueCell value={a.nextReviewOn} today={model.today} formatDate={(iso) => day(iso)} labels={{ ...ds.dueCell, validUntil: (text) => t('due.on', { date: text }), none: t('review.none') }} />
  const reviewLate = a.reviewState === 'OVERDUE'
  const tabs = RECORD_TABS.map((id) => ({ id, label: t(`tab.${id}`), count: id === 'plan' ? value.plan.open : id === 'versions' ? value.versions.length : id === 'roles' ? a.roles : null }))
  const sheetIds = model.sheets.status === 'ready' ? model.sheets.value.roleSheets.map((row) => row.id) : []
  // ONE main (R6): New DVR version (today's primary). Add measure (`c`, today the button beside it) is the ⋯'s TOP line, held with its
  // reason as its description; then today's lines: the frozen PDF, the plan and the role sheets to print, the assessment's facts. The
  // page's own keys line left: its keys are `band.keys` (the frame's ONE Keyboard line lists them first; Esc is the frame's own line).
  const more: MenuItemDef[] = [
    { id: 'measure', label: t('band.addMeasure'), icon: <Plus size={14} aria-hidden />, disabled: measureHeld !== null, ...(measureHeld ? { description: measureHeld } : {}), onSelect: () => actions?.onAddress?.({ add: 'measure' }) },
    { id: 'pdf', label: t('record.openInForce'), description: inForce ? versionNo(inForce) : t('version.noneSigned'), disabled: !inForce, onSelect: () => inForce && window.open(dvrHref(model.prefix, a.id, inForce.id), '_blank', 'noopener') },
    { id: 'plan', label: t('band.printPlan'), description: t('band.printPlanHint'), onSelect: () => window.open(planPrintHref(model.prefix, { assessments: [a.id] }), '_blank', 'noopener') },
    { id: 'sheets', label: t('band.printSheets'), description: t('band.printSheetsHint'), disabled: sheetIds.length === 0, onSelect: () => window.open(roleSheetsHref(model.prefix, sheetIds), '_blank', 'noopener') },
    { id: 'edit', label: t('editAssessment.title'), description: value.may.manage ? t('editAssessment.hint') : t('held.manage'), disabled: !value.may.manage, onSelect: () => actions?.onAddress?.({ add: 'edit' }) },
  ]

  return (
    <RecordFrame
      recordType="RiskAssessment"
      personId={null}
      thread={null /* an assessment has no conversation of its own */}
      threadLabel={a.name}
      band={{
        back,
        // ‹ Risk assessment · its name · ONE pill (the version in force) · the flags, each the design's flag in its own tone · New DVR
        // version · ⋯ (Add measure first, the shell's Print INSIDE it, the Keyboard line). The as-of word left the band (W12).
        // owr-b-22b (B2/B3): at most 2 STATE flags, only while true: a version waiting for signatures (was a second pill, R3) and the next
        // review once it is overdue (late; its due words in the late tone). The site and a next review not yet due left the band: the
        // facts under the tabs show both (below).
        title: a.name,
        // owr-b-28 (28.2d; look B-24 (1), B5): "v1 · certain date 28/10/2025" + "v2 waiting for 2 signatures" took two phone rows (4 in
        // all) — the pill says the short "v1 in force" (the page's own words); its certain date is the Versions tab's.
        status: <InForcePill version={inForce} flag short />,
        meta:
          waiting || reviewLate ? (
            <>
              {waiting && (
                <Tag tone="warning" className={chipClassOf('warning')}>
                  {t('version.waitingPill', { version: versionNo(waiting), count: waiting.missing.length })}
                </Tag>
              )}
              {reviewLate && (
                <Tag tone="danger" className={chipClassOf('danger')}>
                  {t('review.label')} {review}
                </Tag>
              )}
            </>
          ) : undefined,
        primary: (
          <Button size="sm" variant="primary" heldReason={versionHeld ? t(versionHeld) : null} onClick={() => actions?.onAddress?.({ add: 'version' })}>
            <ShieldPlus size={14} aria-hidden /> {t('band.newVersion')}
          </Button>
        ),
        more,
        moreLabel: t('band.more'),
        keys: PAGE_KEYS(t)
          .filter((entry) => !entry.keys.includes('Esc'))
          .map((entry) => ({ keys: entry.keys, label: entry.does })),
        design: true,
      }}
    >
      <FrameDoors into={frameDoors} />
      <div className="fw-rk">
        <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={address.tab} onChange={(id) => actions?.onAddress?.({ tab: id as RecordTab, sheet: null, measure: null })} size="sm" overflow="scroll" />

        {model.notice && (
          <Banner
            tone={model.notice.tone}
            title={t(model.notice.key, model.notice.params)}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
                {t('common.close')}
              </Button>
            }
          />
        )}
        {a.note && <p className="fw-rk-muted">{a.note}</p>}
        {/* owr-b-22b (B3): the site and the next review left the band — the assessment's facts, on every tab as the note above. */}
        <KeyValue
          dense
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('assessments.col.site'), value: a.site.name },
            { label: t('review.label'), value: review },
          ]}
        />

        <div role="tabpanel" aria-label={t(`tab.${address.tab}`)}>
          {address.tab === 'versions' && <VersionsTab model={model} record={value} actions={actions} />}
          {address.tab === 'plan' && <PlanTab model={model} record={value} actions={actions} onHelp={() => frameDoors.current?.openKeys?.()} />}
          {address.tab === 'roles' && <RolesTab model={model} record={value} actions={actions} />}
        </div>

        {model.measure && <MeasureDialog frame={model} state={model.measure} assessments={[a]} actions={actions} />}
        {model.move && <MoveDialog state={model.move} actions={actions} />}
        {model.version && <VersionDialog frame={model} state={model.version} assessments={[a]} fixed actions={actions} />}
        {model.sign && <SignDialog model={model} record={value} state={model.sign} actions={actions} />}
        {model.withdraw && <WithdrawDialog record={value} state={model.withdraw} actions={actions} />}
        {model.edit && <EditAssessmentDialog model={model} record={value} state={model.edit} actions={actions} />}
        {model.newSheet && <NewSheetDialog frame={model} state={model.newSheet} sites={[{ id: a.siteId, name: a.site.name }]} actions={actions} />}
        {model.stepUp && <StepUpDialog state={model.stepUp} onSubmit={actions?.onStepUpSubmit} onCancel={actions?.onStepUpCancel} />}
      </div>
    </RecordFrame>
  )
}
