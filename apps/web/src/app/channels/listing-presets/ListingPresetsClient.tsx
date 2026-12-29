'use client'

import { when } from '@/design-system/grid/renderers/format'
import { useEffect, useState } from 'react'
import { Banner, Disclosure, Drawer, Field, KeyValue, Listbox, Pagination, ProgressBar } from '@/design-system/components'
import { DataGrid } from '@/design-system/grid/datagrid'
import { Button, Input, Pill, Textarea } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { useNavigationGuard } from '@/app/products/[id]/edit/_shared/useNavigationGuard'
import { getBackendUrl } from '@/lib/backend-url'
import { displayPresetDefaults } from './preset-display'

export interface WizardTemplateRow {
  id: string; name: string; description: string | null
  channels: { platform: string; marketplace: string }[]
  defaults: Record<string, unknown>; excluded?: string[]
  builtIn: boolean; categoryHint: string | null; usageCount: number
  lastUsedAt: string | null; createdAt: string; updatedAt: string; createdBy: string | null
}
const stamp = (value: string | null) => value ? when(value) : 'Never'
const stack = { display: 'grid', gap: 'var(--nds-space-12)' } as const

async function response<T>(res: Response): Promise<T> {
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data as T
}

/** Canonical WizardTemplate administration, shared with the existing settings entry point. */
export default function ListingPresetsClient({ initialRows = [], channel = '', market = '', onChoose, choosing = false, productContext = false }: {
  initialRows?: WizardTemplateRow[]; channel?: string; market?: string
  onChoose?: (row: WizardTemplateRow) => void; choosing?: boolean; productContext?: boolean
}) {
  const { status } = useAuth()
  const { has } = useProfileScope()
  const canEdit = status !== 'authed' || has('listings.publish')
  const [rows, setRows] = useState(initialRows), [total, setTotal] = useState(initialRows.length)
  const [search, setSearch] = useState(''), [page, setPage] = useState(0), [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<WizardTemplateRow | null>(null), [deleting, setDeleting] = useState(false)
  const [draft, setDraft] = useState({ name: '', description: '', categoryHint: '' })
  const [builtIn, setBuiltIn] = useState('all')
  const dirty = !!selected && (draft.name !== selected.name || draft.description !== (selected.description ?? '') || draft.categoryHint !== (selected.categoryHint ?? ''))
  useNavigationGuard({ enabled: dirty || busy })
  const close = () => {
    if (!busy && (!dirty || window.confirm('Leave without saving? What you typed is lost.'))) setSelected(null)
  }
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(null)
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ limit: '50', offset: String(page * 50) })
      if (channel) params.set('channel', channel)
      if (market) params.set('market', market)
      if (search.trim()) params.set('search', search.trim())
      if (builtIn !== 'all') params.set('builtIn', builtIn)
      void fetch(`${getBackendUrl()}/api/wizard-templates?${params}`, { credentials: 'include', signal: controller.signal })
        .then(response<{ rows: WizardTemplateRow[]; total: number }>).then(data => { if (!controller.signal.aborted) { setRows(data.rows); setTotal(data.total) } })
        .catch(e => { if (!controller.signal.aborted) setError(e.message) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [channel, market, search, builtIn, page, revision])
  const edit = (row: WizardTemplateRow) => {
    setSelected(row); setDeleting(false); setError(null)
    setDraft({ name: row.name, description: row.description ?? '', categoryHint: row.categoryHint ?? '' })
  }
  const mutate = async (remove: boolean) => {
    if (!selected || busy || !canEdit) return
    setBusy(true); setError(null)
    try {
      const url = `${getBackendUrl()}/api/wizard-templates/${encodeURIComponent(selected.id)}`
      const res = await fetch(remove ? `${url}?expectedUpdatedAt=${encodeURIComponent(selected.updatedAt)}` : url, {
        method: remove ? 'DELETE' : 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        ...(remove ? {} : { body: JSON.stringify({ ...draft, expectedUpdatedAt: selected.updatedAt }) }),
      })
      if (!res.ok) await response(res)
      setNotice(remove ? 'The preset is deleted. Listings made with it stay as they are.' : 'The preset is saved. Listings made with it stay as they are.')
      setSelected(null); setRevision(n => n + 1)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <section style={stack} aria-label="Listing presets">
    <Banner tone="info" title="A preset fills a new listing for you">
      {productContext ? 'Choose a preset. Only what fits this product and place is taken. ' : onChoose ? 'Choose a preset. You see first what it changes here. ' : 'Open a product, go to its listing, and press ⋯: “Save as preset…” keeps how this listing is made, “Fill from a preset…” fills a draft with it. '}
      It holds the places, how the SKU is made and the kind of variants. It never holds texts, prices or stock, and it changes nothing by itself.
    </Banner>
    {notice && <Banner tone="success" onDismiss={() => setNotice('')}>{notice}</Banner>}
    {error && !selected && <Banner tone="danger" action={<Button onClick={() => setRevision(n => n + 1)}>Try again</Button>}>{error}</Banner>}
    <div style={{ display: 'flex', gap: 'var(--nds-space-12)', flexWrap: 'wrap', alignItems: 'end' }}>
      <Field label="Find a preset"><Input value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} /></Field>
      <Field label="Created by"><Listbox width="auto" value={builtIn} onChange={value => { setBuiltIn(value); setPage(0) }} options={[
        { value: 'all', label: 'All presets' }, { value: 'true', label: 'Nexus' }, { value: 'false', label: 'Your team' },
      ]} /></Field>
      <Button disabled={loading} onClick={() => setRevision(n => n + 1)}>Refresh</Button>
    </div>
    {loading && <ProgressBar indeterminate ariaLabel="Loading listing presets" />}
    <DataGrid emptyState={loading ? 'Reading the presets…' : search.trim() || channel || market || builtIn !== 'all' ? 'No preset fits. Take a filter away.' : 'No preset yet. You save one from a listing: open a product, go to its listing, press ⋯ and “Save as preset…”.'} ariaLabel="Listing presets" rowKey={row => row.id} rows={rows} columns={[
      { key: 'name', label: 'Preset', render: row => <div style={{ ...stack, width: 240, whiteSpace: 'normal' }}>
        <strong>{row.name}</strong><span>{row.description}</span>{row.builtIn && <Pill tone="neutral">From Nexus</Pill>}
        <div><Button size="sm" disabled={choosing || loading} aria-label={`${onChoose ? 'Review' : 'View'} ${row.name}`} onClick={() => onChoose ? onChoose(row) : edit(row)}>{onChoose ? 'Review preset' : 'View details'}</Button></div>
      </div> },
      { key: 'destinations', label: 'Where', render: row => <span style={{ display: 'block', maxWidth: 220, whiteSpace: 'normal' }}>{row.channels.map(c => `${c.platform} ${c.marketplace}`).join(' · ')}</span> },
      { key: 'hint', label: 'For which products', render: row => row.categoryHint ?? 'Any product' },
      { key: 'usage', label: 'Used', render: row => <span>{row.usageCount} times · last {stamp(row.lastUsedAt)}</span> },
      { key: 'updated', label: 'Changed', render: row => stamp(row.updatedAt) },
    ]} />
    <span aria-live="polite">{total} preset{total === 1 ? '' : 's'}</span>
    {total > 50 && <Pagination page={page + 1} pageCount={Math.max(1, Math.ceil(total / 50))} onPage={p => setPage(p - 1)} />}
    {selected && <Drawer open title={selected.builtIn || !canEdit ? selected.name : 'Edit listing preset'} width={560} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Close</Button>{canEdit && !selected.builtIn && <>
        <Button disabled={busy} variant="danger-outline" onClick={() => setDeleting(true)}>Delete preset</Button>
        <Button disabled={busy || !dirty || !draft.name.trim()} variant="primary" onClick={() => void mutate(false)}>Save changes</Button>
      </>}</>}>
      <div style={stack}>
        {error && <Banner tone="danger">{error}</Banner>}
        {deleting && <Banner tone="warning" title={`Delete ${selected.name}?`} action={<Button variant="danger" disabled={busy} onClick={() => void mutate(true)}>Confirm deletion</Button>}>Listings made with it stay as they are. The preset is gone for good.</Banner>}
        <Field label="Name"><Input value={draft.name} disabled={!canEdit || selected.builtIn || busy} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} /></Field>
        <Field label="Description"><Textarea value={draft.description} disabled={!canEdit || selected.builtIn || busy} rows={3} onChange={e => setDraft(d => ({ ...d, description: e.target.value }))} /></Field>
        <Field label="Product hint" hint="A suggestion in the picker; this is not a shared-category or marketplace-category assignment."><Input value={draft.categoryHint} disabled={!canEdit || selected.builtIn || busy} onChange={e => setDraft(d => ({ ...d, categoryHint: e.target.value }))} /></Field>
        <KeyValue items={[{ label: 'Destinations', value: selected.channels.map(c => `${c.platform} ${c.marketplace}`).join(' · ') }, { label: 'Last updated', value: stamp(selected.updatedAt) }, { label: 'Applications', value: selected.usageCount }]} />
        <Disclosure summary="Saved defaults"><KeyValue items={displayPresetDefaults(selected.defaults)} /></Disclosure>
        {!!selected.excluded?.length && <Banner tone="warning">This older preset contains product-specific values that are excluded when it is applied: {selected.excluded.join(', ')}.</Banner>}
        <p>To change where it counts or what it holds, save it again with the same name: open a product, go to a listing that is right, press ⋯ and “Save as preset…”. Nothing is sent from this page.</p>
      </div>
    </Drawer>}
  </section>
}
