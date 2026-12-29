'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Lock, Plus } from 'lucide-react'
import { Banner, Field, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-5c: every band chip is the design's flag in its tone
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { isPageKey } from '../../../library/model'
import { LIBRARY_WAITING, LibraryMessages, NoticeBanner, SaveWords } from '../../../library/parts'
import { FrameDoors, RecordTabs, RecordWaiting } from '../../../../_shared/record-frame/pattern-m'
import { leatherFactsMissing } from '@nexus/factory-domain/product/materials/rules'
import { WhatLeather } from '../../quick/WhatLeather'
import type { MaterialView } from '../../api'
import { STATUS_TONE, tabsFor, type MaterialTab } from '../../model'
import type { MaterialRecordActions, MaterialRecordViewModel } from '../record-model'
import { ColoursTab, ColourDialog } from './ColoursTab'
import { ComplianceTab } from './ComplianceTab'
import { OverviewTab } from './OverviewTab'
import { PropertiesTab } from './PropertiesTab'
import { StockTab } from './StockTab'
import { SuppliersTab } from './SuppliersTab'
// B-W2b-238: Where used (PRD-036), the approval in the band (PRD-035).
import { WhereUsedTab } from '../../whereused/view/WhereUsedTab'
import { APPROVAL_TONE, NO_DEPTH } from '../../approval/depth-model'

export type { MaterialRecordViewModel, MaterialRecordActions } from '../record-model'

/**
 * SCR-048 — the material record (design products.materials "Record: Material"; 00 §2.2; Owner L1: the tabs always in
 * view), on the shared record frame (owr-b-5c, plan § 3 D12; prototype ui.js:164-168 bandHTML): the design band — ‹ Materials
 * & trims · the code · its name as the ref · ONE pill (its state) · the approval as a flag while it is not Approved (owr-b-22a: the
 * kind, tracking, Cr VI, PPE and the default supplier are the Overview's) · the save words · New colour as the ONE main · ⋯ (Archive / Reactivate, Copy
 * code, the shell's Print, the Keyboard line: n · ⌘S first). Then the link tabs: Overview (identity and units with the live
 * converter; the facts people ask first), Colours, Properties & grades, Suppliers & prices (the standard cost: cost grain
 * only), Compliance (evidence rules, the certificates covering it, its lots' test results) and Stock (Warehouse's numbers,
 * read only). No thread. It fetches nothing.
 */
export function MaterialRecordView({ model, actions }: { model: MaterialRecordViewModel; actions?: MaterialRecordActions }) {
  return (
    <LibraryMessages>
      <Record model={model} actions={actions} />
    </LibraryMessages>
  )
}

function Record({ model, actions }: { model: MaterialRecordViewModel; actions?: MaterialRecordActions }) {
  const t = useT('library')
  const back = { href: `${model.prefix}/products/materials`, label: t('material.back') }
  const loaded = model.material
  if (loaded.status === 'ready') return <Ready material={loaded.value} model={model} actions={actions} />
  return <RecordWaiting look={LIBRARY_WAITING} recordType="Item" back={back} state={loaded.status} problem={loaded.status === 'error' ? loaded.problem : null} onRetry={() => actions?.onRetry?.()} />
}

function Ready({ material, model, actions }: { material: MaterialView; model: MaterialRecordViewModel; actions?: MaterialRecordActions }) {
  const t = useT('library')
  const td = useT('products-materials-depth')
  const locale = useLocale()
  const href = `${model.prefix}/products/materials/${material.id}`
  const tabs = tabsFor(model.can)
  const archived = material.status === 'ARCHIVED'
  const manage = model.can.materialsManage && !archived
  const doors = useRef<RecordFrameState | null>(null) // owr-b-5c: the frame's Keyboard window, for the page's `?`

  // n: a new colour; ?: the keys (the frame's Keyboard window) — never while typing or in a dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || model.dialog) return
      if (event.key === 'n' && manage) {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'colour', colourId: null })
      } else if (event.key === '?') {
        event.preventDefault()
        doors.current?.openKeys?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const more: MenuItemDef[] = [
    archived
      ? { id: 'reactivate', label: t('material.action.reactivate'), disabled: !model.can.materialsManage, description: model.can.materialsManage ? undefined : t('held.noManage'), onSelect: () => actions?.onReactivate?.() }
      : { id: 'archive', label: t('material.action.archive'), tone: 'danger', disabled: !model.can.materialsManage, description: model.can.materialsManage ? undefined : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'archive' }) },
    {
      id: 'copy',
      label: t('list.copyCode'),
      onSelect: () => {
        void navigator.clipboard?.writeText(material.code).catch(() => undefined)
      },
    },
  ]

  return (
    <RecordFrame
      recordType="Item"
      personId={null}
      thread={null}
      threadLabel={`${material.code} · ${material.name}`}
      band={{
        back: <Link href={`${model.prefix}/products/materials`}>{t('material.back')}</Link>,
        // owr-b-5c (D12, pattern M): the code is the title, its name the ref; ONE pill (the state).
        // owr-b-22a (brief owr-b-22 B2, B3): + ONE STATE flag — the approval for use, only while it is not Approved (Pending waits on
        // someone, Conditional / Blocked hold it; the list's Approval column). The kind, tracking, Cr VI, PPE, the default supplier and
        // the base unit left the band: the Overview shows them (Identity: tracking, base unit; At a glance: kind, default supplier, Cr VI,
        // PPE) and the Compliance tab the approval with what it means.
        title: material.code,
        ref: material.name,
        status: (
          <Pill tone={STATUS_TONE[material.status]} className={chipClassOf(STATUS_TONE[material.status])}>
            {t(`status.${material.status}`)}
          </Pill>
        ),
        // owr-b-28 (28.3; look B-14c): a pending approval waits on someone — the design's yellow "what waits" flag, and its words say what
        // waits ("Approval pending", not a lone "Pending"); Conditional / Blocked keep their state words and tones (the list's column).
        meta:
          material.approval && material.approval !== 'APPROVED' ? (
            material.approval === 'PENDING' ? (
              <Tag tone="warning" className={chipClassOf('warning')}>
                {td('approval.pendingFlag')}
              </Tag>
            ) : (
              <Tag tone={APPROVAL_TONE[material.approval]} className={chipClassOf(APPROVAL_TONE[material.approval])}>
                {td(`approval.state.${material.approval}`)}
              </Tag>
            )
          ) : undefined,
        save: <SaveWords state={model.save.state} at={model.save.at} />,
        primary: (
          <Button size="sm" variant="primary" heldReason={archived ? t('material.held.archived') : !model.can.materialsManage ? t('held.noManage') : model.busy ? t('held.busy') : null} onClick={() => actions?.onDialog?.({ kind: 'colour', colourId: null })} aria-keyshortcuts="n">
            <Plus size={14} aria-hidden /> {t('material.action.newColour')}
          </Button>
        ),
        more,
        moreLabel: t('record.more'),
        // The page's own keys, first in the frame's Keyboard window (its "Keyboard shortcuts" line left the ⋯: the frame ends it with Keyboard).
        keys: [
          { keys: ['n'], label: t('keys.newColour') },
          { keys: ['⌘', 'S'], label: t('keys.save') },
        ],
        design: true,
      }}
    >
      <FrameDoors into={doors} />
      <RecordTabs ns="library" tabs={tabs.map((tab) => ({ id: tab, label: tab === 'whereused' ? td('tab.whereused') : t(`material.tab.${tab}`), count: tab === 'colours' ? material.colours.filter((colour) => colour.status === 'ACTIVE').length : null }))} active={model.tab} tabHref={(tab) => `${href}?tab=${tab}`} />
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
      <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {archived && <Banner tone="info" title={<span className="fw-lib-inline"><Lock size={14} aria-hidden /> {t('material.archivedBanner')}</span>} />}
      {model.refused && model.refused.messages.length > 0 && model.notice?.tone === 'danger' && (
        <Banner tone="warning" title={t('material.refusedTitle')}>
          <ul className="fw-lib-list">
            {model.refused.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </Banner>
      )}
      {!archived && leatherFactsMissing(material).length > 0 ? <WhatLeather key={material.version} materialId={material.id} onSaved={() => actions?.onReload?.()} /> : null}
      <Body tab={model.tab} material={material} model={model} actions={actions} />
      {model.dialog?.kind === 'colour' && <ColourDialog material={material} colourId={model.dialog.colourId} model={model} actions={actions} />}
      {model.dialog?.kind === 'archive' && <ArchiveDialog material={material} busy={model.busy} actions={actions} />}
    </RecordFrame>
  )
}

