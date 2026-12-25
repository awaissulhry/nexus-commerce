'use client'

/**
 * Settings › Catalog set-up › Workflows: the steps a product should go through until it can be sold. The page says what is true today:
 * no page puts a product on a step yet, so a workflow is a plan that is written down.
 * New build of 25 December 2026; every action of the page before is here, and new: open a workflow, change its steps, its name and words.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Route, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Skeleton } from '@/design-system/primitives'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { PlainList, type PlainColumn } from '../../../_shared/plain-list/PlainList'
import { get, send, useRead } from '../../../channels/_lib/api'
import { plural } from '../../../channels/_lib/words'
import { useUndo } from '../../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../../_parts/Lines'
import { AskWindow, type Ask } from '../../_parts/windows'
import { codeProblem, refusalWords } from '../catalogWords'
import { changeCalls, codeOf, createBody, formOf, moved, newForm, stepFixed, whyHeld, withStep, type StageRow, type Step, type WorkflowForm, type WorkflowRow } from './workflowsModel'
import c from './workflows.module.css'

const COLUMNS: PlainColumn<WorkflowRow>[] = [
  { id: 'name', head: 'Workflow', grow: 1.2, min: 200, first: 'asc', by: (w) => w.label, phone: 'title', draw: (w) => <span className={p.name}><b>{w.label}</b><span className={`${p.sub} ${p.mono}`}>{w.code}</span></span> },
  { id: 'words', head: 'What it is for', grow: 1.6, min: 180, by: (w) => w.description, draw: (w) => (w.description ? <span title={w.description}>{w.description}</span> : <span className={p.quiet}>—</span>) },
  { id: 'steps', head: 'Steps', width: 90, number: true, by: (w) => w._count?.stages ?? 0, draw: (w) => w._count?.stages ?? 0 },
  { id: 'families', head: 'Families', width: 96, number: true, by: (w) => w._count?.families ?? 0, draw: (w) => w._count?.families ?? 0 },
]

export default function WorkflowsClient() {
  const read = useRead<{ workflows: WorkflowRow[] }>('/workflows'), { done } = useUndo(false)
  const [open, setOpen] = useState<{ row: WorkflowRow | null } | null>(null), [ask, setAsk] = useState<Ask | null>(null)
  const rows = read.data?.workflows ?? null
  const add = <Button size="sm" variant="primary" onClick={() => setOpen({ row: null })}><Plus size={13} aria-hidden /> New workflow</Button>
  const drop = (row: WorkflowRow) => { setOpen(null); setAsk({
    title: `Delete “${row.label}”?`, verb: 'Delete', words: <>{row._count?.families ? `${plural(row._count.families, 'family', 'families')} ${row._count.families === 1 ? 'has' : 'have'} no workflow any more. ` : ''}Its {plural(row._count?.stages ?? 0, 'step')} go away with it. What products did before stays in their history. There is no Undo.</>,
    run: async () => { const { error } = await send('DELETE', `/workflows/${row.id}`); if (error) return /RESTRICT|still has/.test(error) ? 'Products were on a step of it, and their history keeps that. So it cannot go away.' : refusalWords(error); void read.reload(); done(`“${row.label}” is deleted.`); return null },
  }) }
  const empty = read.error && !rows ? <EmptyState title="The workflows could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} />
    : <EmptyState icon={<Route size={20} aria-hidden />} title="No workflow yet" description="For example: Draft, In review, Approved, Published." action={add} />
  return (
    <div id="set-workflows" className={p.stack}>
      <Banner tone="info" title="A workflow is only a plan today">No page puts a product on a step yet. In Products you can filter by step, and Claude can move a product that has one.</Banner>
      {read.error && rows && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error} You see what was read before.</Banner>}
      <PlainList label="Workflows" noun={['workflow', 'workflows']} rows={read.error && !rows ? [] : rows} rowId={(w) => w.id} columns={COLUMNS} onOpen={(row) => setOpen({ row })} opens="open the workflow" empty={empty} tools={add} />
      <WorkflowWindow open={open} onClose={() => setOpen(null)} onDrop={drop} onSaved={(words) => { setOpen(null); void read.reload(); done(words) }} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

function WorkflowWindow({ open, onClose, onDrop, onSaved }: { open: { row: WorkflowRow | null } | null; onClose: () => void; onDrop: (row: WorkflowRow) => void; onSaved: (words: string) => void }) {
  const [before, setBefore] = useState<WorkflowForm | null>(null), [f, setF] = useState<WorkflowForm | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const row = open?.row ?? null
  useEffect(() => {
    if (!open) return
    setProblem(null); setBefore(null)
    if (!open.row) { setF(newForm()); return }
    let mine = true
    const asked = open.row
    setF(null)
    void get<{ workflow: WorkflowRow & { stages: StageRow[] } }>(`/workflows/${asked.id}`).then(({ data, error }) => { if (!mine) return; if (!data) { setProblem(error); return } const own = formOf(asked, data.workflow.stages); setBefore(own); setF(own) })
    return () => { mine = false }
  }, [open])
  const calls = useMemo(() => (row && before && f ? changeCalls(row.id, before, f) : []), [row, before, f])
  const held = busy ? 'Saving…' : !f ? 'Reading…' : whyHeld(f) ?? (row && !calls.length ? 'Nothing is changed yet.' : null)
  const set = (more: Partial<WorkflowForm>) => setF((old) => old && { ...old, ...more }), step = (key: string, more: Partial<Step>) => setF((old) => old && { ...old, steps: old.steps.map((one) => (one.key === key ? { ...one, ...more } : one)) })
  const save = async () => {
    if (held || !f) return
    setBusy(true); setProblem(null)
    let error: string | null = null, count = 0
    if (row) for (const call of calls) { error = (await send(call.method, call.path, call.body)).error; if (error) break; count++ } else error = (await send('POST', '/workflows', createBody(f))).error
    setBusy(false)
    if (!error) { onSaved(`“${f.label.trim()}” is saved.`); return }
    const words = /RESTRICT|still lands/.test(error) ? 'Products were on a step you took out, and their history keeps that. So this step stays.' : refusalWords(error)
    setProblem(count ? `${words} ${plural(count, 'change')} before it ${count === 1 ? 'is' : 'are'} saved: close the window and open it again.` : words)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="lg" busy={busy} title={row ? row.label : 'New workflow'}
      footer={<>{row && <Button onClick={() => onDrop(row)}><Trash2 size={13} aria-hidden /> Delete…</Button>}<span className="grow" /><Button onClick={onClose}><SteadyWords now={row && !calls.length ? 'Close' : 'Cancel'} all={['Close', 'Cancel']} /></Button><Button variant="primary" heldReason={held} onClick={() => void save()}>{row ? 'Save' : 'Make it'}</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title={f ? 'Not saved' : 'This workflow could not be read'}>{problem}</Banner>}
        {!f && !problem && <Skeleton height={220} />}
        {f && <>
          <div className={p.pair}>
            <Field label="Name"><Input data-autofocus value={f.label} maxLength={120} placeholder="Standard way" onChange={(e) => set({ label: e.target.value })} /></Field>
            {row ? <Field label="Code" hint="It never changes."><Input className={p.mono} value={row.code} readOnly /></Field>
              : <Field label="Code" hint="It never changes." error={codeProblem(codeOf(f))}><Input className={p.mono} value={codeOf(f)} maxLength={64} onChange={(e) => set({ code: e.target.value.toLowerCase(), ownCode: true })} /></Field>}
            <div className={p.wide}><Field label="What it is for"><Input value={f.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} /></Field></div>
          </div>
          <section className={c.steps} aria-label="Steps">
            <header><h3>Steps</h3><Button size="sm" onClick={() => set({ steps: withStep(f) })}><Plus size={13} aria-hidden /> Add a step</Button></header>
            <ol>{f.steps.map((one, i) => {
              const fixed = stepFixed(f, i, !row), up = !row && i > 0 || (row !== null && i > 1 && !fixed), down = !row && i < f.steps.length - 1 || (row !== null && !fixed && i < f.steps.length - (f.ends ? 2 : 1)), name = one.label.trim() || `Step ${i + 1}`
              return (
                <li key={one.key}>
                  <span className={c.mark}>{i === 0 ? 'Begin' : f.ends && i === f.steps.length - 1 ? 'End' : i + 1}</span>
                  <Input size="sm" aria-label={`Name of step ${i + 1}`} placeholder="Name of the step" value={one.label} maxLength={80} onChange={(e) => step(one.key, { label: e.target.value })} />
                  <Input size="sm" aria-label={`${name}: how long it may take`} inputMode="numeric" placeholder="No limit" suffix="hours" value={one.hours} onChange={(e) => step(one.key, { hours: e.target.value.replace(/\D/g, '') })} />
                  <Checkbox checked={one.publish} label="Can be published" onChange={(e) => step(one.key, { publish: e.target.checked })} />
                  <span className={c.verbs}>
                    <Button size="sm" variant="quiet" className="icon" aria-label={`${name}: up`} title="Up" heldReason={up ? null : fixed ?? 'It is at the top.'} onClick={() => set({ steps: moved(f.steps, i, i - 1) })}><ArrowUp size={13} aria-hidden /></Button>
                    <Button size="sm" variant="quiet" className="icon" aria-label={`${name}: down`} title="Down" heldReason={down ? null : fixed ?? 'It is at the bottom.'} onClick={() => set({ steps: moved(f.steps, i, i + 1) })}><ArrowDown size={13} aria-hidden /></Button>
                    <Button size="sm" variant="quiet" className="icon" aria-label={`Take out ${name}`} title="Take out" heldReason={fixed} onClick={() => set({ steps: f.steps.filter((x) => x.key !== one.key) })}><Trash2 size={13} aria-hidden /></Button>
                  </span>
                </li>
              )
            })}</ol>
            {!row && <Checkbox checked={f.ends} label="The last step is the end" onChange={(e) => set({ ends: e.target.checked })} />}
            <p className={p.note}>“Can be published” is a sign for people. It never puts a product on sale by itself.</p>
          </section>
        </>}
      </div>
    </Modal>
  )
}
