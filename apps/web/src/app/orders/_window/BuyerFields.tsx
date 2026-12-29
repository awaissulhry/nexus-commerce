'use client'

/** Who stands on the invoice: a person types it when the channel gave none. For this order alone; no channel gets it. */
import type { InvoiceBuyer } from '@nexus/shared/orders'
import { Field, useNarrow } from '@/design-system/components'
import { Input } from '@/design-system/primitives'
import s from './windows.module.css'

export function BuyerFields({ form, onForm, note, problem, onEnter }: { form: InvoiceBuyer; onForm: (form: InvoiceBuyer) => void; note: string; problem: { words: string; field: string | null } | null; onEnter: () => void }) {
  const size = useNarrow() ? 'md' : 'sm'
  const field = (key: keyof InvoiceBuyer, label: string, more: { hint?: string; wide?: boolean; maxLength: number }) => (
    <Field className={more.wide ? s.wide : undefined} label={label} hint={more.hint} error={problem?.field === key ? problem.words : undefined}>
      <Input size={size} value={form[key]} maxLength={more.maxLength} autoComplete="off" onChange={(e) => onForm({ ...form, [key]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter() } }} />
    </Field>
  )
  return (
    <section className={s.two} aria-label="Buyer on the invoice">
      <div className={s.wide}><p className={s.head}>Buyer on the invoice</p><p className={s.note}>{note}</p></div>
      {field('name', 'Name or company', { wide: true, maxLength: 80 })}
      {field('street', 'Street and number', { wide: true, maxLength: 60 })}
      {field('postalCode', 'Postcode', { maxLength: 60 })}
      {field('city', 'Town', { maxLength: 60 })}
      {field('country', 'Country', { hint: 'Two letters, for example IT or DE', maxLength: 2 })}
    </section>
  )
}
