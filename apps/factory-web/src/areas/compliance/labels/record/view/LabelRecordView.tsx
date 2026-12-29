'use client'

import { useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { Lock, Printer as PrinterIcon } from 'lucide-react'
import { Banner, Card, KeyValue, type MenuItemDef } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { isPageKey } from '../../../../quality/_shared/hooks'
import { NoAccess, NoticeBanner, QUALITY_WAITING, RecordProblem } from '../../../../quality/_shared/parts'
// owr-b-6b (D12, pattern M): on the SHARED record frame — its design band in the shell's band row (no head of its own in the body).
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { FrameDoors, RecordTabs, RecordWaiting } from '../../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import type { LabelDetail } from '../../api'
import { activateHeld, classWords, isDirty, localActivation, localRender, newestRevision, patchOf, qrOfLabel, retireHeld, reviseHeld, saveHeld, testPrintHeld } from '../../model'
import { LabelsMessages, StatusPill } from '../../view/parts'
import type { LabelRecordActions, LabelRecordModel, RecordTab } from '../../view-model'
import { Builder, ContentFacts } from './Builder'
import { RecordDialogs } from './dialogs'
import { PrintsTab, VersionsTab } from './OtherTabs'
import { PreviewPanel } from './PreviewPanel'
import { kindOf, markingDirty, markingPatch, markingProblem } from '../../depth/model'
import { AddProofDialog, ApproveProofDialog, ArtworkTab, RetireProofDialog } from '../../depth/view/ArtworkTab'
import { BomCompositionCard } from '../../depth/view/BomComposition'
import { LanguagesTab } from '../../depth/view/LanguagesTab'
import { MarkingCard } from '../../depth/view/MarkingCard'
import { RulesCard } from '../../depth/view/RulesCard'
import { Kbd } from '../../../../../lib/keys/keys'

export type { LabelRecordActions, LabelRecordModel } from '../../view-model'

/**
 * SCR-053 the label record (design compliance.labels "Record: Label", 00 §2.2; Owner L1: the tabs in the band), on the DESIGN band of
 * the shared record frame (owr-b-6b, D12; prototype ui.js:164-168 bandHTML): ‹ Labels & marking · "<code> r<n>" · "PPE garment label"
 * in plain words · ONE status pill and no chip (owr-b-22b: the style it marks or shared, its classes and its name are Content's) ·
 * the save words · ONE
 * main — Activate revision N (the approval: held with the count of what still fails) on a draft, New revision on an active label —
 * · ⋯ Print test label first, Retire…, the print sheet as a PDF, the proof, Copy code, the shell's Print, the Keyboard line with the
 * page's keys first (⌘S, t, Alt ↑ / ↓; `?` opens it). Tabs: Content (the
 * builder: the form beside the live preview and the rule checks), Versions, Test prints. An active or retired label is
 * frozen: its content shows as text with the words why. It draws one view model and fetches nothing.
 */
export function LabelRecordView({ model, actions }: { model: LabelRecordModel; actions?: LabelRecordActions }) {
  return (
    <LabelsMessages>
      <Record model={model} actions={actions} />
    </LabelsMessages>
  )
}

function Record({ model, actions }: { model: LabelRecordModel; actions?: LabelRecordActions }) {
  const t = useT('labels')
  const list = { href: `${model.prefix}/compliance/labels`, label: t('record.back') }
  const back = (
    <Button size="sm" asChild>
      <Link href={list.href}>{list.label}</Link>
    </Button>
  )
  // owr-b-6b (D12, R1): before the label is read — no right, failed or missing, loading — the same design band (the way back, the
  // state's title) and today's state card in the body, with the same words.
  if (!model.can.view)
    return (
      <RecordWaiting look={QUALITY_WAITING} recordType="LabelTemplate" back={list} state="forbidden" title={t('noAccess.title')}>
        <NoAccess title={t('noAccess.title')} body={t('noAccess.body')} />
      </RecordWaiting>
    )
  if (model.detail.problem)
    return (
      <RecordWaiting look={QUALITY_WAITING} recordType="LabelTemplate" back={list} problem={model.detail.problem}>
        <RecordProblem problem={model.detail.problem} back={back} onRetry={actions?.onRetry} />
      </RecordWaiting>
    )
  if (!model.detail.value) return <RecordWaiting look={QUALITY_WAITING} recordType="LabelTemplate" back={list} />
  return <Ready detail={model.detail.value} model={model} actions={actions} />
}

function Ready({ detail, model, actions }: { detail: LabelDetail; model: LabelRecordModel; actions?: LabelRecordActions }) {
  const t = useT('labels')
  const locale = useLocale()
  const can = model.can
  const doors = useRef<RecordFrameState | null>(null) // owr-b-6b: `?` opens the frame's Keyboard window
  const d = useT('compliance-labels-depth')
  const editable = detail.status === 'DRAFT' && can.manage
  const draft = editable ? model.draft : null
  const depth = model.depth
  // B-W2b-270: the marking (kind, GPSR contact, QR target) saves with the builder's Save.
  const marking = editable ? (depth?.marking ?? null) : null
  const contentDirty = isDirty(detail, draft)
  const dirty = contentDirty || markingDirty(detail, marking)
  const changes = (draft ? Object.keys(patchOf(detail, draft)).length : 0) + Object.keys(markingPatch(detail, marking)).length
  const values = model.preview.value?.values ?? null
  const local = dirty && !!draft && !!values
  // The browser's render while anything is unsaved (content or marking), with the QR the server drew (B-W2b-270).
  const label = useMemo(
    () => (local && draft ? localRender(detail, draft, values, { marking, qr: qrOfLabel(model.preview.value?.label ?? null) }) : (model.preview.value?.label ?? null)),
    [local, draft, detail, values, marking, model.preview.value],
  )
  const activation = useMemo(() => (dirty && draft ? localActivation(detail, draft, values, model.today, marking) : detail.problems), [dirty, draft, detail, values, model.today, marking])
  const warnings = detail.warnings

  const activate = activateHeld(detail, can, activation.length, dirty)
  const revise = reviseHeld(detail, can)
  const retire = retireHeld(detail, can)
  const test = testPrintHeld(can, model.printers.value)
  const markingWrong = markingProblem(marking)
  const save = saveHeld(can, dirty, model.save.state === 'saving') ?? (markingWrong ? { key: markingWrong } : null)
  const words = (held: { key: string; params?: Record<string, string | number> } | null) => (held ? (held.key.startsWith('marking.') ? d(held.key) : t(held.key, held.params)) : null)

  // Keys: ⌘S saves the draft, t prints a test label, ? the keys (never while typing or in a dialog; ⌘S works in a field).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
        if (!editable || model.dialog) return
        event.preventDefault()
        if (!save) actions?.onSave?.()
        return
      }
      if (model.dialog || !isPageKey(event)) return
      if (event.key === 't' && !test) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'test', printerId: null, copies: 1 })
      } else if (event.key === '?') {
        event.preventDefault()
        doors.current?.openKeys?.() // owr-b-6b (R10): the frame's ONE Keyboard window, the label's keys first
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions, editable, model.dialog, save, test])

  const tabs: { id: RecordTab; label: string; count?: number | null }[] = [
    { id: 'content', label: t('tab.content') },
    // B-W2b-270: Languages and Artwork & approval (the artwork count: its proofs).
    ...(depth ? [{ id: 'languages' as const, label: d('tab.languages') }, { id: 'artwork' as const, label: d('tab.artwork'), count: depth.artwork.value?.versions.length ?? null }] : []),
    { id: 'versions', label: t('tab.versions'), count: detail.revisions.length },
    ...(can.printView ? [{ id: 'prints' as const, label: t('tab.prints'), count: model.prints.value?.length ?? null }] : []),
  ]
  const tab = tabs.some((entry) => entry.id === model.tab) ? model.tab : 'content'
  const recordHref = `${model.prefix}/compliance/labels/${encodeURIComponent(detail.id)}`

  const primary =
    detail.status === 'DRAFT' ? (
      <Button size="sm" variant="primary" heldReason={words(activate)} onClick={() => actions?.onDialog?.({ kind: 'activate' })}>
        {t('action.activate', { revision: detail.revision })}
      </Button>
    ) : detail.status === 'ACTIVE' ? (
      <Button size="sm" variant="primary" heldReason={words(revise)} onClick={() => actions?.onDialog?.({ kind: 'revise' })}>
        {t('action.revise', { revision: newestRevision(detail) + 1 })}
      </Button>
    ) : null
  // owr-b-6b (R6, R7): ONE main — Activate / New revision; Print test label beside it is the ⋯'s TOP line (same act, words, held reason).
  // A retired label has no step: Print test label is the lone button and stays the main, with its variant.
  const testButton = (
    <Button size="sm" heldReason={words(test)} onClick={() => actions?.onDialog?.({ kind: 'test', printerId: null, copies: 1 })} aria-keyshortcuts="t">
      <PrinterIcon size={14} aria-hidden /> <span className="fw-lb-hide-phone">{t('action.test')}</span>
    </Button>
  )
  const more: MenuItemDef[] = [
    ...(primary ? [{ id: 'test', label: t('action.test'), icon: <PrinterIcon size={14} aria-hidden />, disabled: !!test, description: words(test) ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'test', printerId: null, copies: 1 }) } as MenuItemDef] : []),
    ...(detail.status === 'RETIRED' ? [{ id: 'revise', label: t('action.revise', { revision: newestRevision(detail) + 1 }), disabled: !!revise, description: words(revise) ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'revise' }) }] : []),
    { id: 'retire', label: t('action.retire'), tone: 'danger' as const, disabled: !!retire, description: words(retire) ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'retire', reason: '' }) },
    { id: 'sheet', label: t('action.sheet'), disabled: !model.preview.value, description: model.preview.value ? t('action.sheetHint') : t('held.noPreview'), onSelect: () => actions?.onPrintSheet?.() },
    // B-W2b-270 (design tab lb-proof): the label proof in a new tab — the approved proof, else the sample label PDF.
    ...(depth ? [{ id: 'proof', label: d('action.proof'), description: depth.artwork.value?.approvedId ? d('action.proofApproved') : d('action.proofSample'), onSelect: () => actions?.onOpenProof?.(null) }] : []),
    { id: 'copy', label: t('action.copy'), onSelect: () => actions?.onCopy?.(detail.code) },
    // owr-b-6b (R10): the page's own "Keyboard shortcuts" line left — its keys are the band's `keys`, first in the frame's Keyboard line.
  ]

  const saveWords =
    model.save.state === 'saving' ? (
      <span className="fw-lb-save" role="status">
        <Spinner size={12} /> {t('save.saving')}
      </span>
    ) : model.save.state === 'failed' ? (
      <span className="fw-lb-save is-failed" role="status">
        {t('save.failed')}
      </span>
    ) : dirty ? (
      <span className="fw-lb-save" role="status">
        {t('save.unsaved', { count: changes })}
      </span>
    ) : model.save.at ? (
      <span className="fw-lb-save" role="status">
        {t('save.saved', { time: formatTime(model.save.at, { locale }) })}
      </span>
    ) : null

  const classes = classWords(detail.style)
  // B-W2b-270: the builder's W2b cards (the marking after the maker; the BOM's composition after the label's).
  const slots = depth
    ? {
        afterMaker: <MarkingCard detail={detail} depth={depth} editable={editable} prefix={model.prefix} onMarking={actions?.onMarking} onRetry={actions?.onRetryChecks} />,
        afterComposition: (
          <BomCompositionCard
            depth={depth}
            labelId={detail.id}
            current={draft?.composition ?? detail.composition}
            language={(draft?.languages ?? detail.languages)[0] ?? 'it'}
            onUse={draft ? (composition) => actions?.onDraft?.({ ...draft, composition }) : undefined}
            onRetry={actions?.onRetryTextile}
          />
        ),
      }
    : undefined
  return (
    <>
      <RecordFrame
        recordType="LabelTemplate"
        personId={null}
        thread={null}
        threadLabel={t('record.title', { code: detail.code, revision: detail.revision })}
        band={{
          back: <Link href={`${model.prefix}/compliance/labels`}>{t('record.back')}</Link>,
          title: t('record.title', { code: detail.code, revision: detail.revision }),
          // owr-b-6b (R2): the title's sub-part in plain words. owr-gh-s2-nl-compliance (V04-P10): the label's OWN kind (the list's
          // Kind words: "Fibre & care", "Glove marking"…), not "PPE garment label" on every label; a W1 row with no kind stays a PPE
          // garment label (kindOf), whose words are labels' record.kind.
          ref: kindOf(detail) === 'PPE_GARMENT' ? t('record.kind') : d(`kind.${kindOf(detail)}`),
          // owr-b-6b (R3, R5): ONE pill; the save words are the band's `save`; the Live word left (W12). owr-b-22b (B2/B3; brief
          // owr-b-22): no chip — the style it marks (a link with the right) or "shared", its classes and its name are no state flags: they
          // left the band for Content (the style and its classes head it; the name is its first fact / field).
          status: <StatusPill status={detail.status} flag />,
          save: saveWords ?? undefined,
          primary: primary ?? testButton,
          more,
          moreLabel: t('record.more'),
          // The label's own keys (were its ⋯ › Keyboard shortcuts window), first in the frame's Keyboard window; `?` opens it.
          keys: [
            { keys: ['⌘', 'S'], label: t('keys.save') },
            { keys: ['t'], label: t('keys.test') },
            { keys: ['Alt', '↑'], label: t('keys.moveUp') },
            { keys: ['Alt', '↓'], label: t('keys.moveDown') },
          ],
          design: true, // owr-b-6b (D12)
        }}
      >
        <FrameDoors into={doors} />
        <RecordTabs ns="quality" tabs={tabs} active={tab} tabHref={(id) => `${recordHref}?tab=${id}`} />
        {model.changed && (
          <Banner
            tone="info"
            title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
            action={
              <Button size="sm" onClick={() => actions?.onReload?.()}>
                {t('record.reload')}
              </Button>
            }
          >
            {dirty ? t('record.changedDirty') : undefined}
          </Banner>
        )}
        <NoticeBanner notice={model.notice} namespace={model.notice?.key.startsWith('depth.') ? 'compliance-labels-depth' : 'labels'} onDismiss={actions?.onDismissNotice} />
        {detail.status !== 'DRAFT' && (
          <Banner
            tone="info"
            title={
              <span className="fw-q-cell-row">
                <Lock size={14} aria-hidden /> {t(detail.status === 'ACTIVE' ? 'record.frozenActive' : 'record.frozenRetired', { code: detail.code, revision: detail.revision })}
              </span>
            }
          />
        )}
        {detail.status === 'DRAFT' && !can.manage && <Banner tone="info" title={t('record.viewOnly')} />}

        {tab === 'content' && (
          <div className="fw-lb-builder">
            <div className="fw-lb-main">
              {/* owr-b-22b (B3; brief owr-b-22): the style it marks (a link with the right) or "shared", with its classes — left the band. */}
              <Card padded>
                <KeyValue
                  dense
                  columns={2}
                  labelCase="sentence"
                  items={[
                    {
                      label: t('list.col.style'),
                      value: detail.style ? (
                        can.styles ? (
                          <Link className="fw-q-link fw-q-code" href={`${model.prefix}/products/styles/${encodeURIComponent(detail.style.id)}?tab=compliance`}>
                            {detail.style.code}
                          </Link>
                        ) : (
                          detail.style.code
                        )
                      ) : (
                        t('list.shared')
                      ),
                      hint: detail.style ? undefined : t('list.sharedHint'),
                    },
                    ...(classes ? [{ label: t('family.class'), value: classes }] : []),
                  ]}
                />
              </Card>
              {draft && (
                <Card padded className="fw-lb-savebar">
                  <span className="fw-lb-savebar-row" role="region" aria-label={t('save.bar')}>
                    <span>{dirty ? t('save.unsaved', { count: changes }) : t('save.none')}</span>
                    <span className="fw-lb-savebar-keys fw-keyhint" aria-hidden>
                      <Kbd>⌘</Kbd>
                      <Kbd>S</Kbd>
                    </span>
                    <span className="fw-lb-grow" />
                    <Button size="sm" onClick={() => actions?.onDialog?.({ kind: 'discard' })} heldReason={dirty ? null : t('held.nothing')}>
                      {t('save.discard')}
                    </Button>
                    <Button size="sm" variant="primary" heldReason={words(save)} onClick={() => actions?.onSave?.()} aria-keyshortcuts="Meta+S Control+S">
                      {t('save.save')}
                    </Button>
                  </span>
                </Card>
              )}
              {draft ? <Builder detail={detail} draft={draft} problems={activation} onDraft={(next) => actions?.onDraft?.(next)} slots={slots} /> : <ContentFacts detail={detail} slots={slots} />}
            </div>
            <PreviewPanel
              detail={detail}
              model={model}
              actions={actions}
              label={label}
              activation={detail.status === 'DRAFT' ? activation : []}
              warnings={warnings}
              local={local}
              extra={depth ? <RulesCard depth={depth} labelId={detail.id} prefix={model.prefix} onMarket={actions?.onMarket} onRetryChecks={actions?.onRetryChecks} onRetryTextile={actions?.onRetryTextile} /> : undefined}
            />
          </div>
        )}
        {tab === 'languages' && depth && <LanguagesTab detail={detail} draft={draft} depth={depth} prefix={model.prefix} dialog={model.dialog} actions={actions} />}
        {tab === 'artwork' && depth && <ArtworkTab detail={detail} depth={depth} prefix={model.prefix} workOrders={can.workOrders} actions={actions} />}
        {tab === 'versions' && <VersionsTab detail={detail} model={model} />}
        {tab === 'prints' && <PrintsTab model={model} actions={actions} />}
      </RecordFrame>
      <RecordDialogs detail={detail} model={model} actions={actions} activation={activation} />
      {depth && model.dialog?.kind === 'approveProof' && <ApproveProofDialog detail={detail} depth={depth} dialog={model.dialog} busy={model.busy} actions={actions} />}
      {depth && model.dialog?.kind === 'addProof' && <AddProofDialog detail={detail} depth={depth} dialog={model.dialog} busy={model.busy} actions={actions} />}
      {depth && model.dialog?.kind === 'retireProof' && <RetireProofDialog depth={depth} dialog={model.dialog} busy={model.busy} actions={actions} />}
    </>
  )
}
