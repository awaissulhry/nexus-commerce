'use client'

/**
 * Ready weeks: use one in a plan or in many plans at once, keep the week of a plan as one, give it another name, write it
 * over, delete it. A template holds only the week and the level of all other hours: a plan that takes it keeps its
 * campaigns, its values, its clock, and stays on or off as it is.
 */
import { useMemo, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { Steady } from '../../../_parts/Steady'
import { emitAdsChange } from '../../_shared/adsBus'
import { call, useRead } from '../_data/api'
import type { Plan } from '../_data/board'
import { levelIn, type Level } from '../_model/levels'
import { CHANGE_NEEDS_MONEY } from '../../../_shared/whole'
import { draftOf, hidesValues, planBody } from '../_model/planDraft'
import { readyWeeks, type WeekTemplate } from '../_model/starters'
import { changedHours, sameWeek, weekOf, weekWords, windowsOf, type Week } from '../_model/week'
import { moveIn, WeekMini } from './bits'
import { NotDone } from '../../../_parts/NotDone'
import { isLost } from '../../../_shared/lostWords'

/** A week with its other hours, as a screen reader hears it and as the hover line says it. */
export const weekSaid = (week: Week, rest: string, levels: readonly Level[]) =>
  `${weekWords(week).map((g) => `${g.days}: ${g.parts.map((p) => `${levelIn(levels, p.key).name} ${p.words}`).join(', ') || 'nothing painted'}`).join('. ')}. All other hours: ${levelIn(levels, rest).name}`

export interface TemplatesWindowProps {
  levels: readonly Level[]
  plans: readonly Plan[]
  /** The week on the page that makes a plan: "Use it" paints it there, "Save" keeps that week. Left out: the list of plans. */
  here?: { week: Week; rest: string; windows: unknown; name: string; onUse: (t: WeekTemplate) => void }
  /** Plans ticked in the list. */
  ticked?: readonly string[]
  /** Open with the row to save a week ("Save as template…" on a plan). */
  saveOf?: string
  /** Hours picked in the map, to keep as a template. */
  picked?: { week: Week }
  onClose: () => void
  onDone: (words: string) => void
  /** No plan yet: a new one begins with this week. */
  onNew?: (templateId: string) => void
}
type Doing = null | 'save' | 'rename' | 'over' | 'delete' | 'use'

export function TemplatesWindow({ levels, plans, here, ticked = [], saveOf, picked, onClose, onDone, onNew }: TemplatesWindowProps) {
  const read = useRead<{ items: WeekTemplate[] }>('rank-templates'), seesMoney = usePermission('financials.adspend.view')
  const all = useMemo(() => [...readyWeeks(new Set(levels.map((l) => l.key))), ...(read.data?.items ?? [])], [levels, read.data])
  const [chosen, setChosen] = useState(''), [doing, setDoing] = useState<Doing>(saveOf || picked ? 'save' : null), [name, setName] = useState(''), [from, setFrom] = useState(saveOf ?? plans[0]?.id ?? '')
  const [to, setTo] = useState<readonly string[]>(ticked), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const t = all.find((x) => x.id === chosen) ?? all[0]
  const usedIn = (x: WeekTemplate) => { const w = weekOf(x.windows); return plans.filter((p) => sameWeek(p.week, w) && p.rest === (x.defaultTargetKey ?? '')).length }
  const own = t && !t.ready ? null : 'This one is from Nexus. Save it as your own first.'

  /** The week to keep: the picked hours, the page's own, or a plan's, exactly as it is stored. */
  const source = () => {
    if (picked) return { windows: windowsOf(picked.week), defaultTargetKey: null }
    if (here) return { windows: here.windows, defaultTargetKey: here.rest || null }
    const p = plans.find((x) => x.id === from)
    return p ? { windows: p.stored.windows, defaultTargetKey: p.stored.defaultTargetKey } : null
  }
  const run = async (work: () => Promise<{ ok: boolean; error: string }>, then?: () => void) => {
    setBusy(true); setError('')
    const res = await work()
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    then?.(); setDoing(null); setName(''); void read.again()
  }
  const free = name.trim() && !all.some((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase() && (doing !== 'rename' || x.id !== t?.id))
  const nameHeld = !name.trim() ? 'Give the template a name first' : free ? null : 'You have a template with this name'
  const keep = () => run(() => call('POST', 'rank-templates', { name: name.trim(), ...source() }), () => { if (picked) { onDone(`“${name.trim()}” is saved as a template.`); onClose() } })

  /** In plans: each is saved whole, with the template's week. One that cannot be saved is named; the others stand. */
  const useIn = async () => {
    if (!t) return
    setBusy(true); setError('')
    const failed: string[] = []
    let dark = false
    if (t.ready) {
      for (const id of to) {
        const p = plans.find((x) => x.id === id)
        if (!p) continue
        const res = await call('PATCH', `rank-schedule-groups/${id}`, planBody(p.stored, { ...draftOf(p.stored), week: weekOf(t.windows), rest: t.defaultTargetKey ?? '' }))
        if (!res.ok) { failed.push(`${p.name}: ${res.error}`); dark ||= isLost(res) }
      }
    } else {
      const res = await call<{ failed?: Array<{ id: string; error: string }> }>('POST', 'rank-schedule-groups/apply-template', { templateId: t.id, groupIds: to })
      if (!res.ok) { failed.push(res.error); dark ||= isLost(res) }
      for (const f of res.body?.failed ?? []) failed.push(`${plans.find((p) => p.id === f.id)?.name ?? f.id}: ${f.error}`)
    }
    emitAdsChange('ads.schedule.changed'); setBusy(false)
    if (failed.length) { setError(`${dark ? '' : failed.length === to.length ? 'No plan was changed. ' : `${to.length - failed.length} changed, ${failed.length} not. `}${failed.join(' · ')}`); return }
    const on = plans.filter((p) => to.includes(p.id) && p.on).length
    onDone(`${to.length === 1 ? '1 plan has' : `${to.length} plans have`} the week “${t.name}” now.${on ? ' Plans that are on change within 15 minutes.' : ''}`); onClose()
  }

  if (doing === 'use' && t) {
    const week = weekOf(t.windows)
    return (
      <Modal open onClose={onClose} busy={busy} size="lg" title={`Use “${t.name}” in plans`} subtitle="The plans keep their campaigns and their own values. A plan that is off stays off."
        footer={<><Button onClick={() => setDoing(null)}>Back</Button><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={!to.length ? 'Pick at least one plan' : t.ready && plans.some((p) => to.includes(p.id) && hidesValues(p.stored, seesMoney)) ? CHANGE_NEEDS_MONEY : null} onClick={() => void useIn()}><span>Use it in <Steady n={to.length} most={plans.length} /> plan<span className={to.length === 1 ? 'ads-ghost' : undefined}>s</span></span></Button></>}>
        <div className="ads-col ads-gap">
          {error && <Banner tone="danger" title="Not everything was saved">{error}</Banner>}
          <WeekMini size="lg" week={week} rest={t.defaultTargetKey ?? ''} levels={levels} label={weekSaid(week, t.defaultTargetKey ?? '', levels)} />
          <div className="ads-col" role="group" aria-label="Plans">
            {plans.map((p) => { const n = changedHours(p.week.map((r) => r.map((k) => k || p.rest)), week.map((r) => r.map((k) => k || (t.defaultTargetKey ?? '')))); return <div className="ads-row" key={p.id}><Checkbox checked={to.includes(p.id)} onChange={(e) => setTo(e.target.checked ? [...to, p.id] : to.filter((x) => x !== p.id))} label={<b>{p.name}</b>} /><span className="ads-sub">{n ? `${n} of 168 hours change` : 'has this week already'}</span><span className="ads-grow" /><Tag tone={p.on ? 'positive' : 'neutral'}>{p.on ? 'Auto' : 'Off'}</Tag></div> })}
          </div>
        </div>
      </Modal>
    )
  }
  const line = doing === 'save' || doing === 'over' || doing === 'rename'
  return (
    <Modal open onClose={onClose} busy={busy} size="xl" title="Templates for a week" subtitle="Ready weeks. Use one in a plan, or in many plans at once."
      footer={<>
        {doing !== 'save' && <Button heldReason={here || plans.length ? null : 'No plan yet'} onClick={() => { setDoing('save'); setName('') }}>{here ? 'Save this week as template…' : 'Save the week of a plan as template…'}</Button>}
        <span className="ads-grow" /><Button onClick={onClose}>Close</Button>
        <Button variant="primary" heldReason={!t ? 'No template yet' : null} onClick={() => { if (here && t) { here.onUse(t); onClose() } else if (!plans.length && t) onNew?.(t.id); else setDoing('use') }}>{here ? 'Use it' : plans.length ? 'Use it…' : 'New plan with it'}</Button>
      </>}>
      <div className="ads-col ads-gap">
        {error && <NotDone title="Not saved" words={error} />}
        {read.error && !read.data && <Banner tone="danger" title="Your templates could not be read" action={<Button size="sm" onClick={() => void read.again()}>Try again</Button>}>You see only the ones from Nexus.</Banner>}
        {line && (
          <div className="ads-row ads-bottom">
            {doing !== 'rename' && !here && !picked && <Field label="Week of"><Listbox width={250} searchable value={from} onChange={setFrom} ariaLabel="Plan" options={plans.map((p) => ({ value: p.id, label: p.name }))} /></Field>}
            {doing === 'over' ? <p className="ads-sub">“{t?.name}” then holds {here ? 'the week of this page' : 'the week of this plan'}. Plans that used it stay as they are.</p>
              : <Field label="Name of the template" error={name.trim() && !free ? 'You have a template with this name' : undefined}><Input value={name} maxLength={80} autoFocus placeholder="For example: Evening push, gloves" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && doing === 'save' && !nameHeld) void keep() }} /></Field>}
            <Button variant="primary" heldReason={doing === 'over' ? null : nameHeld} onClick={() => void (doing === 'save' ? keep() : doing === 'rename' ? run(() => call('PATCH', `rank-templates/${t!.id}`, { name: name.trim() })) : run(() => call('PATCH', `rank-templates/${t!.id}`, source())))}>{doing === 'over' ? 'Write over' : 'Save'}</Button>
            <Button variant="quiet" onClick={() => { setDoing(null); setName('') }}>Cancel</Button>
          </div>
        )}
        {doing === 'delete' && t && <Banner tone="warning" title={`Delete “${t.name}”?`} action={<span className="ads-row tight"><Button size="sm" onClick={() => setDoing(null)}>Keep it</Button><Button size="sm" variant="danger" onClick={() => void run(() => call('DELETE', `rank-templates/${t.id}`), () => setChosen(''))}>Delete</Button></span>}>Plans that used it keep their week.</Banner>}
        {!read.data && read.loading ? <div className="ads-tmpl" role="status" aria-label="Reading templates">{[0, 1, 2].map((i) => <Skeleton key={i} height={130} />)}</div>
          : !all.length ? <EmptyState title="No template yet" description="Paint a week and press “Save as template”. Then you can use it in many plans." />
          : (
            <div className="ads-tmpl" role="radiogroup" aria-label="Template">
              {all.map((x, i) => { const choose = (id: string) => { setChosen(id); if (doing !== 'save') setDoing(null) }, w = weekOf(x.windows), n = usedIn(x); return (
                <div role="radio" tabIndex={x.id === t?.id ? 0 : -1} aria-checked={x.id === t?.id} key={x.id} onClick={() => choose(x.id)} onKeyDown={(e) => { const to = moveIn(e, i, all.length); if (to !== null) { choose(all[to]!.id); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus() } }}>
                  <WeekMini size="lg" week={w} rest={x.defaultTargetKey ?? ''} levels={levels} label={weekSaid(w, x.defaultTargetKey ?? '', levels)} />
                  <b>{x.name}</b><span>{x.ready ? 'From Nexus' : `Yours${n ? ` · used in ${n} ${n === 1 ? 'plan' : 'plans'}` : ''}`}</span>
                </div>) })}
            </div>
          )}
        {t && <div className="ads-row">
          <Button size="sm" heldReason={own} onClick={() => { setDoing('rename'); setName(t.name) }}><Pencil size={13} aria-hidden /> Rename…</Button>
          <Button size="sm" heldReason={own ?? (here || plans.length ? null : 'No plan yet')} onClick={() => setDoing('over')}>Write over with…</Button>
          <Button size="sm" variant="danger-outline" heldReason={own} onClick={() => setDoing('delete')}><Trash2 size={13} aria-hidden /> Delete…</Button>
        </div>}
      </div>
    </Modal>
  )
}
