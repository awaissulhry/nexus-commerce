'use client'

/** The tax data of a company, typed where the invoice waits for it. Every order of the buyer without an invoice takes it over. */
import { useState } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { saveTax } from './acts'
import { TaxFields, taxFormOf, type TaxStart } from './TaxFields'

export function TaxWindow({ path, who, start, onClose, onSaved }: { path: string; who: string | null; start: TaxStart; onClose: () => void; onSaved: (orders: number) => void }) {
  const [form, setForm] = useState(() => taxFormOf(start))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ words: string; field: string | null } | null>(null)
  const save = async () => {
    if (busy) return
    setBusy(true); setProblem(null)
    const answer = await saveTax(path, form)
    setBusy(false)
    if (answer.data) onSaved(answer.data.orders)
    else setProblem({ words: answer.error, field: typeof answer.body?.field === 'string' ? answer.body.field : null })
  }
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title="Tax data for the invoice" subtitle={`${who ? `${who}. ` : ''}Orders without an invoice take it over at once.`}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={busy ? 'Saving…' : !form.partitaIva.trim() && form.fiscalKind === 'B2B' ? 'Type the VAT number first' : null} onClick={() => void save()}>Save</Button></>}
    >
      <TaxFields form={form} onForm={setForm} problem={problem} onEnter={() => void save()} />
    </Modal>
  )
}
