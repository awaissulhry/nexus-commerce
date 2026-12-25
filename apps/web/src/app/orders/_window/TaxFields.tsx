'use client'

/** The five fields of an Italian company invoice: the same in the order window and in the buyer window. */
import { Banner, Field, useNarrow } from '@/design-system/components'
import { Input, SegmentedControl } from '@/design-system/primitives'
import type { TaxForm } from './acts'
import s from './windows.module.css'

export interface TaxStart { fiscalKind?: string | null; partitaIva: string | null; codiceFiscale: string | null; codiceDestinatario: string | null; pecEmail: string | null; missing?: readonly string[] }
export const taxFormOf = (start: TaxStart): TaxForm => ({ fiscalKind: start.fiscalKind === 'B2C' ? 'B2C' : 'B2B', partitaIva: start.partitaIva ?? '', codiceFiscale: start.codiceFiscale ?? '', codiceDestinatario: start.codiceDestinatario ?? '', pecEmail: start.pecEmail ?? '' })

export function TaxFields({ form, onForm, problem, onEnter }: { form: TaxForm; onForm: (form: TaxForm) => void; problem: { words: string; field: string | null } | null; onEnter: () => void }) {
  const size = useNarrow() ? 'md' : 'sm'
  const company = form.fiscalKind === 'B2B'
  const wrong = (field: keyof TaxForm, missing?: string) => (problem?.field === field ? problem.words : missing)
  const input = (field: Exclude<keyof TaxForm, 'fiscalKind'>, placeholder: string, more: { maxLength?: number; type?: string } = {}) => (
    <Input size={size} value={form[field]} placeholder={placeholder} autoComplete="off" {...more} onChange={(e) => onForm({ ...form, [field]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter() } }} />
  )
  // A VAT number of another country has its letters in front; its invoice needs no Italian address.
  const abroad = /^(?!IT)[A-Z]{2}/i.test(form.partitaIva.trim())
  const noAddress = company && !abroad && !form.codiceDestinatario.trim() && !form.pecEmail.trim()
  return (
    <div className={s.two}>
      {problem && !problem.field && <Banner className={s.wide} tone="danger" title="Not saved">{problem.words}</Banner>}
      <div className={s.wide}><SegmentedControl ariaLabel="Who buys" size="sm" value={form.fiscalKind} onChange={(v) => onForm({ ...form, fiscalKind: v as TaxForm['fiscalKind'] })} options={[{ value: 'B2B', label: 'Company' }, { value: 'B2C', label: 'Person' }]} /></div>
      <Field label="VAT number" hint="From another country: with its letters, for example DE123456789" error={wrong('partitaIva', company && !form.partitaIva.trim() ? 'Missing' : undefined)}>{input('partitaIva', '11 digits')}</Field>
      <Field label="Tax code" hint="Leave it empty when it is the VAT number" error={wrong('codiceFiscale')}>{input('codiceFiscale', '11 or 16 signs', { maxLength: 20 })}</Field>
      <Field label="SDI code" error={wrong('codiceDestinatario', noAddress ? 'Missing. This or the PEC is enough' : undefined)}>{input('codiceDestinatario', '7 signs', { maxLength: 7 })}</Field>
      <Field label="PEC" error={wrong('pecEmail')}>{input('pecEmail', 'The certified e-mail address', { type: 'email' })}</Field>
    </div>
  )
}
