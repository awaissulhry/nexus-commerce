'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowLeftRight, Copy, Crop, Download, FlipHorizontal2, RotateCw, Sparkles, SquareDashed, Trash2, Upload } from 'lucide-react'

import { cdnFit } from '@/design-system/lib/cdn-image'
import { Banner, Listbox, Menu, Modal, type MenuItemDef, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, SegmentedControl, Tag } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { chooseFiles } from './chooseFiles'
import { framePixels, moveFrame, pullFrame, startFrame, wholeFrame, type Corner, type CropFrame } from './cropFrame'
import type { PhotoChange } from './imagesApi'
import { hasWords, isVideo, languageWord, pixelWords, sizeWords, textLanguages, useLines, versionStrip, type LibraryFacts } from './libraryModel'
import { valueLabel, versionsOf, type LibraryAsset, type MediaRead } from './model'
import { addedWords, fileName, PHOTO_KINDS, saleOfPhoto, versionWords } from './photoWords'
import { placeId, type PlaceLayout, type PlaceLine } from './places'
import { Photo, Press } from './Press'
import type { PlaceStore } from './usePlaces'
import w from './windows.module.css'
import type { Said } from './usePhotoActions'
import touch from './finger.module.css'

const ALT_GOOD = 125, ALT_MOST = 500

export interface PhotoWindowProps {
  /** The last thing done in this window, with its Undo. */
  said: Said | null
  read: MediaRead; facts: LibraryFacts; lines: readonly PlaceLine[]; layouts: ReadonlyMap<string, PlaceLayout>; places: PlaceStore
  photo: LibraryAsset | null
  /** Why this person cannot change photos, or null. */
  held: string | null
  onClose(): void
  onOpen(id: string): void
  /** The arrows go through the photos of the library as it is filtered. */
  onStep(step: 1 | -1): void
  onDelete(photo: LibraryAsset): void
  onReplace(photo: LibraryAsset): void
  /** A changed copy of the photo, and with `everywhere` in every slot of the old one. */
  onChange(photo: LibraryAsset, change: PhotoChange, everywhere: boolean): Promise<void>
  onAlt(photo: LibraryAsset, texts: Record<string, string | null>): Promise<void>
  /** A text of a window that is closed already could not be saved. */
  onLost(message: string): void
  onLanguage(photo: LibraryAsset, tag: string): Promise<void>
  onEdit(photo: LibraryAsset, change: { alt?: string; type?: string }): Promise<void>
  onVersionFile(photo: LibraryAsset, language: string, file: File): Promise<void>
  onVersionPick(photo: LibraryAsset): void
  onLeaveVersions(photo: LibraryAsset): void
  onSeparate(copyId: string, label: string): void
  onLookalike(a: string, b: string, kind?: 'same' | 'versions'): void
  onDistinct(a: LibraryAsset, b: LibraryAsset): Promise<void>
  onScene(): void
  onToLibrary(photo: LibraryAsset): void
}

