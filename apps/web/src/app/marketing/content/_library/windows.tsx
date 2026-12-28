'use client'

/** The small windows of the Library. Each asks one thing and has one main button; what it did stands below with Undo. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FolderInput, Plus, Search, Sparkles, Tag as TagIcon, Trash2 } from 'lucide-react'
import { Field, Listbox, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Skeleton, Tag, TagInput } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { get, query, send } from '../_lib/api'
import { languageName, pixelWords, plural, sizeWords } from '../_lib/words'
import { Picture, Press } from '../_parts/Press'
import type { Folder, LibraryRead, Tile, Undo } from './model'
import s from './library.module.css'

type Done = (words: string, undo?: Undo | null) => void
type Tree = Array<Folder & { depth: number }>
export function useSend() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const run = useCallback(async <T,>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T | null> => { setBusy(true); setError(null); const a = await send<T>(method, path, body); setBusy(false); if (a.error !== null) { setError(a.error); return null } return a.data }, [])
  return { busy, error, run }
}
/** The field inside has no focus of its own; the window leaves the focus where it finds it. */
const focusInside = (box: HTMLElement | null) => box?.querySelector('input')?.focus()
const Wrong = ({ error }: { error: string | null }) => (error ? <p className={s.wrong} role="alert">{error}</p> : null)
/** `error`: a refusal stands beside the button that was pressed. In a long window the top is out of sight. */
export function Foot({ busy, onClose, children, left, error }: { busy: boolean; onClose(): void; children: ReactNode; left?: ReactNode; error?: string | null }) { const narrow = useNarrow(); return <><span className={s.footLeft}>{error ? <Wrong error={error} /> : left}</span><Button variant="secondary" touch={narrow} onClick={onClose} heldReason={busy ? 'Working…' : null}>Not now</Button>{children}</> }

export function FolderWindow({ id, name: first, folders, onClose, onDone }: { id?: string; name: string; folders: Tree; onClose(): void; onDone(words: string, back?: () => Promise<string | null>): void }) {
  const [name, setName] = useState(first), [parent, setParent] = useState(folders.find(f => f.id === id)?.parentId ?? ''), { busy, error, run } = useSend(), old = folders.find(f => f.id === id)
  const save = async () => { if (!name.trim()) return; const r = await run<{ id: string }>(id ? 'PATCH' : 'POST', id ? `/library/folders/${encodeURIComponent(id)}` : '/library/folders', { name: name.trim(), parentId: parent || null }); if (r) onDone(id ? `The folder is now “${name.trim()}”.` : `The folder “${name.trim()}” is there. Drag files onto it.`, id ? async () => (await send('PATCH', `/library/folders/${encodeURIComponent(id)}`, { name: first, parentId: old?.parentId ?? null })).error : undefined) }
  const drop = async () => { const r = await run<{ files: number; undo: unknown }>('DELETE', `/library/folders/${encodeURIComponent(id!)}`); if (r) onDone(`The folder “${first}” is gone. Its files stay in the library.`, async () => (await send('POST', '/library/folders/restore', r.undo)).error) }
  return <Modal open onClose={onClose} size="sm" sheet title={id ? 'Change the folder' : 'New folder'} footer={<Foot busy={busy} onClose={onClose} left={id && <Button variant="danger-outline" size="sm" onClick={() => void drop()}><Trash2 size={14} aria-hidden />Delete the folder</Button>}><Button variant="primary" heldReason={!name.trim() ? 'Give the folder a name.' : busy ? 'Working…' : null} onClick={() => void save()}>{id ? 'Save' : 'Make the folder'}</Button></Foot>}>
    <form className={s.form} onSubmit={event => { event.preventDefault(); void save() }}>
      <Field label="Name"><Input data-autofocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></Field>
      {folders.some(f => f.id !== id) && <Field label="Stands in"><Listbox width="100%" ariaLabel="Stands in" value={parent} onChange={setParent} options={[{ value: '', label: 'The top' }, ...folders.filter(f => f.id !== id).map(f => ({ value: f.id, label: `${'   '.repeat(f.depth)}${f.name}` }))]} /></Field>}
      <Wrong error={error} />
    </form>
  </Modal>
}

