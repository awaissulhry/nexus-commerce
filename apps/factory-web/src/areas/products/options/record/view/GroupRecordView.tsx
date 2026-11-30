'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { Lock, Plus } from 'lucide-react'
import { Banner, Card, KeyValue, type MenuItemDef } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-5c: every band chip is the design's flag in its tone
import { RecordFrame, type RecordFrameState } from '../../../../_shared/record-frame/RecordFrame'
import { isPageKey } from '../../../library/model'
import { LIBRARY_WAITING, SaveWords } from '../../../library/parts'
import { FrameDoors, RecordTabs, RecordWaiting } from '../../../../_shared/record-frame/pattern-m'
import { effectsInOrder, OPTION_TABS, STATUS_TONE, type GroupRecord, type OptionTab } from '../../model'
import type { GroupRecordActions, GroupRecordModel } from '../../view-model'
import { GroupFormDialog } from '../../view/GroupFormDialog'
import { ResultBanner, useSay } from '../../view/parts'
import { RecordDialogs } from './RecordDialogs'
import { EffectsTab } from './EffectsTab'
import { OptionsTab } from './OptionsTab'
import { RulesTab } from './RulesTab'
import { StylesTab } from './StylesTab'
import '../../../library/library.css'
import '../../options.css'

export type { GroupRecordModel, GroupRecordActions } from '../../view-model'

/** The record's catalogues: its own words, the libraries' (problems, common, record), the list frame's. */
export function RecordMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={['products-options', 'library', 'lists']}>{children}</WithMessages>
}

/**
 * SCR-114-record — an option group (design products.options rec "Option group"), on the shared record frame (owr-b-5c, plan
 * § 3 D12; prototype ui.js:164-168 bandHTML): the design band (‹ Options & rules · the code · its name as the ref · ONE pill
 * (its state) · options outside the certificate as a flag, only while there are some (owr-b-22a: its description and "kind · picks ·
 * company" are the facts above the Options tab) · the save words · the
 * tab's ONE main · ⋯ Edit group, Archive / Restore, Copy code, the shell's Print, the Keyboard line with n · ⌘S first) and the
 * tabs Options (autosave per cell: code, name, the price surcharge with the price grain, a free-text value
 * and its length and pattern, outside the certificate), Rules (RuleBuilder; the set saved with the EditModeBar), Price &
 * BOM effects (autosave per cell; quantities per size with SizeColumns) and Styles (the styles that offer it, their own
 * minimum and maximum; Add styles). Read-only (archived, no right, offline) = text with the reason. It fetches nothing.
 */
export function GroupRecordView({ model, actions }: { model: GroupRecordModel; actions?: GroupRecordActions }) {
  return (
    <RecordMessages>
      <Record model={model} actions={actions} />
    </RecordMessages>
  )
}

function Record({ model, actions }: { model: GroupRecordModel; actions?: GroupRecordActions }) {
  const t = useT('products-options')
  const back = { href: `${model.prefix}/products/options`, label: t('record.back') }
  if (model.group.status === 'ready') return <Ready group={model.group.value} model={model} actions={actions} />
  return <RecordWaiting look={LIBRARY_WAITING} recordType="OptionGroup" back={back} state={model.group.status} problem={model.group.status === 'error' ? model.group.problem : null} onRetry={() => actions?.onRetry?.()} />
}

/** Why the library's cells, rules and effects may not change now (null: they may). */
export function manageHeld(group: GroupRecord, model: Pick<GroupRecordModel, 'can' | 'offline' | 'busy'>, t: (key: string) => string): string | null {
  if (group.status === 'ARCHIVED') return t('held.archived')
  if (!group.may.manage || !model.can.manage) return t('held.noManage')
  if (model.offline) return t('held.offline')
  return null
}

