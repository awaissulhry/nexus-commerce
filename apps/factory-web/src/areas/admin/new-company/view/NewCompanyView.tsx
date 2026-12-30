'use client'

import { useState } from 'react'
import { Check, CheckCheck, Factory, Briefcase, Warehouse } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, RadioCard, Select } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { CountrySelect } from '../../../parties/_shared/view/dialogs'
import { SITE_KINDS } from '../../shared/api'
import type { NewCompanyFacts } from '../api'
import { CHANGED_FIELDS, currencyChoices, NS, workedOut, zoneChoices, type DraftField, type NewCompanyDraft } from '../model'
import { cityOf } from '../../../../lib/i18n/zone-city'
import '../new-company.css'

/**
 * "New company" — one window: what only the person knows (its name, where it is, what is there, its tax number, the first numbers of its
 * invoices and delivery notes), and in one line what the app makes of it, with "Change…". Draws its model; fetches nothing.
 */
export interface NewCompanyModel {
  readonly open: boolean
  readonly draft: NewCompanyDraft
  readonly facts: NewCompanyFacts | null
  readonly problems: Readonly<Partial<Record<DraftField, string>>>
  /** The person pressed once: every problem shows. */
  readonly tried: boolean
  readonly refused: { readonly field: DraftField | null; readonly key: string } | null
  readonly busy: boolean
  /** "Change…" was pressed (design cases). */
  readonly changing?: boolean
}
export interface NewCompanyActions {
  readonly onDraft?: (draft: NewCompanyDraft) => void
  readonly onSubmit?: () => void
  readonly onClose?: () => void
}

const KIND_ICON = { PLANT: Factory, WAREHOUSE: Warehouse, OFFICE: Briefcase } as const