export function TagWindow({ ids, all, onClose, onDone }: { ids: string[]; all: string[]; onClose(): void; onDone: Done }) {
  const [tags, setTags] = useState<string[]>([]), [off, setOff] = useState(false), { busy, error, run } = useSend()
  const save = async () => { const r = await run<{ changed: number; undo: Undo }>('POST', '/library/tag', off ? { ids, remove: tags } : { ids, add: tags }); if (r) onDone(`${plural(r.changed, 'file')} ${off ? 'lost' : 'got'} ${tags.map(t => `“${t}”`).join(', ')}.`, r.undo) }
  return <Modal open onClose={onClose} size="sm" sheet title={`Tag ${plural(ids.length, 'file')}`} footer={<Foot busy={busy} onClose={onClose}><Button variant="primary" heldReason={!tags.length ? 'Write a tag first, then press Enter.' : busy ? 'Working…' : null} onClick={() => void save()}><TagIcon size={14} aria-hidden />{off ? 'Take off' : 'Tag'}</Button></Foot>}>
    <div className={s.form}><Field label={off ? 'Tags to take off' : 'Tags to add'} hint="Enter ends a tag."><span ref={focusInside}>{/* The first 14 tags stand below as buttons: a list that opens over them would only hide them. */}<TagInput aria-label="Tags" value={tags} suggestions={all.length > 14 ? all : []} onChange={setTags} placeholder="Write a tag …" /></span></Field>
      {all.length > 0 && <div className={s.quick}>{all.filter(t => !tags.includes(t)).slice(0, 14).map(t => <Button key={t} size="xs" variant="secondary" onClick={() => setTags(x => [...x, t])}><Plus size={12} aria-hidden />{t}</Button>)}</div>}
      <Checkbox checked={off} onChange={e => setOff(e.target.checked)} label="Take these tags off instead" /><Wrong error={error} /></div>
  </Modal>
}

export function MoveWindow({ ids, folders, onClose, onMove }: { ids: string[]; folders: Tree; onClose(): void; onMove(id: string | null, name: string): void }) {
  return <Modal open onClose={onClose} size="sm" sheet title={`Move ${plural(ids.length, 'file')} to …`}>
    <ul className={s.pickList}>{folders.map(f => <li key={f.id} style={f.depth ? { paddingInlineStart: f.depth * 16 } : undefined}><Press onClick={() => onMove(f.id, `“${f.name}”`)}><span className={s.line}><FolderInput size={15} aria-hidden /><span>{f.name}</span><b>{f.count}</b></span></Press></li>)}
      <li><Press onClick={() => onMove(null, 'no folder')}><span className={s.line}><FolderInput size={15} aria-hidden /><span>In no folder</span></span></Press></li></ul>
    {!folders.length && <p className={s.note}>There is no folder yet. Press “New folder” on the page.</p>}
  </Modal>
}

export function AddToProductWindow({ ids, products: known, onClose, onDone }: { ids: string[]; products: Array<{ id: string; name: string }>; onClose(): void; onDone: Done }) {
  const [text, setText] = useState(''), [show, setShow] = useState(false), { busy, error, run } = useSend(), [all, setAll] = useState(known)
  // A product without any photo is not in the library's own list.
  useEffect(() => { if (text.trim().length < 2) { setAll(known); return } const t = window.setTimeout(() => { void searchProducts(text).then(found => { if (found) setAll([...known.filter(p => p.name.toLowerCase().includes(text.toLowerCase())), ...found.filter(f => !known.some(k => k.id === f.id))]) }) }, 250); return () => window.clearTimeout(t) }, [text, known])
  const list = all.filter(p => p.name.toLowerCase().includes(text.trim().toLowerCase()) || text.trim().length >= 2).slice(0, 60)
  const add = async (id: string, name: string) => { const r = await run<{ added: number; there: number; undo: Undo }>('POST', '/library/add-to-product', { ids, productId: id, show }); if (r) onDone(`${r.added ? `${plural(r.added, 'file')} added to ${name}.` : `${name} had them already.`}${show ? ' They stand in the row for every colour.' : ''}`, r.added && !show ? r.undo : null) }
  return <Modal open onClose={onClose} size="md" sheet title={`Add ${plural(ids.length, 'file')} to a product`} subtitle="They go to its photo library. Buyers see nothing until you publish the photos.">
    <div className={s.form}><Input data-autofocus type="search" aria-label="Find a product" placeholder="Find a product …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={e => setText(e.target.value)} />
      <Checkbox checked={show} onChange={e => setShow(e.target.checked)} label="Also put them at the end of the row for every colour" /><Wrong error={error} />
      <ul className={s.pickList} aria-busy={busy || undefined}>{list.map(p => <li key={p.id}><Press heldReason={busy ? 'Working…' : null} onClick={() => void add(p.id, p.name)}><span className={s.line}><Plus size={15} aria-hidden /><span>{p.name}</span></span></Press></li>)}{!list.length && <li className={s.note}>No product fits.</li>}</ul></div>
  </Modal>
}
async function searchProducts(text: string): Promise<Array<{ id: string; name: string }> | null> {
  const { getBackendUrl } = await import('@/lib/backend-url')
  const r = await fetch(`${getBackendUrl()}/api/products?search=${encodeURIComponent(text)}&limit=30`, { cache: 'no-store' }).catch(() => null)
  if (!r?.ok) return null
  const body = (await r.json()) as { products?: Array<{ id: string; name: string; parentId?: string | null }> }
  return (body.products ?? []).filter(p => !p.parentId).map(p => ({ id: p.id, name: p.name }))
}

