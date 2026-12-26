'use client'

/** Content › Library: every photo, video and file of the business. Folders left, files in the middle, one file at the right. */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Bookmark, Copy, Download, Folder as FolderIcon, FolderInput, FolderPlus, HardDrive, Images, Inbox, LayoutGrid, List, Pencil, Plus, Search, ShoppingBag, SlidersHorizontal, Sparkles, Tag as TagIcon, Trash2, Upload, X } from 'lucide-react'
import type { MediaSourcesResponse, ShopifyMediaSource } from '@nexus/shared/shopify-media'
import { Banner, Listbox, useNarrow } from '@/design-system/components'
import { Button, FilterChip, Input, SegmentedControl, Skeleton, ToolbarButton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage } from '../../../fulfillment/_area/AreaShell'
import { ShopifyLibrary } from '../../../_shared/media/ShopifyLibrary'
import { mediaRequest } from '../../../_shared/media/media-api'
import { get, query, send } from '../_lib/api'
import { plural, sizeWords } from '../_lib/words'
import { Press } from '../_parts/Press'
import { useUndo } from '../_parts/useUndo'
import touch from '../_parts/press.module.css'
import { BinView } from './BinView'
import { FileGrid } from './FileGrid'
import { FilePanel } from './FilePanel'
import { AddToProductWindow, AltTextWindow, DeleteWindow, FolderWindow, MoveWindow, ReplaceWindow, StorageWindow, TagWindow } from './windows'
import { UploadWindow } from './UploadWindow'
import { VersionWindow } from './VersionWindow'
import { addressOf, askOf, EVERYTHING, FILE_DRAG, filtersOf, folderTree, isFiltered, nounOf, PROBLEMS, tickTo, type Filters, type Kind, type LibraryRead, type Undo } from './model'
import s from './library.module.css'

type Open = { what: 'upload' | 'storage' } | { what: 'folder'; id?: string; name?: string } | { what: 'tag' | 'move' | 'add' | 'alt' | 'delete'; ids: string[] } | { what: 'replace'; id: string } | { what: 'version'; ids: string[] } | null
interface SavedView { id: string; name: string; filters: Partial<Filters> }
const SURFACE = 'content-library'

