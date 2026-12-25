'use client'

/** Small shared pieces of the Ad Manager: a card with a head, the four states of a read, where a change goes. */
import { useEffect, useLayoutEffect, useRef, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { CloudUpload, HardDrive, RefreshCw } from 'lucide-react'
import { Banner, useToast } from '@/design-system/components'
import { Button, Skeleton, Tag, type ButtonProps } from '@/design-system/primitives'
import { Table as PartsTable } from '../../_parts/Table'

export function Card({ title, sub, right, children }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return <section className="am-card"><div className="hd"><div className="t"><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right}</div>{children}</section>
}
/** A failed read never looks like "nothing here". */
export function NotRead({ what, why, again, children }: { what: string; why?: string | null; again?: () => void; children?: ReactNode }) {
  return (
    <Banner tone="danger" title={`${what} could not be read`} action={again && <Button size="sm" onClick={again}><RefreshCw size={13} aria-hidden /> Try again</Button>}>
      {children ?? 'This does not mean that all is fine. Your ads go on as before.'}{why ? ` ${why}` : ''}
    </Banner>
  )
}
/** The shape of the list while its first page is read. */
export function Reading({ rows = 10, label }: { rows?: number; label: string }) {
  return (
    <div className="am-reading" role="status" aria-label={`Reading ${label}`}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="am-row"><Skeleton width="34%" /><Skeleton width="22%" /><Skeleton width="12%" /><Skeleton width="18%" /></div>)}
    </div>
  )
}
export function GoesTo({ to }: { to: string }) {
  return <span className="am-goes">{to === 'Nexus' ? <><HardDrive size={12} aria-hidden /> Stays in Nexus</> : <><CloudUpload size={12} aria-hidden /> Goes to {to}</>}</span>
}
/** A window keeps its place from the first press in it: what comes in after a choice, or a long refusal, makes it grow down only, and never below the foot of the screen. */
function stayAt(box: HTMLElement) {
  // Its own greatest height stays: with more, a long window grew at the first press and its buttons slid away from under the hand.
  const at = box.getBoundingClientRect(), around = box.parentElement, own = getComputedStyle(box).maxHeight, room = `100dvh - ${Math.round(at.top)}px - 8px`
  if (!around || box.dataset.stays || !at.height || at.height >= window.innerHeight - 2) return
  box.dataset.stays = ''
  // At once: where movements are switched off, a11y.css makes each change of a style a very short transition, one frame in another place.
  box.style.transitionProperty = 'none'
  Object.assign(box.style, { alignSelf: 'flex-start', marginTop: `${Math.max(0, at.top - around.getBoundingClientRect().top - parseFloat(getComputedStyle(around).paddingTop))}px`, maxHeight: own === 'none' ? `calc(${room})` : `min(${own}, ${room})` })
}
/** Once per page: it watches the windows for `stayAt`. */
export function WindowsStay() {
  useEffect(() => {
    const press = (e: Event) => { const box = e.target instanceof Element ? e.target.closest<HTMLElement>('.nds-modal') : null; if (box) stayAt(box) }
    const free = () => document.querySelectorAll<HTMLElement>('.nds-modal[data-stays]').forEach((box) => { delete box.dataset.stays; Object.assign(box.style, { alignSelf: '', marginTop: '', maxHeight: '', transitionProperty: '' }) })
    document.addEventListener('pointerdown', press, true); document.addEventListener('keydown', press, true); document.addEventListener('input', press, true); window.addEventListener('resize', free)
    return () => { document.removeEventListener('pointerdown', press, true); document.removeEventListener('keydown', press, true); document.removeEventListener('input', press, true); window.removeEventListener('resize', free) }
  }, [])
  return null
}
/** A button that works on something: it keeps its size, says so, and cannot be pressed twice. The turning sign stands over its words, so nothing beside it moves. */
export function Go({ busy, room, heldReason, children, className, ...rest }: ButtonProps & { busy?: boolean; /** The longest word this button can say while its window is open: it has room for it from the start. */ room?: string }) {
  const words = useRef<HTMLSpanElement>(null)
  // What happened stands in the same window as the question: the window gets no smaller, so its buttons stay under the hand.
  useEffect(() => { const box = busy ? words.current?.closest<HTMLElement>('.nds-modal') : null; if (box) { stayAt(box); box.style.minHeight = `${box.offsetHeight}px` } }, [busy])
  return <Button {...rest} className={className ? `am-go ${className}` : 'am-go'} heldReason={busy ? 'Working on it' : heldReason} aria-busy={busy || undefined}><span className="am-go-room" data-room={room}><span className="am-go-in" ref={words}>{children}</span></span>{busy && <span className="am-go-busy"><RefreshCw size={14} aria-hidden className="am-spin" /></span>}</Button>
}
/** Words that change with the dates or a filter: their place keeps the size it had once, so what stands beside or under it does not move. */
export function Steady({ wide, className, children }: { wide?: boolean; className?: string; children: ReactNode }) {
  const at = useRef<HTMLSpanElement>(null), most = useRef({ screen: 0, size: 0 })
  useLayoutEffect(() => {
    const el = at.current; if (!el) return
    const side = wide ? 'minWidth' : 'minHeight'
    if (most.current.screen !== window.innerWidth) { most.current = { screen: window.innerWidth, size: 0 }; el.style[side] = '' }
    most.current.size = Math.max(most.current.size, Math.ceil(wide ? el.getBoundingClientRect().width : el.offsetHeight))
    if (most.current.size) el.style[side] = `${most.current.size}px`
  })
  return <span ref={at} className={`am-steady${className ? ` ${className}` : ''}`}>{children}</span>
}
/** Copies, and says it: a browser may refuse it, and then nothing was copied. `what`: "The link". */
export function useCopy(): (text: string, what: string) => void {
  const { toast } = useToast()
  return (text, what) => void (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('none'))).then(() => toast(`${what} is copied`, 'success'), () => toast('Not copied: your browser does not allow it here', 'warning'))
}
/** The number on a tab: it keeps the room of the longest one it had, so the tabs beside it stay where they are when the days or a filter change. */
export function TabCount({ n }: { n: number | null | undefined }) {
  const most = useRef(0), words = n == null ? '' : String(n)
  most.current = Math.max(most.current, words.length)
  return most.current ? <span className="nds-tab-count am-tabcount" data-none={n == null || undefined} style={{ minWidth: `calc(${most.current}ch + var(--nds-space-16))` }}>{words}</span> : null
}
/** In the foot that comes after sending: the button that was pressed is gone, so the keyboard goes on at the last one, never out of the window. */
export function KeepFocus() {
  const at = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const box = at.current?.closest('[role=dialog]')
    if (box && !box.contains(document.activeElement)) [...at.current!.parentElement!.querySelectorAll<HTMLElement>('button')].at(-1)?.focus()
  }, [])
  return <span ref={at} hidden />
}
/** How wide a number is, in its own letter size: figures 0.66, points and spaces 0.34. */
const wide = (text: string): number => [...text].reduce((n, c) => n + (/[.,:' ]/.test(c) ? 0.34 : /[%–−-]/.test(c) ? 0.9 : 0.68), 0)
/** A number in a tile: it takes a smaller letter before it leaves the tile. */
export const Figure = ({ children }: { children: ReactNode }) => (typeof children === 'string' ? <span className="am-figure" style={{ '--am-w': wide(children).toFixed(1) } as CSSProperties}>{children}</span> : <>{children}</>)
/** A table that keeps room for its words and buttons: under `min` px its card is slid sideways, nothing in it is cut. On the phone each line is a small card. */
export const Table = ({ min, ...rest }: ComponentProps<typeof PartsTable> & { min: number }) => <div className="am-tablebox" style={{ '--am-min': `${min}px` } as CSSProperties}><PartsTable {...rest} /></div>
/** A name that may be longer than its place: dots at the end, the whole name on the pointer. */
export function Name({ children }: { children: string }) {
  const at = useRef<HTMLSpanElement>(null)
  // Alone (in no button and no cell) it can be reached by the keyboard when it is cut, to read it whole (`_frame/CutNames.tsx`).
  useEffect(() => {
    const look = () => { const el = at.current; if (!el) return; if (el.scrollWidth > el.clientWidth + 1 && !el.closest('button, a, [role=gridcell]')) el.tabIndex = 0; else el.removeAttribute('tabindex') }
    look(); window.addEventListener('resize', look)
    return () => window.removeEventListener('resize', look)
  }, [children])
  return <span ref={at} className="am-dots" title={children}>{children}</span>
}
/** Words with a product code in them: a code is not broken at its line. */
export const Codes = ({ children }: { children: string }) => <>{children.split(/(\S*-\S*\d\S*)/).map((x, i) => (i % 2 && x.length <= 26 ? <span key={i} className="am-nowrap">{x}</span> : x))}</>
export const Planned = () => <Tag>Planned</Tag>
