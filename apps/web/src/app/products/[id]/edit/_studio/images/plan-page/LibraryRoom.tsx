'use client'

import { PageMark } from '@/app/_shared/PageMark'
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowLeftRight, Download, Film, Images, MoreHorizontal, Pencil, Search, Sparkles, Trash2, Upload, X } from 'lucide-react'

import { Listbox, Menu } from '@/design-system/components'
import { Button, FilterChip, Input, Pill, SegmentedControl, ToolbarButton } from '@/design-system/primitives'
import { chooseFiles } from './chooseFiles'
import { ANYWHERE, EVERYTHING, findPhotos, hasWords, isVideo, languageWord, libraryChips, photoValues, pixelWords, sizeWords, useLines, useWords, type LibraryFacts, type LibraryQuery } from './libraryModel'
import { valueLabel, type LibraryAsset, type MediaRead } from './model'
import { LibraryTile } from './PhotoLibrary'
import { addedWords } from './photoWords'
import type { PlaceLine } from './places'
import { Photo, Press } from './Press'
import page from './mediaPage.module.css'
import r from './libraryRoom.module.css'
import touch from './finger.module.css'

/**
 * "Edit library" (2026-12-24): every photo and video of the whole family on the full page — by colour, language and place, many at
 * once — with one photo's facts at the side. Placing photos stays on the board; what is done here changes the library.
 */
