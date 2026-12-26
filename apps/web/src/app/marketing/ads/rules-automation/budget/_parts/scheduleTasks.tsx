'use client'

/** What a person changes about budget schedules from the list and their window: on and off, deleted, a new name, a campaign set again. A window says first what each one does to the budgets. */
import { useState, type ReactNode } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { euro, many } from '../../../_parts/money/format'
import { Review, type Results } from '../../../_parts/money/Review'
import { emitAdsChange } from '../../_shared/adsBus'
import type { Said } from '../../_money/RuleTasks'
import { call } from '../../dayparting/_data/api'
import { ownOf, type Plan } from '../_data/board'
import { backWords, heldBy, switchSay, takerWords, type GiveBack } from '../_model/words'
import { SetBudgets } from './RunsOut'
import { Table } from '../../../_parts/money/Fit'
import { refusedLine } from '../../../_shared/lostWords'

type Task = { kind: 'modes'; draft: Readonly<Record<string, boolean>> } | { kind: 'delete'; ids: string[] } | { kind: 'rename'; id: string } | { kind: 'again'; id: string; camps: string[] }
type Answer = { restore?: GiveBack | null; error?: string }
const add = (a: GiveBack, b: GiveBack | null | undefined): GiveBack => ({ restored: a.restored + (b?.restored ?? 0), kept: a.kept + (b?.kept ?? 0), refused: a.refused + (b?.refused ?? 0) })

export function useScheduleTasks({ plans, now, say, after, saved }: { plans: readonly Plan[]; now: string; say: (s: Said | null) => void; after: () => void; saved: (ids: string[]) => void }) {
  const [task, setTask] = useState<Task | null>(null), close = () => setTask(null), of = (ids: readonly string[]) => ids.flatMap((id) => plans.find((p) => p.id === id) ?? [])
  const changed = () => { emitAdsChange('ads.schedule.changed'); after() }
  let win: ReactNode = null
  if (task?.kind === 'modes') {
    const picks = Object.entries(task.draft).flatMap(([id, on]) => { const p = plans.find((x) => x.id === id); return p ? [{ p, on }] : [] }), at = new Date(now)
    win = <ModeReview picks={picks} at={at} onClose={close} onSaved={(r, back) => {
      const ok = picks.filter((x) => r[x.p.id]?.ok), bad = picks.filter((x) => !r[x.p.id]?.ok), offs = ok.filter((x) => !x.on), one = ok.length === 1 ? ok[0]! : null, words = offs.length ? backWords(back) : null
      saved(ok.map((x) => x.p.id)); changed()
      if (ok.length) say({ tone: bad.length || words?.tone === 'warning' ? 'warning' : 'success', title: one ? `“${one.p.name}” is ${one.on ? 'on' : 'off'}` : `${many(ok.length, 'schedule')} are saved`, words: [words?.words, ok.some((x) => x.on) ? 'What is on starts within 15 minutes.' : '', ...bad.map((x) => `“${x.p.name}”: ${r[x.p.id]?.words}`)].filter(Boolean).join(' ') })
    }} />
  } else if (task?.kind === 'delete') win = <DeleteWindow plans={of(task.ids)} onClose={close} onDone={(s) => { close(); say(s); changed() }} onOff={(ids) => setTask({ kind: 'modes', draft: Object.fromEntries(ids.map((id) => [id, false])) })} />
  else if (task?.kind === 'rename') { const p = plans.find((x) => x.id === task.id); win = p ? <RenameWindow plan={p} onClose={close} onDone={(name) => { close(); say({ tone: 'success', title: `Its name is “${name}” now`, words: 'Nothing else changed.' }); changed() }} /> : null }
  else if (task?.kind === 'again') {
    const p = plans.find((x) => x.id === task.id)
    win = p ? <SetBudgets title={(n) => `Set ${n === 1 ? 'it' : many(n, 'budget')} again`} save={(n) => `Set ${many(n, 'budget')}`} reason={`Set again to the value of the schedule ${p.name}`} rows={p.camps.flatMap((c) => { const x = p.states.get(c.id); return task.camps.includes(c.id) && x?.setCents != null ? [{ c, next: x.setCents, note: 'The schedule holds it again, and gives its own budget back after its hours' }] : [] })} onClose={close} onChanged={changed} /> : null
  }
  return {
    window: win, askModes: (draft: Readonly<Record<string, boolean>>) => setTask({ kind: 'modes', draft }), askDelete: (ids: string[]) => setTask({ kind: 'delete', ids }), askRename: (id: string) => setTask({ kind: 'rename', id }), askAgain: (id: string, camps: string[]) => setTask({ kind: 'again', id, camps }),
  }
}
export type ScheduleTasks = ReturnType<typeof useScheduleTasks>

