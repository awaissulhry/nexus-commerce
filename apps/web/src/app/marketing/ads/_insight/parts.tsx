'use client'

/** Small parts of the insight pages (Analytics, Reporting): a tile with an icon, a bar with its number, the four steps as small columns, a row of a card, the foot of a window that sends something. */
import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Undo2 } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { Swap } from '../_parts/Swap'
import { waitWords } from '../_parts/stopTime'
import type { Acts } from '../rules-automation/_searches/useActs'
import './insight.css'

export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'
export const IconTile = ({ children, tone = 'info' }: { children: ReactNode; tone?: Tone }) => <span className="ads-i-tile" data-tone={tone} aria-hidden>{children}</span>
/** A bar with its number. `max`: the end of the scale. */
export const ShareBar = ({ v, max, text, tone = 'cat-1', mark }: { v: number | null; max: number; text: ReactNode; tone?: 'cat-1' | 'bad'; /** A line over the bar at this value: the whole of it. */ mark?: number }) => (
  <span className="ads-i-sharebar"><span className="tr" aria-hidden>{v !== null && <i style={{ width: `${Math.min(100, (v / max) * 100)}%`, background: `var(--nds-viz-${tone})` }} />}{mark !== undefined && <em style={{ left: `${Math.min(100, (mark / max) * 100)}%` }} />}</span><b>{text}</b></span>
)
/** Seen, clicked, in the cart, bought: our part at each step as four small columns. `say` names them for everybody. */
export function MiniSteps({ parts, say }: { parts: ReadonlyArray<number | null>; say: string }) {
  const most = Math.max(...parts.map((p) => p ?? 0), 0.001)
  return <span className="ads-i-ministeps" role="img" aria-label={say} title={say}>{parts.map((p, i) => <i key={i} data-none={p === null || undefined} style={{ height: `${p === null ? 8 : Math.max(8, (p / most) * 100)}%` }} />)}</span>
}
export const SetRow = ({ icon, title, sub, children, tone }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; children?: ReactNode; tone?: Tone }) => <div className="ads-i-setrow">{icon && <IconTile tone={tone}>{icon}</IconTile>}<span className="w"><b>{title}</b>{sub && <em>{sub}</em>}</span><span className="c">{children}</span></div>

type Doing<R extends { id: string }, K extends string> = Pick<Acts<R, K>, 'acts' | 'news' | 'can' | 'time' | 'stopping' | 'stop' | 'busy'>
/** What became of a press: nothing yet, on its way (and how long it can be stopped), sent, stopped, or nothing went. */
export type SentState = 'no' | 'busy' | 'waits' | 'sent' | 'stopped' | 'none'
export function sentState<R extends { id: string }, K extends string>(t: Doing<R, K>, ids: readonly string[], pressed: boolean): SentState {
  if (!pressed) return 'no'
  if (ids.some((id) => t.acts[id]?.busy) || t.busy) return 'busy'
  if (t.can.some((q) => q.rows.some((r) => ids.includes(r)))) return 'waits'
  return ids.some((id) => t.acts[id]) ? 'sent' : t.news?.tone === 'success' ? 'stopped' : 'none'
}
/**
 * The foot of a window after its press: on its way with "Stop it" for some seconds, then sent. The same words stand in the line above
 * the list, because both read the same state.
 */
export function SentFoot<R extends { id: string }, K extends string>({ t, ids, state, n, later, back, onClose }: { t: Doing<R, K>; ids: readonly string[]; state: SentState; /** How many changes went. */ n: number; later?: string; /** "take it back for 24 hours". */ back?: string; onClose: () => void }) {
  const mine = t.can.filter((q) => q.rows.some((r) => ids.includes(r))), ok = state === 'waits' || state === 'sent' || state === 'busy'
  const words = state === 'busy' ? 'Sending…' : state === 'waits' ? (n === 1 ? 'On its way.' : `${n} on their way.`) : state === 'sent' ? (n === 1 ? 'Sent.' : `${n} sent.`) : state === 'stopped' ? 'Stopped. Nothing was sent.' : 'Nothing was sent.'
  return <>
    <span className={`ads-check ${ok || state === 'stopped' ? 'ok' : 'warn'}`} role="status">{ok || state === 'stopped' ? <CheckCircle2 size={15} aria-hidden /> : <AlertTriangle size={15} aria-hidden />}<span><b>{words}</b> {state === 'waits' ? t.time : ''}{ok && back ? ` You can ${back}.` : ''}{ok && later ? ` ${later}` : ''}{state === 'none' && t.news?.no[0] ? ` ${t.news.no[0]}` : ''}</span></span>
    <span className="ads-grow" />
    {state === 'waits' && <Button heldReason={t.stopping ? 'One moment…' : null} onClick={() => void t.stop(mine)}><Swap icon={<Undo2 size={14} aria-hidden />} now={t.stopping ? 'Stopping…' : n === 1 ? 'Stop it' : 'Stop them'} all={['Stopping…']} /></Button>}
    <Button variant="primary" onClick={onClose}>Done</Button>
  </>
}
export const LaterSays = ({ children }: { children?: ReactNode }) => <span className="ads-sub">{children ? <>{children} </> : null}You can stop it for {waitWords()}.</span>
