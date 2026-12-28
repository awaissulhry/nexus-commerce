'use client'

/** Suppliers › New products: ideas that are no product yet, where each stands and its ONE next step. */
import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { EmptyState, Field, Modal, SummaryTable, useToast } from '@/design-system/components'
import { Button, Input, Pill, Tag, Textarea } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { amountError, typedCents } from '@/lib/typed-money'
import { useRouter } from '@/lib/workspaces/navigation'
import { DayField } from '../_buying/DayField'
import { PROJECTS_API, request, wordsOf } from '../_buying/api'
import { amount } from '../_buying/buyingWords'
import { EMPTY, type ProjectTab } from './suppliersParams'
import { NEXT, STAGES, type ProjectRow } from './projectTypes'
import s from '../_buying/buying.module.css'

const month = (at: string | null) => (at ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(at)) : 'Not known')

export function NewProducts({ narrow, adding, onAdded, held, onOpen }: { narrow: boolean; adding: boolean; onAdded: () => void; held: string | null; onOpen: (id: string, tab: ProjectTab) => void }) {
  const router = useRouter()
  const { toast } = useToast()
  const [rows, setRows] = useState<ProjectRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const read = useCallback(() => { setError(null); void request<{ items: ProjectRow[] }>('GET', PROJECTS_API).then((b) => setRows(b.items)).catch((e) => setError(wordsOf(e))) }, [])
  useEffect(read, [read])
  const done = (rows ?? []).filter((r) => r.linkedProductId || r.status === 'DROPPED')
  const shown = (rows ?? []).filter((r) => all || !done.includes(r))
  return (
    <div className={s.above}>
      {error && !rows ? <div className={s.stateBox}><EmptyState title="Could not read the new products" description={error} action={<Button onClick={read}>Try again</Button>} /></div> : !rows ? <div className={s.reading} role="status">Reading…</div> : (
        <>
          {shown.length ? (
            <section className={s.sheet}>
              <SummaryTable label="New products" density="roomy" stackOnPhone columns={['Product idea', 'Step', 'Now', 'Supplier', 'Target cost', 'Launch', 'Do']} widths={['22%', '14%', '18%', '15%', '9%', '9%', '13%']} align={[undefined, undefined, undefined, undefined, 'right', undefined, 'right']}
                rows={shown.map((r) => {
                  const next = NEXT[r.step.next]
                  return { id: r.id, cells: [
                    <span key="n" className={s.stack}><Button variant="link" inline className={s.tap} onClick={() => onOpen(r.id, 'overview')}><b>{r.name}</b></Button><span className={s.sub}>{[r.code, r.productType].filter(Boolean).join(' · ')}</span></span>,
                    <span key="s" className={s.row}><Tag>{r.step.stage} of 5</Tag>{STAGES[r.step.stage - 1]}</span>, <Pill key="x" size="sm" dot tone={r.step.tone}>{r.step.now}</Pill>, r.supplier?.name ?? <span key="u" className={s.warn}>No supplier yet</span>, amount(r.targetCostCents, 'EUR'), month(r.targetLaunchDate),
                    <Button key="b" variant="primary" size="sm" touch={narrow} aria-label={`${next.words}: ${r.name}`} onClick={() => (r.step.next === 'open_product' ? router.push(`/products/${r.linkedProductId}/edit`) : onOpen(r.id, next.tab))}>{next.words}</Button>,
                  ] }
                })} />
            </section>
          ) : <div className={s.stateBox}><EmptyState title={EMPTY.new[0]} description={EMPTY.new[1]} /></div>}
          {done.length > 0 && <div className={s.tools}><Button size="sm" variant="link" onClick={() => setAll((x) => !x)}>{all ? 'Hide the finished ones' : `Show ${done.length} launched or dropped`}</Button></div>}
        </>
      )}
      {adding && <NewIdea held={held} onClose={onAdded} onDone={(id) => { onAdded(); toast('The idea is saved. Now add a factory.', 'success'); read(); onOpen(id, 'sourcing') }} />}
    </div>
  )
}

function NewIdea({ held, onClose, onDone }: { held: string | null; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ name: '', productType: '', brief: '', target: '', launch: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cents = typedCents(f.target)
  const reason = held ?? (busy ? 'Saving…' : !f.name.trim() ? 'Write a name first' : cents === undefined ? amountError(f.target) : null)
  const save = async () => {
    if (reason) return
    setBusy(true); setError(null)
    try { onDone((await request<{ id: string }>('POST', PROJECTS_API, { name: f.name, productType: f.productType, brief: f.brief, ...(cents == null ? {} : { targetCostEur: cents / 100 }), ...(f.launch ? { targetLaunchDate: f.launch } : {}) })).id) } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  const set = (next: Partial<typeof f>) => setF((x) => ({ ...x, ...next }))
  return (
    <Modal open onClose={onClose} size="md" busy={busy} title="New product idea" subtitle="The name is enough. The rest can come later."
      footer={<div className={s.foot}><span className={s.grow} /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={reason} onClick={() => void save()}><Plus size={14} aria-hidden /> <SteadyWords now={busy ? 'Saving…' : 'Save the idea'} all={['Save the idea', 'Saving…']} /></Button></div>}>
      <div className={s.fields3}>
        <div className={s.wide2}><Field label="Name" required error={error ?? undefined}><Input value={f.name} maxLength={200} placeholder="Summer mesh jacket" onChange={(e) => set({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field></div>
        <Field label="Kind of product"><Input value={f.productType} maxLength={100} placeholder="Jacket" onChange={(e) => set({ productType: e.target.value })} /></Field>
        <Field label="Target cost" hint="What one piece may cost us"><Input prefix="€" inputMode="decimal" value={f.target} onChange={(e) => set({ target: e.target.value })} /></Field>
        <Field label="Launch"><DayField ariaLabel="Launch" value={f.launch} onChange={(launch) => set({ launch })} /></Field>
        <div className={s.full}><Field label="What it must be"><Textarea rows={3} value={f.brief} maxLength={4000} onChange={(e) => set({ brief: e.target.value })} /></Field></div>
      </div>
    </Modal>
  )
}
