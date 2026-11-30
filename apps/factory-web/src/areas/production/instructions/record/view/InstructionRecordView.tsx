'use client'

import Link from 'next/link'
import { Banner, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { EditModeBar } from '../../../../../lib/i18n/ds-parts'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-5c: every band chip is the design's flag in its tone
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordWaiting } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M part
import type { Acknowledgements, InstructionRecord, VersionAnswer } from '../../api'
import {
  approveHeld,
  bandPrimary,
  currentOfRecord,
  discardHeld,
  draftOfRecord,
  editHeld,
  newVersionHeld,
  nextNumber,
  NS,
  previewHref,
  problemsOf,
  recordQuery,
  RECORD_TABS,
  sheetHref,
  statusHeld,
  valueOf,
  type Facts,
  type InstructionsCan,
  type Notice,
  type Read,
  type RecordAddress,
  type RecordTab,
  type Upload,
  type VersionDraft,
} from '../../model'
import { INSTRUCTION_WAITING, InstructionsMessages, NoticeBanner, STATUS_TONE, useSay } from '../../view/parts'
import { AcksTab, type AcksActions } from './AcksTab'
import { ApproveDialog, DiscardDialog, NewVersionDialog, PaperDialog, StatusDialog, type DialogActions, type RecordDialog } from './dialogs'
import { MediaTab, type MediaActions } from './MediaTab'
import { StepsTab, type StepsActions } from './StepsTab'
import { VersionsTab, type VersionsActions } from './VersionsTab'

export interface RecordModel {
  readonly prefix: string
  /** The person looking (the author never approves their own draft). */
  readonly me: string
  readonly can: InstructionsCan
  readonly address: RecordAddress
  readonly record: Read<InstructionRecord>
  /** The version Steps and Media show (the draft, the one in force, or the one asked). */
  readonly shown: Read<VersionAnswer> | null
  /** The editor's document (the shown draft, while this person may change it): ONE save. */
  readonly draft: VersionDraft | null
  readonly changes: number
  /** Show every problem (after a try to save), and the places the API refused. */
  readonly showProblems: boolean
  readonly refused: readonly string[]
  /** The language written and read on Steps and Media. */
  readonly language: string
  readonly openStep: string | null
  /** fileId → the address to show it (null: none to show: no files.read, not uploaded, not read yet). */
  readonly mediaSrc: Readonly<Record<string, string | null>>
  readonly uploads: readonly Upload[]
  readonly compare: { readonly beforeId: string | null; readonly afterId: string | null; readonly before: Read<VersionAnswer> | null; readonly after: Read<VersionAnswer> | null }
  readonly acks: Read<Acknowledgements> | null
  readonly dialog: RecordDialog | null
  readonly busy: 'save' | 'approve' | 'discard' | 'status' | 'newVersion' | 'paper' | null
  readonly notice: Notice | null
  readonly offline: boolean
  /** Changed on another screen: Reload (design: no live feed, a Banner with Reload). */
  readonly changedElsewhere: boolean
  readonly savedAt: string | null
}

export interface RecordActions extends StepsActions, MediaActions, VersionsActions, AcksActions, DialogActions {
  onDiscardChanges?: () => void
  onSave?: () => void
  onReload?: () => void
  onRetry?: () => void
  onDismissNotice?: () => void
  onApproveOpen?: () => void
  onNewVersionOpen?: () => void
  onDiscardOpen?: () => void
  onStatusOpen?: (to: 'ARCHIVED' | 'ACTIVE') => void
}

/**
 * SCR-285 — a work instruction's record (design production.instructions rec "Work instruction", a record page), on the shared
 * record frame (owr-b-5c, plan § 3 D12; prototype ui.js:164-168 bandHTML): the design band (‹ Work instructions · the
 * operation's code · its name as the ref · ONE pill (In force vN / None / Archived) · the draft, the instruction's number, for
 * every style or one style revision and the version shown as flags · the save words · the ONE next step — Approve version N or
 * Start version N+1 — · ⋯ Floor preview, Instruction sheet PDF, Start version N+1 (while it is not the main), Discard draft,
 * Archive / Restore, the shell's Print, the Keyboard line), then the tabs Steps and Media (one document, ONE save: the
 * EditModeBar, ⌘S), Versions (what changed, the routing revision, compare two) and Acknowledgements (a training record: counts
 * per site; names only for HR). No thread. Fetches nothing.
 */
export function InstructionRecordView({ model, actions }: { model: RecordModel; actions?: RecordActions }) {
  return (
    <InstructionsMessages>
      <Record model={model} actions={actions} />
    </InstructionsMessages>
  )
}

