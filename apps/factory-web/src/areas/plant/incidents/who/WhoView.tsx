'use client'

import { Search } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, SegmentedControl, Spinner } from '@nexus/ui/primitives'
import { INCIDENT_LIMITS } from '@nexus/factory-domain/safety/incidents/rules'
import type { PickedPerson } from '../api'
import { useWords } from '../view/parts'

/** The people the staff list found for what was typed; the first few, the rest by typing more. */
export const WHO_SHOWN = 8

export type WhoFound = { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly people: readonly PickedPerson[]; readonly complete: boolean }

export interface WhoModel {
  readonly query: string
  /** null: this reader has no staff list. */
  readonly found: WhoFound | null
  readonly name: string
  readonly colleague: boolean
  readonly busy: boolean
  readonly problem: string | null
}
export interface WhoActions {
  readonly onQuery?: (query: string) => void
  readonly onPick?: (person: PickedPerson) => void
  readonly onName?: (name: string) => void
  readonly onColleague?: (colleague: boolean) => void
  readonly onSave?: () => void
}

/** Who it was: a press on the name in the staff list says it at once; somebody without a staff record by hand. */
export function WhoView({ model, actions }: { model: WhoModel; actions?: WhoActions | undefined }) {
  const t = useWords()
  const { found } = model
  const people = found?.status === 'ready' ? found.people.slice(0, WHO_SHOWN) : []
  const busy = model.busy ? t('held.saving') : null
  return (
    <div className="fw-inc-form">
      {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
      {found ? (
        <section className="fw-inc-stack" aria-label={t('who.staff')}>
          <Field label={t('who.find')}>
            <Input type="search" value={model.query} onChange={(event) => actions?.onQuery?.(event.target.value)} autoComplete="off" autoFocus />
          </Field>
          {found.status === 'loading' ? (
            <p role="status">
              <Spinner /> {t('common.reading')}
            </p>
          ) : null}
          {found.status === 'error' ? <p className="fw-inc-warn">{t('report.peopleFailed')}</p> : null}
          {people.length > 0 ? (
            <ul className="fw-inc-who">
              {people.map((person) => (
                <li key={person.id}>
                  <Button heldReason={busy} onClick={() => actions?.onPick?.(person)}>
                    <b>{person.name}</b>
                    <span className="fw-inc-muted">{[person.employeeCode, person.site.name].filter(Boolean).join(' · ')}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {found.status === 'ready' && people.length === 0 ? (
            <p className="fw-inc-muted">
              <Search size={13} aria-hidden /> {t('who.nobody')}
            </p>
          ) : null}
          {found.status === 'ready' && (found.people.length > WHO_SHOWN || !found.complete) ? <p className="fw-inc-muted">{t('report.typeMore')}</p> : null}
        </section>
      ) : (
        <p className="fw-inc-muted">{t('who.noStaffList')}</p>
      )}
      <fieldset className="fw-inc-fieldset">
        <legend>{t('who.byHand')}</legend>
        <div className="fw-inc-form-row">
          <Field label={t('report.outsideName')}>
            <Input value={model.name} onChange={(event) => actions?.onName?.(event.target.value)} maxLength={INCIDENT_LIMITS.outsideName} autoComplete="off" />
          </Field>
          <Field label={t('report.who')}>
            <SegmentedControl
              size="sm"
              wrap
              ariaLabel={t('report.who')}
              value={model.colleague ? 'COLLEAGUE' : 'OUTSIDE'}
              onChange={(value) => actions?.onColleague?.(value === 'COLLEAGUE')}
              options={[
                { value: 'COLLEAGUE', label: t('report.colleague') },
                { value: 'OUTSIDE', label: t('report.outside') },
              ]}
            />
          </Field>
        </div>
        <span>
          <Button heldReason={busy ?? (model.name.trim() ? null : t('held.person.name'))} onClick={() => actions?.onSave?.()}>
            {model.busy ? <Spinner size={12} /> : null} {t('who.save')}
          </Button>
        </span>
      </fieldset>
    </div>
  )
}