export function LibraryRoom({ read, facts, lines, held, narrow, onBack, onOpen, onDelete, onReplace, onPair, onFiles, onNexus, onScene, onVideos, news }: {
  read: MediaRead; facts: LibraryFacts; lines: readonly PlaceLine[]; held: string | null; narrow: boolean
  onBack(picked?: string[]): void; onOpen(id: string): void; onDelete(ids: string[]): void; onReplace(id: string): void; onPair(a: string, b: string): void; onFiles(files: File[]): void
  /** Photos of other products and the business's own library (also the photos in the Shopify store). */
  onNexus(): void; onScene(): void; onVideos(): void
  /** What just happened: it stands under the photos, with the bar of the ticked ones. */
  news?: ReactNode
}) {
  const [query, setQuery] = useState<LibraryQuery>(EVERYTHING), [kind, setKind] = useState<'photos' | 'videos'>('photos'), [ticked, setTicked] = useState<string[]>([]), [last, setLast] = useState<string | null>(null), [side, setSide] = useState<string | null>(null)
  const found = useMemo(() => findPhotos(read, facts, query), [read, facts, query]), photos = read.library.filter(a => !isVideo(a)), videos = read.library.filter(isVideo)
  const rows = found.filter(a => isVideo(a) === (kind === 'videos')), values = [...new Set(photoValues(read).values())], chips = libraryChips(read, facts, query.chip).filter(c => !['video', 'all', 'channel', 'words'].includes(c.id))
  const languages = [...new Set(photos.filter(hasWords).map(a => a.languageTag))], picked = ticked.filter(id => read.library.some(a => a.id === id)), one = side ? read.library.find(a => a.id === side) ?? null : null
  const tick = (id: string, range: boolean) => { const from = rows.findIndex(a => a.id === last), to = rows.findIndex(a => a.id === id)
    setTicked(list => range && from >= 0 && to >= 0 ? [...new Set([...list, ...rows.slice(Math.min(from, to), Math.max(from, to) + 1).map(a => a.id)])] : list.includes(id) ? list.filter(x => x !== id) : [...list, id]); setLast(id) }
  const folder = (value: string | null, label: string, photo: LibraryAsset | undefined, n: number) => <Press key={value ?? 'all'} aria-current={(query.value ?? null) === value || undefined} onClick={() => setQuery(q => ({ ...q, value }))}>
    <span className={page.place} data-current={(query.value ?? null) === value || undefined}><span className={page.placeShot}><Photo photo={photo} px={64} /></span><span className={page.placeText}><span className={page.placeName}><span>{label}</span></span></span><span className={page.muted}>{n}</span></span></Press>
  const save = (list: string[]) => { for (const id of list) { const a = read.library.find(x => x.id === id); if (!a) continue; const link = document.createElement('a'); link.href = a.url; link.download = a.label; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click() } }
  const upload = <Button size="sm" touch={narrow} variant="tonal" heldReason={held} onClick={() => void chooseFiles({ multiple: true }).then(files => { if (files.length) onFiles(files) })}><Upload size={14} aria-hidden />Upload</Button>
  const others: Array<{ id: string; label: string; icon: typeof Film; go(): void }> = [
    { id: 'videos', label: `Videos${videos.length ? ` · ${videos.length}` : ''}`, icon: Film, go: onVideos },
    { id: 'scene', label: 'Make a scene with AI', icon: Sparkles, go: onScene },
    { id: 'nexus', label: 'From all products or Shopify', icon: Images, go: onNexus },
  ]
  // A phone: the photos first, so only Upload stands beside the button for the rest.
  const more = narrow
    ? <>{upload}<Menu items={others.map(({ icon: Icon, ...o }) => ({ id: o.id, label: o.label, icon: <Icon size={14} aria-hidden />, disabled: !!held, description: held ?? undefined, onSelect: o.go }))} touch align="right" label={<><MoreHorizontal size={15} aria-hidden />More</>} triggerProps={{ className: `nds-btn sm ${touch.finger}`, 'aria-label': 'More for the library' }} /></>
    : <>{others.map(({ icon: Icon, ...o }) => <Button key={o.id} size="sm" variant="secondary" heldReason={held} onClick={o.go}><Icon size={14} aria-hidden />{o.label}</Button>)}{upload}</>
  return <>
    <div className={`${page.tools} ${r.top}`} role="toolbar" aria-label="Library tools">
      <Button size="sm" variant="quiet" touch={narrow} onClick={() => onBack()}><ArrowLeft size={14} aria-hidden />Back to the slots</Button>
      <h2 className={page.toolsTitle}>Library</h2>{!narrow && <span className={page.toolsSub}>Every photo of this product and its sizes</span>}<span className={page.grow} />{more}
    </div>
    <div className={r.room} data-narrow={narrow || undefined} data-side={one ? true : undefined}>
      {!narrow && <nav className={page.places} aria-label="Colours"><div className={page.paneHead}><h2>Photos of</h2></div><div className={page.placeList}>
        {folder(null, 'All photos', photos[0], photos.length)}{values.map(v => folder(v, valueLabel(read, v), photos.find(a => facts.values.get(a.id) === v), photos.filter(a => facts.values.get(a.id) === v).length))}
        {folder('none', 'For every colour', photos.find(a => !facts.values.has(a.id)), photos.filter(a => !facts.values.has(a.id)).length)}</div></nav>}
      <section className={r.middle} aria-label="Photos">
        <div className={r.find}>
          <SegmentedControl size="sm" touch={narrow} ariaLabel="Kind" value={kind} onChange={v => setKind(v as typeof kind)} options={[{ value: 'photos', label: `Photos ${photos.length}` }, { value: 'videos', label: `Videos ${videos.length}` }]} />
          <span className={r.search}><Input size="sm" type="search" aria-label="Find a photo" placeholder="Find by name, colour, language …" leadingIcon={<Search size={14} aria-hidden />} value={query.text} onChange={e => setQuery(q => ({ ...q, text: e.target.value }))} /></span>
          {narrow && <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Colour" value={query.value ?? ''} onChange={v => setQuery(q => ({ ...q, value: v || null }))} options={[{ value: '', label: 'Every colour' }, ...values.map(v => ({ value: v, label: valueLabel(read, v) })), { value: 'none', label: 'For every colour' }]} />}
          <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Place" value={query.place ?? ''} onChange={v => setQuery(q => ({ ...q, place: v || null }))} options={[{ value: '', label: 'Every place' }, { value: ANYWHERE, label: 'In use somewhere' }, ...lines.filter(l => l.d?.targetable && !(l.channel === 'AMAZON' && !l.at.market)).map(l => ({ value: l.id, label: l.title }))]} />
          {languages.length > 0 && <Listbox size={narrow ? 'md' : 'sm'} width="auto" ariaLabel="Language" value={query.language ?? ''} onChange={v => setQuery(q => ({ ...q, language: v || null }))} options={[{ value: '', label: 'Every language' }, ...languages.map(v => ({ value: v, label: languageWord(v) }))]} />}
        </div>
        <div className={r.find}><span className={page.muted}>Needs work</span>{chips.map(c => <FilterChip className={touch.finger} key={c.id} pressed={query.chip === c.id} count={c.count} onClick={() => setQuery(q => ({ ...q, chip: q.chip === c.id ? 'all' : c.id }))}>{c.label}</FilterChip>)}<span className={page.grow} />
          <span className={page.muted} role="status">{rows.length === (kind === 'videos' ? videos : photos).length ? `${rows.length} ${kind}` : `${rows.length} of ${(kind === 'videos' ? videos : photos).length}`}</span></div>
        {rows.length ? <ul className={r.grid} aria-label="Library photos">{rows.map(a => <LibraryTile key={a.id} photo={a} on={picked.includes(a.id)} current={side === a.id} use={useWords(facts, a.id)} colour={null} badge={(a.lookalikes?.length ? 'Has a double' : undefined)} onOpen={() => { if (narrow) onOpen(a.id); else setSide(side === a.id ? null : a.id) }} onTick={range => tick(a.id, range)} />)}</ul>
          : <p className={r.none}>{read.library.length ? 'No photo fits.' : 'This product has no photos yet.'} {read.library.length > 0 && <Button className={touch.finger} size="xs" variant="secondary" onClick={() => setQuery(EVERYTHING)}>Show all</Button>}</p>}
        {(picked.length > 0 || news) && <div className={r.foot}><PageMark is="foot-bar" />{picked.length > 0 && <div className={r.bar} role="region" aria-label="Chosen photos"><b>{picked.length} chosen</b>
          <Button className={touch.finger} size="sm" variant="secondary" onClick={() => onBack(picked)}>Put them in slots</Button>
          <Button className={touch.finger} size="sm" variant="secondary" onClick={() => setTicked(rows.map(a => a.id))}>All {rows.length}</Button>
          {picked.length === 2 && <Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => onPair(picked[0], picked[1])}><ArrowLeftRight size={14} aria-hidden />Same photo?</Button>}
          <Button className={touch.finger} size="sm" variant="secondary" onClick={() => save(picked)}><Download size={14} aria-hidden />Download</Button>
          <Button className={touch.finger} size="sm" variant="danger-outline" heldReason={held} onClick={() => { onDelete(picked); setTicked([]) }}><Trash2 size={14} aria-hidden />Delete</Button>
          <span className={page.grow} /><Button className={touch.finger} size="sm" variant="quiet" onClick={() => setTicked([])}>Clear</Button></div>}{news}</div>}
      </section>
      {one && !narrow && <aside className={r.side} aria-label={one.label}>
        <div className={r.sideHead}><h2 title={one.fullName}>{one.label}</h2><ToolbarButton className={touch.finger} icon={<X size={15} />} label="Close" onClick={() => setSide(null)} /></div>
        <Press onClick={() => onOpen(one.id)} aria-label={`Open ${one.label}`}><span className={r.preview}><Photo photo={one} px={560} /></span></Press>
        <div className={r.acts}><Button className={touch.finger} size="sm" variant="primary" onClick={() => onOpen(one.id)}><Pencil size={14} aria-hidden />Edit</Button><Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => onReplace(one.id)}><ArrowLeftRight size={14} aria-hidden />Replace everywhere</Button>
          <Button className={touch.finger} size="sm" variant="secondary" onClick={() => save([one.id])}><Download size={14} aria-hidden />Download</Button><Button className={touch.finger} size="sm" variant="danger-outline" heldReason={held} onClick={() => { onDelete([one.id]); setSide(null) }}><Trash2 size={14} aria-hidden />Delete</Button></div>
        <dl className={r.facts}><dt>Size</dt><dd>{pixelWords(one)}{one.fileSize ? ` · ${sizeWords(one.fileSize)}` : ''}</dd><dt>Added</dt><dd>{addedWords(one.createdAt)?.slice(6) ?? 'Not known'}</dd><dt>Words</dt><dd>{languageWord(one.languageTag)}</dd>
          <dt>Alt text</dt><dd>{Object.keys(one.altByLanguage ?? {}).length ? Object.keys(one.altByLanguage!).map(t => t.toUpperCase()).join(', ') : <Pill tone="warning" dot>None yet</Pill>}</dd></dl>
        <h3 className={r.h}>{useLines(facts.uses.get(one.id) ?? []).length ? `Used in ${useLines(facts.uses.get(one.id) ?? []).length} places` : useWords(facts, one.id).text}</h3>
        <ul className={r.uses}>{useLines(facts.uses.get(one.id) ?? []).map(u => <li key={u.place}><b>{lines.find(l => l.id === u.place)?.title}</b><span>{u.words}</span></li>)}</ul>
      </aside>}
    </div>
  </>
}