function Record({ model, actions }: { model: RecordModel; actions?: RecordActions }) {
  const t = useT(NS)
  const say = useSay()
  const locale = useLocale()
  const back = { href: `${model.prefix}/production/instructions`, label: t('record.back') }
  if (!model.can.view) return <RecordWaiting look={INSTRUCTION_WAITING} recordType="WorkInstruction" back={back} state="forbidden" />
  if (model.record.status === 'loading') return <RecordWaiting look={INSTRUCTION_WAITING} recordType="WorkInstruction" back={back} state="loading" />
  if (model.record.status === 'error') {
    const state = model.record.problem === 'problem.notFound' ? 'notFound' : model.record.problem === 'problem.forbidden' ? 'forbidden' : 'error'
    return <RecordWaiting look={INSTRUCTION_WAITING} recordType="WorkInstruction" back={back} state={state} problem={model.record.problem} onRetry={() => actions?.onRetry?.()} />
  }
  const record = model.record.value
  const instruction = record.instruction
  const shown = valueOf(model.shown)
  const shownVersion = shown?.version ?? null
  const draft = draftOfRecord(record)
  const current = currentOfRecord(record)
  const facts: Facts = { can: model.can, me: model.me, offline: model.offline }
  const edit = editHeld(record, shownVersion, facts)
  const editable = edit === null && model.draft !== null
  const draftContent = shownVersion && draft && shownVersion.id === draft.id ? model.draft : null
  const approveWhy = approveHeld(record, draft, draftContent, { ...facts, unsaved: model.changes })
  const primary = bandPrimary(record, facts)
  const next = nextNumber(record)
  const newWhy = newVersionHeld(record, facts)
  const discardWhy = discardHeld(record, facts)
  const statusWhy = statusHeld(facts)
  const shownId = shownVersion?.id ?? record.currentVersionId ?? record.draftVersionId
  const tabHref = (tab: string) => `${model.prefix}/production/instructions/${encodeURIComponent(instruction.id)}${recordQuery({ ...model.address, tab: tab as RecordTab, approve: false, compare: tab === 'versions' ? model.address.compare : null })}`
  const problems = model.draft ? problemsOf(model.draft) : []
  const saveWhy = problems.length > 0 && model.showProblems ? t('held.problems', { count: problems.length }) : model.offline ? t('held.offline') : null

  // owr-b-5c (D12, R6): the two quiet buttons "Floor preview" and "Sheet PDF" left the band — they ARE the ⋯'s first two lines; Start
  // version N+1 is left out of the ⋯ while it is the ONE main.
  const more: MenuItemDef[] = [
    { id: 'preview', label: t('record.preview'), href: previewHref(model.prefix, instruction.id, shownId ?? null, model.language), target: '_blank', disabled: !shownId, description: shownId ? t('record.previewHint') : t('held.noVersion') },
    { id: 'pdf', label: t('record.sheet'), href: sheetHref(model.prefix, instruction.id, shownId ?? null), target: '_blank', disabled: !shownId, description: shownId ? t('record.sheetHint') : t('held.noVersion') },
    { id: 'sep1', separator: true },
    ...(primary === 'newVersion' ? [] : [{ id: 'newVersion', label: t('record.newVersion', { number: next }), disabled: !!newWhy, description: newWhy ? say(newWhy) : undefined, onSelect: () => actions?.onNewVersionOpen?.() }]),
    { id: 'discard', label: draft ? t('record.discard', { number: draft.number }) : t('record.discardNone'), disabled: !!discardWhy, description: discardWhy ? say(discardWhy) : undefined, onSelect: () => actions?.onDiscardOpen?.() },
    { id: 'sep2', separator: true },
    instruction.status === 'ACTIVE'
      ? { id: 'archive', label: t('record.archive'), disabled: !!statusWhy, description: statusWhy ? say(statusWhy) : t('record.archiveHint'), onSelect: () => actions?.onStatusOpen?.('ARCHIVED') }
      : { id: 'restore', label: t('record.restore'), disabled: !!statusWhy, description: statusWhy ? say(statusWhy) : undefined, onSelect: () => actions?.onStatusOpen?.('ACTIVE') },
  ]

  const primaryButton =
    primary === 'approve' && draft ? (
      <Button variant="primary" size="sm" heldReason={approveWhy ? say(approveWhy) : null} onClick={() => actions?.onApproveOpen?.()}>
        {t('record.approve', { number: draft.number })}
      </Button>
    ) : primary === 'newVersion' ? (
      <Button variant="primary" size="sm" disabled={model.busy === 'newVersion'} heldReason={newWhy ? say(newWhy) : null} onClick={() => actions?.onNewVersionOpen?.()}>
        {t('record.newVersion', { number: next })}
      </Button>
    ) : null

  // owr-b-5c (D12, pattern M): ONE pill — the version in force (or none, or archived); the draft (was a second pill: the same tone and
  // words as a flag), the instruction's number, for whom and the version shown as flags; the save words in `save` (never folded).
  const statusTone = instruction.status === 'ARCHIVED' ? 'neutral' : current ? 'success' : 'warning'
  const status = (
    <Pill tone={statusTone} size="sm" className={chipClassOf(statusTone)}>
      {instruction.status === 'ARCHIVED' ? t('list.status.ARCHIVED') : current ? t('record.inForce', { number: current.number }) : t('list.status.NONE')}
    </Pill>
  )
  const meta = (
    <>
      {draft && (
        <Tag tone={STATUS_TONE.DRAFT} className={chipClassOf(STATUS_TONE.DRAFT)}>
          {t('version.pill', { number: draft.number, status: t('status.DRAFT') })}
        </Tag>
      )}
      <Tag tone="neutral" className={chipClassOf('neutral')}>
        {instruction.number}
      </Tag>
      <Tag tone="neutral" className={chipClassOf('neutral')}>
        {instruction.style ? t('record.forRevision', { code: instruction.style.code, name: instruction.style.name, revision: instruction.style.revision }) : t('record.everyStyle')}
      </Tag>
      {shownVersion && (
        <Tag tone="neutral" className={chipClassOf('neutral')}>
          {t('record.showing', { number: shownVersion.number, status: t(`status.${shownVersion.status}`) })}
        </Tag>
      )}
    </>
  )
  const save = (
    <span className="fw-wi-hint" role="status">
      {model.busy === 'save' ? t('record.saving') : model.changes > 0 ? t('record.unsaved', { count: model.changes }) : model.savedAt ? t('record.savedAt', { time: formatTime(model.savedAt, { locale }) }) : ''}
    </span>
  )
  const showingOther = shownVersion && model.address.version && shownVersion.id !== (record.draftVersionId ?? record.currentVersionId)

  return (
    <>
      <RecordFrame
        recordType="WorkInstruction"
        personId={model.me}
        thread={null}
        threadLabel={`${instruction.operation.code} · ${instruction.operation.name}`}
        band={{
          back: <Link href={back.href}>{back.label}</Link>,
          title: instruction.operation.code,
          ref: instruction.operation.name,
          status,
          meta,
          save,
          primary: primaryButton ?? undefined,
          more,
          moreLabel: t('record.more'),
          design: true,
        }}
      >
        <Tabs
          ariaLabel={t('record.tabsLabel')}
          tabs={RECORD_TABS.map((tab) => ({
            id: tab,
            label: t(`tab.${tab}`),
            count: tab === 'steps' ? (model.draft?.steps.length ?? shown?.steps.length ?? null) : tab === 'media' ? (model.draft ? model.draft.steps.reduce((sum, step) => sum + step.media.length, 0) : (shownVersion?.media ?? null)) : tab === 'versions' ? record.versions.length : null,
            href: tabHref(tab),
          }))}
          active={model.address.tab}
          size="sm"
          overflow="scroll"
        />
        <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
        {model.changedElsewhere && (
          <Banner
            tone="warning"
            title={t('live.changed')}
            action={
              <Button size="sm" onClick={() => actions?.onReload?.()}>
                {t('live.reload')}
              </Button>
            }
          />
        )}
        {model.offline && <Banner tone="warning" title={t('held.offlineBanner')} />}
        {instruction.status === 'ARCHIVED' && <Banner tone="info" title={t('record.archivedBanner', { number: instruction.number })} />}
        {showingOther && (
          <Banner
            tone="info"
            title={t('record.showingOther', { number: shownVersion.number, status: t(`status.${shownVersion.status}`) })}
            action={
              <Button size="sm" asChild>
                <a href={`${model.prefix}/production/instructions/${encodeURIComponent(instruction.id)}${recordQuery({ ...model.address, version: null })}`}>{t('record.showLatest')}</a>
              </Button>
            }
          />
        )}
        {(model.address.tab === 'steps' || model.address.tab === 'media') && edit && shownVersion && !showingOther && (
          <Banner
            tone="info"
            title={say(edit)}
            action={
              shownVersion.status !== 'DRAFT' && !newWhy ? (
                <Button size="sm" onClick={() => actions?.onNewVersionOpen?.()}>
                  {t('record.newVersion', { number: next })}
                </Button>
              ) : undefined
            }
          />
        )}
        {model.address.tab === 'steps' && <StepsTab model={model} record={record} editable={editable} actions={actions} />}
        {model.address.tab === 'media' && <MediaTab model={model} editable={editable} actions={actions} />}
        {model.address.tab === 'versions' && <VersionsTab model={model} record={record} actions={actions} />}
        {model.address.tab === 'acks' && <AcksTab model={model} record={record} actions={actions} />}
        {editable && model.changes > 0 && (model.address.tab === 'steps' || model.address.tab === 'media') && (
          <EditModeBar count={model.changes} onDiscard={() => actions?.onDiscardChanges?.()} onApply={() => actions?.onSave?.()} applyLabel={t('record.save')} busy={model.busy === 'save'} applyHeldReason={saveWhy ?? (model.busy === 'save' ? t('held.busy') : null)} saveShortcut />
        )}
      </RecordFrame>
      {model.address.approve && draft && <ApproveDialog model={model} record={record} draft={draft} held={approveWhy} actions={actions} />}
      {model.dialog?.kind === 'newVersion' && <NewVersionDialog model={model} record={record} actions={actions} />}
      {model.dialog?.kind === 'discard' && draft && <DiscardDialog model={model} draft={draft} actions={actions} />}
      {model.dialog?.kind === 'status' && <StatusDialog model={model} record={record} actions={actions} />}
      {model.dialog?.kind === 'paper' && <PaperDialog model={model} actions={actions} />}
    </>
  )
}
