'use client'

import { useMemo, useState } from 'react'
import { Check, RefreshCw } from 'lucide-react'
import type { MediaSetRef } from '@nexus/shared/media-plan'

import { Banner, FileDropzone, Listbox, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { Button, Pill, SegmentedControl } from '@/design-system/primitives'
import type { Board } from './board'
import { languageWord, sizeWords, textLanguages } from './libraryModel'
import type { MediaRead } from './model'
import { Photo } from './Press'
import { placeId, slotName, type PlaceLine, type PlaceRef } from './places'
import { goesWords, isMoving, needsWord, plannedSlots, rowName, uploadOrder, wholeSizes, type UploadItem } from './uploadModel'
import type { UploadStore } from './uploadStore'
import w from './windows.module.css'
import touch from './finger.module.css'

export interface UploadWindowProps {
  read: MediaRead; lines: readonly PlaceLine[]; board: Board
  store: UploadStore; items: readonly UploadItem[]
  open: boolean; onClose(): void
  /** The place the files go to, when they were not dropped on a slot. */
  place: PlaceRef; onPlace(place: PlaceRef): void
  onFiles(files: File[]): void
  /** Files that were left out, with the reason. */
  left: string[]; onLeft(): void
  /** The press "Put … in their places". */
  onPut(): void
}
const bytes = (items: readonly UploadItem[]) => items.reduce((n, i) => n + i.size, 0)

/**
 * "Upload photos" (2026-12-24): the file name picks the slot, a person changes what is wrong. Four files leave at a time, each
 * says how far it is. The window may close: the files go on, and the button puts each one in its slot as soon as it is in.
 */
export function UploadWindow({ read, lines, board, store, items, open, onClose, place, onPlace, onFiles, left, onLeft, onPut }: UploadWindowProps) {
  const phone = useNarrow()
  const [by, setBy] = useState('name')
  const slots = useMemo(() => plannedSlots(read, place, items), [read, place, items]), order = useMemo(() => uploadOrder(items), [items])
  const ready = items.filter(i => !isMoving(i) && !needsWord(i)), stopped = items.filter(i => i.status.kind === 'failed'), look = items.filter(i => i.status.kind !== 'failed' && (needsWord(i) || i.notes.length > 0))
  const noPlace = items.filter(i => i.goes === 'ask').length, same = items.filter(i => i.status.kind === 'similar' && i.choice === 'ask').length
  const total = bytes(items), sent = items.reduce((n, i) => n + i.size * i.part, 0)
  const rows = [board.common, ...board.values, ...(board.safety ? [board.safety] : [])]
  const line = lines.find(l => l.id === placeId(place)) ?? lines[0]
  const choose = (value: string) => {
    setBy(value)
    for (const item of items) {
      if (item.byHand || item.at || item.batch) continue
      if (value === 'name') store.patch(item.key, item.byName)
      else store.patch(item.key, value === 'library' ? { goes: 'library' } : { goes: 'set', set: value as MediaSetRef, position: null, swatch: false })
    }
  }
  const mine = items.filter(i => !i.batch), whole = useMemo(() => wholeSizes(read, place, items), [read, place, items])
  const allStopped = items.length > 0 && stopped.length === items.length
  const held = !items.length ? 'Choose photos first.' : allStopped ? 'Nothing came in yet. Try again.' : !mine.length ? 'These photos go to their slots by themselves, as soon as they are in.' : noPlace ? `Choose a place for ${noPlace} photo${noPlace === 1 ? '' : 's'} first.` : whole.items.length && !whole.answer ? 'Say first if the photos of one size are added or replace.' : same ? `Say what to do with ${same} photo${same === 1 ? '' : 's'} first.` : null
  const goes = mine.filter(i => i.status.kind !== 'failed').length

  return <Modal open={open} onClose={onClose} size="xxl" title="Upload photos" subtitle={`${read.name ?? read.sku} · Nexus reads the file name and picks the slot`} footer={<>
    <span className={w.footText}>{!allStopped && noPlace > 0 && <b data-tone="warning">Choose a place for {noPlace} photo{noPlace === 1 ? '' : 's'}. </b>}{allStopped ? 'No photo came in. The reason stands beside each one.' : items.length ? 'You can close this window. The upload goes on by itself.' : 'Nothing goes to a channel before you publish.'}</span>
    <Button touch={phone} variant="secondary" onClick={onClose}>Close</Button>
    <Button touch={phone} variant="primary" heldReason={held} onClick={onPut}><Check size={15} aria-hidden />{goes ? `Put ${goes} photo${goes === 1 ? ' in its place' : 's in their places'}` : 'Put them in their places'}</Button>
  </>}>
    <div className={w.body}>
    {left.length > 0 && <Banner tone="warning" title={`${left.length} file${left.length === 1 ? ' was' : 's were'} left out`} onDismiss={onLeft}>{left.join(' ')}</Banner>}
    {whole.items.length > 0 && <Banner tone={whole.answer ? 'info' : 'warning'} title={`${whole.items.length} photos are for ${whole.skus.length === 1 ? whole.skus[0] : `${whole.skus.length} single sizes`}`}
      action={<SegmentedControl size="sm" touch={phone} wrap ariaLabel="Add or replace" value={whole.answer ?? ''} onChange={value => store.patch(whole.items.map(i => i.key), { whole: value as 'add' | 'replace' })} options={[{ value: 'add', label: 'Add them' }, { value: 'replace', label: 'Show only these' }]} />}>
      {whole.skus.length === 1 ? 'This size shows' : 'These sizes show'} the photos of the colour now. Add the new ones behind them, or show only the new ones?</Banner>}
    <div className={w.upTop}>
      <FileDropzone onFiles={onFiles} multiple hint={items.length ? 'Or drop more photos here. JPG, PNG, WebP. Up to 50 MB each.' : 'JPG, PNG, WebP. Up to 50 MB each. A name like “black_1.jpg” or “size_chart_DE.png” finds its slot by itself.'} />
      <div className={w.upSum}>{items.length ? <>
        <div className={w.big} role="status">{ready.length} of {items.length} ready</div>
        <ProgressBar ariaLabel="All files" value={total ? Math.round(sent / total * 100) : 0} />
        <span>{sizeWords(sent)} of {sizeWords(total)}{items.some(isMoving) && ' · 4 files at the same time'}</span>
        {(stopped.length > 0 || look.length > 0) && <span className={w.sum}>{stopped.length > 0 && <Pill tone="danger" dot>{stopped.length} stopped</Pill>}{look.length > 0 && <Pill tone="warning" dot>{look.length} need{look.length === 1 ? 's' : ''} a look</Pill>}</span>}
      </> : <><div className={w.big}>No files yet</div><span>Many at once is fine: four files leave at the same time.</span></>}</div>
      <div className={w.upWhere}>
        <span className={w.field}><span className={w.label}>For</span><Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="For which place" value={line?.id} onChange={id => { const next = lines.find(l => l.id === id); if (next) onPlace(next.at) }} options={lines.filter(l => !l.d || l.d.targetable).map(l => ({ value: l.id, label: l.title }))} /></span>
        <span className={w.field}><span className={w.label}>Slot</span>
        {board.values.length <= 4 ? <SegmentedControl size="sm" touch={phone} wrap ariaLabel="Where do they go" value={by} onChange={choose} options={[{ value: 'name', label: 'By file name' }, ...(board.values.length ? board.values.map(v => ({ value: v.ref as string, label: v.label })) : [{ value: 'common', label: 'All sizes' }]), { value: 'library', label: 'Library only' }]} />
          : <Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Where do they go" value={by} onChange={choose} options={[{ value: 'name', label: 'By file name' }, { value: 'common', label: 'Common' }, ...board.values.map(v => ({ value: v.ref as string, label: v.label })), { value: 'library', label: 'Library only' }]} />}</span>
      </div>
    </div>
    {items.length > 0 && <div>
      <div className={w.upHead} aria-hidden><span>Photo</span><span /><span>Upload</span><span>Goes to</span></div>
      <ul className={w.ups} aria-label="Files">{order.map(item => <UploadLine key={item.key} read={read} item={item} slot={slots.get(item.key)} rows={rows} lines={lines} store={store} />)}</ul>
    </div>}
    </div>
  </Modal>
}

function UploadLine({ read, item, slot, rows, lines, store }: { read: MediaRead; item: UploadItem; slot: number | undefined; rows: Board['values']; lines: readonly PlaceLine[]; store: UploadStore }) {
  const { status } = item, percent = Math.round(item.part * 100)
  const said = status.kind === 'failed' ? { tone: 'danger', text: status.message } : item.goes === 'ask' ? { tone: 'warning', text: 'The name says nothing. Choose a place.' } : item.notes.length ? { tone: 'warning', text: item.notes.join(' ') } : null
  const about = [item.size ? sizeWords(item.size) : '', item.at && lines.find(l => l.id === placeId(item.at!))?.title, item.language !== 'zxx' && !item.byHand ? `${item.language.toUpperCase()} in the name` : '', status.kind === 'exact' ? 'already in the library, that one is used' : ''].filter(Boolean).join(' · ')
  return <li>
    <span className={w.shot}><Photo photo={{ url: item.preview }} px={96} eager /></span>
    <div className={w.upName}><b title={item.fileName}>{item.fileName}</b>{said ? <span data-tone={said.tone}>{said.text}</span> : <span>{about}</span>}</div>
    <div className={w.upBar}>
      {status.kind === 'failed' ? <><Pill tone="danger" dot>{status.part !== undefined ? `Stopped at ${Math.round(status.part * 100)} %` : 'Not taken'}</Pill>
        {item.away ? <Button className={touch.finger} size="xs" variant="secondary" aria-label={`Leave ${item.fileName} out`} onClick={() => store.drop([item.key], true)}>Leave it out</Button> : <Button className={touch.finger} size="xs" variant="secondary" onClick={() => void store.send(item.key)}><RefreshCw size={12} aria-hidden />Try again</Button>}</>
        : status.kind === 'uploading' ? <><span className={w.track}><ProgressBar ariaLabel={`Upload of ${item.fileName}`} value={percent} /></span><span className={w.pct}>{percent} %</span></>
          : status.kind === 'saving' ? <span className={w.wait}>Nexus saves it</span> : status.kind === 'waiting' ? <span className={w.wait}>Waits for its turn</span>
            : status.kind === 'similar' && item.choice === 'ask' ? <Pill tone="warning" dot>Is it the same?</Pill> : <Pill tone="success" dot>Ready</Pill>}
    </div>
    <PlaceChoice read={read} item={item} slot={slot} rows={rows} store={store} />
    {status.kind === 'similar' && item.choice === 'ask' && <div className={w.alike}><span className={w.shot}><Photo photo={{ url: status.candidate.url }} px={96} /></span><span>It looks like <b>{status.candidate.label}</b> in your library.</span>
      <Button className={touch.finger} size="xs" variant="secondary" onClick={() => store.patch(item.key, { choice: 'use' })}>Use that one</Button>
      {item.away ? <span className={w.small}>To keep both, choose the file again.</span> : <Button className={touch.finger} size="xs" variant="secondary" onClick={() => void store.send(item.key, true)}>Keep both</Button>}</div>}
  </li>
}

/** "Black · 7": the slot of one file. The list holds every free slot, the swatches, "Library only" and the language of its words. */
function PlaceChoice({ read, item, slot, rows, store }: { read: MediaRead; item: UploadItem; slot: number | undefined; rows: Board['values']; store: UploadStore }) {
  const phone = useNarrow()
  const here = item.goes === 'library' ? 'library' : item.goes === 'ask' ? undefined : item.swatch ? `swatch|${item.set}` : `${item.set}|${slot ?? 0}`
  const options = rows.flatMap(row => Array.from({ length: Math.min(Number.isFinite(row.capacity) ? row.capacity : 24, Math.max(row.own + 1, row.kind === 'safety' ? 6 : 9)) }, (_, i) => ({ value: `${row.ref}|${i}`, label: `${row.label} · ${row.kind === 'safety' ? `PS${i + 1}` : slotName(i)}`, group: row.label })))
  const swatches = rows.filter(r => r.kind === 'value').map(r => ({ value: `swatch|${r.ref}`, label: `${r.label} · swatch`, group: 'The small round photo' }))
  const words = [...new Set(['zxx', ...textLanguages(read), 'mul', item.language])].map(tag => ({ value: `words|${tag}`, label: languageWord(tag), group: 'Words in the photo', ...(tag === item.language ? { trailing: 'now' } : {}) }))
  const known = here && !['library'].includes(here) && ![...options, ...swatches].some(o => o.value === here) ? [{ value: here, label: goesWords(read, item, slot), group: rowName(read, item.set) }] : []
  const label = goesWords(read, item, slot)
  // A file that is not in the library yet can still be left out.
  const out = ['failed', 'waiting', 'similar'].includes(item.status.kind) ? [{ value: 'out', label: 'Leave it out', group: 'No slot' }] : []
  const list = [{ value: 'library', label: 'Library only', group: 'No slot' }, ...out, ...known, ...options, ...swatches, ...words].map(o => o.value === here && label ? { ...o, label } : o)
  return <Listbox size={phone ? 'md' : 'sm'} width="100%" ariaLabel={`Place for ${item.fileName}`} placeholder="Choose a place" value={here} searchPlaceholder="Find a slot" options={list} onChange={value => {
    if (value === 'out') return store.drop([item.key], true)
    if (value === 'library') return store.patch(item.key, { goes: 'library', byHand: true })
    const at = value.lastIndexOf('|'), [head, tail] = [value.slice(0, at), value.slice(at + 1)]
    if (head === 'words') return store.patch(item.key, { language: tail })
    if (value.startsWith('swatch|')) return store.patch(item.key, { goes: 'set', set: value.slice(7) as MediaSetRef, swatch: true, position: null, byHand: true })
    store.patch(item.key, { goes: 'set', set: head as MediaSetRef, position: Number(tail) + 1, swatch: false, byHand: true })
  }} />
}
