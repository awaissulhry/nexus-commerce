'use client'

/** The files as tiles or lines. Only what is on the screen is drawn (`content-visibility`), and the next part comes while you scroll. */
import { useEffect, useRef, type ReactNode } from 'react'
import { Checkbox, Skeleton } from '@/design-system/primitives'
import { dayWords, pixelWords, secondsWords, sizeWords } from '../_lib/words'
import { Picture, PlayMark, Press } from '../_parts/Press'
import { FILE_DRAG, markOf, type Tile } from './model'
import s from './library.module.css'

export function FileGrid({ items, view, picked, open, busy, more, onMore, onOpen, onTick, empty }: { items: Tile[]; view: 'grid' | 'list'; picked: string[]; open: string | null; busy: boolean; more: boolean; onMore(): void; onOpen(id: string): void; onTick(id: string, range: boolean): void; empty: ReactNode }) {
  const end = useRef<HTMLLIElement>(null), next = useRef(onMore)
  next.current = onMore
  useEffect(() => { const node = end.current; if (!node || !more) return; const seen = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) next.current() }, { rootMargin: '600px' }); seen.observe(node); return () => seen.disconnect() }, [more, items.length])
  // The panel of a file takes three columns: the photo that was pressed may stand further down now.
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => { if (open) list.current?.querySelector('[data-open]')?.scrollIntoView({ block: 'nearest' }) }, [open])
  const chosen = new Set(picked)
  return <ul ref={list} className={s.grid} data-list={view === 'list' || undefined} aria-label="Files" aria-busy={busy || undefined}>
    {items.map(f => {
      const mark = markOf(f), on = chosen.has(f.id)
      return <li key={f.id} data-on={on || undefined} data-open={open === f.id || undefined}>
        <Press className={s.shotPress} aria-label={`Open ${f.title}, ${f.name}`} aria-current={open === f.id || undefined} onClick={() => onOpen(f.id)} draggable onDragStart={event => { event.dataTransfer.setData(FILE_DRAG, JSON.stringify(on ? picked : [f.id])); event.dataTransfer.effectAllowed = 'move' }}>
          <span className={s.shot}><Picture source={f} px={view === 'list' ? 64 : 220} />
            {f.kind === 'video' && <span className={s.play}><PlayMark />{secondsWords(f.seconds) || 'Video'}</span>}{f.kind === 'file' && <span className={s.play}>{f.ext || 'File'}</span>}{mark && view === 'grid' && <span className={s.bad}>{mark}</span>}</span>
        </Press>
        <span className={s.tick}><Checkbox checked={on} aria-label={`Tick ${f.title}, ${f.name}`} onChange={() => undefined} onClick={event => onTick(f.id, event.shiftKey)} /></span>
        <span className={s.name} title={f.title}>{f.title}</span><span className={s.sub} title={f.name} data-none={f.uses === 0 || undefined}>{f.under}</span>
        {view === 'list' && <><span className={s.sub} title={f.name}>{f.name}</span><span className={s.sub}>{pixelWords(f.width, f.height)} · {sizeWords(f.bytes)}</span><span className={s.sub}>{dayWords(f.createdAt)}</span><span className={s.sub} data-none={!!mark || undefined}>{mark ?? ''}</span></>}
      </li>
    })}
    {more && <li ref={end} className={s.next} aria-hidden>{busy && <Skeleton height={24} radius={6} />}</li>}
    {!items.length && !busy && <li className={s.none}>{empty}</li>}
  </ul>
}