/** One photo (2026-12-24): big, where buyers see it, its texts in every language, its language versions, and what can be done with it. */
export function PhotoWindow(props: PhotoWindowProps) {
  const phone = useNarrow()
  const { read, facts, lines, layouts, places, photo, held, onClose, onOpen, onStep } = props
  const [change, setChange] = useState<Change>(NONE), [everywhere, setEverywhere] = useState(true), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null)
  const id = photo?.id ?? null
  useEffect(() => { setChange(NONE); setEverywhere(true); setBusy(null); setError(null) }, [id])
  useEffect(() => { if (props.said) setError(null) }, [props.said])
  const uses = id ? facts.uses.get(id) ?? [] : [], used = useLines(uses)
  // A place that changed is looked at slot by slot, so "On sale" is a fact about this photo.
  useEffect(() => { for (const line of used) if (lines.find(l => l.id === placeId(line.at))?.summary?.readAt) places.load(line.at) }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!photo) return <Modal open={false} onClose={onClose} title="Photo" />

  const run = async (name: string, work: () => Promise<void>) => { setBusy(name); setError(null); try { await work() } catch (e) { setError((e as Error).message) } finally { setBusy(null) } }
  const video = isVideo(photo), value = facts.values.get(photo.id), file = fileName(photo), strip = video ? [] : versionStrip(read, photo), group = versionsOf(read, photo.id)
  const missing = [...new Set([...strip.filter(v => !v.photo).map(v => v.language), ...(strip.length ? [] : textLanguages(read))])]
  const title = [photo.label, hasWords(photo) ? languageWord(photo.languageTag) : null, value && !photo.label.toLowerCase().includes(valueLabel(read, value).toLowerCase()) ? valueLabel(read, value) : null].filter(Boolean).join(' · ')
  const sized = photo.width && photo.height ? { width: photo.width, height: photo.height } : null
  const changed = change.rotate !== 0 || change.square || change.flip || (!!change.frame && !wholeFrame(change.frame))
  const save = () => run('save', () => props.onChange(photo, { ...(change.frame && sized && !wholeFrame(change.frame) ? { crop: framePixels(change.frame, sized.width, sized.height) } : {}), ...(change.rotate ? { rotate: change.rotate } : {}), ...(change.flip ? { flipH: true } : {}), ...(change.square ? { square: true } : {}) }, everywhere && used.length > 0))
  const version = (language: string) => void chooseFiles().then(files => { if (files[0]) void run('version', () => props.onVersionFile(photo, language, files[0])) })
  const versionMenu: MenuItemDef[] = [
    { id: 'h', heading: true, label: 'The same photo in another language' }, ...missing.map(language => ({ id: language, label: `Upload the ${languageWord(language)} version`, icon: <Upload size={14} aria-hidden />, onSelect: () => version(language) })),
    { id: 'pick', label: 'Choose it from the library', icon: <Copy size={14} aria-hidden />, onSelect: () => props.onVersionPick(photo) },
    ...(group.length > 1 ? [{ id: 's', separator: true }, { id: 'leave', label: 'It is a photo of its own', onSelect: () => props.onLeaveVersions(photo) }] : []),
  ]
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.altKey || (event.target as HTMLElement).closest('input, textarea, [role="listbox"], [role="radiogroup"], [data-frame], video')) return
    event.preventDefault(); onStep(event.key === 'ArrowRight' ? 1 : -1)
  }
  const copies = (photo.copies ?? []).filter(c => !photo.merged?.some(m => m.id === c)).length, told = versionWords(read, photo, uses)

  return <Modal open onClose={onClose} size="xxl" title={title} subtitle={[file, video ? null : pixelWords(photo), sizeWords(photo.fileSize), addedWords(photo.createdAt)].filter(Boolean).join(' · ')} footer={<>
    <Button touch={phone} variant="danger-outline" aria-label={phone ? 'Delete' : undefined} heldReason={held} onClick={() => props.onDelete(photo)}><Trash2 size={15} aria-hidden />{!phone && 'Delete'}</Button>
    {/* The foot is in sight wherever the window is scrolled to, and nothing moves when it says a refusal. */}
    <span className={w.footText} role="status">{error ? <span data-tone="danger"><b>This did not work.</b> {error}</span> : props.said ? <>{props.said.text} {props.said.undo && <Button className={touch.finger} size="xs" variant="secondary" onClick={props.said.undo}>Undo</Button>}</> : 'Changes reach buyers only when you publish.'}</span>
    <Button touch={phone} variant="secondary" asChild><a href={photo.url} download={file ?? photo.label} target="_blank" rel="noopener noreferrer" aria-label={phone ? 'Download' : undefined}><Download size={15} aria-hidden />{!phone && 'Download'}</a></Button>
    <Button touch={phone} variant="primary" heldReason={held} onClick={() => props.onReplace(photo)}><ArrowLeftRight size={15} aria-hidden />Replace everywhere</Button>
  </>}>
    {/* Esc saves the alt texts and the name (`open` below): nothing is lost, so nothing is asked. */}
    <div className={w.photo} data-keeps-words="" onKeyDown={onKeyDown}>
      <div className={w.photoLeft}>
        <BigPicture photo={photo} change={change} onChange={setChange} />
        {!video && <div className={w.photoTools}>
          <Button className={touch.finger} size="sm" variant="secondary" active={!!change.frame} aria-pressed={!!change.frame} heldReason={held ?? (!sized ? 'Nexus does not know the size of this photo, so it cannot crop it.' : change.rotate ? 'Save the turn first, then crop.' : null)} onClick={() => setChange(c => ({ ...c, frame: c.frame ? null : startFrame(null, sized!.width / sized!.height), shape: null }))}><Crop size={14} aria-hidden />Crop</Button>
          <Button className={touch.finger} size="sm" variant="secondary" active={!!change.rotate} heldReason={held} onClick={() => setChange(c => ({ ...c, rotate: (c.rotate + 90) % 360 }))}><RotateCw size={14} aria-hidden />Turn</Button>
          <Button className={touch.finger} size="sm" variant="secondary" active={change.square} aria-pressed={change.square} heldReason={held ?? (sized && sized.width === sized.height && !change.frame ? 'This photo is square already.' : null)} onClick={() => setChange(c => ({ ...c, square: !c.square }))}><SquareDashed size={14} aria-hidden />Square</Button>
          <Menu items={versionMenu} label={<><Copy size={14} aria-hidden />Make a version</>} triggerProps={{ className: `nds-btn sm ${touch.finger}` }} />
        </div>}
        {(changed || change.frame) && <div className={w.change} role="region" aria-label="Your change">
          {change.frame && sized && <div><SegmentedControl size="sm" touch={phone} ariaLabel="Shape of the crop" value={change.shape ?? 'free'} onChange={v => setChange(c => ({ ...c, shape: v === 'free' ? null : v as Shape, frame: startFrame(SHAPES[v as Shape] ?? null, sized.width / sized.height) }))} options={[{ value: 'free', label: 'Free' }, { value: '1:1', label: '1:1' }, { value: '4:3', label: '4:3' }, { value: '4:5', label: '4:5' }]} />
            <span>{(p => `${p.width.toLocaleString('en-US')} × ${p.height.toLocaleString('en-US')} px`)(framePixels(change.frame, sized.width, sized.height))}</span></div>}
          <div>{used.length > 0 && <Checkbox checked={everywhere} onChange={e => setEverywhere(e.target.checked)} label={`Use it in the ${used.length} place${used.length === 1 ? '' : 's'} of this photo`} />}
            <Button className={touch.finger} size="sm" variant="quiet" active={change.flip} aria-pressed={change.flip} onClick={() => setChange(c => ({ ...c, flip: !c.flip }))}><FlipHorizontal2 size={14} aria-hidden />Mirror</Button></div>
          <div><Button className={touch.finger} size="sm" variant="primary" heldReason={busy ? 'One moment.' : changed ? null : 'Nothing is changed yet.'} onClick={() => void save()}><SteadyWords now={busy === 'save' ? 'Saving…' : 'Save as a new photo'} all={['Save as a new photo', 'Saving…']} /></Button><Button className={touch.finger} size="sm" variant="secondary" onClick={() => setChange(NONE)}>Cancel</Button><span className={w.small}>The original stays.</span></div>
        </div>}
        {strip.length > 0 && <section>
          <h3 className={w.h}>Language versions <small>Nexus shows the right one in each country.</small></h3>
          <div className={w.versions}>{strip.map(v => <div key={`${v.language}:${v.photo?.id ?? ''}`}>{v.photo ? <Press aria-current={v.photo.id === photo.id || undefined} onClick={() => onOpen(v.photo!.id)}><span className={w.version} data-current={v.photo.id === photo.id || undefined}><span><Photo photo={v.photo} px={150} /></span><span>{languageWord(v.language)}</span></span></Press>
            : <Press heldReason={held} aria-label={`Upload the ${languageWord(v.language)} version`} onClick={() => version(v.language)}><span className={w.version} data-empty><span><Upload size={16} aria-hidden /></span><span>{languageWord(v.language)}</span></span></Press>}</div>)}</div>
        </section>}
      </div>
      <div className={w.photoRight}>
        <section>
          <h3 className={w.h}>Where it is used <small>{used.length ? `${used.length} place${used.length === 1 ? '' : 's'} · ${uses.length} slot${uses.length === 1 ? '' : 's'}` : facts.sets.has(photo.id) ? 'In a row, but no buyer sees it now.' : 'Nowhere. You can delete it without a risk.'}</small></h3>
          {used.length > 0 && <ul className={w.uses}>{used.map(u => { const line = lines.find(l => l.id === u.place), sale = saleOfPhoto(read, line, layouts.get(u.place), places.of(u.at), photo.id)
            return <li key={u.place}><b>{line?.title ?? 'A place'}</b><span>{u.words}</span><Pill tone={sale.tone} dot>{sale.words}</Pill></li> })}</ul>}
          {!used.length && facts.sets.has(photo.id) && <p className={w.small}>{facts.sets.get(photo.id)!.slice(0, 6).join(' · ')}</p>}
          {told && <p className={w.small}>{told}</p>}
        </section>
        {!video && <AltTexts key={photo.id} read={read} photo={photo} held={held} onAlt={props.onAlt} onLost={props.onLost} />}
        <section>
          <h3 className={w.h}>More</h3>
          <div className={w.about}>
            {!video && <><span>Words in the picture</span><Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Language of the words in the picture" disabled={!!held} value={photo.languageTag} onChange={tag => void run('language', () => props.onLanguage(photo, tag))}
              options={[...new Set(['zxx', ...textLanguages(read), 'mul', photo.languageTag])].map(tag => ({ value: tag, label: languageWord(tag) }))} />
              <Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={props.onScene}><Sparkles size={14} aria-hidden />Make a scene with AI</Button></>}
          </div>
          <div className={w.about}>
            <span>Name</span><span className={w.nameField}><NameField key={photo.id} photo={photo} held={held} onSave={alt => run('name', () => props.onEdit(photo, { alt }))} onClosed={alt => { void props.onEdit(photo, { alt }).catch((e: Error) => props.onLost(`The name of the photo was not saved. ${e.message}`)) }} /></span>
            {!video && <Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Kind of photo" disabled={!!held} value={photo.type ?? 'ALT'} onChange={type => void run('type', () => props.onEdit(photo, { type }))} options={[...PHOTO_KINDS, ...(PHOTO_KINDS.some(([k]) => k === (photo.type ?? 'ALT')) ? [] : [[photo.type!, photo.type!]])].map(([v, label]) => ({ value: v, label }))} />}
            <Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => props.onToLibrary(photo)}>Keep it in the library of all products</Button>
          </div>
          {photo.lookalikes?.map(other => { const twin = read.library.find(a => a.id === other.id); return twin && <div key={other.id} className={w.about}><span className={w.twin}><span className={w.shot}><Photo photo={twin} px={60} /></span>{other.kind === 'versions' ? 'Maybe another language:' : 'Looks the same as'} {twin.label}</span>
            <Button className={touch.finger} size="sm" variant="secondary" onClick={() => onOpen(twin.id)}>Open it</Button><Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => props.onLookalike(photo.id, twin.id, other.kind)}>{other.kind === 'versions' ? 'It is a version' : 'It is the same'}</Button>
            <Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => void run('distinct', () => props.onDistinct(photo, twin))}>Not the same</Button></div> })}
          {photo.merged?.map(copy => <div key={copy.id} className={w.about}><span>{copy.label} was marked as this photo.</span><Button className={touch.finger} size="sm" variant="secondary" heldReason={held} onClick={() => props.onSeparate(copy.id, copy.label)}>Separate it</Button></div>)}
          {copies > 0 && <p className={w.small}>The same picture is kept {copies} more time{copies === 1 ? '' : 's'} on single sizes. The library shows it once.</p>}
        </section>
      </div>
    </div>
  </Modal>
}