function ModeReview({ picks, at, onSaved, onClose }: { picks: ReadonlyArray<{ p: Plan; on: boolean }>; at: Date; onSaved: (r: Results, back: GiveBack) => void; onClose: () => void }) {
  const [fixed] = useState(picks)
  return (
    <Review title={`Look at ${many(fixed.length, 'schedule')}`} saveLabel={`Save ${fixed.length}`} summary="A schedule that goes off gives its budgets back now. One that goes on starts within 15 minutes." ackLabel="I understand: a schedule on Auto changes budgets by itself, in its hours."
      changes={fixed.map(({ p, on }) => ({ id: p.id, where: p.name, what: 'Mode', now: p.on ? 'Auto' : 'Off', next: on ? 'Auto' : 'Off', raise: on, note: switchSay(p, on, at) }))}
      send={async () => {
        const out: Results = {}; let back: GiveBack = { restored: 0, kept: 0, refused: 0 }
        for (const { p, on } of fixed) {
          const r = await call<Answer>('PATCH', `budget-schedules/${encodeURIComponent(p.id)}`, { enabled: on })
          back = add(back, r.body?.restore)
          out[p.id] = r.ok ? { ok: true, words: on ? 'On: it starts within 15 minutes' : backWords(r.body?.restore ?? null).words } : { ok: false, words: r.error }
        }
        onSaved(out, back)
        return out
      }} onClose={onClose} />
  )
}

function DeleteWindow({ plans, onClose, onDone, onOff }: { plans: readonly Plan[]; onClose: () => void; onDone: (s: Said) => void; onOff: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), rows = plans.flatMap((p) => { const held = new Set(heldBy(p).map((c) => c.id)); return p.camps.flatMap((c) => { const x = p.states.get(c.id), give = held.has(c.id); return !give && (!x || x.word === 'same') ? [] : [{ p, c, x, give }] }) }), back = rows.filter((r) => r.give).length, on = plans.filter((p) => p.on)
  const remove = async () => {
    setBusy(true); setError(null)
    let sum: GiveBack = { restored: 0, kept: 0, refused: 0 }; const bad: string[] = []
    for (const p of plans) { const r = await call<Answer>('DELETE', `budget-schedules/${encodeURIComponent(p.id)}`); if (r.ok) sum = add(sum, r.body?.restore); else bad.push(refusedLine(p.name, 'is still in the list:', r.error)) }
    setBusy(false)
    if (bad.length === plans.length) { setError(bad.join(' ')); return }
    const w = backWords(sum), n = plans.length - bad.length
    onDone({ tone: bad.length || w.tone === 'warning' ? 'warning' : 'success', title: plans.length === 1 ? `“${plans[0]!.name}” is deleted` : `${n} of ${many(plans.length, 'schedule')} are deleted`, words: [w.words, ...bad].join(' ') })
  }
  return (
    <Modal open className="ads-m-top low" onClose={onClose} size="lg" title={plans.length === 1 ? `Delete “${plans[0]!.name}”?` : `Delete ${many(plans.length, 'schedule')}?`} subtitle="First Nexus gives the budgets back, then the schedule goes away. A deleted schedule cannot be brought back."
      footer={<>{on.length > 0 && <Button variant="link" onClick={() => onOff(on.map((p) => p.id))}>Only stop {on.length === 1 ? 'it' : 'them'}? Set {on.length === 1 ? 'it' : 'them'} to Off</Button>}<span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="danger" heldReason={busy ? 'Deleting' : null} onClick={() => void remove()}>{back ? `Delete, give ${back} back` : 'Delete'}</Button></>}>
      <div className="ads-col">{error && <p className="ads-m-bad" role="alert">{error}</p>}
        {rows.length ? <Table label="What goes back" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'After', 'Note']} widths={['42%', '12%', '12%', '34%']} align={[undefined, 'right', 'right', undefined]} rows={rows.map(({ p, c, x, give }) => ({ id: `${p.id} ${c.id}`, cells: [<b key="b">{c.name}</b>, euro(c.budgetCents, c.currency), <b key="a">{euro(give ? x!.beforeCents ?? ownOf(c) : c.budgetCents, c.currency)}</b>, give ? 'Its own budget again' : <span key="t" className="ads-warn">Stays: {x!.word === 'refused' || x!.word === 'missed' ? 'it never got the budget of the schedule' : `${takerWords(x!)} changed it later`}</span>] }))} />
          : <p className="ads-sub">{plans.length === 1 ? 'It holds' : 'They hold'} no budget now, so nothing has to go back. {many(plans.reduce((a, p) => a + p.size, 0), 'campaign')} {plans.length === 1 ? 'keeps' : 'keep'} the budget of now.</p>}</div>
    </Modal>
  )
}

function RenameWindow({ plan, onClose, onDone }: { plan: Plan; onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState(plan.name), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), text = name.trim()
  const save = async () => { setBusy(true); const r = await call('PATCH', `budget-schedules/${encodeURIComponent(plan.id)}`, { name: text }); setBusy(false); if (r.ok) onDone(text); else setError(r.error) }
  return <Modal open className="ads-m-top low" onClose={onClose} size="sm" title="A new name" subtitle="Only the name changes. The hours and the budgets stay." footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving' : !text ? 'Type a name' : text === plan.name ? 'It has this name already' : null} onClick={() => void save()}>Save the name</Button></>}><Field label="Name" error={error ?? undefined}><Input value={name} autoFocus onChange={(e) => { setName(e.target.value); setError(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && text && text !== plan.name && !busy) void save() }} /></Field></Modal>
}