export function NewCompanyView({ model, actions }: { readonly model: NewCompanyModel; readonly actions?: NewCompanyActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const { draft, facts, problems, refused } = model
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [asked, setAsked] = useState(model.changing ?? false)
  const set = (patch: Partial<NewCompanyDraft>) => actions?.onDraft?.({ ...draft, ...patch })
  const leave = (field: DraftField) => () => setLeft((now) => new Set(now).add(field))
  const own = (field: DraftField): string | undefined => {
    if (refused?.field === field) return t(refused.key)
    return problems[field] && (model.tried || left.has(field)) ? t(problems[field]!) : undefined
  }
  const worked = workedOut(draft, facts)
  const italian = draft.country === 'IT'
  const numbers = facts?.may.numbers ?? true
  // A choice behind "Change…" that is wrong opens it.
  const changing = asked || CHANGED_FIELDS.some((field) => refused?.field === field || (model.tried && problems[field]))
  const makes = [
    ...(worked.code ? [t('makes.code', { code: worked.code })] : []),
    t('makes.money', { currency: worked.currency }),
    t('makes.clock', { city: cityOf(worked.timezone, locale) }),
    ...(facts?.may.numbers ? [t('makes.numbers', { count: facts.numbers })] : []),
    draft.kind === 'PLANT' && facts && facts.departments > 0 ? t('makes.sitePLANT_with', { count: facts.departments }) : t(`makes.site${draft.kind}`),
    ...(facts?.may.places && draft.kind !== 'OFFICE' ? [t('makes.places', { count: facts.places })] : []),
    ...(facts?.beside && facts.beside.looks > 0 && facts.may.looks ? [t('makes.looks', { name: facts.beside.name })] : []),
  ]
  const text = (field: 'name' | 'street' | 'postalCode' | 'city', extra: { readonly autoFocus?: boolean; readonly maxLength?: number } = {}) => <Input {...extra} value={draft[field]} autoComplete="off" onChange={(event) => set({ [field]: event.target.value })} onBlur={leave(field)} />
  return (
    <WindowShell
      open={model.open}
      onClose={() => actions?.onClose?.()}
      icon={Factory}
      tone="blue"
      title={t('title')}
      subtitle={t(numbers ? 'sub' : 'subNoNumbers')}
      width={760}
      more={<span className="fw-nc-note">{t('foot')}</span>}
      act={{ words: t('go'), onAct: () => actions?.onSubmit?.(), held: model.tried && Object.keys(problems).length > 0 ? t('wrong.fix') : null, busy: model.busy, icon: <Check size={14} aria-hidden /> }}
    >
      <form
        className="fw-nc"
        onSubmit={(event) => {
          event.preventDefault()
          if (!model.busy) actions?.onSubmit?.()
        }}
      >
        {refused && refused.field === null && <Banner tone="danger" title={t(refused.key)} />}
        <div className="fw-nc-row is-two">
          <Field label={t('field.name')} required error={own('name')}>
            {text('name', { autoFocus: true, maxLength: 200 })}
          </Field>
          <Field label={t('field.country')}>
            <CountrySelect value={draft.country} onChange={(country) => set({ country })} />
          </Field>
        </div>
        <fieldset className="fw-nc-kinds">
          <legend>{t('field.kind')}</legend>
          <div>
            {SITE_KINDS.map((kind) => {
              const Icon = KIND_ICON[kind]
              return <RadioCard key={kind} name="fw-nc-kind" selected={draft.kind === kind} checked={draft.kind === kind} onChange={() => set({ kind })} title={t(`kind.${kind}`)} description={t(`kind.${kind}_hint`)} leading={<Icon size={18} aria-hidden />} />
            })}
          </div>
        </fieldset>
        <Field label={t('field.street')} required error={own('street')}>
          {text('street', { maxLength: 200 })}
        </Field>
        <div className="fw-nc-row">
          <Field label={t('field.postalCode')} required={italian} error={own('postalCode')}>
            {text('postalCode', { maxLength: 20 })}
          </Field>
          <Field label={t('field.city')} required error={own('city')}>
            {text('city', { maxLength: 100 })}
          </Field>
          {italian && (
            <Field label={t('field.province')} required error={own('province')}>
              <Input value={draft.province} maxLength={2} autoComplete="off" onChange={(event) => set({ province: event.target.value.toUpperCase() })} onBlur={leave('province')} />
            </Field>
          )}
          <Field label={t(italian ? 'field.taxIt' : 'field.tax')} error={own('taxNumber')}>
            <Input value={draft.taxNumber} maxLength={32} autoComplete="off" placeholder={italian ? undefined : t('field.taxLater')} onChange={(event) => set({ taxNumber: event.target.value })} onBlur={leave('taxNumber')} />
          </Field>
        </div>
        {italian && <p className="fw-nc-note">{t('field.taxItHint')}</p>}
        {numbers ? (
          <div className="fw-nc-row is-two">
            <Field label={t('field.invoice')} hint={t('field.invoiceHint')} error={own('invoice')}>
              <Input inputMode="numeric" value={draft.invoice} autoComplete="off" onChange={(event) => set({ invoice: event.target.value })} onBlur={leave('invoice')} />
            </Field>
            <Field label={t('field.ddt')} hint={t('field.ddtHint')} error={own('ddt')}>
              <Input inputMode="numeric" value={draft.ddt} autoComplete="off" onChange={(event) => set({ ddt: event.target.value })} onBlur={leave('ddt')} />
            </Field>
          </div>
        ) : (
          <Banner tone="info" title={t('makes.numbersNotYours')} />
        )}
        <div className="fw-nc-makes">
          <CheckCheck size={18} aria-hidden />
          <p>
            <strong>{t('makes.title')}</strong> {makes.join(' · ')}.
          </p>
          <Button size="sm" aria-expanded={changing} onClick={() => setAsked(!changing)}>
            {t(changing ? 'makes.done' : 'makes.change')}
          </Button>
        </div>
        {changing && (
          <fieldset className="fw-nc-own">
            <legend>{t('own.title')}</legend>
            <div className="fw-nc-row is-two">
              <Field label={t('own.code')} hint={t('own.codeHint')} error={own('code')}>
                <Input value={draft.code ?? worked.code} maxLength={20} autoComplete="off" onChange={(event) => set({ code: event.target.value.toUpperCase() })} onBlur={leave('code')} />
              </Field>
              <Field label={t('own.siteName')}>
                <Input value={worked.siteName} maxLength={200} autoComplete="off" onChange={(event) => set({ siteName: event.target.value })} />
              </Field>
            </div>
            <div className="fw-nc-row">
              <Field label={t('own.currency')}>
                <Select value={worked.currency} onChange={(event) => set({ currency: event.target.value })}>
                  {currencyChoices(draft.country, worked.currency).map((currency) => (
                    <option key={currency} value={currency}>
                      {currency}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('own.timezone')}>
                <Select value={worked.timezone} onChange={(event) => set({ timezone: event.target.value })}>
                  {zoneChoices(worked.timezone).map((zone) => (
                    <option key={zone} value={zone}>
                      {cityOf(zone, locale)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('own.locale')}>
                <Select value={worked.locale} onChange={(event) => set({ locale: event.target.value === 'it' ? 'it' : 'en' })}>
                  <option value="en">{t('own.en')}</option>
                  <option value="it">{t('own.it')}</option>
                </Select>
              </Field>
            </div>
          </fieldset>
        )}
      </form>
    </WindowShell>
  )
}