function Body({ tab, material, model, actions }: { tab: MaterialTab; material: MaterialView; model: MaterialRecordViewModel; actions?: MaterialRecordActions }) {
  switch (tab) {
    case 'colours':
      return <ColoursTab material={material} model={model} actions={actions} />
    case 'properties':
      return <PropertiesTab key={`${material.id}-${material.version}`} material={material} model={model} actions={actions} />
    case 'suppliers':
      return <SuppliersTab key={`${material.id}-${material.version}`} material={material} model={model} actions={actions} />
    case 'compliance':
      return <ComplianceTab key={`${material.id}-${material.version}`} material={material} model={model} actions={actions} />
    case 'stock':
      return <StockTab material={material} model={model} />
    case 'whereused':
      return <WhereUsedTab model={model.depth ?? NO_DEPTH} actions={actions?.depth} prefix={model.prefix} />
    default:
      return <OverviewTab key={`${material.id}-${material.version}`} material={material} model={model} actions={actions} />
  }
}

function ArchiveDialog({ material, busy, actions }: { material: MaterialView; busy: boolean; actions?: MaterialRecordActions }) {
  const t = useT('library')
  const [reason, setReason] = useState('')
  const close = () => actions?.onDialog?.(null)
  const go = () => {
    if (busy) return
    void actions?.onArchive?.(reason.trim()).then((done) => done && close())
  }
  return (
    <Modal
      open
      onClose={close}
      title={t('material.archive.title', { code: material.code })}
      size="md"
      footer={
        <>
          <Button onClick={close}>{t('common.back')}</Button>
          <Button variant="danger" heldReason={busy ? t('held.busy') : null} onClick={go}>
            {t('material.action.archive')}
          </Button>
        </>
      }
    >
      <div className="fw-lib-dialog">
        <ul className="fw-lib-list">
          <li>{t('materials.archive.reach')}</li>
          <li>{t('materials.archive.kept')}</li>
          <li>{t('materials.archive.back')}</li>
        </ul>
        <Field label={t('dialog.reason')} hint={t('dialog.reasonHint')}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
        </Field>
      </div>
    </Modal>
  )
}
