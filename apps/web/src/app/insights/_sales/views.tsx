'use client'

/**
 * Saved views of Sales: the grouping, the chip, the words and the choice on top, under a name. They are kept for the person in
 * the business (`SavedView`, surface `insights-sales`), so they are there on every computer. The reports that the old builder kept
 * in one browser stand in the same list.
 */
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Field, Listbox, Modal, useToast } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { SALES_GROUPS, type SalesGroup } from '../_lib/answers'
import { get, send } from '../_lib/api'
import { readChoice, START, writeChoice, type Choice } from '../_lib/choice'
import { oldReports } from '../_lib/oldBrowser'
import { useInsights, useOffer } from '../_shell/InsightsShell'
import type { SalesPick } from './SalesClient'

const SURFACE = 'insights-sales'
const VIEWS = '/saved-views'
export interface SalesView { id: string; name: string; by: SalesGroup; pick: SalesPick; q: string; choice: Choice | null; old?: boolean }
interface Kept { id: string; name: string; filters: unknown }

/** Pure: what a kept view says; anything unknown falls back to the plain view. */
export function readView(v: Kept): SalesView {
  const x = (v.filters && typeof v.filters === 'object' ? v.filters : {}) as Record<string, unknown>
  const text = (key: string) => (typeof x[key] === 'string' ? (x[key] as string) : '')
  const search = new URLSearchParams(typeof x.choice === 'object' && x.choice ? (x.choice as Record<string, string>) : {})
  return { id: v.id, name: v.name, by: SALES_GROUPS.find((g) => g === text('by')) ?? 'product', pick: (['all', 'best', 'worst', 'none'] as const).find((p) => p === text('pick')) ?? 'all', q: text('q'), choice: { ...START, ...readChoice(search) } }
}
/** What is on the screen now, as a view keeps it. */
interface CurrentView { by: SalesGroup; pick: SalesPick; q: string; choice: Choice }
const filtersOf = (v: CurrentView) => ({ by: v.by, pick: v.pick, q: v.q, choice: writeChoice(v.choice) })

export interface Views { list: SalesView[]; add: (name: string, now: CurrentView) => Promise<string | null>; remove: (view: SalesView) => Promise<string | null> }

export function useViews(): Views {
  const { ready } = useInsights()
  const [list, setList] = useState<SalesView[]>([])
  const read = useCallback(async () => {
    const answer = await get<{ items: Kept[] }>(`${VIEWS}?surface=${SURFACE}`)
    const old = oldReports().map((r): SalesView => ({ id: r.id, name: r.name, by: r.by, pick: 'all', q: '', choice: null, old: true }))
    setList([...(answer.data?.items ?? []).map(readView), ...old])
  }, [])
  useEffect(() => { if (ready) void read() }, [ready, read])
  return {
    list,
    add: useCallback(async (name, now) => { const answer = await send('POST', VIEWS, { surface: SURFACE, name, filters: filtersOf(now) }); if (!answer.error) await read(); return answer.error }, [read]),
    remove: useCallback(async (view) => { const answer = await send('DELETE', `${VIEWS}/${encodeURIComponent(view.id)}`); if (!answer.error) await read(); return answer.error }, [read]),
  }
}

export function ViewPicker({ views, value, onPick, current, narrow }: { views: Views; value: string; onPick: (view: SalesView | null) => void; current: CurrentView; narrow: boolean }) {
  const { toast } = useToast()
  const offer = useOffer()
  const [naming, setNaming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const picked = views.list.find((v) => v.id === value)
  const save = async () => {
    const name = naming!.trim()
    setBusy(true)
    const wrong = await views.add(name, current)
    setBusy(false)
    if (wrong) { setProblem(wrong); return }
    setNaming(null)
    offer(`View "${name}" saved.`)
  }
  const remove = async (view: SalesView) => {
    const wrong = await views.remove(view)
    if (wrong) { toast(wrong, 'danger'); return }
    onPick(null)
    offer(`View "${view.name}" deleted.`, () => views.add(view.name, { by: view.by, pick: view.pick, q: view.q, choice: view.choice ?? START }))
  }
  return (
    <>
      <Listbox size={narrow ? 'md' : 'sm'} width={narrow ? '100%' : 160} ariaLabel="Saved views" value={picked ? value : value === 'all' ? 'all' : ''} placeholder="Own view" onChange={(id) => onPick(views.list.find((v) => v.id === id) ?? null)} searchable={views.list.length > 8}
        options={[{ value: 'all', label: 'Everything' }, ...views.list.map((v) => ({ value: v.id, label: v.name, ...(v.old ? { trailing: 'this browser' } : {}) }))]}
        actions={[{ id: 'save', label: 'Save this view', icon: <Plus size={13} aria-hidden />, onSelect: () => { setProblem(null); setNaming('') } }, ...(picked && !picked.old ? [{ id: 'delete', label: `Delete "${picked.name}"`, icon: <Trash2 size={13} aria-hidden />, onSelect: () => void remove(picked) }] : [])]} />
      {naming !== null && (
        <Modal open onClose={() => setNaming(null)} size="sm" sheet title="Save this view" subtitle="The grouping, the search and the choices on top."
          footer={<><Button onClick={() => setNaming(null)}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : !naming.trim() ? 'Give it a name first' : null} onClick={() => void save()}>Save view</Button></>}>
          <Field label="Name" error={problem ?? undefined}><Input value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && naming.trim() && !busy) void save() }} maxLength={60} placeholder="Germany by day" data-autofocus /></Field>
        </Modal>
      )}
    </>
  )
}