export function LibraryClient() {
  const { status } = useAuth(), narrow = useNarrow(), params = useSearchParams(), { done, failed } = useUndo()
  const [filters, setFilters] = useState<Filters>(() => filtersOf(new URLSearchParams(params?.toString() ?? ''))), [text, setText] = useState(filters.text)
  const [read, setRead] = useState<LibraryRead | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [turn, setTurn] = useState(0)
  const [file, setFile] = useState<string | null>(params?.get('file') ?? null), [picked, setPicked] = useState<string[]>([]), [last, setLast] = useState<string | null>(null)
  const [open, setOpen] = useState<Open>(params?.get('show') === 'storage' ? { what: 'storage' } : params?.get('show') === 'upload' ? { what: 'upload' } : null), [view, setView] = useState<'grid' | 'list'>('grid')
  const [stores, setStores] = useState<ShopifyMediaSource[]>([]), [views, setViews] = useState<SavedView[]>([]), [viewName, setViewName] = useState<string | null>(null), [over, setOver] = useState<string | null>(null)
  const [wide, setWide] = useState(!!(filters.tag || filters.since !== 'any' || filters.sort !== 'new')), extra = Number(!!filters.tag) + Number(filters.since !== 'any') + Number(filters.sort !== 'new')
  const search = useRef<HTMLInputElement>(null), asked = useRef(0)
  const bin = filters.folder === 'bin', shop = stores.find(x => `shop:${x.accountId}` === filters.folder), change = useCallback((next: Partial<Filters>) => setFilters(f => ({ ...f, ...next })), [])
  const reload = useCallback(() => setTurn(n => n + 1), [])

  // The address follows, so a link opens the same list; no page load.
  useEffect(() => { const q = addressOf(filters, { file }), url = `${window.location.pathname}${q ? `?${q}` : ''}`; if (url !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', url) }, [filters, file])
  useEffect(() => { const t = window.setTimeout(() => { if (text !== filters.text) change({ text }) }, 250); return () => window.clearTimeout(t) }, [text, filters.text, change])
  const ask = useMemo(() => query('/library', askOf(filters)), [filters])
  useEffect(() => {
    if (status !== 'authed' || bin || filters.folder.startsWith('shop:')) return
    const stop = new AbortController(), mine = ++asked.current
    setBusy(true)
    get<LibraryRead>(ask, stop.signal).then(answer => { if (mine !== asked.current) return; setBusy(false); if (answer.data) { setRead(answer.data); setError(null) } else setError(answer.error) }, () => undefined)
    return () => stop.abort()
  }, [status, ask, turn, bin, filters.folder])
  // The counts stay true in the bin as well.
  useEffect(() => { if (status === 'authed' && bin) void get<LibraryRead>('/library?take=1').then(a => { if (a.data) setRead(r => ({ ...a.data!, items: r?.items ?? [] })) }) }, [status, bin, turn])
  useEffect(() => { if (status !== 'authed') return
    void mediaRequest<MediaSourcesResponse>('media-sources').then(r => setStores(r.stores), () => undefined)
    void fetch(`${getBackendUrl()}/api/saved-views?surface=${SURFACE}`, { cache: 'no-store' }).then(async r => { if (r.ok) setViews(((await r.json()) as { items: SavedView[] }).items) }, () => undefined)
  }, [status])
  const more = useCallback(async () => {
    if (!read?.next || busy) return
    const mine = asked.current; setBusy(true); const answer = await get<LibraryRead>(query('/library', { ...askOf(filters), from: read.next })); if (mine !== asked.current) return
    setBusy(false); if (answer.data) setRead(r => r && ({ ...r, items: [...r.items, ...answer.data!.items.filter(i => !r.items.some(x => x.id === i.id))], next: answer.data!.next }))
  }, [read, busy, filters])

  /** Every change: said with its Undo, then the list is read again. */
  const changed = useCallback((words: string, undo?: Undo | null) => {
    done(words, undo ? async () => { const back = await send<{ words: string | null }>('POST', '/library/undo', { undo }); reload(); return back.error ?? (back.data?.words ? { said: back.data.words } : null) } : undefined)
    setPicked([]); reload()
  }, [done, reload])
  const move = useCallback(async (ids: string[], folderId: string | null, name: string) => { const a = await send<{ changed: number; undo: Undo }>('POST', '/library/move', { ids, folderId }); if (a.error !== null) failed(a.error); else changed(`${plural(a.data.changed, 'file')} moved to ${name}.`, a.data.undo) }, [changed, failed])
  const download = (ids: string[]) => { for (const id of ids) { const f = read?.items.find(i => i.id === id); if (!f) continue; const a = document.createElement('a'); a.href = f.url; a.download = f.name; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click() } }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const t = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[aria-modal="true"]')) return
      // Esc in a field of the open file belongs to the field: it saves or takes back, and the file stays open.
      if (event.key === 'Escape' && t?.matches?.('textarea, input:not([type="checkbox"]):not([type="search"])')) return
      if (event.key === 'Escape') { if (picked.length) setPicked([]); else setFile(null); return }
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (event.key === '/') { event.preventDefault(); search.current?.focus() } else if (event.key === 'u') { event.preventDefault(); setOpen({ what: 'upload' }) } else if (event.key === 'f') setWide(w => !w); else if (event.key === 'g') setView('grid'); else if (event.key === 'l') setView('list')
    }
    // First (capture): a window that closes with Esc must not also clear the ticks behind it.
    window.addEventListener('keydown', onKey, true); return () => window.removeEventListener('keydown', onKey, true)
  }, [picked.length])

  const tree = useMemo(() => folderTree(read?.folders ?? []), [read?.folders]), items = read?.items ?? [], noun = nounOf(filters.kind)
  const go = (folder: string) => { change({ folder, problem: null }); setPicked([]) }
  const drop = (id: string | null, name: string) => ({
    onDragOver: (event: React.DragEvent) => { if (event.dataTransfer.types.includes(FILE_DRAG)) { event.preventDefault(); setOver(id ?? 'none') } }, onDragLeave: () => setOver(o => (o === (id ?? 'none') ? null : o)),
    onDrop: (event: React.DragEvent) => { const raw = event.dataTransfer.getData(FILE_DRAG); setOver(null); if (raw) { event.preventDefault(); void move(JSON.parse(raw) as string[], id, name) } },
  })
  const line = (id: string, icon: React.ReactNode, name: string, count: React.ReactNode, extra: { depth?: number; drop?: ReturnType<typeof drop>; onEdit?: () => void } = {}) => (
    <li key={id || 'all'} data-current={filters.folder === id || undefined} data-over={over === (id || 'none') || undefined} style={extra.depth ? { paddingInlineStart: extra.depth * 14 } : undefined} {...extra.drop}>
      <Press aria-current={filters.folder === id ? 'true' : undefined} onClick={() => go(id)}><span className={s.line}>{icon}<span>{name}</span><b>{count}</b></span></Press>
      {extra.onEdit && filters.folder === id && <ToolbarButton icon={<Pencil size={13} />} label={`Change the folder ${name}`} onClick={extra.onEdit} />}
    </li>)
  const saveView = async () => {
    const name = viewName?.trim(); if (!name) return
    const r = await fetch(`${getBackendUrl()}/api/saved-views`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surface: SURFACE, name, filters }) }).catch(() => null), body = r?.ok ? ((await r.json()) as SavedView) : null
    if (!body) { failed('The view could not be kept. Give it another name, then try again.'); return }
    setViews(v => [...v.filter(x => x.id !== body.id), { id: body.id, name, filters }]); setViewName(null); done(`“${name}” is kept.`)
  }
  const dropView = async (v: SavedView) => { const r = await fetch(`${getBackendUrl()}/api/saved-views/${encodeURIComponent(v.id)}`, { method: 'DELETE' }).catch(() => null); if (r?.ok) setViews(all => all.filter(x => x.id !== v.id)); else failed('The view could not be deleted. Try again.') }

  const buttons = <>
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="secondary" onClick={() => setOpen({ what: 'folder' })}><FolderPlus size={15} aria-hidden />New folder</Button>
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" onClick={() => setOpen({ what: 'upload' })}><Upload size={15} aria-hidden />Upload</Button>
  </>
  const panel = file && !bin && !shop ? <FilePanel key={file} id={file} read={read} narrow={narrow} onClose={() => setFile(null)} onOpen={setFile} onChanged={changed} onFailed={failed}
    onAdd={() => setOpen({ what: 'add', ids: [file] })} onReplace={() => setOpen({ what: 'replace', id: file })} onVersion={() => setOpen({ what: 'version', ids: [file] })} onDelete={() => setOpen({ what: 'delete', ids: [file] })} onAlt={() => setOpen({ what: 'alt', ids: [file] })} turn={turn} /> : null

  return (
    <AreaPage title="Library" kind="sheet" actions={buttons}>
      <div className={s.lib} data-content-fill="" data-panel={!!panel && !narrow || undefined}><PageMark is="blue-states" />
        {narrow ? <div className={s.phoneTop}>
          <div className={s.phoneButtons}>{buttons}</div>
          <Listbox width="100%" ariaLabel="Folder" value={filters.folder} onChange={go} options={[{ value: '', label: `All ${noun} · ${read?.all ?? '…'}` }, ...tree.map(f => ({ value: f.id, label: `${'   '.repeat(f.depth)}${f.name} · ${f.count}` })), { value: 'none', label: `In no folder · ${read?.noFolder ?? '…'}` }, ...stores.map(x => ({ value: `shop:${x.accountId}`, label: `Shopify · ${x.label}` })), { value: 'bin', label: `Bin · ${read?.bin ?? '…'}` }]} />
        </div> : <nav className={s.folders} aria-label="Folders">
          <h2>Folders</h2>
          <ul>
            {line('', <Images size={15} aria-hidden />, `All ${noun}`, read?.all ?? '')}
            {tree.map(f => line(f.id, <FolderIcon size={15} aria-hidden />, f.name, f.count, { depth: f.depth, drop: drop(f.id, f.name), onEdit: () => setOpen({ what: 'folder', id: f.id, name: f.name }) }))}
            {line('none', <Inbox size={15} aria-hidden />, 'In no folder', read?.noFolder ?? '', { drop: drop(null, 'no folder') })}
          </ul>
          <ul>
            {line('bin', <Trash2 size={15} aria-hidden />, 'Bin', read?.bin ?? '')}
          </ul>
          <p>A deleted file stays here until somebody presses “Delete for good”.</p>
          <ul>
            <li><Press onClick={() => setOpen({ what: 'storage' })}><span className={s.line}><HardDrive size={15} aria-hidden /><span>Storage</span><b>{read ? `${sizeWords(read.storage.bytes)}${read.storage.limit ? ` of ${sizeWords(read.storage.limit)}` : ''}` : ''}</b></span></Press></li>
            {stores.map(x => line(`shop:${x.accountId}`, <ShoppingBag size={15} aria-hidden />, `Shopify · ${x.label}`, ''))}
          </ul>
          <h2 className={s.viewsHead}>Kept views</h2>
          <ul>{views.map(v => <li key={v.id}><Press onClick={() => { const next = { ...EVERYTHING, ...v.filters }; setFilters(next); setText(next.text) }}><span className={s.line}><Bookmark size={14} aria-hidden /><span>{v.name}</span></span></Press><ToolbarButton icon={<X size={13} />} label={`Delete the view ${v.name}`} onClick={() => void dropView(v)} /></li>)}</ul>
          {viewName === null ? <Button size="xs" variant="quiet" heldReason={isFiltered(filters) || filters.kind !== 'photo' || filters.sort !== 'new' ? null : 'Choose a folder or a filter first. Then keep it here.'} onClick={() => setViewName('')}><Plus size={13} aria-hidden />Keep this view</Button>
            : <form className={s.viewForm} onSubmit={event => { event.preventDefault(); void saveView() }}><Input size="sm" autoFocus aria-label="Name of the view" placeholder="Name it" value={viewName} onChange={e => setViewName(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setViewName(null) } }} /><Button size="sm" type="submit" variant="tonal">Keep</Button></form>}
        </nav>}

        <section className={s.main} aria-label={bin ? 'Bin' : 'Files'}>
          {bin ? <BinView turn={turn} onChanged={(words, back) => { done(words, back); reload() }} onFailed={failed} narrow={narrow} />
            : shop ? <ShopifyLibrary key={shop.accountId} store={shop} />
              : <>
                <div className={s.find}>
                  <SegmentedControl size="sm" touch={narrow} ariaLabel="Kind" value={filters.kind} onChange={v => { change({ kind: v as Kind, problem: null }); setPicked([]) }} options={(['photo', 'video', 'file'] as Kind[]).map(k => ({ value: k, label: `${nounOf(k).replace(/^./, c => c.toUpperCase())} ${read?.kinds[k] ?? ''}`.trim() }))} />
                  <Input ref={search} size="sm" type="search" fieldClassName={s.search} aria-label="Find a file by name, product or tag" placeholder={panel && !narrow ? 'Find …' : 'Find by name, product, tag …'} leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={e => setText(e.target.value)} />
                  <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Product" value={filters.product} onChange={v => change({ product: v })} className={s.product} options={[{ value: '', label: 'Every product' }, ...(read?.products ?? []).map(p => ({ value: p.id, label: p.name }))]} />
                  <Button size={narrow ? 'md' : 'sm'} variant={extra ? 'tonal' : 'quiet'} aria-expanded={wide} onClick={() => setWide(w => !w)}><SlidersHorizontal size={14} aria-hidden />{extra ? `${plural(extra, 'filter')} more` : 'More'}</Button>
                  <span className={s.grow} />
                  {!narrow && <SegmentedControl size="sm" ariaLabel="Look" value={view} onChange={v => setView(v as typeof view)} options={[{ value: 'grid', label: <LayoutGrid size={14} aria-label="Grid" /> }, { value: 'list', label: <List size={14} aria-label="List" /> }]} />}
                </div>
                {wide && <div className={s.moreFilters}>
                  <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Tag" value={filters.tag} onChange={v => change({ tag: v })} options={[{ value: '', label: read?.tags.length ? 'Every tag' : 'No tag yet' }, ...(read?.tags ?? []).map(t => ({ value: t.id, label: t.name, trailing: t.count }))]} />
                  <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Added" value={filters.since} onChange={v => change({ since: v as Filters['since'] })} options={[{ value: 'any', label: 'Added any day' }, { value: 'day', label: 'Last 24 hours' }, { value: 'week', label: 'Last 7 days' }, { value: 'month', label: 'Last 30 days' }]} />
                  <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Order" value={filters.sort} onChange={v => change({ sort: v as Filters['sort'] })} options={[{ value: 'new', label: 'Newest first' }, { value: 'name', label: 'By name' }, { value: 'size', label: 'Biggest first' }]} />
                </div>}
                <div className={s.chips}>
                  <span>Needs work</span>
                  {PROBLEMS.filter(p => filters.kind === 'photo' || p.id === 'unused').map(p => <FilterChip key={p.id} className={touch.finger} pressed={filters.problem === p.id} count={read?.problems[p.id] ?? 0} onClick={() => change({ problem: filters.problem === p.id ? null : p.id })}>{p.label}</FilterChip>)}
                  <span className={s.grow} /><span className={s.count} role="status">{read ? plural(read.total, nounOf(filters.kind, 1)) : 'Reading…'}</span>
                </div>
                {error && <Banner tone="danger" title="The library could not be read." action={<Button size="sm" onClick={reload}>Try again</Button>}>{error}</Banner>}
                {!read && !error ? <div className={s.waiting} aria-busy="true">{Array.from({ length: 24 }, (_, i) => <Skeleton key={i} height={114} radius={10} />)}</div>
                  : read && <FileGrid items={items} view={narrow ? 'grid' : view} picked={picked} open={file} busy={busy} more={read.next !== null} onMore={() => void more()} onOpen={id => setFile(file === id && !narrow ? null : id)} onTick={(id, range) => { setPicked(p => tickTo(items.map(i => i.id), p, id, last, range)); setLast(id) }}
                    empty={read.all === 0 && !isFiltered(filters) ? <><b>There are no {noun} yet.</b><Button size="sm" variant="primary" onClick={() => setOpen({ what: 'upload' })}><Upload size={14} aria-hidden />Upload</Button></>
                      : <><b>No {nounOf(filters.kind, 1)} fits.</b><Button size="sm" variant="secondary" onClick={() => { setFilters({ ...EVERYTHING, kind: filters.kind }); setText('') }}>Show all</Button></>} />}
                {/* Under the files and always in sight: a tick must not push the files away from under the pointer. */}
                {picked.length > 0 && <div className={s.bulk} data-foot-bar="" role="region" aria-label="Chosen files"><PageMark is="foot-bar" />
                  <b>{picked.length} chosen</b>
                  <Button size="sm" touch={narrow} variant="secondary" onClick={() => setOpen({ what: 'tag', ids: picked })}><TagIcon size={14} aria-hidden />Tag</Button>
                  <Button size="sm" touch={narrow} variant="secondary" onClick={() => setOpen({ what: 'move', ids: picked })}><FolderInput size={14} aria-hidden />Move</Button>
                  <Button size="sm" touch={narrow} variant="secondary" heldReason={filters.kind === 'file' ? 'Only photos and videos go to a product.' : null} onClick={() => setOpen({ what: 'add', ids: picked })}><Plus size={14} aria-hidden />Add to product</Button>
                  <Button size="sm" touch={narrow} variant="secondary" heldReason={filters.kind !== 'photo' ? 'Alt texts are for photos.' : null} onClick={() => setOpen({ what: 'alt', ids: picked })}><Sparkles size={14} aria-hidden />Write alt text</Button>
                  {(!file || narrow) && filters.kind === 'photo' && <Button size="sm" touch={narrow} variant="secondary" onClick={() => setOpen({ what: 'version', ids: picked })}><Copy size={14} aria-hidden />Make a version</Button>}
                  <Button size="sm" touch={narrow} variant="secondary" onClick={() => download(picked)}><Download size={14} aria-hidden />Download</Button>
                  <Button size="sm" touch={narrow} variant="danger-outline" onClick={() => setOpen({ what: 'delete', ids: picked })}><Trash2 size={14} aria-hidden />Delete</Button>
                  <span className={s.grow} />
                  {picked.length < items.length && (!file || narrow) && <Button size="sm" touch={narrow} variant="quiet" onClick={() => setPicked(items.map(i => i.id))}>All {items.length}</Button>}
                  <Button size="sm" touch={narrow} variant="quiet" onClick={() => setPicked([])}>Clear</Button>
                </div>}
              </>}
        </section>
        {panel}
      </div>

      {open?.what === 'upload' && <UploadWindow folders={tree} folder={read?.folders.some(f => f.id === filters.folder) ? filters.folder : ''} onClose={() => setOpen(null)} onDone={reload} />}
      {open?.what === 'storage' && <StorageWindow onClose={() => setOpen(null)} onOpen={id => { setOpen(null); setFile(id) }} onUnused={() => { setOpen(null); setFilters({ ...EVERYTHING, problem: 'unused' }); setText('') }} />}
      {open?.what === 'folder' && <FolderWindow id={open.id} name={open.name ?? ''} folders={tree} onClose={() => setOpen(null)} onDone={(words, back) => { setOpen(null); done(words, back); if (open.id && !words.includes('is now')) go(''); reload() }} />}
      {open?.what === 'tag' && <TagWindow ids={open.ids} all={read?.allTags ?? []} onClose={() => setOpen(null)} onDone={(w, u) => { setOpen(null); changed(w, u) }} />}
      {open?.what === 'move' && <MoveWindow ids={open.ids} folders={tree} onClose={() => setOpen(null)} onMove={(id, name) => { setOpen(null); void move(open.ids, id, name) }} />}
      {open?.what === 'add' && <AddToProductWindow ids={open.ids} products={read?.products ?? []} onClose={() => setOpen(null)} onDone={(w, u) => { setOpen(null); changed(w, u) }} />}
      {open?.what === 'alt' && <AltTextWindow ids={open.ids} languages={read?.languages ?? ['en']} held={read?.ai.altText ?? null} onClose={() => setOpen(null)} onDone={(w, u) => { setOpen(null); changed(w, u) }} />}
      {open?.what === 'delete' && <DeleteWindow ids={open.ids} onClose={() => setOpen(null)} onDone={(w, u) => { const ids = open.ids; setOpen(null); if (file && ids.includes(file)) setFile(null); changed(w, u) }} />}
      {open?.what === 'replace' && <ReplaceWindow id={open.id} onClose={() => setOpen(null)} onDone={(w, u) => { setOpen(null); changed(w, u) }} />}
      {open?.what === 'version' && <VersionWindow ids={open.ids} onClose={() => setOpen(null)} onDone={(made, bad) => { setOpen(null); done(made.length === 1 ? 'The version is in the library, beside the original.' : `${made.length} versions are in the library.${bad ? ` ${bad} could not be made.` : ''}`); setPicked([]); if (made.length === 1) setFile(made[0]); reload() }} />}
    </AreaPage>
  )
}
