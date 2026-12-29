'use client'

import { useMemo, useState } from 'react'
import { ArrowLeftRight, Images, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react'

import { Listbox } from '@/design-system/components'
import { Button, Checkbox, FilterChip, InfoTip, Input } from '@/design-system/primitives'
import { chooseFiles } from './chooseFiles'
import { clipWords, findPhotos, hasWords, isVideo, libraryChips, placesOf, sizeUnknown, tooSmall, useWords, type LibraryFacts, type LibraryQuery } from './libraryModel'
import { valueLabel, type LibraryAsset, type MediaRead } from './model'
import { Photo, Press } from './Press'
import { DRAG_TYPE, type Carry } from './SlotBoard'
import s from './mediaPage.module.css'
import touch from './finger.module.css'

/** Where "Add to" puts the ticked photos: a row of the board, or the swatch of a colour. */
export interface AddTarget { value: string; label: string; one?: boolean }

export interface PhotoLibraryProps {
  read: MediaRead; facts: LibraryFacts
  query: LibraryQuery; onQuery(next: LibraryQuery): void
  picked: string[]; onPicked(ids: string[]): void
  targets: AddTarget[]; target: string; onTarget(value: string): void
  onAdd(target: AddTarget, ids: string[]): void
  /** By touch: the photos are in the hand, the next press on a slot puts them there. */
  onCarry?(ids: string[]): void
  onOpen(id: string): void
  onReplace(id: string): void
  onDelete(ids: string[]): void
  onPair(a: string, b: string): void
  onFiles(files: File[]): void
  onManage(): void
  onDragging(on: boolean): void
}

/** The photos of the whole family, right of the board (2026-12-24): find, tick, drag to a slot, or give to a row. */
export function PhotoLibrary(props: PhotoLibraryProps) {
  const { read, facts, query, onQuery, picked, onPicked, targets, target, onTarget, onAdd, onCarry, onOpen, onReplace, onDelete, onPair, onFiles, onManage, onDragging } = props
  const rows = useMemo(() => findPhotos(read, facts, query), [read, facts, query])
  const chips = useMemo(() => libraryChips(read, facts, query.chip), [read, facts, query.chip])
  const [last, setLast] = useState<string | null>(null)
  const ticked = new Set(picked), all = read.library.length
  /** A tick; with Shift every photo between the last tick and this one. */
  const tick = (id: string, range: boolean) => {
    const from = rows.findIndex(a => a.id === last), to = rows.findIndex(a => a.id === id)
    if (range && from >= 0 && to >= 0) onPicked([...new Set([...picked, ...rows.slice(Math.min(from, to), Math.max(from, to) + 1).map(a => a.id)])])
    else onPicked(ticked.has(id) ? picked.filter(x => x !== id) : [...picked, id])
    setLast(id)
  }
  const first = read.library.find(a => a.id === picked[0]), colour = first && facts.values.get(first.id), into = targets.find(t => t.value === target) ?? targets[0]
  const places = placesOf(picked.flatMap(id => facts.uses.get(id) ?? [])).length
  return <>
    <div className={s.paneHead}><h2>Library</h2><span>{rows.length === all ? `${all.toLocaleString('en-US')} file${all === 1 ? '' : 's'}` : `${rows.length} of ${all}`}</span></div>
    <div className={s.libFind}>
      <Input size="sm" type="search" aria-label="Find a photo" placeholder="Find: front, yellow, DE …" leadingIcon={<Search size={14} aria-hidden />} value={query.text} onChange={e => onQuery({ ...query, text: e.target.value })} />
      <div className={s.chips} role="group" aria-label="Show">{chips.map(c => <FilterChip className={touch.finger} key={c.id} pressed={query.chip === c.id} count={c.count} onClick={() => onQuery({ ...query, chip: query.chip === c.id ? 'all' : c.id })}>{c.label}</FilterChip>)}</div>
    </div>
    <ul className={s.libGrid} aria-label="Library photos">
      {rows.map(photo => <LibraryTile key={photo.id} photo={photo} on={ticked.has(photo.id)} use={useWords(facts, photo.id)} colour={facts.values.get(photo.id) ? valueLabel(read, facts.values.get(photo.id)!) : null}
        onOpen={() => onOpen(photo.id)} onTick={range => tick(photo.id, range)} onDragging={onDragging}
        carry={() => { const ids = ticked.has(photo.id) ? picked : [photo.id]; return { ids, from: null, label: ids.length > 1 ? `${ids.length} photos` : photo.label } }} />)}
      {!rows.length && <li className={s.libEmpty}>{all ? <>No photo fits.<Button className={touch.finger} size="xs" variant="secondary" onClick={() => onQuery({ chip: 'all', text: '' })}>Show all {all}</Button></> : <>This product has no photos yet.<Button className={touch.finger} size="sm" variant="tonal" onClick={() => void chooseFiles({ multiple: true }).then(files => { if (files.length) onFiles(files) })}><Upload size={14} aria-hidden />Upload photos</Button></>}</li>}
    </ul>
    {/* Below the photos: a tick must not push the photos away from under the pointer. */}
    {picked.length > 0 && <div className={s.libBar} role="region" aria-label="Chosen photos">
      <div className={s.libBarLine}><b title={first?.fullName}>{picked.length === 1 && first ? [first.label, colour && !first.label.toLowerCase().includes(valueLabel(read, colour).toLowerCase()) ? valueLabel(read, colour) : null].filter(Boolean).join(' · ') : `${picked.length} photos`}</b>
        <span>{places ? `in ${places} place${places === 1 ? '' : 's'}` : 'not used'}</span><span className={s.grow} /><Button className={touch.finger} size="xs" variant="quiet" onClick={() => onPicked([])}>Clear</Button></div>
      <div className={s.libBarAdd}>
        {onCarry && <Button className={touch.finger} size="sm" variant="tonal" onClick={() => onCarry(picked)}><Images size={14} aria-hidden />Put in a slot</Button>}
        {into && <><Button className={touch.finger} size="sm" variant={onCarry ? 'secondary' : 'tonal'} heldReason={into.one && picked.length > 1 ? 'A swatch is one photo. Tick one.' : null} onClick={() => onAdd(into, picked)}><Plus size={14} aria-hidden />Add to</Button>
          <Listbox size="sm" width="auto" className={s.libTarget} ariaLabel="Add to which row" value={into.value} onChange={onTarget} options={targets.map(t => ({ value: t.value, label: t.label }))} /></>}
        <Button className={touch.finger} size="sm" variant="secondary" heldReason={picked.length > 1 ? 'Tick one photo to edit it.' : null} onClick={() => onOpen(picked[0])}><Pencil size={14} aria-hidden />Edit</Button>
      </div>
      <div className={s.libBarAdd}>
        {picked.length === 2 ? <Button className={touch.finger} size="sm" variant="secondary" onClick={() => onPair(picked[0], picked[1])}><ArrowLeftRight size={14} aria-hidden />Same photo?</Button>
          : <Button className={touch.finger} size="sm" variant="secondary" heldReason={picked.length > 1 ? 'Tick one photo to replace it.' : null} onClick={() => onReplace(picked[0])}><ArrowLeftRight size={14} aria-hidden />Replace everywhere</Button>}
        <Button className={touch.finger} size="sm" variant="danger-outline" onClick={() => onDelete(picked)}><Trash2 size={14} aria-hidden />Delete</Button>
      </div>
    </div>}
    <div className={s.libFoot}><Upload size={14} aria-hidden /><span>Drop photos anywhere</span><InfoTip tip="Keys: Ctrl+Z undo · U upload · arrows go from slot to slot · Space picks a photo up and puts it down · Alt+arrow moves it one slot · M opens its menu · Delete takes it out" />
      <span className={s.grow} /><Button className={touch.finger} size="xs" variant="quiet" onClick={onManage}>Edit library</Button></div>
  </>
}

/** One photo of the library: open it, tick it, or drag it (with every ticked one) to a slot. */
export function LibraryTile({ photo, on, use, colour, onOpen, onTick, onDragging, carry, current, detail, badge }: {
  photo: LibraryAsset; on: boolean; use: { text: string; none: boolean }; colour: string | null; onOpen(): void; onTick(range: boolean): void; onDragging?(on: boolean): void; carry?(): Carry; current?: boolean; detail?: string; badge?: string
}) {
  const warn = isVideo(photo) ? null : sizeUnknown(photo) ? 'Size?' : tooSmall(photo) ? `${Math.max(photo.width!, photo.height!)} px` : null, name = colour && !photo.label.toLowerCase().includes(colour.toLowerCase()) ? `${photo.label}, ${colour}` : photo.label
  return <li className={s.lib} data-on={on || current || undefined}>
    <Press aria-label={`Open ${name}`} aria-current={current || undefined} title={photo.fullName ?? photo.label} onClick={onOpen} draggable={!!carry}
      onDragStart={event => { if (!carry) return; event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(carry())); event.dataTransfer.effectAllowed = 'copyMove'; onDragging?.(true) }} onDragEnd={() => onDragging?.(false)}>
      <span className={s.libShot}>
        <Photo photo={photo} />
        {(hasWords(photo) || isVideo(photo)) && <span className={s.lang}>{isVideo(photo) ? clipWords(photo.durationSec) : photo.languageTag === 'mul' ? 'Words' : photo.languageTag.toUpperCase()}</span>}
        {(warn ?? badge) && <span className={s.warn}>{warn ?? badge}</span>}
      </span>
    </Press>
    <span className={s.libTick}><Checkbox checked={on} aria-label={`Tick ${name}`} onChange={() => undefined} onClick={event => onTick(event.shiftKey)} /></span>
    <span className={s.libName}>{photo.label}</span>
    <span className={s.libUse} data-none={use.none || undefined}>{detail ?? use.text}</span>
  </li>
}
