'use client'

/** One file: what it is, where it is used, its name, folder, tags and alt text in every language. A field saves when you leave it. */
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeftRight, Copy, Download, ExternalLink, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { Disclosure, Listbox, Modal, useToast } from '@/design-system/components'
import { Button, Input, Pill, Skeleton, Tag, TagInput, Textarea, ToolbarButton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { get, send } from '../_lib/api'
import { contentHref } from '../_lib/contentRoutes'
import { dayWords, languageName, pixelWords, plural, secondsWords, sizeWords } from '../_lib/words'
import { Picture } from '../_parts/Press'
import touch from '../_parts/press.module.css'
import { folderTree, type FileView, type LibraryRead, type Undo } from './model'
import s from './library.module.css'

interface ChannelSize { id: string; label: string; channel: string; width: number; height: number; url: string | null }
const imagesHref = (product: string) => `/products/${encodeURIComponent(product)}/edit/studio?tab=images`

export function FilePanel({ id, read, narrow, turn, onClose, onOpen, onChanged, onFailed, onAdd, onReplace, onVersion, onDelete, onAlt }: {
  id: string; read: LibraryRead | null; narrow: boolean; turn: number; onClose(): void; onOpen(id: string): void; onChanged(words: string, undo?: Undo | null): void; onFailed(words: string): void
  onAdd(): void; onReplace(): void; onVersion(): void; onDelete(): void; onAlt(): void
}) {
  const { toast } = useToast(), [file, setFile] = useState<FileView | null>(null), [error, setError] = useState<string | null>(null), [name, setName] = useState(''), [alt, setAlt] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false)
  const take = useCallback((f: FileView) => { setFile(f); setName(f.name); setAlt(f.alt); setError(null) }, [])
  useEffect(() => { const stop = new AbortController(); get<FileView>(`/library/files/${encodeURIComponent(id)}`, stop.signal).then(a => { if (a.data) take(a.data); else setError(a.error) }, () => undefined); return () => stop.abort() }, [id, turn, take])
  const save = async (change: Record<string, unknown>, words: string) => {
    const a = await send<{ file: FileView; undo: Undo }>('PATCH', `/library/files/${encodeURIComponent(id)}`, change)
    if (a.error !== null) { onFailed(a.error); if (file) take(file); return }
    take(a.data.file); onChanged(words, a.data.undo)
  }
  const keepOne = async (other: string) => { setBusy(true); const a = await send<{ undo: Undo }>('POST', '/library/keep-one', { keep: id, other }); setBusy(false); if (a.error !== null) onFailed(a.error); else onChanged('One is left. It stands in every place of the other, which is in the bin.', a.data.undo) }

  const body = error ? <p className={s.note} role="alert">{error}</p> : !file ? <div className={s.panelWait} aria-busy="true"><Skeleton height={168} radius={10} /><Skeleton height={30} radius={8} /><Skeleton height={180} radius={8} /></div> : (() => {
    const languages = read?.languages ?? Object.keys(file.alt), missing = languages.filter(l => !file.alt[l]), photo = file.kind === 'photo', used = file.usedIn.length
    return <>
      <div className={s.panelShot}>{file.kind === 'video' ? <video src={file.url} poster={file.poster ?? undefined} controls preload="none" aria-label={file.label} /> : <Picture source={file} px={700} fit="contain" alt={file.label} />}</div>
      <div className={s.panelActs}>
        {file.kind !== 'file' && <Button size="sm" touch={narrow} variant="primary" onClick={onAdd}><Plus size={14} aria-hidden />Add to product</Button>}
        {file.kind !== 'file' && <Button size="sm" touch={narrow} variant="secondary" heldReason={used ? null : 'No product shows it, so there is nothing to replace.'} onClick={onReplace}><ArrowLeftRight size={14} aria-hidden />Replace everywhere</Button>}
        {photo && <Button size="sm" touch={narrow} variant="secondary" onClick={onVersion}><Copy size={14} aria-hidden />Make a version</Button>}
        <Button asChild size="sm" touch={narrow} variant="secondary"><a href={file.url} download={file.name} target="_blank" rel="noopener noreferrer"><Download size={14} aria-hidden />Download</a></Button>
        <Button size="sm" touch={narrow} variant="danger-outline" onClick={onDelete}><Trash2 size={14} aria-hidden />Delete</Button>
      </div>
      {file.twins.map(t => <div className={s.twin} key={t.id}><span className={s.twinShot}><Picture source={t} px={64} /></span><span className={s.twinWords}><b>{t.name}</b> looks the same ({t.width ? `${Math.max(t.width, t.height ?? 0).toLocaleString('en-US')} px` : 'size not known'}).</span>
        <Button className={touch.finger} size="xs" variant="secondary" onClick={() => onOpen(t.id)}>Open</Button><Button className={touch.finger} size="xs" variant="secondary" heldReason={busy ? 'Working…' : null} onClick={() => void keepOne(t.id)}>Keep one</Button></div>)}

      <h3>{used ? `Used in ${plural(used, 'product')}` : file.documents.length || file.logo ? 'No product shows it' : 'Not used'}</h3>
      <ul className={s.used}>
        {file.usedIn.map(u => <li key={u.productId}><span className={s.usedShot}><Picture source={{ url: u.photo }} px={64} /></span><span className={s.usedWords}><b title={u.name}>{u.name}</b><small>{u.channels.join(', ') || 'In its photos, on no channel yet'}</small></span><Button className={touch.finger} asChild size="xs" variant="secondary"><Link href={imagesHref(u.productId)}>Open photos</Link></Button></li>)}
        {file.documents.map(d => <li key={d.id}><span className={s.usedWords}><b title={d.name}>{d.name}</b><small>{d.kind === 'BRAND_STORY' ? 'Brand Story' : 'A+ content'} · {d.market}</small></span><Button className={touch.finger} asChild size="xs" variant="secondary"><Link href={contentHref(d.kind === 'BRAND_STORY' ? 'story' : 'aplus', { doc: d.id })}>Open</Link></Button></li>)}
        {file.logo && <li><span className={s.usedWords}><b>Brand kit</b><small>A logo</small></span><Button className={touch.finger} asChild size="xs" variant="secondary"><Link href={contentHref('kit')}>Open</Link></Button></li>}
        {file.alsoIn.map(a => <li key={a.productId}><span className={s.usedWords}><b title={a.name}>{a.name}</b><small>In its library, shown nowhere</small></span><Button className={touch.finger} asChild size="xs" variant="secondary"><Link href={imagesHref(a.productId)}>Open photos</Link></Button></li>)}
      </ul>

      <dl className={s.facts}>
        <dt>File name</dt><dd data-wide=""><Input size="sm" aria-label="File name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setName(file.name) } }} onBlur={() => { if (name.trim() && name.trim() !== file.name) void save({ name: name.trim() }, `The name is “${name.trim()}” now.`); else setName(file.name) }} /></dd>
        <dt>Folder</dt><dd data-wide=""><Listbox size="sm" width="100%" ariaLabel="Folder" value={file.folderId ?? ''} onChange={v => void save({ folderId: v || null }, v ? `Moved to ${read?.folders.find(f => f.id === v)?.name ?? 'the folder'}.` : 'It is in no folder now.')} options={[{ value: '', label: 'In no folder' }, ...folderTree(read?.folders ?? []).map(f => ({ value: f.id, label: `${'   '.repeat(f.depth)}${f.name}` }))]} /></dd>
        <dt>Tags</dt><dd data-wide=""><TagInput aria-label="Tags" value={file.tags} suggestions={read?.allTags ?? []} onChange={tags => void save({ tags }, 'The tags are saved.')} /></dd>
        <dt>Size</dt><dd>{file.kind === 'file' ? sizeWords(file.bytes) : `${pixelWords(file.width, file.height)} · ${sizeWords(file.bytes)}`}{file.seconds !== null && ` · ${secondsWords(file.seconds)}`}<ToolbarButton className={touch.finger} icon={<Copy size={12} />} label="Copy the web address" onClick={() => void navigator.clipboard.writeText(file.url).then(() => toast('The address is copied.', 'success'), () => onFailed('The address could not be copied.'))} /></dd>
        <dt>Added</dt><dd>{dayWords(file.createdAt)}</dd>
      </dl>

      {photo && <>
        <h3>Alt text {missing.length ? <Pill tone="warning" dot>{missing.length} missing</Pill> : <Pill tone="success" dot>Complete</Pill>}<span className={s.grow} />{missing.length > 0 && <Button className={touch.finger} size="xs" variant="quiet" heldReason={read?.ai.altText ?? null} onClick={onAlt}><Sparkles size={12} aria-hidden />Write them</Button>}</h3>
        <div className={s.alts}>{languages.map(l => <div className={s.altLine} key={l}><Tag>{l.toUpperCase()}</Tag><Input size="sm" lang={l} aria-label={`Alt text in ${languageName(l)}`} placeholder={file.altOne && !file.alt[l] ? file.altOne : 'No text yet'} value={alt[l] ?? ''} onChange={e => setAlt(a => ({ ...a, [l]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur() }}
          onBlur={() => { const next = (alt[l] ?? '').trim(); if (next !== (file.alt[l] ?? '')) void save({ alt: { [l]: next || null } }, next ? `The ${languageName(l)} alt text is saved.` : `The ${languageName(l)} alt text is gone.`) }} /></div>)}</div>
        {file.altOne && missing.length > 0 && <p className={s.note}>The grey text has no language yet. It is used where a language has none.</p>}
      </>}
      {photo && file.assetId && <Sizes key={file.assetId} assetId={file.assetId} strips={file.strips} languages={languages} onFailed={onFailed} />}
    </>
  })()
  if (narrow) return <Modal open onClose={onClose} size="detail" title={file?.label ?? 'File'}><div className={s.panelPhone} data-keeps-words="">{body}</div></Modal>
  return <aside className={s.panel} aria-label={`About ${file?.label ?? 'the file'}`}><div className={s.panelHead}><h2 title={file?.name}>{file?.label ?? '…'}</h2><Button size="sm" variant="ghost" aria-label="Close" onClick={onClose}><X size={16} aria-hidden /></Button></div>{body}</aside>
}

/** The addresses of the photo in each channel's size, with a text strip per language on it. Only for photos in our own photo store. */
function Sizes({ assetId, strips: first, languages, onFailed }: { assetId: string; strips: FileView['strips']; languages: string[]; onFailed(words: string): void }) {
  const { toast } = useToast(), [open, setOpen] = useState(false), [language, setLanguage] = useState(languages[0] ?? 'en'), [sizes, setSizes] = useState<ChannelSize[] | null>(null), [strips, setStrips] = useState(first), [text, setText] = useState(''), [turn, setTurn] = useState(0)
  const base = `${getBackendUrl()}/api/assets/${encodeURIComponent(assetId)}`, strip = strips.find(x => x.locale.slice(0, 2) === language)
  useEffect(() => { setText(strip?.text ?? '') }, [strip?.text, language])
  useEffect(() => { if (!open) return; const stop = new AbortController(); fetch(`${base}/preview?locale=${language}`, { signal: stop.signal, cache: 'no-store' }).then(async r => { if (r.ok) setSizes(((await r.json()) as { variants: ChannelSize[] }).variants); else setSizes([]) }, () => undefined); return () => stop.abort() }, [open, base, language, turn])
  const keep = async (value: string) => {
    const r = await fetch(`${base}/locale-overlays/${language}`, value ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: value }) } : { method: 'DELETE' }).catch(() => null)
    if (!r?.ok) { onFailed('The strip could not be saved. Try again.'); return }
    setStrips(all => [...all.filter(x => x.locale.slice(0, 2) !== language), ...(value ? [{ locale: language, text: value, position: 'south', color: 'white', bgColor: null, enabled: true }] : [])]); setTurn(n => n + 1); toast(value ? 'The strip stands on the sizes below.' : 'The strip is gone.', 'success')
  }
  const ready = sizes?.filter(x => x.url) ?? []
  return <Disclosure summary="Sizes for channels" onToggle={event => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
    <div className={s.sizes}>
      <div className={s.sizeRow}><Listbox size="sm" width="auto" ariaLabel="Language of the strip" value={language} onChange={setLanguage} options={languages.map(l => ({ value: l, label: l.toUpperCase() }))} /><Textarea rows={1} honourRows aria-label="Text on the picture" placeholder="Text on the picture, if you want one" value={text} onChange={e => setText(e.target.value)} onBlur={() => { if (text.trim() !== (strip?.text ?? '')) void keep(text.trim()) }} /></div>
      {sizes === null ? <Skeleton height={60} radius={8} /> : ready.length ? <ul>{ready.map(x => <li key={x.id}><span>{x.label}<small>{x.width} × {x.height}</small></span><ToolbarButton icon={<ExternalLink size={13} />} label={`Open ${x.label}`} onClick={() => window.open(x.url!, '_blank', 'noopener')} /><ToolbarButton icon={<Copy size={13} />} label={`Copy the address of ${x.label}`} onClick={() => void navigator.clipboard.writeText(x.url!).then(() => toast('The address is copied.', 'success'), () => onFailed('The address could not be copied.'))} /></li>)}</ul>
        : <p className={s.note}>This photo is in another store, which has no sizes by address. Use “Make a version”.</p>}
    </div>
  </Disclosure>
}
