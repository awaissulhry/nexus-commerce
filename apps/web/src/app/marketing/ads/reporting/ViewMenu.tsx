'use client'

/** Saved views of Reporting: a view is the part, its days and places, its blocks and what they show. Everybody of the business sees them. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, Copy, Star, Trash2 } from 'lucide-react'
import { Banner, Field, Menu, Modal, type MenuItemDef } from '@/design-system/components'
import { onPrefsChanged } from '@/design-system/patterns/prefs-bus'
import { Button, Checkbox, Input, Tag } from '@/design-system/primitives'
import { TAB_NAME, tabOf, type Tab } from './address'
import { isOldView, keysDiffer, viewNow } from './views'
import { createView, deleteView, listViews, updateView, type ReportingView } from './views-api'

export function ViewMenu({ tab, q, activeId, bare, onOpen, onActive }: {
  tab: Tab; q: URLSearchParams; activeId: string | null; /** Nothing was asked in the address: the view that opens first may. */ bare: boolean; onOpen: (v: ReportingView) => void; onActive: (id: string | null) => void
}) {
  const [views, setViews] = useState<ReportingView[] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [save, setSave] = useState(false), [gone, setGone] = useState<ReportingView | null>(null), [said, setSaid] = useState<string | null>(null), [stored, setStored] = useState(0)
  const reload = useCallback(async () => { try { setViews(await listViews()); setError(null) } catch (e) { setError((e as Error).message) } }, [])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => onPrefsChanged(() => setStored((n) => n + 1)), [])
  const active = views?.find((v) => v.id === activeId) ?? null, now = useMemo(() => viewNow(tab, q), [tab, q, stored]) // eslint-disable-line react-hooks/exhaustive-deps
  const old = !!active && isOldView(active), changed = !!active && !old && tabOf(active.payload.tab) === tab && keysDiffer(active.payload.keys, now)
  // A view opens by itself at most once: the one in the link, or the one that opens first when nothing was asked.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || !views) return
    opened.current = true
    const v = activeId ? views.find((x) => x.id === activeId) : bare ? views.find((x) => x.isDefault) : null
    if (v) onOpen(v)
  }, [views]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (does: () => Promise<unknown>, words: string): Promise<boolean> => { setBusy(true); try { await does(); await reload(); setSaid(words); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) } }
  const payload = () => ({ tab, market: 'all', keys: now }), can = tab !== 'reports', store = () => (active ? run(() => updateView(active.id, { payload: payload() }), `“${active.name}” is saved.`) : Promise.resolve(false))
  const link = () => { const url = new URL(window.location.href); url.searchParams.set('view', active!.id); void navigator.clipboard?.writeText(url.toString()).then(() => setSaid('The link is copied.'), () => setError('Your browser does not allow copying here. The address of this page is the link.')) }
  const items: MenuItemDef[] = [
    { id: 'h', heading: true, label: 'Your views' } as MenuItemDef,
    ...(views?.length ? views.map((v): MenuItemDef => ({ id: v.id, label: v.name, description: `${v.payload.tab === 'market-share' ? 'Market, in Analytics' : TAB_NAME[tabOf(v.payload.tab)]}${v.isDefault ? '. Opens first' : ''}`, checked: v.id === activeId, onSelect: () => { setSaid(null); onOpen(v) } })) : [{ id: 'none', label: views ? 'None yet' : 'Reading…', disabled: true }]),
    { id: 's1', separator: true } as MenuItemDef,
    ...(active ? [{ id: 'u', label: 'Save changes to this view', disabled: !(changed || old) || busy, onSelect: () => void store() }] : []),
    { id: 'n', label: 'Save as a new view…', disabled: !can, onSelect: () => setSave(true) },
    ...(active ? [{ id: 'c', label: 'Copy the link', icon: <Copy size={13} />, onSelect: link }, { id: 'f', label: active.isDefault ? 'Do not open this one first' : 'Open this one first', icon: <Star size={13} />, onSelect: () => void run(() => updateView(active.id, { isDefault: !active.isDefault }), active.isDefault ? 'No view opens first now.' : `“${active.name}” opens first now.`) }, { id: 'd', label: 'Delete…', icon: <Trash2 size={13} />, tone: 'danger' as const, onSelect: () => setGone(active) }] : []),
  ]
  return (
    <>
      <Menu label={<><Bookmark size={13} aria-hidden /> {active?.name ?? 'Views'}{active?.isDefault && <Star size={12} aria-label="Opens first" />}</>} triggerProps={{ className: 'nds-btn sm' }} items={items} />
      {changed && <><Tag tone="warning">Changed</Tag><Button size="sm" disabled={busy} onClick={() => void store()}>Save to “{active!.name}”</Button></>}
      {(error || said) && <span className="ads-i-viewsaid"><Banner tone={error ? 'danger' : 'success'} title={error ? 'Your views: it did not work' : said!} onDismiss={() => { setError(null); setSaid(null) }}>{error ?? undefined}</Banner></span>}
      {save && <SaveView taken={views?.map((v) => v.name) ?? []} busy={busy} onClose={() => setSave(false)} onSave={async (name, first) => { let id = ''; if (await run(async () => { id = (await createView({ name, payload: payload(), isDefault: first })).id }, `“${name}” is saved.`)) { setSave(false); onActive(id) } }} />}
      {gone && <Modal open size="sm" initialFocus="dialog" onClose={() => setGone(null)} title={`Delete “${gone.name}”?`} footer={<><Button onClick={() => setGone(null)}>Keep it</Button><span className="ads-grow" /><Button variant="danger" heldReason={busy ? 'One moment…' : null} onClick={async () => { const v = gone; if (await run(() => deleteView(v.id), `“${v.name}” is deleted.`) && v.id === activeId) onActive(null); setGone(null) }}>Delete the view</Button></>}>
        <p>It goes away for everybody of the business. No number and no report is lost.</p></Modal>}
    </>
  )
}
function SaveView({ taken, busy, onSave, onClose }: { taken: readonly string[]; busy: boolean; onSave: (name: string, first: boolean) => void; onClose: () => void }) {
  const [name, setName] = useState(''), [first, setFirst] = useState(false), had = taken.some((t) => t.trim().toLowerCase() === name.trim().toLowerCase())
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="Save this view" subtitle="It keeps the part, the days, the places and the blocks. Everybody of the business sees it."
      footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : !name.trim() ? 'Give it a name' : had ? 'A view has this name already' : null} onClick={() => onSave(name.trim(), first)}>Save the view</Button></>}>
      <div className="ads-col ads-gap"><Field label="Name" error={had ? 'A view has this name already' : undefined}><Input value={name} maxLength={80} placeholder="Italy, every Monday" onChange={(e) => setName(e.target.value)} data-autofocus /></Field><Checkbox label="Open this one first" checked={first} onChange={(e) => setFirst(e.target.checked)} /></div>
    </Modal>
  )
}
