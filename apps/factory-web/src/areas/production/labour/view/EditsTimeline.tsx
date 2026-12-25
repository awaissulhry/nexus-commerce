'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { History } from 'lucide-react'
import { Banner, Card, EmptyState, type TimelineStep } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { LABOUR_CHANGE_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { Timeline } from '../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../lib/i18n/provider'
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../list-frame/filters/model'
import type { LabourEdit } from '../api'
import { addressText, CHANGES_BAR, editReason, lineHidden } from '../model'
import type { LabourActions, LabourModel } from './LabourView'
import { ChangeList, dayText, useLabourT, useValueWords } from './parts'

const EDIT_TONE = { LABOUR_EDIT: 'info', SCAN_CORRECTION: 'info', ATTENDANCE_CORRECTION: 'warning', CLOCK_EDIT: 'warning' } as const

/**
 * Changes to labour records (design lb-audit, MES-204): every edit keeps before and after, who, when and why, newest first,
 * filtered by the page's line and its own bar (kind, line, day). `by` is who made the change (an office person or a team leader),
 * never whose record it is: a row says only that someone is on it. Attendance changes appear only at sites whose ATTENDANCE
 * gate is on (the API's rule) and name no line.
 */
export function EditsTimeline({ model, actions }: { model: LabourModel; actions?: LabourActions }) {
  const t = useLabourT()
  const locale = useLocale()
  const words = useValueWords(model.codes, model.timeZone)
  const edits = model.edits

  const steps = useMemo<TimelineStep[]>(
    () =>
      (edits.items ?? []).map((edit: LabourEdit) => {
        const where = edit.line ? edit.line.code : t('edits.noLine')
        const open = edit.disputeId ? `DISPUTE:${edit.disputeId}` : edit.recordType === 'OffStandardEntry' ? `OFF_STANDARD:${edit.recordId}` : null
        const href = open ? `${model.prefix}/production/labour${addressText({ ...model.address, open })}` : null
        return {
          key: edit.id,
          label: t('edits.step', { kind: t(`editKind.${edit.kind}`), where, day: dayText(edit.workDate, locale, model.timeZone) }),
          tone: EDIT_TONE[edit.kind],
          at: edit.at,
          detail: (
            <span className="fw-labour-edit">
              <ChangeList changes={edit.changes} words={words} />
              {edit.reason && <span className="fw-labour-sub">{t('edits.why', { reason: editReason(edit.reason, edit.disputeId) ?? '' })}</span>}
              <span className="fw-labour-sub">
                {edit.by ? t('edits.by', { name: edit.by.name }) : t('edits.bySystem')}
                {edit.named ? ` · ${t('edits.named')}` : ''}
              </span>
            </span>
          ),
          ...(href ? { action: <Link className="fw-labour-link" href={href}>{t('common.open')}</Link> } : {}),
        }
      }),
    [edits.items, locale, model.address, model.prefix, model.timeZone, t, words],
  )

  // N33: without a day in the bar the list is the last two weeks' (the API says which days it read).
  const bar = listFilter(LABOUR_CHANGE_FILTERS, {
    term: CHANGES_BAR.term(model.address),
    onTerm: (term) => actions?.onAddress?.(CHANGES_BAR.change(model.address, term)),
    words: { kind: (value) => t(`editKind.${value}`) },
    hide: lineHidden(model),
  })

  let body
  if (edits.problem) body = <Banner tone="danger" title={t(edits.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  else if (!edits.items) body = <Skeleton height={140} />
  else if (edits.items.length === 0 && bar.term) body = <NoRowsWithFilters filter={bar} />
  else if (edits.items.length === 0) body = <EmptyState icon={<History size={22} aria-hidden />} title={t('edits.empty.title')} description={t('edits.empty.body')} />
  else body = <Timeline steps={steps} label={t('edits.title')} now={model.now} />

  return (
    <Card padded className="fw-lb-card">
      <section className="fw-labour-section" aria-label={t('edits.title')}>
        <div className="fw-labour-card-head">
          <div>
            <h2 className="fw-labour-h2">{t('edits.title')}</h2>
            <p className="fw-labour-hint">{t('edits.hint')}</p>
          </div>
          {edits.from && edits.to && <span className="fw-labour-sub">{t('common.window', { from: dayText(edits.from, locale, model.timeZone), to: dayText(edits.to, locale, model.timeZone) })}</span>}
        </div>
        <ListFilterBar filter={bar} />
        {body}
        {edits.more && (
          <div>
            <Button size="sm" onClick={() => actions?.onMoreEdits?.()} heldReason={edits.limitReached ? t('held.tooMany') : null}>
              {t('common.more')}
            </Button>
          </div>
        )}
      </section>
    </Card>
  )
}
