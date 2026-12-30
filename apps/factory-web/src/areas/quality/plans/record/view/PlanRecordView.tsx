'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDateTime, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { NoAccess, NoticeBanner, QUALITY_WAITING, RecordProblem } from '../../../_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { RecordTabs, RecordWaiting } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { StepUpState } from '../../../_shared/hooks'
import type { LiveState, Notice, Read } from '../../../_shared/model'
import type { PlanRecord, ProfilesAnswer, VersionRecord } from '../../api'
import {
  appliesChanges,
  approveHeld,
  approvesOwn,
  bandPrimary,
  editHeld,
  printHref,
  recordQuery,
  retireHeld,
  submitHeld,
  versionChanges,
  type AppliesDraft,
  type PlansCan,
  type RecordAddress,
  type RecordTab,
  type VersionDraft,
} from '../../model'
import { PlansMessages, PlansStepUp, PlanStatePill, useSay, type ChipSearch } from '../../view/parts'
import { AppliesTab, type AppliesActions } from './AppliesTab'
import { ApproveDialog, RetireDialog, type DialogActions } from './dialogs'
import { ChecksTab, type ChecksActions } from './ChecksTab'
import { SamplingTab, type SamplingActions } from './SamplingTab'
import { VersionsTab, type VersionsActions } from './VersionsTab'

export interface PlanRecordModel {
  readonly prefix: string
  /** The person looking (the author may not approve). */
  readonly me: string
  readonly can: PlansCan
  readonly address: RecordAddress
  readonly record: Read<PlanRecord>
  /** The builder's draft of the version shown (Checks + Sampling: ONE save). */
  readonly draft: VersionDraft | null
  readonly applies: AppliesDraft | null
  /** Show every problem (after a try to save), and the fields the API refused. */
  readonly shown: boolean
  readonly refused: readonly string[]
  /** The row of the check open for editing. */
  readonly openCheck: string | null
  readonly profiles: Read<ProfilesAnswer> | null
  readonly exampleLot: number
  readonly version: Read<VersionRecord> | null
  readonly approve: { readonly problem: string | null } | null
  readonly retire: { readonly versionId: string; readonly number: number; readonly status: 'DRAFT' | 'APPROVED'; readonly reason: string; readonly shown: boolean; readonly problem: string | null } | null
  readonly chipSearch: ChipSearch | null
  readonly busy: 'save' | 'applies' | 'submit' | 'approve' | 'retire' | 'newVersion' | 'owner' | null
  readonly notice: Notice | null
  readonly stepUp: StepUpState
  readonly live: LiveState
  readonly savedAt: string | null
  /** The plan changed on another screen while this one holds unsaved changes. */
  readonly changedElsewhere: boolean
}

export interface PlanRecordActions extends ChecksActions, SamplingActions, AppliesActions, VersionsActions, DialogActions {
  onSubmit?: () => void
  onNewVersion?: () => void
  onOwner?: (ownerId: string | null) => void
  onReload?: () => void
  onRetry?: () => void
  onDismissNotice?: () => void
  onStepUp?: (code: string) => void
  onStepUpCancel?: () => void
}

const TABS: readonly RecordTab[] = ['checks', 'sampling', 'applies', 'versions']

/**
 * SCR-077-plan — an inspection plan's record in Builder page mode (design quality.plans rec "Inspection plan"; QHS-008,
 * QHS-009, QHS-016): the DESIGN band of the shared record frame (owr-b-6b, D12; prototype ui.js:164-168 bandHTML: ‹ Inspection plans ·
 * the code · its name in plain words · ONE pill — its state — · at most 2 flags (owr-b-22b: waiting, the version shown) · the save words ·
 * the one next step — Submit for approval, Approve version N, or Start version N+1 — · ⋯ Print checklist, Start version N+1 (unless
 * it is the main), Retire, Copy, Owner, the shell's Print, the Keyboard line), then the tabs Checks and
 * Sampling (one draft, one save: the builder's PUT), Applies to (the plan's own save) and Versions (read-only, compared).
 * Fetches nothing.
 */
export function PlanRecordView({ model, actions, alone }: { model: PlanRecordModel; actions?: PlanRecordActions; /** Their own draft that nobody else could approve: what they may do about it (lib/alone). */ alone?: ReactNode }) {
  return (
    <PlansMessages>
      <Record model={model} actions={actions} alone={alone} />
    </PlansMessages>
  )
}