function Ready({ group, model, actions }: { group: GroupRecord; model: GroupRecordModel; actions?: GroupRecordActions }) {
  const t = useT('products-options')
  const tl = useT('library')
  const locale = useLocale()
  const href = `${model.prefix}/products/options/${group.id}`
  const archived = group.status === 'ARCHIVED'
  const held = manageHeld(group, model, t)
  const offerHeld = archived ? t('held.archived') : !model.can.offer ? t('held.noOffer') : model.offline ? t('held.offline') : null
  const primary: { label: string; held: string | null; open: () => void } | null =
    model.tab === 'options'
      ? { label: t('options.add'), held: held ?? (model.busy ? tl('held.busy') : null), open: () => actions?.onDialog?.({ kind: 'addValue', draft: { code: '', name: '', freeText: group.kind === 'FREE_TEXT', maxLength: group.kind === 'FREE_TEXT' ? '30' : '', pattern: '' }, busy: false, problem: null, refused: [], messages: [] }) }
      : model.tab === 'effects'
        ? {
            label: t('effects.add'),
            held: held ?? (group.values.every((value) => value.status !== 'ACTIVE') ? t('effects.held.noOptions') : null),
            open: () => {
              const first = group.values.find((value) => value.status === 'ACTIVE')
              if (first) actions?.onDialog?.({ kind: 'effect', mode: 'new', effectId: null, draft: { valueId: first.id, kind: 'BOM_ADD', item: null, target: null, qty: '', uom: '', section: '', operation: null, minutes: '', note: '' }, material: { q: '', results: null }, target: { q: '', results: null }, operation: { q: '', results: null }, busy: false, problem: null, refused: [], messages: [] })
            },
          }
        : model.tab === 'styles'
          ? { label: t('styles.add'), held: offerHeld, open: () => actions?.onDialog?.({ kind: 'styles', q: '', results: null, picked: [], busy: false, outcome: null }) }
          : null
  const doors = useRef<RecordFrameState | null>(null) // owr-b-5c: the frame's Keyboard window, for the page's `?`

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPageKey(event) || model.dialog) return
      if (event.key === 'n' && primary && !primary.held) {
        event.preventDefault()
        primary.open()
      } else if (event.key === '?') {
        event.preventDefault()
        doors.current?.openKeys?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const manageRight = model.can.manage && group.may.manage !== false
  const more: MenuItemDef[] = [
    { id: 'edit', label: t('record.edit'), disabled: !!held, description: held ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'edit', form: { mode: 'edit', draft: { companyId: group.companyId ?? '', code: group.code, name: group.name, description: group.description ?? '', kind: group.kind, minPicks: String(group.minPicks), maxPicks: group.maxPicks === null ? '' : String(group.maxPicks) }, companies: [], everyCompany: false, busy: false, problem: null, refused: [], messages: [] } }) },
    archived
      ? { id: 'restore', label: t('record.restore'), disabled: !model.can.manage, description: model.can.manage ? undefined : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'restore' }) }
      : { id: 'archive', label: t('record.archive'), tone: 'danger', disabled: !manageRight, description: manageRight ? undefined : t('held.noManage'), onSelect: () => actions?.onDialog?.({ kind: 'archive' }) },
    {
      id: 'copy',
      label: tl('list.copyCode'),
      onSelect: () => {
        void navigator.clipboard?.writeText(group.code).catch(() => undefined)
      },
    },
  ]
  const effects = effectsInOrder(group)
  const counts: Record<OptionTab, number> = { options: group.values.filter((value) => value.status === 'ACTIVE').length, rules: group.counts.rules, effects: effects.length + group.effects.filter((effect) => effect.kind === 'PRICE').length, styles: group.counts.styles }
  const dialog = model.dialog

  return (
    <RecordFrame
      recordType="OptionGroup"
      personId={null}
      thread={null}
      threadLabel={`${group.code} · ${group.name}`}
      band={{
        back: <Link href={`${model.prefix}/products/options`}>{t('record.back')}</Link>,
        // owr-b-5c (D12, pattern M): the code is the title, its name the ref; ONE pill (the state).
        // owr-b-22a (brief owr-b-22 B2, B3): + ONE STATE flag — the options outside the certificate (a problem), only while there are
        // some. The description and "kind · picks · company" left the band: the group's facts above the Options tab (GroupFacts).
        title: group.code,
        ref: group.name,
        status: (
          <Pill tone={STATUS_TONE[group.status]} className={chipClassOf(STATUS_TONE[group.status])}>
            {tl(`status.${group.status}`)}
          </Pill>
        ),
        meta:
          group.outsideCertificate > 0 ? (
            <Tag tone="warning" className={chipClassOf('warning')}>
              {t('record.outside', { count: group.outsideCertificate })}
            </Tag>
          ) : undefined,
        save: <SaveWords state={model.save.state} at={model.save.at} />,
        primary: primary ? (
          <Button size="sm" variant="primary" heldReason={primary.held} onClick={primary.open} aria-keyshortcuts="n">
            <Plus size={14} aria-hidden /> {primary.label}
          </Button>
        ) : undefined,
        more,
        moreLabel: tl('record.more'),
        // The page's own keys, first in the frame's Keyboard window (its "Keyboard shortcuts" line left the ⋯: the frame ends it with Keyboard).
        keys: [
          { keys: ['n'], label: t('keys.add') },
          { keys: ['⌘', 'S'], label: tl('keys.save') },
        ],
        design: true,
      }}
    >
      <FrameDoors into={doors} />
      <RecordTabs ns="library" tabs={OPTION_TABS.map((tab) => ({ id: tab, label: t(`tab.${tab}`), count: counts[tab] }))} active={model.tab} tabHref={(tab) => `${href}?tab=${tab}`} />
      {model.changed && (
        <Banner
          tone="info"
          title={tl('record.changed', { time: formatTime(model.changed.at, { locale }) })}
          action={
            <Button size="sm" onClick={() => actions?.onReload?.()}>
              {tl('record.reload')}
            </Button>
          }
        />
      )}
      {model.offline && <Banner tone="warning" title={t('offline.title')}>{t('offline.record')}</Banner>}
      <ResultBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {model.refused && model.refused.messages.length > 0 && model.notice?.tone === 'danger' && (
        <Banner tone="warning" title={t('refused.title')}>
          <ul className="fw-lib-list">
            {model.refused.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </Banner>
      )}
      {archived && <Banner tone="info" title={<span className="fw-lib-inline"><Lock size={14} aria-hidden /> {t('record.archivedBanner')}</span>} />}
      {model.tab === 'rules' ? (
        <RulesTab group={group} model={model} actions={actions} />
      ) : model.tab === 'effects' ? (
        <EffectsTab group={group} model={model} actions={actions} />
      ) : model.tab === 'styles' ? (
        <StylesTab group={group} model={model} actions={actions} />
      ) : (
        <>
          <GroupFacts group={group} model={model} />
          {model.takes /* B-W2b-374: what a chosen value takes */}
          <OptionsTab group={group} model={model} actions={actions} />
        </>
      )}
      {dialog?.kind === 'edit' && <GroupFormDialog form={dialog.form} onDraft={actions?.onGroupDraft} onSave={actions?.onSaveGroup} onClose={() => actions?.onDialog?.(null)} />}
      <RecordDialogs group={group} model={model} actions={actions} />
    </RecordFrame>
  )
}

// owr-b-22a (brief owr-b-22 B3): the group's facts that left the record band — its kind and picks, whom it is for and its description
// (today's band words) — first in the body, above the Options tab (the group has no Overview of its own; the Edit group window changes them).
function GroupFacts({ group, model }: { group: GroupRecord; model: GroupRecordModel }) {
  const t = useT('products-options')
  const say = useSay()
  return (
    <Card padded>
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          { label: t('group.kind'), value: [t(`kind.${group.kind}`), t('record.picks', { picks: say(group.picks) })].join(' · ') },
          { label: t('group.company'), value: group.companyId ? (model.companyName ?? t('record.ownCompany')) : t('list.everyCompany') },
          ...(group.description ? [{ label: t('group.description'), value: group.description }] : []),
        ]}
      />
    </Card>
  )
}
