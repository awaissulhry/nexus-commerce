'use client'

/** Suppliers › New supplier: the name is enough; the e-mail makes orders go out by themselves. */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { typedWhole } from '@/lib/typed-money'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { LANGUAGES } from '../_buying/buyingWords'
import { EMAIL } from '../_buying/orderModel'
import { forgetSupplierNames } from '../_buying/useSupplierNames'
import { COUNTRIES, countryName, CURRENCIES } from './countries'
import s from '../_buying/buying.module.css'

export function NewSupplier({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const narrow = useNarrow()
  const [f, setF] = useState({ name: '', email: '', contactName: '', country: 'IT', defaultCurrency: 'EUR', language: '', productionTimeDays: '14' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (next: Partial<typeof f>) => setF((x) => ({ ...x, ...next }))
  const mail = f.email.trim()
  const held = busy ? 'Saving…' : !f.name.trim() ? 'Write the name first' : mail && !EMAIL.test(mail) ? 'Write a whole e-mail address' : typedWhole(f.productionTimeDays) === undefined ? 'Days are whole numbers, like 45' : null
  const save = async () => {
    if (held) return
    setBusy(true); setError(null)
    try {
      const days = Math.min(999, typedWhole(f.productionTimeDays) ?? 0)
      const made = await request<{ id: string }>('POST', SUPPLIERS_API, { name: f.name.trim(), email: mail || null, contactName: f.contactName.trim() || null, country: f.country, defaultCurrency: f.defaultCurrency, language: f.language || null, productionTimeDays: days || null, leadTimeDays: days || 14 })
      forgetSupplierNames(); onDone(made.id)
    } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="md" busy={busy} title="New supplier" subtitle="Everything can be changed later."
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={held} onClick={() => void save()}><Plus size={14} aria-hidden /> <SteadyWords now={busy ? 'Saving…' : 'Add supplier'} all={['Add supplier', 'Saving…']} /></Button></div>}>
      <div className={s.fields3}>
        <div className={s.full}><Field label="Name" required error={error ?? undefined}><Input touch={narrow} value={f.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field></div>
        <div className={s.wide2}><Field label="E-mail for orders" hint="Without it, orders go out by link only"><Input touch={narrow} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field></div>
        <Field label="Contact person"><Input touch={narrow} value={f.contactName} onChange={(e) => set({ contactName: e.target.value })} /></Field>
        <Field label="Country"><Select touch={narrow} value={f.country} onChange={(e) => set({ country: e.target.value })}>{COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</Select></Field>
        <Field label="Currency"><Select touch={narrow} value={f.defaultCurrency} onChange={(e) => set({ defaultCurrency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Language"><Select touch={narrow} value={f.language} onChange={(e) => set({ language: e.target.value })}><option value="">By country</option>{Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
        <Field label="Days to make"><Input touch={narrow} inputMode="numeric" suffix="days" value={f.productionTimeDays} onChange={(e) => set({ productionTimeDays: e.target.value })} aria-invalid={typedWhole(f.productionTimeDays) === undefined || undefined} /></Field>
      </div>
    </Modal>
  )
}
