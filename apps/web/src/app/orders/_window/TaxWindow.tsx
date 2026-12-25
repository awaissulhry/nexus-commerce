'use client'

/**
 * What the invoice waits for, typed where it waits: who buys, and the tax data of a company. Both are for this order; the buyer keeps
 * the tax data for their next one. Only the part that changed is saved.
 */
import { useState } from 'react'
import type { InvoiceBuyer, WindowPapers } from '@nexus/shared/orders'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { saveTax } from './acts'
import { BuyerFields } from './BuyerFields'
import { TaxFields, taxFormOf, type TaxStart } from './TaxFields'
import s from './windows.module.css'

const BUYER_PARTS = ['name', 'street', 'postalCode', 'city', 'country']

export function TaxWindow({ path, who, start, buyer, onClose, onSaved }: { path: string; who: string | null; start: TaxStart; buyer: WindowPapers['buyer']; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(() => taxFormOf(start))
  const [person, setPerson] = useState<InvoiceBuyer | null>(buyer?.start ?? null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ words: string; field: string | null } | null>(null)
  // `missing`: the buyer has these data and the order does not yet. Saving puts them on the order.
  const taxIsNew = JSON.stringify(form) !== JSON.stringify(taxFormOf(start)) || (!!start.missing?.length && !!form.partitaIva.trim())
  const buyerIsNew = !!buyer && JSON.stringify(person) !== JSON.stringify(buyer.start)
  const held = busy ? 'Saving…' : !taxIsNew && !buyerIsNew ? 'Nothing is changed' : taxIsNew && !form.partitaIva.trim() && form.fiscalKind === 'B2B' ? 'Type the VAT number first' : null
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const answer = await saveTax(path, { ...(taxIsNew ? form : {}), ...(buyerIsNew ? { buyer: person! } : {}) })
    setBusy(false)
    if (answer.data) onSaved()
    else setProblem({ words: answer.error, field: typeof answer.body?.field === 'string' ? answer.body.field : null })
  }
  const ofBuyer = !!problem?.field && BUYER_PARTS.includes(problem.field)
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title="Tax data for the invoice" subtitle={who ? `${who}. An invoice with a number never changes.` : 'An invoice with a number never changes.'}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}
    >
      <div className={s.form}>
        {problem && !problem.field && <Banner tone="danger" title="Not saved">{problem.words}</Banner>}
        {person && buyer && <BuyerFields form={person} onForm={setPerson} problem={ofBuyer ? problem : null} onEnter={() => void save()} note={buyer.hint ?? (buyer.typed ? 'A person typed this. It counts for this order only.' : 'From the channel. What you type here counts for this order only.')} />}
        <TaxFields form={form} onForm={setForm} problem={ofBuyer || !problem?.field ? null : problem} onEnter={() => void save()} />
      </div>
    </Modal>
  )
}