/** Alt texts of some photos in every language: written by hand, or proposed by the AI and read by a person before "Save". */
export function AltTextWindow({ ids, languages, held, onClose, onDone }: { ids: string[]; languages: string[]; held: string | null; onClose(): void; onDone: Done }) {
  const [rows, setRows] = useState<Array<{ id: string; name: string; url: string; now: Record<string, string> }> | null>(null), [texts, setTexts] = useState<Record<string, Record<string, string>>>({}), [written, setWritten] = useState(false), { busy, error, run } = useSend()
  useEffect(() => { let on = true; void Promise.all(ids.slice(0, 60).map(id => get<{ id: string; name: string; url: string; kind: string; alt: Record<string, string> }>(`/library/files/${encodeURIComponent(id)}`))).then(answers => { if (!on) return; const files = answers.flatMap(a => (a.data && a.data.kind === 'photo' ? [a.data] : [])); setRows(files.map(f => ({ id: f.id, name: f.name, url: f.url, now: f.alt }))); setTexts(Object.fromEntries(files.map(f => [f.id, { ...f.alt }]))) }); return () => { on = false } }, [ids])
  const write = async () => { const r = await run<{ files: Array<{ id: string; texts: Record<string, string> }> }>('POST', '/library/alt-text', { ids: rows!.map(r => r.id), languages }); if (r) { setTexts(t => ({ ...t, ...Object.fromEntries(r.files.map(f => [f.id, { ...f.texts, ...Object.fromEntries(Object.entries(t[f.id] ?? {}).filter(([, v]) => v.trim())) }])) })); setWritten(true) } }
  const changed = useMemo(() => (rows ?? []).flatMap(r => { const alt = Object.fromEntries(languages.flatMap(l => { const next = (texts[r.id]?.[l] ?? '').trim(); return next !== (r.now[l] ?? '') ? [[l, next || null]] : [] })); return Object.keys(alt).length ? [{ id: r.id, alt }] : [] }), [rows, texts, languages])
  const save = async () => { const r = await run<{ changed: number; undo: Undo }>('POST', '/library/alt', { items: changed }); if (r) onDone(`The alt texts of ${plural(r.changed, 'photo')} are saved.`, r.undo) }
  return <Modal open onClose={onClose} size="xl" title={`Alt text of ${plural(ids.length, 'photo')}`} subtitle="Words for people who cannot see the photo. Google and Amazon read them too." footer={<Foot busy={busy} onClose={onClose} error={error} left={written ? 'The AI wrote them from the names Nexus knows. Read each one before you save.' : null}><Button variant="primary" heldReason={busy ? 'Working…' : changed.length ? null : 'Nothing is changed yet.'} onClick={() => void save()}>Save {changed.length ? plural(changed.length, 'photo') : ''}</Button></Foot>}>
    <div className={s.form}>
      <div className={s.altTop}><Button variant="tonal" heldReason={held ?? (busy ? 'Writing…' : null)} onClick={() => void write()}><Sparkles size={14} aria-hidden />Write the missing ones with AI</Button>{held && <span className={s.note}>{held} You can write them here by hand.</span>}{ids.length > 60 && <span className={s.note}>The first 60 are shown.</span>}</div>
      {!rows ? <Skeleton height={200} radius={8} /> : <ul className={s.altRows}>{rows.map(r => <li key={r.id}><span className={s.altShot}><Picture source={r} px={160} /></span><div><b title={r.name}>{r.name}</b>{languages.map(l => <div className={s.altLine} key={l}><Tag>{l.toUpperCase()}</Tag><Input size="sm" lang={l} aria-label={`${r.name}, alt text in ${languageName(l)}`} placeholder="No text yet" value={texts[r.id]?.[l] ?? ''} onChange={e => setTexts(t => ({ ...t, [r.id]: { ...t[r.id], [l]: e.target.value } }))} /></div>)}</div></li>)}</ul>}
    </div>
  </Modal>
}

