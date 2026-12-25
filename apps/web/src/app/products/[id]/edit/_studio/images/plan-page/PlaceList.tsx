'use client'

import { CopyPlus, Download, FileArchive, RefreshCw } from 'lucide-react'

import { Menu, type MenuItemDef } from '@/design-system/components'
import { AliasMark, Button, InfoTip, Pill } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { photoOf } from './board'
import type { MediaRead } from './model'
import { Photo, Press } from './Press'
import type { PlaceNote as Note } from './placeNote'
import { TONE, type PlaceLine } from './places'
import s from './mediaPage.module.css'

/** The places, left of the board (2026-12-24): each with its first photo, its mark (★ ①②) and its state in words. */
export function PlaceList({ read, lines, active, onPick, copyMenu, onBringIn, bringInHeld, failed, onRetry }: {
  read: MediaRead; lines: readonly PlaceLine[]; active: string; onPick(line: PlaceLine): void
  copyMenu: MenuItemDef[]; onBringIn(): void; bringInHeld: string | null
  /** Why the states could not be read. */
  failed: string | null; onRetry(): void
}) {
  const groups = [...new Set(lines.map(l => l.group))]
  return <nav className={s.places} aria-label="Places">
    <div className={s.paneHead}><h2>Places</h2><span>{lines.length}</span></div>
    <div className={s.placeList}>
      {groups.map(group => <div key={group} role="group" aria-label={group || 'Shared'}>
        {group && <div className={s.placeGroup} title={group}>{group}</div>}
        {lines.filter(l => l.group === group).map(line => <Press key={line.id} aria-current={line.id === active || undefined} onClick={() => onPick(line)} title={line.title}>
          <span className={s.place} data-indent={line.indent || undefined} data-current={line.id === active || undefined}>
            <span className={s.placeShot}><Photo photo={line.photo ? photoOf(read, line.photo) : null} px={64} eager /></span>
            <span className={s.placeText}>
              <span className={s.placeName}>{line.mark !== null && <AliasMark position={line.mark} />}<span>{line.label}</span></span>
              <span className={s.placeState} data-tone={line.state ? TONE[line.state.tone] : undefined}>{line.state && <><i aria-hidden /><span>{line.state.words}</span></>}</span>
            </span>
          </span>
        </Press>)}
      </div>)}
    </div>
    <div className={s.placeActions}>
      {failed && <Button size="sm" variant="secondary" className={s.full} onClick={onRetry} title={failed}><RefreshCw size={14} aria-hidden />States not read. Try again</Button>}
      <Menu items={copyMenu} label={<><CopyPlus size={14} aria-hidden />Copy from a place</>} triggerProps={{ className: `nds-btn sm ${s.full}` }} />
      <Button size="sm" variant="secondary" className={s.full} heldReason={bringInHeld} onClick={onBringIn}><Download size={14} aria-hidden />Bring in live photos</Button>
    </div>
  </nav>
}

/** The line above the board: the state, what it means, and the button that solves it. */
export function PlaceNote({ note, onAct, short }: { note: Note; onAct(act: 'zip' | 'publish' | 'read'): void; short?: boolean }) {
  const icon = (size: number) => note.act?.do === 'zip' ? <FileArchive size={size} aria-hidden /> : note.act?.do === 'read' || note.act?.words === 'Try again' ? <RefreshCw size={size} aria-hidden /> : null
  const words = (now: string) => note.act?.do === 'read' ? <SteadyWords now={now} all={['Read now', 'Read again', 'Reading…']} /> : now
  if (short) return note.act ? <Button size="sm" variant="secondary" touch heldReason={note.act.wait ?? null} onClick={() => onAct(note.act!.do)}>{icon(14)}{words(note.act.short)}</Button> : note.pill ? <Pill tone={note.pill.tone} dot>{note.pill.words}</Pill> : null
  return <p className={s.note}>
    {note.pill && <Pill tone={note.pill.tone} dot>{note.pill.words}</Pill>}
    <span className={s.noteText} title={`${note.strong ? `${note.strong} ` : ''}${note.text}`}>{note.strong && <><b>{note.strong}</b>{' '}</>}{note.text}</span>
    {note.tip && <InfoTip tip={note.tip} />}
    {note.act && <Button size="xs" variant="secondary" heldReason={note.act.wait ?? null} onClick={() => onAct(note.act!.do)}>{icon(12)}{words(note.act.words)}</Button>}
  </p>
}
