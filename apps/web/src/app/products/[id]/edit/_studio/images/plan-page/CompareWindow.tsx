'use client'

import { useMemo, useState } from 'react'

import { Listbox, Modal, useNarrow } from '@/design-system/components'
import { AliasMark, Button, Pill, SegmentedControl } from '@/design-system/primitives'
import { photoLabel, photoOf, type Board } from './board'
import { comparePlaces } from './compare'
import type { MediaRead } from './model'
import { slotName, TONE, type PlaceLayout, type PlaceLine } from './places'
import { Photo } from './Press'
import w from './windows.module.css'
import touch from './finger.module.css'

/** Every place under each other (2026-12-24): the frame shows the slots that are not as in the place chosen above. */
export function CompareWindow({ read, lines, layouts, board, open, start, onClose, onPick }: { read: MediaRead; lines: readonly PlaceLine[]; layouts: ReadonlyMap<string, PlaceLayout>; board: Board; open: boolean; start: string; onClose(): void; onPick(line: PlaceLine): void }) {
  const phone = useNarrow()
  const [row, setRow] = useState<string | null>(null), [with_, setWith] = useState<string | null>(null)
  const rows = [...(board.common.own || !board.values.length ? [{ value: 'common', label: 'Common' }] : []), ...board.values.map(v => ({ value: v.ref as string, label: v.label })), { value: 'safety', label: 'Safety' }]
  const shown = rows.some(r => r.value === row) ? row! : board.values[0]?.ref ?? 'common', reference = with_ ?? start
  const places = useMemo(() => open ? comparePlaces(read, lines, layouts, shown, reference) : [], [open, read, lines, layouts, shown, reference])
  const choice = rows.length <= 5 ? <SegmentedControl size="sm" touch={phone} ariaLabel="Row" value={shown} onChange={setRow} options={rows} /> : <Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Row" value={shown} onChange={setRow} options={rows} />
  return <Modal open={open} onClose={onClose} size={phone ? 'xxl' : 'xl'} title="Compare the places" subtitle="A frame shows where a place is not the same." headerActions={phone ? undefined : choice} footer={<><span className={w.footText}>Press “Open” to change the photos of a place.</span><Button touch={phone} variant="secondary" onClick={onClose}>Close</Button></>}>
    {phone && <div className={w.zipSize}>{choice}</div>}
    <div className={w.zipSize}><span className={w.label}>Compare with</span><Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Compare with" value={reference} onChange={setWith} options={lines.filter(l => !l.d || l.d.targetable).map(l => ({ value: l.id, label: l.title }))} /></div>
    {places.map(({ line, photos, words }) => <div key={line.id} className={w.compareRow}>
      <span><b>{line.mark !== null && <AliasMark position={line.mark} />} {line.title}</b>{line.state && <Pill tone={TONE[line.state.tone]} dot>{line.state.words}</Pill>}<small>{words}</small></span>
      {Array.from({ length: Math.max(9, photos.length) }, (_, i) => { const p = photos[i]; return <span key={i} className={w.mini} data-empty={!p || undefined} data-change={p?.differs ? 'new' : undefined} title={p ? `${slotName(i)}: ${photoLabel(read, p.id)}` : undefined}>{p && <Photo photo={photoOf(read, p.id)} px={110} alt={`${line.title}, slot ${slotName(i)}: ${photoLabel(read, p.id)}`} />}</span> }).slice(0, 9)}
      <Button className={touch.finger} size="xs" variant="secondary" onClick={() => onPick(line)}>Open</Button>
    </div>)}
  </Modal>
}
