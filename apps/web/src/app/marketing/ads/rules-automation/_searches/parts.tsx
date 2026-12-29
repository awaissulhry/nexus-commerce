'use client'

/** Small pieces of the lists and windows about searches (Keyword harvest, Negative targeting): cells with two lines, how an ad found a buyer, a product with its picture, the line that says what just happened, a file of the ticked rows. */
import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, Copy, Download, Undo2 } from 'lucide-react'
import { Banner, Countdown, Menu, Thumbnail, type MenuItemDef } from '@/design-system/components'
import { csvFileName, downloadCsv, toCsv } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { Swap } from '../../_parts/Swap'
import { Wraps } from '../../_parts/Wraps'
import { nothingTitle } from '../../_shared/lostWords'
import type { ActOf, Acts } from './useActs'
import { howWord } from './words'
import './searches.css'

/** Two lines in a cell. A number is never cut; a name may end in "…": the grid says it whole for the pointer and the keyboard, as long as the cell has no `title` of its own. */
export const Two = ({ a, b, right, title }: { a: ReactNode; b?: ReactNode; right?: boolean; title?: string }) => <span className="ads-two-line ads-h2" data-right={right || undefined} title={title}><b>{a}</b>{b != null && <em>{b}</em>}</span>
/** Auto, Broad, Phrase: how the ad found the buyer. */
export const HowTag = ({ role }: { role: string | null | undefined }) => { const w = howWord(role); return w ? <span className="ads-how">{w}</span> : null }
export const Go = ({ href, children }: { href: string | null | undefined; children: string }) => (href ? <AdsLink className="ads-link" href={href}>{children}</AdsLink> : <span>{children}</span>)
export const ProductCell = ({ name, market, src, under }: { name: string; market?: string; src?: string | null; under?: ReactNode }) => <span className="ads-h-prod"><span className="pic"><Thumbnail src={src ?? null} alt="" hoverPreview={false} /></span><Two a={name} b={under ?? (market ? marketName(market) : undefined)} /></span>

/** What just happened, above the list or in the open window: how long it can be stopped, what did not go and why. */
export function NewsLine<R extends { id: string }, K extends string>({ t }: { t: Pick<Acts<R, K>, 'news' | 'can' | 'busy' | 'stopping' | 'stop' | 'undoSaid' | 'dropNews' | 'time' | 'acts'> }) {
  const n = t.news, box = useRef<HTMLDivElement>(null), at = n?.words ?? n?.no[0]
  // The button that was pressed may be gone: the keyboard goes on here.
  useEffect(() => { if (!at) return; const w = window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) box.current?.querySelector('button')?.focus() }, 150); return () => window.clearTimeout(w) }, [at])
  if (!n) return null
  return (
    <div ref={box} className="ads-h-news"><Banner tone={n.tone} title={<Wraps>{n.words || nothingTitle(n.no)}</Wraps>} onDismiss={t.dropNews} action={(t.can.length > 0 || n.back) && <span className="ads-row">
      {t.can.length > 0 && <Button size="sm" heldReason={t.stopping ? 'One moment…' : null} onClick={() => void t.stop(t.can)}><Swap icon={<Undo2 size={13} aria-hidden />} now={t.stopping ? 'Stopping…' : 'Stop'} all={['Stopping…']} /></Button>}
      {n.back && <Button size="sm" heldReason={t.busy ? 'One moment…' : null} onClick={() => void t.undoSaid(Object.values<ActOf<R, K>>(t.acts).filter((a) => a.back).map((a) => a.row), n.back!)}><Swap icon={<Undo2 size={13} aria-hidden />} now={t.busy ? 'Taking back…' : n.back.label} all={['Taking back…']} /></Button>}
    </span>}>{t.time}{n.no.map((x) => <span key={x} className="no">{x}</span>)}</Banner></div>
  )
}

/** What was just done to a row, in place of its state: how long it can still be stopped, and then that it went. */
export const ActCell = ({ act, sent = 'now' }: { act: Pick<ActOf<unknown, string>, 'words' | 'busy' | 'stopAt'>; sent?: string }) => <Two a={act.words} b={act.busy ? undefined : act.stopAt ? <Countdown to={act.stopAt} label={(t) => `goes in ${t}`} doneLabel="sent" announce={false} /> : sent} />
export const ReadingRows = ({ label, n = 3 }: { label: string; n?: number }) => <div className="ads-col" role="status" aria-label={`Reading ${label}`}>{Array.from({ length: n }, (_, i) => <Skeleton key={i} height={40} />)}</div>
export const Later = ({ children }: { children: ReactNode }) => <span className="ads-sub ads-h-foot">{children}</span>
/** One button with a list under it. */
export const Drop = ({ label, name, items, held }: { label: string; name?: string; items: MenuItemDef[]; held?: string | null }) => (held ? <Button size="sm" heldReason={held}>{label} <ChevronDown size={13} aria-hidden /></Button> : <Menu label={<>{label} <ChevronDown size={13} aria-hidden /></>} triggerProps={{ className: 'nds-btn sm', 'aria-label': name ?? label }} items={items} />)

/** The ticked rows as a file, and their words to paste somewhere. */
export function TakeAway<T>({ rows, file, columns, words, copy }: { rows: readonly T[]; file: string; columns: ReadonlyArray<readonly [string, (r: T) => string | number | null | undefined]>; words: (r: T) => string; copy: (words: string[]) => void }) {
  const save = () => downloadCsv(csvFileName(file, { suffix: 'picked' }), toCsv(rows, columns.map(([header, of]) => ({ header, value: (r: T) => { const v = of(r); return v == null ? '' : String(v) } }))))
  return <><Button size="sm" onClick={save}><Download size={13} aria-hidden /> Download</Button><Button size="sm" onClick={() => copy(rows.map(words))}><Copy size={13} aria-hidden /> Copy words</Button></>
}