function Record({ model, actions, alone }: { model: PlanRecordModel; actions?: PlanRecordActions; alone?: ReactNode }) {
  const t = useT('quality-plans')
  const say = useSay()
  const locale = useLocale()
  const back = { href: `${model.prefix}/quality/plans`, label: t('record.back') }
  // owr-b-6b (D12, R1): before the plan is read — no right, failed or missing, loading — the same design band (the way back, the state's
  // title) and today's state card in the body, with the same words.
  if (!model.can.view)
    return (
      <RecordWaiting look={QUALITY_WAITING} recordType="InspectionPlan" back={back} state="forbidden" title={t('noAccess.title')}>
        <NoAccess title={t('noAccess.title')} body={t('noAccess.plans')} />
      </RecordWaiting>
    )
  if (model.record.problem) {
    const problem = model.record.problem === 'problem.notFound' || model.record.problem === 'problem.forbidden' ? model.record.problem : 'problem.unavailable'
    return (
      <RecordWaiting look={QUALITY_WAITING} recordType="InspectionPlan" back={back} problem={problem}>
        <RecordProblem
          problem={problem}
          back={
            <Button size="sm" asChild>
              <a href={back.href}>{back.label}</a>
            </Button>
          }
          onRetry={() => actions?.onRetry?.()}
        />
      </RecordWaiting>
    )
  }
  const record = model.record.value
  if (!record) return <RecordWaiting look={QUALITY_WAITING} recordType="InspectionPlan" back={back} />
  const plan = record.plan
  const current = record.current
  const offline = model.live === 'offline'
  const versionCount = model.draft ? versionChanges(current, model.draft) : 0
  const appliesCount = model.applies ? appliesChanges(plan, model.applies) : 0
  const primary = bandPrimary(record, model.me, model.can)
  const held = editHeld(record, model.can, offline)
  const approveWhy = approveHeld(record, model.me, model.can, offline) ?? (approvesOwn(record, model.me, model.can) && versionCount > 0 ? { key: 'submit.saveFirst' } : null)
  const submitWhy = submitHeld(record, model.can, versionCount > 0, offline)
  const draft = current.status === 'DRAFT' ? current : null
  const tabHref = (tab: string) => `${model.prefix}/quality/plans/${encodeURIComponent(plan.id)}${recordQuery({ ...model.address, tab: tab as RecordTab, approve: false, version: tab === 'versions' ? model.address.version : null })}`
  const unsaved = versionCount + appliesCount
  // owr-b-6b (R3, R5): ONE pill — the state — (its "waiting" a chip after it); the save words are the band's `save`.
  const status = <PlanStatePill row={plan} flag />
  const save = (
    <span className="fw-qp-muted" role="status">
      {model.busy === 'save' || model.busy === 'applies' ? t('record.saving') : unsaved > 0 ? t('record.unsaved', { count: unsaved }) : model.savedAt ? t('record.savedAt', { time: formatTime(model.savedAt, { locale }) }) : ''}
    </span>
  )
  const retireTarget = draft ?? (current.status === 'APPROVED' ? current : null)
  const retireWhy = retireTarget ? say(retireHeld(record, retireTarget.status, model.can)) || null : t('retire.nothing')
  const nextNumber = plan.latestNumber + 1
  const more: MenuItemDef[] = [
    // owr-b-6b (R10): the plan's printed checklist is its own paper (not the shell's print view of the record) — it stays, with its own
    // words; its id is `checklist` (the shell's Print line is `print` in the same ⋯).
    { id: 'checklist', label: t('record.print'), href: printHref(model.prefix, { plans: [plan.id], version: current.id }), target: '_blank' },
    // owr-b-6b (R6): the same act as the main is left out while it is the main.
    ...(primary === 'newVersion'
      ? []
      : [
          {
            id: 'newVersion',
            label: t('record.newVersion', { number: nextNumber }),
            disabled: !!draft || !model.can.manage || offline,
            description: draft ? t('record.draftExists', { number: draft.number }) : !model.can.manage ? t('held.noManage') : offline ? t('held.offline') : undefined,
            onSelect: () => actions?.onNewVersion?.(),
          },
        ]),
    {
      id: 'retire',
      label: retireTarget ? t('record.retire', { number: retireTarget.number }) : t('record.retireNone'),
      disabled: !!retireWhy,
      description: retireWhy ?? undefined,
      onSelect: () => retireTarget && actions?.onRetireOpen?.(retireTarget.id, retireTarget.number, retireTarget.status as 'DRAFT' | 'APPROVED'),
    },
    { id: 'copy', label: t('record.copy'), href: `${model.prefix}/quality/plans?copy=${encodeURIComponent(current.id)}`, disabled: !model.can.manage, description: !model.can.manage ? t('held.noManage') : undefined },
    { id: 'sep', separator: true },
    plan.owner?.id === model.me
      ? { id: 'owner', label: t('record.ownerClear'), disabled: !model.can.manage || offline, onSelect: () => actions?.onOwner?.(null) }
      : { id: 'owner', label: t('record.ownerMe'), disabled: !model.can.manage || offline, description: !model.can.manage ? t('held.noManage') : undefined, onSelect: () => actions?.onOwner?.(model.me) },
  ]
  const primaryButton =
    primary === 'approve' ? (
      <Button variant="primary" size="sm" heldReason={approveWhy && !['approve.notReady', 'held.offline', 'submit.saveFirst'].includes(approveWhy.key) ? null : say(approveWhy) || null} onClick={() => actions?.onApproveOpen?.()}>
        {t('record.approve', { number: draft?.number ?? 0 })}
      </Button>
    ) : primary === 'submit' ? (
      <Button variant="primary" size="sm" disabled={model.busy === 'submit'} heldReason={say(submitWhy) || null} onClick={() => actions?.onSubmit?.()}>
        {draft?.submitted ? t('record.submitted') : t('record.submit')}
      </Button>
    ) : primary === 'newVersion' ? (
      <Button variant="primary" size="sm" disabled={model.busy === 'newVersion'} heldReason={offline ? t('held.offline') : null} onClick={() => actions?.onNewVersion?.()}>
        {t('record.newVersion', { number: nextNumber })}
      </Button>
    ) : null
  // owr-b-6b (R4) → owr-b-22b (B2/B3; brief owr-b-22, the work order model): ONE pill (the state) and at most 2 STATE flags, each only
  // while it is true, outlined in its own tone (band-chip.ts) — its "Waiting approval" (PlanStatePill `flag`: what waits on someone)
  // and the version word while the version on screen is not the plan's state — an approved plan's draft in the list's short words ("v2
  // draft", versionWords; B5: Approved · Waiting approval · v2 draft keep ONE chips row on a phone). The stage, the owner and the version
  // on screen ("Showing v2 · Draft") left the band: the Checks tab's side says them (ChecksTab, the plan's facts).
  const meta =
    current.status !== plan.status ? (
      <Tag tone="neutral" className={chipClassOf('neutral')}>
        {current.status === 'DRAFT' ? t('version.draft', { number: current.number }) : t('record.showing', { number: current.number, status: t(`status.${current.status}`) })}
      </Tag>
    ) : undefined
  return (
    <div className="fw-q fw-qp">
      <RecordFrame
        recordType="InspectionPlan"
        personId={model.me}
        thread={null}
        threadLabel={`${plan.code} · ${plan.name}`}
        band={{
          back: <Link href={back.href}>{back.label}</Link>,
          title: plan.code,
          ref: plan.name, // owr-b-6b (R2): the title's sub-part in plain words
          status,
          meta,
          save,
          primary: primaryButton ?? undefined,
          more,
          moreLabel: t('record.more'),
          design: true, // owr-b-6b (D12)
        }}
      >
        <RecordTabs ns="quality"
          tabs={TABS.map((tab) => ({
            id: tab,
            label: t(`recordTab.${tab}`),
            count: tab === 'checks' ? (model.draft?.checks.length ?? current.checks.length) : tab === 'applies' ? (model.applies?.chips.length ?? plan.appliesTo.length) : tab === 'versions' ? record.versions.length : null,
          }))}
          active={model.address.tab}
          tabHref={tabHref}
        />
        <NoticeBanner notice={model.notice} namespace="quality-plans" onDismiss={() => actions?.onDismissNotice?.()} />
        {alone}
        {model.changedElsewhere && (
          <Banner
            tone="warning"
            title={t('live.planChanged')}
            action={
              <Button size="sm" onClick={() => actions?.onReload?.()}>
                {t('live.reload')}
              </Button>
            }
          />
        )}
        {offline && <Banner tone="warning" title={t('held.offlineBanner')} />}
        {draft?.submitted && (
          <Banner tone="info" title={t('record.waiting', { number: draft.number, who: draft.submitted.by?.name ?? '—', when: formatDateTime(draft.submitted.at, { locale }) })}>
            {draft.submitted.note}
          </Banner>
        )}
        {held && model.address.tab !== 'versions' && (model.address.tab !== 'applies' || held.key === 'held.noManage') && (
          <Banner
            tone="info"
            title={say(held)}
            action={
              current.status === 'APPROVED' && model.can.manage ? (
                // owr-gh-s2-nl-quality (V08-P20): the same held state as the head's "Start version N" (offline, busy) — never one held
                // and one live for the same act.
                <Button size="sm" disabled={model.busy === 'newVersion'} heldReason={offline ? t('held.offline') : null} onClick={() => actions?.onNewVersion?.()}>
                  {t('record.newVersion', { number: nextNumber })}
                </Button>
              ) : undefined
            }
          />
        )}
        {model.address.tab === 'checks' && <ChecksTab model={model} record={record} editable={!held} count={versionCount} actions={actions} />}
        {model.address.tab === 'sampling' && <SamplingTab model={model} record={record} editable={!held} count={versionCount} actions={actions} />}
        {model.address.tab === 'applies' && <AppliesTab model={model} record={record} count={appliesCount} actions={actions} />}
        {model.address.tab === 'versions' && <VersionsTab model={model} record={record} actions={actions} />}
      </RecordFrame>
      {model.approve && <ApproveDialog model={model} record={record} actions={actions} />}
      {model.retire && <RetireDialog model={model} actions={actions} />}
      <PlansStepUp state={model.stepUp} onSubmit={(code) => actions?.onStepUp?.(code)} onCancel={() => actions?.onStepUpCancel?.()} />
    </div>
  )
}
