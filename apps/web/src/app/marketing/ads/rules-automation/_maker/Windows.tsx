'use client'

/** My templates: use one, give it another name, delete it, save the rule of the page as one. */
import { useState } from 'react'
import { FileText, RotateCw, Trash2 } from 'lucide-react'
import { EmptyState, Field, Modal } from '@/design-system/components'
import { Button, Input, ToolbarButton } from '@/design-system/primitives'
import { remove, send } from './api'
import { newDraft, windowDays, withTemplate, type RuleDraft } from './draft'
import { KINDS, actOf, plural, signOf, type RuleKind } from './kinds'
import { CheckWords } from './bits'

export interface Template { id: string; name: string; payload?: unknown }
const NOT_SAVED = 'The server did not take it. Try again.'
export async function saveTemplate(kind: RuleKind, name: string, payload: unknown): Promise<Template | null> {
  try { const r = await send('POST', 'rule-templates', { name, type: kind, payload }); return r.ok ? (r.body as { template?: Template } | null)?.template ?? null : null } catch { return null }
}

/** What a template does, in one line: its first part, and how many more. */
function Says({ kind, payload }: { kind: RuleKind; payload: unknown }) {
  const k = KINDS[kind], d = withTemplate(newDraft(kind), payload), [p] = d.parts, a = actOf(k, p.op), sign = signOf('')
  return <em><CheckWords k={k} checks={p.checks} sign={sign} />{k.groups ? '' : <>: {a.words(`${a.unit === 'eur' ? sign : ''}${p.value}`)}</>}{d.parts.length > 1 && `, and ${plural(d.parts.length - 1, 'more part')}`}{k.days ? ` · ${windowDays(d)} days` : ''}</em>
}

export function TemplatesWindow({ kind, list, read, readOnly, onRetry, onList, onUse, onClose }: { kind: RuleKind; /** Using one is allowed, changing the list is not. */ readOnly?: boolean; list: Template[]; read: 'reading' | 'ready' | 'notRead'; onRetry: () => void; onList: (l: Template[]) => void; onUse: (t: Template) => void; onClose: () => void }) {
  const [edit, setEdit] = useState<string | null>(null), [name, setName] = useState(''), [gone, setGone] = useState<string | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState('')
  const twin = (id: string) => list.some((t) => t.id !== id && t.name.trim().toLowerCase() === name.trim().toLowerCase())
  // The server has no "rename": the template is saved with its new name first, and only then the old one goes.
  const rename = async (t: Template) => {
    setBusy(true); setBad('')
    const made = await saveTemplate(kind, name.trim(), t.payload ?? {})
    if (!made) { setBusy(false); setBad(NOT_SAVED); return }
    const left = await remove(`rule-templates/${encodeURIComponent(t.id)}`)
    onList(left ? list.map((x) => (x.id === t.id ? made : x)) : [made, ...list])
    setBusy(false); setEdit(null)
    if (!left) setBad('The new name is saved, but the old one could not be deleted. You see both.')
  }
  const drop = async (t: Template) => {
    setBusy(true); setBad('')
    const ok = await remove(`rule-templates/${encodeURIComponent(t.id)}`)
    setBusy(false)
    if (ok) { onList(list.filter((x) => x.id !== t.id)); setGone(null) } else setBad('It could not be deleted. Try again.')
  }
  return (
    <Modal open onClose={onClose} size="lg" title="My templates" subtitle="Rules you saved. Everything is kept: checks, places, days, limits." footer={<><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>
      {bad && <p className="ads-r-line bad" role="alert"><span>{bad}</span></p>}
      {read === 'notRead' ? <EmptyState icon={<RotateCw size={22} />} title="Your templates could not be read" description="They are not lost." action={<Button size="sm" onClick={onRetry}>Read again</Button>} />
        : read === 'reading' ? <EmptyState icon={<RotateCw size={22} />} title="Reading your templates" description="This takes a moment." />
        : !list.length ? <EmptyState icon={<FileText size={22} />} title="No template yet" description="Make a rule and press “Save as template”. Then you can use it again here." />
        : (
          <ul className="ads-r-tmpl">{list.map((t) => (
            <li key={t.id}>
              {edit === t.id ? <><span className="ads-grow"><Input size="sm" aria-label="New name" data-autofocus value={name} autoFocus onChange={(e) => setName(e.target.value)} /></span><Button size="sm" onClick={() => setEdit(null)}>Cancel</Button><Button size="sm" variant="primary" heldReason={!name.trim() ? 'Write a name first' : twin(t.id) ? 'You have this name already' : busy ? 'Saving' : null} onClick={() => void rename(t)}>Save name</Button></>
                : gone === t.id ? <><span className="ads-grow"><b>Delete “{t.name}”?</b><em>Rules made from it stay as they are.</em></span><Button size="sm" onClick={() => setGone(null)}>Keep it</Button><Button size="sm" variant="danger" heldReason={busy ? 'Deleting' : null} onClick={() => void drop(t)}>Delete</Button></>
                : <><span className="ads-grow"><b>{t.name}</b><Says kind={kind} payload={t.payload} /></span><Button size="sm" variant="primary" onClick={() => onUse(t)}>Use</Button>{!readOnly && <><Button size="sm" onClick={() => { setName(t.name); setEdit(t.id); setGone(null) }}>Rename…</Button><ToolbarButton size="sm" tone="danger" icon={<Trash2 size={14} />} label={`Delete ${t.name}`} onClick={() => { setGone(t.id); setEdit(null) }} /></>}</>}
            </li>))}
          </ul>
        )}
    </Modal>
  )
}

export function SaveTemplate({ d, list, onSave, onClose }: { d: RuleDraft; list: readonly Template[]; onSave: (name: string) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(d.name), [busy, setBusy] = useState(false), [bad, setBad] = useState(false)
  const k = KINDS[d.kind], twin = list.some((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase())
  const go = async () => { setBusy(true); setBad(false); if (!(await onSave(name.trim()))) { setBusy(false); setBad(true) } }
  return (
    <Modal open onClose={onClose} size="sm" title="Save as template" subtitle="For the next rule of this kind. This rule stays as it is."
      footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={!name.trim() ? 'Write a name first' : twin ? 'You have this name already' : busy ? 'Saving' : null} onClick={() => void go()}>Save template</Button></>}>
      <div className="ads-col ads-gap">
        <Field label="Name of the template" error={twin ? 'You have a template with this name. Take another one.' : bad ? NOT_SAVED : undefined}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Season start" data-autofocus /></Field>
        <p className="ads-sub"><b>It keeps:</b> {d.parts.length > 1 ? `${d.parts.length} parts` : 'its checks'} and what happens then{k.days ? `, ${windowDays(d)} days` : ''}, limits and the time it checks. Not the {k.groups ? 'ad groups' : 'campaigns'}.</p>
      </div>
    </Modal>
  )
}
