'use client'

import { useMemo } from 'react'
import { Check, ClipboardPaste, List, MoreHorizontal, Plus, RotateCcw, WandSparkles, WifiOff } from 'lucide-react'
import { Banner, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { PartReading, Section, useUnitWords } from '../../../../../../lib/record-sections/Kit'
import type { MeasurementSpecView } from '../api'
import { approveHeld, missingCount, NO_SPEC, reopenHeld, specHeld, specRowsOf, startHeld, type SpecActions, type SpecModel } from '../spec-model'
import { SizeTable } from './SizeTable'
import { SpecDialogs } from './SpecDialogs'
import { sized } from '../../../../../../lib/size'
import '../spec.css'

/**
 * SCR-344 — the product's size table (B-W2b-240 measurement spec; owb-pd-lm3, look match A5, prototype prodSizesTab "Size table"): the
 * section kit's head — "Size table", "7 points × 5 sizes, in mm. Type in the columns Base, Step and ±.", Add points, ⋯ (Apply grade
 * rule, Paste from a sheet, Approve / Reopen, settings, archive) — and one row per point: Base · Step · each size · ± (SizeTable). What
 * is still missing, offline and the notices stand above the table. Revision-bound: a released revision's table is text (the tab's
 * lock line says why). It draws the view model and fetches nothing (use-spec.ts loads it).
 */
export function SpecSection({ spec, actions }: { spec?: SpecModel; actions?: SpecActions }) {
  return (
    <WithMessages namespaces={['products-sizes-depth', 'products', 'lists', /* the kit's ⓘ */ 'orders', /* the unit's words */ 'stock']}>
      <Body model={spec ?? NO_SPEC} actions={actions} />
    </WithMessages>
  )
}

function Body({ model, actions }: { model: SpecModel; actions?: SpecActions }) {
  const t = useT('products-sizes-depth')
  const part = model.part
  if (part.status === 'idle') return null
  if (part.status === 'error')
    return (
      <Section id="pd-size-table" icon={<List />} tone="slate" title={t('spec.tableTitle')}>
        <Banner
          tone="danger"
          title={t('spec.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry?.()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(part.problem)}
        </Banner>
      </Section>
    )
  if (part.status === 'loading')
    return (
      <Section id="pd-size-table" icon={<List />} tone="slate" title={t('spec.tableTitle')}>
        <PartReading rows={4} />
      </Section>
    )
  return <Ready view={part.value} model={model} actions={actions} />
}

function Ready({ view, model, actions }: { view: MeasurementSpecView; model: SpecModel; actions?: SpecActions }) {
  const t = useT('products-sizes-depth')
  const unit = useUnitWords()
  const locale = useLocale()
  const rows = useMemo(() => specRowsOf(view), [view])
  const spec = view.spec
  const held = spec ? specHeld(view, model.can) : startHeld(view, model.can)
  const editable = spec !== null && held === null
  const base = spec?.baseSize ?? view.style.baseSize
  const sizes = view.sizes.map((size) => size.code)
  const missing = missingCount(view)
  const busy = model.busy
  const frozen = view.revision.status !== 'DRAFT'
  const editHeld = held ? t(held) : busy ? t('held.busy') : null
  const gradeButtonHeld = held ? t(held) : rows.length === 0 ? t('spec.held.noPoints') : busy ? t('held.busy') : null
  const approving = spec?.status === 'APPROVED' ? reopenHeld(view, model.can, busy) : spec ? approveHeld(view, model.can, busy) : null
  const startButtonHeld = held ? t(held) : busy ? t('held.busy') : null
  const uom = rows[0]?.point.uom ?? null

  const primary = spec ? (
    <Button key="add" size="sm" heldReason={editHeld} onClick={() => actions?.onDialog?.({ kind: 'add' })}>
      <Plus size={13} aria-hidden /> {t('spec.add')}
    </Button>
  ) : (
    <Button key="start" size="sm" variant="primary" heldReason={startButtonHeld} onClick={() => actions?.onDialog?.({ kind: 'start' })}>
      <Plus size={13} aria-hidden /> {t('spec.startButton')}
    </Button>
  )
  // owb-pd-lm3 (A5): the spec's other acts behind the head's ⋯ (the prototype's table has none on its face).
  const more: MenuItemDef[] = spec
    ? [
        { id: 'grade', label: t('spec.gradeButton'), icon: <WandSparkles size={14} aria-hidden />, disabled: !!gradeButtonHeld, description: gradeButtonHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'grade' }) },
        { id: 'paste', label: t('spec.pasteButton'), icon: <ClipboardPaste size={14} aria-hidden />, disabled: !!gradeButtonHeld, description: gradeButtonHeld ?? undefined, onSelect: () => actions?.onDialog?.({ kind: 'paste' }) },
        ...(spec.status === 'APPROVED'
          ? [{ id: 'reopen', label: t('spec.reopen'), icon: <RotateCcw size={14} aria-hidden />, disabled: !!approving, description: approving ? t(approving) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'reopen' }) }]
          : spec.status === 'DRAFT'
            ? [{ id: 'approve', label: t('spec.approve'), icon: <Check size={14} aria-hidden />, disabled: !!approving, description: approving ? t(approving, { count: missing }) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'approve' }) }]
            : []),
        { id: 'settings', label: t('spec.menu.settings'), disabled: !!held, description: held ? t(held) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'settings' }) },
        { id: 'archive', label: t('spec.menu.archive'), tone: 'danger' as const, disabled: frozen || !model.can.manage || spec.status === 'ARCHIVED', description: frozen ? t('spec.held.frozen') : !model.can.manage ? t('spec.held.noManage') : undefined, onSelect: () => actions?.onDialog?.({ kind: 'archive' }) },
      ]
    : []
  const answer = spec
    ? rows.length > 0
      ? `${t('spec.answer', { count: rows.length, sizes: sizes.length, unit: uom ? unit(uom) : '' })}${editable ? ` ${t('spec.answerEdit')}` : ''}`
      : t(editable ? 'spec.empty.points' : 'spec.empty.frozen')
    : t(view.sizes.length === 0 ? 'spec.held.noRange' : held ? 'spec.empty.held' : 'spec.empty.body', { revision: view.revision.revision })

  return (
    <Section
      id="pd-size-table"
      icon={<List />}
      tone="slate"
      count={rows.length || null}
      title={t('spec.tableTitle')}
      answer={answer}
      buttons={editable || !spec ? [primary] : []}
      more={more.length > 0 ? <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" triggerProps={{ 'aria-label': t('spec.menu.specMore') }} items={more} /> : undefined}
      info={
        <>
          <p>{t('spec.info')}</p>
          {spec ? <p>{t('spec.legend', { base: sized(base) ?? '—' })}</p> : null}
          {spec?.status === 'APPROVED' && spec.approvedAt ? <p>{t('spec.approvedAt', { time: formatTime(spec.approvedAt, { locale }) })}</p> : null}
        </>
      }
    >
      {held && !frozen && held !== 'spec.held.noRange' && spec ? <Banner tone="info" title={t(held.replace('spec.held.', 'spec.banner.'))} /> : null}
      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={t(model.notice.key, model.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {t('common.dismiss')}
            </Button>
          }
        />
      )}
      {(model.offline || Object.values(model.marks).some((mark) => mark.state === 'waiting')) && (
        <Banner
          tone="warning"
          title={
            <span className="fw-spc-inline">
              <WifiOff size={14} aria-hidden /> {t('spec.offline', { count: Object.values(model.marks).filter((mark) => mark.state === 'waiting').length })}
            </span>
          }
        />
      )}
      {spec && missing > 0 && rows.length > 0 && (
        <Banner tone="warning" title={t('spec.missingTitle', { count: missing })}>
          <ul className="fw-spc-list">
            {view.missing.slice(0, 8).map((entry) => (
              <li key={entry.pointOfMeasureId}>{t('spec.missingLine', { code: entry.code, sizes: entry.sizes.join(', ') })}</li>
            ))}
          </ul>
        </Banner>
      )}
      {spec && rows.length > 0 ? <SizeTable rows={rows} sizes={sizes} base={base} editable={editable} held={frozen ? null : held} actions={actions} /> : null}
      <SpecDialogs view={view} rows={rows} model={model} held={held} actions={actions} />
    </Section>
  )
}