export function DeleteWindow({ ids, onClose, onDone }: { ids: string[]; onClose(): void; onDone: Done }) {
  const [facts, setFacts] = useState<{ files: number; used: number; products: number; held: Array<{ name: string; where: string }> } | null>(null), [unread, setUnread] = useState<string | null>(null), [asked, setAsked] = useState(0), { busy, error, run } = useSend()
  useEffect(() => { let on = true; void send<NonNullable<typeof facts>>('POST', '/library/delete-facts', { ids }).then(a => { if (!on) return; if (a.data) { setFacts(a.data); if (!a.data.used && !a.data.held.length) void drop() } else setUnread(a.error ?? 'Nexus did not answer.') }); return () => { on = false } }, [ids, asked]) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = async () => { const r = await run<{ deleted: number; undo: Undo }>('POST', '/library/delete', { ids }); if (r) onDone(`${plural(r.deleted, 'file')} in the bin.`, r.undo) }
  // Where the files are used is not known: nothing is deleted, and it is said (03-18).
  if (unread) return <Modal open onClose={onClose} size="sm" sheet title="Nothing was deleted" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => { setUnread(null); setAsked(n => n + 1) }}>Try again</Button></>}>
    <p className={s.say}>Nexus could not see where {ids.length === 1 ? 'this file is' : 'these files are'} used.</p><Wrong error={unread} />
  </Modal>
  if (!facts?.used && !facts?.held.length && !error) return null
  return <Modal open onClose={onClose} size="sm" sheet title={facts?.held.length ? 'These files are in use' : `Delete ${plural(ids.length, 'file')}?`} footer={<Foot busy={busy} onClose={onClose}>{!facts?.held.length && <Button variant="danger" heldReason={busy ? 'Working…' : null} onClick={() => void drop()}><Trash2 size={14} aria-hidden />Delete</Button>}</Foot>}>
    {facts?.held.length ? <><p className={s.say}>Take them out there first:</p><ul className={s.plain}>{facts.held.map(h => <li key={h.name}><b>{h.name}</b> stands in {h.where}.</li>)}</ul></>
      : facts && <p className={s.say}>{ids.length === 1 ? 'It is' : facts.used === 1 ? 'One of them is' : `${facts.used} of them are`} shown on {plural(facts.products, 'product')}. {facts.used === 1 ? 'It leaves' : 'They leave'} every row there. On sale nothing changes until you publish the photos. You can take it back from the bin.</p>}
    <Wrong error={error} />
  </Modal>
}

/** Pick one photo of the library: the new one of "Replace everywhere", and every picture of A+ and the brand kit. */
export function PickFile({ kind = 'photo', not, onPick, held, big, children }: { kind?: 'photo' | 'video'; not?: string; onPick(tile: Tile): void; held?: string | null; /** The size a place needs: a smaller photo says so. */ big?: { width: number; height: number }; children?: ReactNode }) {
  const [text, setText] = useState(''), [folder, setFolder] = useState(''), [read, setRead] = useState<LibraryRead | null>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => { const stop = new AbortController(), t = window.setTimeout(() => { get<LibraryRead>(query('/library', { kind, text, folder, take: 80 }), stop.signal).then(a => { if (a.data) { setRead(a.data); setError(null) } else setError(a.error) }, () => undefined) }, text ? 220 : 0); return () => { window.clearTimeout(t); stop.abort() } }, [kind, text, folder])
  return <div className={s.picker}>
    <div className={s.find}><Input data-autofocus size="sm" type="search" fieldClassName={s.search} aria-label="Find a photo" placeholder="Find by name, product, tag …" leadingIcon={<Search size={14} aria-hidden />} value={text} onChange={e => setText(e.target.value)} />
      <Listbox size="sm" width="auto" ariaLabel="Folder" value={folder} onChange={setFolder} options={[{ value: '', label: 'Every folder' }, ...(read?.folders ?? []).map(f => ({ value: f.id, label: f.name }))]} />{children}<span className={s.grow} /><span className={s.count}>{read ? `${plural(read.total, 'photo')}${read.total > 80 ? ', the first 80' : ''}` : ''}</span></div>
    <Wrong error={error} />
    {!read ? <Skeleton height={220} radius={8} /> : <ul className={s.pickGrid}>{read.items.filter(i => i.id !== not).map(i => { const small = big && i.width && i.height && (i.width < big.width || i.height < big.height); return <li key={i.id}><Press className={s.shotPress} heldReason={held ?? (small ? `${pixelWords(i.width, i.height)}. This place needs ${big.width} × ${big.height}.` : null)} aria-label={`Take ${i.title}, ${i.name}`} onClick={() => onPick(i)}><span className={s.shot}><Picture source={i} px={200} />{small && <span className={s.bad}>Too small</span>}</span></Press><span className={s.name} title={i.title}>{i.title}</span><span className={s.sub}>{i.name}</span></li> })}{!read.items.length && <li className={s.none}><b>No photo fits.</b></li>}</ul>}
  </div>
}
export function ReplaceWindow({ id, onClose, onDone }: { id: string; onClose(): void; onDone: Done }) {
  const { busy, error, run } = useSend()
  return <Modal open onClose={onClose} size="xl" title="Replace everywhere" subtitle="Pick the new photo. It takes every place of the old one, on every product. The old one stays in the library.">
    <Wrong error={error} /><PickFile not={id} held={busy ? 'Working…' : null} onPick={tile => { void run<{ products: number; undo: Undo }>('POST', '/library/replace', { from: id, to: tile.id }).then(r => { if (r) onDone(`${tile.name} stands in every place of ${plural(r.products, 'product')} now. Publish the photos to show it.`, r.undo) }) }} />
  </Modal>
}

