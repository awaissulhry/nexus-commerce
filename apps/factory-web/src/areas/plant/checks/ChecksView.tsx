'use client'

import Link from 'next/link'
import { AlertTriangle, CalendarClock, Check, Clock, MessageSquareWarning, XCircle } from 'lucide-react'
import { Banner, Card, EmptyState, Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import { CHECK_OUTCOMES } from '@nexus/factory-domain/plant/statutory/rules'
import { DateField, FileDropzone, Modal, Textarea } from '../../../lib/i18n/ds-parts'
import { formatDate } from '../../../lib/i18n/format'
import { useDsLabels } from '../../../lib/i18n/ds-labels'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { labelOf } from '../_shared/model'
import { MachineTabs } from '../_tabs/MachineTabs'
import type { CheckPlan } from '../preventive/api'
import { halves, ready, type ChecksModel, type OnChecks } from './model'
import '../repairs/repairs.css'

/** Machines & safety › Checks due: the next checks of the machines, each with "Done…" on its row. View only. */
export function ChecksView({ model, onAction }: { readonly model: ChecksModel; readonly onAction: OnChecks }) {
  const t = useT('plant-repairs')
  const { plans, prefix } = model
  const parts = halves(plans ?? [])
  return (
    <div className="fw-repair">
      <div className="fw-repair-top">
        <MachineTabs on="checks" prefix={prefix} tabs={model.tabs} counts={{ checks: plans ? parts.now.length || null : null }} />
        <div className="fw-repair-acts">
          <Button asChild>
            <Link href={`${prefix}/plant/preventive`}>{t('checks.all')}</Link>
          </Button>
        </div>
      </div>
      {model.problem ? <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('retry')}</Button>} /> : null}
      <Card>
        {!plans && !model.problem ? (
          <div className="fw-repair-wait" role="status" aria-label={t('loading')}>
            <Skeleton height={44} />
            <Skeleton height={44} />
          </div>
        ) : null}
        {plans && plans.length === 0 ? (
          <EmptyState
            icon={<CalendarClock size={20} aria-hidden />}
            title={t('checks.noPlans')}
            description={t('checks.noPlansSub')}
            action={
              model.mayRecord ? (
                <Button variant="primary" asChild>
                  <Link href={`${prefix}/plant/preventive?new=1`}>{t('checks.new')}</Link>
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {plans && plans.length > 0 && parts.now.length === 0 ? <EmptyState icon={<Check size={20} aria-hidden />} title={t('checks.none')} description={t('checks.noneSub')} /> : null}
        {parts.now.length > 0 ? <Checks plans={parts.now} model={model} onAction={onAction} /> : null}
        {parts.later.length > 0 ? (
          <>
            <h2 className="fw-repair-half">{t('checks.laterHead')}</h2>
            <Checks plans={parts.later} model={model} onAction={onAction} />
          </>
        ) : null}
      </Card>
      {model.dialog ? <Done model={model} onAction={onAction} /> : null}
    </div>
  )
}

function Checks({ plans, model, onAction }: { readonly plans: readonly CheckPlan[]; readonly model: ChecksModel; readonly onAction: OnChecks }) {
  const t = useT('plant-repairs')
  const locale = useLocale()
  const day = (at: string) => formatDate(`${at}T12:00:00Z`, { locale })
  return (
    <ul className="fw-repair-lines">
      {plans.map((plan) => {
        const late = plan.due.state === 'OVERDUE'
        const who = plan.outsideBody?.name ?? plan.owner?.name ?? null
        return (
          <li key={plan.id} className="fw-repair-line" data-tone={late ? 'danger' : plan.due.state === 'DUE_SOON' ? 'warning' : 'neutral'}>
            <span className="fw-repair-tile-icon">{late ? <AlertTriangle size={16} aria-hidden /> : <Clock size={16} aria-hidden />}</span>
            <span className="fw-repair-two">
              <strong>
                {plan.machine.assetNumber} · {labelOf(plan.checkType, locale)}
              </strong>
              <span className="fw-repair-hint">
                {[t(late ? 'checks.late' : 'checks.soon', { day: day(plan.nextDueOn) }), who ? t('checks.by', { who }) : null, plan.lastDone ? t('checks.last', { day: day(plan.lastDone.performedOn) }) : null].filter(Boolean).join(' · ')}
              </span>
            </span>
            {model.mayRecord ? (
              <Button size="sm" variant={plan.due.state === 'PLANNED' ? 'secondary' : 'primary'} onClick={() => onAction({ type: 'done', plan })}>
                {t('checks.done')}
              </Button>
            ) : (
              <span className="fw-repair-hint">{t('checks.mayNot')}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const ICON = { PASSED: Check, PASSED_WITH_REMARKS: MessageSquareWarning, FAILED: XCircle } as const

function Done({ model, onAction }: { readonly model: ChecksModel; readonly onAction: OnChecks }) {
  const t = useT('plant-repairs')
  const ds = useDsLabels()
  const locale = useLocale()
  const dialog = model.dialog!
  const { plan } = dialog
  const change = (patch: Partial<typeof dialog>) => onAction({ type: 'dialog', dialog: { ...dialog, ...patch } })
  const held = !ready(dialog, model.today, model.mayLock)
  const send = () => {
    if (!held && !model.busy) onAction({ type: 'send' })
  }
  return (
    <Modal
      open
      onClose={() => onAction({ type: 'close' })}
      icon={CalendarClock}
      title={t('checks.window', { machine: plan.machine.assetNumber, check: labelOf(plan.checkType, locale) })}
      size="md"
      footer={
        <>
          <Button onClick={() => onAction({ type: 'close' })}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={model.busy ? t('held.busy') : held ? t('held.check') : undefined} onClick={send}>
            {t('checks.send')}
          </Button>
        </>
      }
    >
      <form
        className="fw-repair-form"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        {model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem)} /> : null}
        <div className="fw-repair-cards" role="radiogroup" aria-label={t('checks.result')}>
          {CHECK_OUTCOMES.map((outcome) => {
            const Icon = ICON[outcome]
            return (
              <SelectableCard labels={ds.selectableCard} key={outcome} role="radio" selected={dialog.outcome === outcome} onSelect={() => change({ outcome })} title={t(`checks.${outcome}`)} aside={<Icon size={16} aria-hidden />}>
                <span className="fw-repair-hint">{t(`checks.${outcome}Sub`)}</span>
              </SelectableCard>
            )
          })}
        </div>
        {dialog.outcome === 'FAILED' && !model.mayLock ? <Banner tone="warning" title={t('checks.problem.lock')} /> : null}
        {dialog.outcome !== 'PASSED' ? (
          <Field label={t('checks.remarks')} required>
            <Textarea honourRows value={dialog.remarks} rows={2} maxLength={2000} data-autofocus onChange={(event) => change({ remarks: event.target.value })} />
          </Field>
        ) : null}
        <div className="fw-repair-fields">
          <Field label={t('checks.day')} required>
            <DateField value={dialog.performedOn} max={model.today ?? undefined} onChange={(performedOn) => change({ performedOn })} />
          </Field>
          <Field label={t('checks.who')} required>
            <Input value={dialog.performedBy} maxLength={200} onChange={(event) => change({ performedBy: event.target.value })} />
          </Field>
        </div>
        <Field label={t('checks.paper')}>
          {dialog.paper ? (
            <span className="fw-repair-row-acts" data-file>
              {dialog.paper.name}
              <Button size="sm" onClick={() => change({ paper: null })}>
                {t('file.remove')}
              </Button>
            </span>
          ) : (
            <FileDropzone accept=".pdf,.jpg,.jpeg,.png" onFiles={(files) => change({ paper: files[0] ?? null })} />
          )}
        </Field>
        <span className="fw-repair-hint">{t('checks.law', { law: plan.checkType.legalBasis })}</span>
      </form>
    </Modal>
  )
}
