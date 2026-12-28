'use client'

/** Saved views: give the list as it is a name; rename and delete them. */
import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Banner, Field, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, ToolbarButton } from '@/design-system/primitives'
import { useWhere } from '../../../_frame'
import { withWhere } from '../../../_where/whereModel'
import { Go, NotRead } from '../parts'
import { deleteView, listViews, renameView, saveView, setStartQuery, startQuery, viewWords, type SavedView } from '../views'
import { Planned } from '../../../_parts/Planned'

export function ViewSaveWindow({ query, name: n0 = '', onClose }: { query: string; name?: string; onClose: () => void }) {
  const where = useWhere()
  const [name, setName] = useState(n0), [first, setFirst] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [names, setNames] = useState<string[]>([])
  useEffect(() => { listViews().then((v) => setNames(v.map((x) => x.name))).catch(() => {}) }, [])
  const full = withWhere(query, where.choice)
  const save = async () => { setBusy(true); try { await saveView(name, full); if (first) setStartQuery(full); onClose() } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) } }
  return (
    <Modal className="am-win" open onClose={onClose} size="sm" title="Save this view" subtitle="It keeps the level, the filters, the columns, the order, and where you look." footer={<><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!name.trim() ? 'Give it a name first' : names.includes(name.trim()) ? 'You have a view with this name' : null} onClick={() => void save()}>Save the view</Go></>}>
      <div className="am-col am-gap">
        <Field label="Name" hint={viewWords(full)}><Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && !names.includes(name.trim())) void save() }} placeholder="For example: Italy, loses money" /></Field>
        <Checkbox checked={false} disabled onChange={() => {}} label={<>For the team too <Planned /></>} />
        <Checkbox checked={first} onChange={(e) => setFirst(e.target.checked)} label="Show it when I open the page (in this browser)" />
        {error && <Banner tone="danger" title="The view was not saved">{error}</Banner>}
      </div>
    </Modal>
  )
}

export function ViewsWindow({ onClose, onView }: { onClose: () => void; onView: (query: string) => void }) {
  const [list, setList] = useState<SavedView[] | null>(null), [error, setError] = useState<string | null>(null), [start, setStart] = useState(startQuery())
  const load = () => listViews().then((v) => { setList(v); setError(null) }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => { void load() }, [])
  const act = (work: Promise<unknown>) => { work.then(load).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) }
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title="Your views" footer={<><span className="am-sub">Type to give a view a new name.</span><span className="am-grow" />{start !== null && <Button onClick={() => { setStartQuery(null); setStart(null) }}>Open the page as usual again</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="am-col am-gap">
        {error && <NotRead what="Your views" why={error} again={() => void load()} />}
        {list && !list.length && <p className="am-sub">You have no saved view yet. Set the list as you like it, then “Views” and “Save this view…”.</p>}
        {list && list.length > 0 && <SummaryTable label="Views" density="roomy" stackOnPhone columns={['Name', 'What it shows', '']} widths={['38%', '40%', '22%']} align={[undefined, undefined, 'right']} rows={list.map((v) => ({ id: v.id, cells: [
          <Input key="n" size="sm" defaultValue={v.name} aria-label={`Name of ${v.name}`} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== v.name) act(renameView(v.id, name)); else e.target.value = v.name }} />,
          <span key="d" className="am-sub">{v.says}{start === v.query ? ' · opens with the page' : ''}</span>,
          <span key="x" className="am-row am-tight am-right"><Button size="xs" onClick={() => { onView(v.query); onClose() }}>Show</Button><ToolbarButton tone="danger" icon={<Trash2 size={14} />} label={`Delete ${v.name}`} onClick={() => { if (start === v.query) { setStartQuery(null); setStart(null) } act(deleteView(v.id)) }} /></span>] }))} />}
      </div>
    </Modal>
  )
}
