'use client'

/** One window for a family: make it, or change its name, words and place. The list and the page of a family use the same. */
import { useEffect, useState } from 'react'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input, Textarea } from '@/design-system/primitives'
import { send } from '../../../channels/_lib/api'
import { partStyles as p } from '../../_parts/Lines'
import { codeProblem, refusalWords } from '../catalogWords'
import { changeBody, codeOf, createBody, formOf, newFamily, possibleAbove, whyHeld, type FamilyForm, type FamilyRow } from './familiesModel'

export type FamilyAsk = { row: Pick<FamilyRow, 'id' | 'label' | 'code' | 'description' | 'parentFamilyId'> | null }
export function FamilyWindow({ open, families, onClose, onSaved }: { open: FamilyAsk | null; families: readonly FamilyRow[]; onClose: () => void; onSaved: (id: string, words: string) => void }) {
  const [f, setF] = useState<FamilyForm>(newFamily()), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const row = open?.row ?? null, set = (more: Partial<FamilyForm>) => setF((old) => ({ ...old, ...more })), code = codeOf(f)
  const same = row !== null && JSON.stringify(changeBody(f)) === JSON.stringify(changeBody(formOf(row))), held = busy ? 'Saving…' : whyHeld(f) ?? (same ? 'Nothing is changed yet.' : null)
  useEffect(() => { if (open) { setF(open.row ? formOf(open.row) : newFamily()); setProblem(null) } }, [open])
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const answer = row ? await send<{ family: { id: string } }>('PATCH', `/families/${row.id}`, changeBody(f)) : await send<{ family: { id: string } }>('POST', '/families', createBody(f))
    setBusy(false)
    if (answer.error !== null) setProblem(refusalWords(answer.error)); else onSaved(answer.data.family.id, `“${f.label.trim()}” is saved.`)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="md" busy={busy} title={row ? 'Change the family' : 'New family'} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>{row ? 'Save' : 'Next: its attributes'}</Button></>}>
      <div className={p.pair}>
        {problem && <div className={p.wide}><Banner tone="danger" title="Not saved">{problem}</Banner></div>}
        <Field label="Name"><Input data-autofocus value={f.label} maxLength={120} placeholder="Motorcycle jackets" onChange={(e) => set({ label: e.target.value })} /></Field>
        {row ? <Field label="Code" hint="It never changes."><Input className={p.mono} value={row.code} disabled /></Field>
          : <Field label="Code" hint="Files and products use it. It never changes." error={codeProblem(code)}><Input className={p.mono} value={code} maxLength={64} onChange={(e) => set({ code: e.target.value.toLowerCase(), ownCode: true })} /></Field>}
        <div className={p.wide}><Field label="Under" hint="It takes over every attribute of the family above, and can add its own."><Listbox ariaLabel="Under" width="100%" searchable={families.length > 10} value={f.above} onChange={(above) => set({ above })}
          options={[{ value: '', label: 'No other family (at the top)' }, ...possibleAbove(families, row?.id ?? null).map((one) => ({ value: one.id, label: `${'  '.repeat(one.depth)}${one.label}` }))]} /></Field></div>
        <div className={p.wide}><Field label="What belongs in it"><Textarea rows={2} honourRows value={f.description} maxLength={400} onChange={(e) => set({ description: e.target.value })} /></Field></div>
      </div>
    </Modal>
  )
}
