'use client'

import { useId } from 'react'
import { ArrowLeftRight, ChevronDown, Lock, MessageSquare } from 'lucide-react'
import type { ContactStep, ContactUntil } from '@nexus/factory-domain/threads/designer/contact'
import { DetailPopover } from '@nexus/ui/components'
import { RadioCard, SegmentedControl, Select } from '@nexus/ui/primitives'
import { DateField } from '../../i18n/ds-parts'
import { useLocale, useT } from '../../i18n/provider'
import { DESIGNER_CONTACT_NS, firstNameOf, untilsOf, type ContactForm } from '../model'
import '../designer-contact.css'

/**
 * The small menu of the designer's wall, the same in every place: "<designer> and <customer>" — No contact · You pass it on · May write, you read
 * along — for this order or all of them, until the design is approved, a day, or no end. A pick counts at once (its message has Undo); "No
 * contact" is the stop. The chip says how it stands; for a reader who may not change it, it is a word, not a button.
 */

const ICON = { NONE: Lock, PASS: ArrowLeftRight, WRITE: MessageSquare } as const
const STEPS: readonly ContactStep[] = ['NONE', 'PASS', 'WRITE']

export interface ContactMenuModel {
  readonly designer: string
  readonly customer: string
  readonly form: ContactForm
  /** Asked from one order (else for all orders alone: no "For" to pick). */
  readonly onOrder: boolean
  readonly open: boolean
  readonly state: 'reading' | 'ready' | 'saving' | 'failed'
  /** Why a pick did not count, in words. */
  readonly problem: string | null
  /** The order's design is approved already: no end that can still come. */
  readonly approved?: boolean
  readonly mayChange: boolean
  readonly today: string
}

export function ContactChip({ step }: { readonly step: ContactStep }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const Icon = ICON[step]
  return (
    <span className={`fw-dc-chip is-${step.toLowerCase()}`}>
      <Icon size={13} aria-hidden />
      <span>{t(`step.${step}.short`)}</span>
    </span>
  )
}

export function ContactMenuView({ model, onOpen, onChange }: { readonly model: ContactMenuModel; readonly onOpen: (open: boolean) => void; readonly onChange: (next: Partial<ContactForm>) => void }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const locale = useLocale()
  const name = useId()
  const { form } = model
  const who = firstNameOf(model.designer)
  const words = { name: who, customer: model.customer }
  if (!model.mayChange) return <ContactChip step={form.step} />
  const Icon = ICON[form.step]
  const busy = model.state === 'saving' || model.state === 'reading'
  // Nothing is switched off while it reads or saves: a part that is switched off loses the focus, and then Esc closes nothing. A pick waits its turn.
  const pick = (next: Partial<ContactForm>) => (busy ? undefined : onChange(next))
  const title = t('menu.title', words)
  return (
    <DetailPopover
      trigger={
        <>
          <Icon size={13} aria-hidden />
          <span>{t(`step.${form.step}.short`)}</span>
          <ChevronDown size={13} aria-hidden />
        </>
      }
      triggerLabel={t('menu.open', { ...words, step: t(`step.${form.step}.short`) })}
      triggerClassName={`fw-dc-chip is-button is-${form.step.toLowerCase()}`}
      panelClassName="fw-dc-panel"
      label={title}
      hoverDelay={0}
      open={model.open}
      onOpenChange={onOpen}
    >
      <div className="fw-dc-menu" aria-busy={busy || undefined}>
        <p className="fw-dc-title">{title}</p>
        <div className="fw-dc-steps" role="radiogroup" aria-label={title}>
          {STEPS.map((step) => (
            <RadioCard key={step} name={name} value={step} checked={form.step === step} selected={form.step === step} title={t(`step.${step}.title`)} description={t(`step.${step}.says`, words)} onChange={() => pick({ step })} />
          ))}
        </div>
        {model.onOrder ? (
          <div className="fw-dc-line">
            <span className="fw-dc-key">{t('menu.for')}</span>
            <SegmentedControl
              size="sm"
              wrap
              ariaLabel={t('menu.for')}
              value={form.scope}
             
              onChange={(scope) => pick({ scope: scope === 'all' ? 'all' : 'order' })}
              options={[
                { value: 'order', label: t('scope.order') },
                { value: 'all', label: t('scope.all', words) },
              ]}
            />
          </div>
        ) : null}
        {form.step === 'NONE' ? null : (
          <div className="fw-dc-line">
            <label className="fw-dc-key" htmlFor={`${name}-until`}>
              {t('menu.until')}
            </label>
            <Select id={`${name}-until`} size="sm" value={form.until} onChange={(event) => pick({ until: event.currentTarget.value as ContactUntil })}>
              {untilsOf(form.scope, model.approved).map((until) => (
                <option key={until} value={until}>
                  {t(`until.${until}`)}
                </option>
              ))}
            </Select>
            {form.until === 'DAY' ? <DateField size="sm" value={form.day} min={model.today} locale={locale === 'it' ? 'it-IT' : 'en-GB'} ariaLabel={t('until.day')} placeholder={t('until.day')} onChange={(day) => pick({ day })} /> : null}
          </div>
        )}
        {form.until === 'DAY' && form.step !== 'NONE' && form.day === '' ? <p className="fw-dc-note">{t('until.pick')}</p> : null}
        <p className="fw-dc-note">
          <Lock size={13} aria-hidden />
          <span>{t('menu.never')}</span>
        </p>
        {model.state === 'failed' || model.problem ? (
          <p className="fw-dc-note is-bad" role="alert">
            {model.problem ?? t('menu.failed')}
          </p>
        ) : null}
      </div>
    </DetailPopover>
  )
}