type Shape = '1:1' | '4:3' | '4:5'
const SHAPES: Record<Shape, number> = { '1:1': 1, '4:3': 4 / 3, '4:5': 4 / 5 }
interface Change { rotate: number; square: boolean; flip: boolean; frame: CropFrame | null; shape: Shape | null }
const NONE: Change = { rotate: 0, square: false, flip: false, frame: null, shape: null }

/** The picture itself, with the change as it will be. The crop frame is moved and pulled with a mouse, a finger or the arrows. */
function BigPicture({ photo, change, onChange }: { photo: LibraryAsset; change: Change; onChange(next: (c: Change) => Change): void }) {
  const drag = useRef<{ corner: Corner | null; x: number; y: number; frame: CropFrame } | null>(null), box = useRef<HTMLDivElement>(null)
  if (isVideo(photo)) return <div className={w.bigShot}><video controls preload="metadata" poster={photo.posterUrl ?? undefined} src={photo.url} aria-label={photo.label} /></div>
  const picture = photo.width && photo.height ? photo.width / photo.height : 1, shape = change.shape ? SHAPES[change.shape] : null
  // The photo stands in the middle of a square box: the part of the box it covers.
  const area = picture >= 1 ? { x: 0, y: (1 - 1 / picture) / 2, w: 1, h: 1 / picture } : { x: (1 - picture) / 2, y: 0, w: picture, h: 1 }
  const at = (event: PointerEvent) => { const b = box.current!.getBoundingClientRect(); return { x: ((event.clientX - b.left) / b.width - area.x) / area.w, y: ((event.clientY - b.top) / b.height - area.y) / area.h } }
  const down = (corner: Corner | null) => (event: PointerEvent<HTMLElement>) => { if (!change.frame) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { corner, ...at(event), frame: change.frame } }
  const move = (event: PointerEvent) => { const d = drag.current; if (!d) return; const p = at(event); onChange(c => ({ ...c, frame: d.corner ? pullFrame(d.frame, d.corner, p, shape, picture) : moveFrame(d.frame, p.x - d.x, p.y - d.y) })) }
  const end = () => { drag.current = null }
  const keys = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowLeft' ? [-1, 0] : event.key === 'ArrowRight' ? [1, 0] : event.key === 'ArrowUp' ? [0, -1] : event.key === 'ArrowDown' ? [0, 1] : null
    if (!step || !change.frame) return
    event.preventDefault(); event.stopPropagation()
    const [x, y] = step.map(n => n * 0.02)
    onChange(c => c.frame ? { ...c, frame: event.shiftKey ? pullFrame(c.frame, 'se', { x: c.frame.x + c.frame.w + x, y: c.frame.y + c.frame.h + y }, shape, picture) : moveFrame(c.frame, x, y) } : c)
  }
  const f = change.frame
  return <div ref={box} className={w.bigShot} data-crop={f ? true : undefined}>
    <img src={cdnFit(photo.url, 900)} alt={photo.label} draggable={false} style={{ transform: `rotate(${change.rotate}deg)${change.flip ? ' scaleX(-1)' : ''}`, ...(change.square ? { background: 'rgb(255 255 255)' } : {}) }} />
    {f && <div className={w.crop} data-frame role="group" tabIndex={0} aria-label="Crop frame. Arrows move it, Shift and arrows change its size." onKeyDown={keys} onPointerDown={down(null)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      style={{ left: `${(area.x + f.x * area.w) * 100}%`, top: `${(area.y + f.y * area.h) * 100}%`, width: `${f.w * area.w * 100}%`, height: `${f.h * area.h * 100}%` }}>
      {(['nw', 'ne', 'sw', 'se'] as const).map(corner => <i key={corner} data-at={corner} onPointerDown={down(corner)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />)}
    </div>}
  </div>
}

/** What a screen reader says, in every language of the product's places. A text is saved when the person leaves the field. */
function AltTexts({ read, photo, held, onAlt, onLost }: { read: MediaRead; photo: LibraryAsset; held: string | null; onAlt: PhotoWindowProps['onAlt']; onLost: PhotoWindowProps['onLost'] }) {
  const saved = photo.altByLanguage ?? {}, languages = textLanguages(read, photo)
  const [draft, setDraft] = useState<Record<string, string>>({}), [bad, setBad] = useState<string | null>(null)
  const text = (tag: string) => draft[tag] ?? saved[tag] ?? ''
  // Esc closes the window without a blur: what was typed is saved then too, and the page says a refusal.
  const open = useRef(() => {})
  open.current = () => {
    const left = Object.fromEntries(Object.entries(draft).filter(([tag, value]) => value.trim() !== (saved[tag] ?? '')).map(([tag, value]) => [tag, value.trim() || null]))
    if (!held && Object.keys(left).length) void onAlt(photo, left).catch((e: Error) => onLost(`The alt text was not saved. ${e.message}`))
  }
  useEffect(() => () => open.current(), [])
  const leave = async (tag: string) => {
    if (draft[tag] === undefined || draft[tag].trim() === (saved[tag] ?? '')) return
    try { await onAlt(photo, { [tag]: draft[tag].trim() || null }); setBad(null); setDraft(d => { const next = { ...d }; delete next[tag]; return next }) } catch (e) { setBad((e as Error).message) }
  }
  return <section>
    <h3 className={w.h}>Alt text <small>For people who cannot see it, and for search.</small></h3>
    <div className={w.alts}>{languages.map(tag => <div key={tag}><Tag>{tag.toUpperCase()}</Tag>
      <Input size="sm" aria-label={`Alt text, ${languageWord(tag)}`} lang={tag} maxLength={ALT_MOST} disabled={!!held} value={text(tag)} placeholder="No text yet" onChange={e => setDraft(d => ({ ...d, [tag]: e.target.value }))} onBlur={() => void leave(tag)} onKeyDown={e => { if (e.key === 'Enter') void leave(tag) }} />
      <small data-over={text(tag).length > ALT_GOOD || undefined}>{text(tag).length} / {ALT_GOOD}</small></div>)}</div>
    {bad && <Banner tone="danger" title="Not saved">{bad}</Banner>}
    <p className={w.small}>Shopify gets this text with the next send. Amazon, eBay and Etsy do not take it from Nexus.</p>
  </section>
}

function NameField({ photo, held, onSave, onClosed }: { photo: LibraryAsset; held: string | null; onSave(alt: string): Promise<void>; /** The window closed with a new name in the field. */ onClosed(alt: string): void }) {
  const now = photo.fullName ?? photo.label, [name, setName] = useState(now)
  const leave = () => { const next = name.trim(); if (next && next !== now) { sent.current = next; void onSave(next) } else setName(now) }
  const open = useRef(() => {}), sent = useRef<string | null>(null)
  open.current = () => { const next = name.trim(); if (!held && next && next !== now && sent.current !== next) onClosed(next) }
  useEffect(() => () => open.current(), [])
  return <Input size="sm" aria-label="Name of the photo" disabled={!!held} value={name} onChange={e => setName(e.target.value)} onBlur={leave} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLElement).blur() }} />
}