interface Report { bytes: number; unknown: number; limit: number | null; files: number; average: number | null; kinds: Array<{ name: 'photo' | 'video' | 'file'; count: number; bytes: number }>; formats: Array<{ name: string; count: number; bytes: number }>; added: { week: number; month: number; quarter: number }; unused: number; unusedBytes: number; biggest: Tile[]; mostUsed: Tile[] }
/** What takes the space, and which files nobody uses: each line opens its files. */
export function StorageWindow({ onClose, onOpen, onUnused }: { onClose(): void; onOpen(id: string): void; onUnused(): void }) {
  const [r, setR] = useState<Report | null>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => { void get<Report>('/library/storage').then(a => (a.data ? setR(a.data) : setError(a.error))) }, [])
  const most = Math.max(1, ...(r?.formats ?? []).map(f => f.bytes)), word = { photo: 'Photos', video: 'Videos', file: 'Files' }
  const files = (title: string, list: Tile[], what: (t: Tile) => string) => list.length > 0 && <section><h3>{title}</h3><ul className={s.pickList}>{list.map(t => <li key={t.id}><Press onClick={() => onOpen(t.id)}><span className={s.line}><span className={s.lineShot}><Picture source={t} px={48} /></span><span>{t.name}</span><b>{what(t)}</b></span></Press></li>)}</ul></section>
  return <Modal open onClose={onClose} size="xl" title="Storage" subtitle={r ? `${sizeWords(r.bytes)}${r.limit ? ` of ${sizeWords(r.limit)}` : ''} in ${plural(r.files, 'file')}${r.unknown ? ` · the size of ${r.unknown} is not known` : ''}` : undefined}>
    <Wrong error={error} />
    {!r ? !error && <Skeleton height={240} radius={8} /> : <div className={s.report}>
      <section><h3>By kind</h3><dl className={s.facts}>{r.kinds.map(k => <div key={k.name} className={s.pair}><dt>{word[k.name]}</dt><dd>{sizeWords(k.bytes)} · {plural(k.count, 'file')}</dd></div>)}<div className={s.pair}><dt>Average</dt><dd>{sizeWords(r.average)}</dd></div></dl>
        <h3>Added</h3><dl className={s.facts}><div className={s.pair}><dt>7 days</dt><dd>{r.added.week}</dd></div><div className={s.pair}><dt>30 days</dt><dd>{r.added.month}</dd></div><div className={s.pair}><dt>90 days</dt><dd>{r.added.quarter}</dd></div></dl>
        <h3>Not used</h3><p className={s.say}>{r.unused ? `${plural(r.unused, 'file')}, ${sizeWords(r.unusedBytes)}` : 'Every file is used.'}</p>{r.unused > 0 && <Button size="sm" variant="secondary" onClick={onUnused}>Show them</Button>}
        <h3>Who changed what</h3><Button asChild size="sm" variant="secondary"><Link href="/settings/history?kind=texts">Open the log</Link></Button></section>
      <section><h3>By format</h3><ul className={s.bars}>{r.formats.map(f => <li key={f.name}><span>{f.name}</span><i><i style={{ width: `${Math.max(2, (f.bytes / most) * 100)}%` }} /></i><b>{sizeWords(f.bytes)} · {f.count}</b></li>)}</ul></section>
      {files('Biggest files', r.biggest, t => sizeWords(t.bytes))}{files('On the most products', r.mostUsed, t => plural(t.uses, 'product'))}
    </div>}
  </Modal>
}
