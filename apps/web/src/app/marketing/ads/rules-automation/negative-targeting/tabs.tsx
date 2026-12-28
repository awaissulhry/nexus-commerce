'use client'

/** The tabs "Where it runs" and "History" of the windows of a row, a stop and a word. */
import { useMemo } from 'react'
import { Undo2 } from 'lucide-react'
import { Card, SummaryTable, Timeline, type TimelineStep } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { NotRead } from '../../_parts/states'
import { NewsLine, ReadingRows, Two } from '../_searches/parts'
import { linesOf } from './waste/history'
import { Place } from './parts'
import { cash, holdFrom, holdOf, ownerWord, spanSaid, type Row } from './waste/rows'
import { matchSaid } from './waste/stopped'
import type { Any, Kind, WasteTasks } from './waste/useWasteTasks'
import type { HistoryItem, Place as At, RowDetail, WasteItem, WasteRow } from './waste/wasteTypes'

export const News = ({ t }: { t: WasteTasks }) => <NewsLine<Any, Kind> t={t} />
export { ReadingRows }

const STATE: Readonly<Record<At['state'], { word: string; tone: 'neutral' | 'info' | 'danger' | 'positive' | 'warning' }>> = { RUNNING: { word: 'Runs', tone: 'neutral' }, PAUSED: { word: 'Paused', tone: 'neutral' }, KEPT_PAUSED: { word: 'Kept paused', tone: 'info' }, PROTECTED: { word: 'Protected', tone: 'info' }, NEGATED: { word: 'Blocked', tone: 'positive' }, NOT_AT_AMAZON: { word: 'Not at Amazon', tone: 'warning' } }
/** The same search in another place, as a row of its own: a press there blocks it there. */
export const thereOf = (w: WasteRow, p: At): Row | null => (p.rowId?.startsWith('term:') && p.adGroup ? { id: p.rowId, block: null, group: 'wasting', w: { ...w, id: p.rowId, kind: 'TERM', match: p.match, state: 'RUNNING', campaign: p.campaign, adGroup: p.adGroup, portfolio: p.portfolio, owner: p.owner, d: p.d, waiting: null, skipped: null, clash: null, protection: undefined, followUp: undefined, verb: { action: 'NEGATE_EXACT', where: 'adGroup', held: p.held ?? null } } } : null)

/** What a place cost, and in which days when these are not the ones of the table. */
export const Spent = ({ w, x, days }: { w: Pick<WasteRow, 'currency' | 'market'>; x: At; days: number | null }) => { const span = spanSaid(x, days); return x.d ? span ? <Two right a={cash(w, x.d.spendCents)} b={span} /> : <>{cash(w, x.d.spendCents)}</> : <>–</> }

export interface WhereProps {
  id: string; w: Pick<WasteRow, 'text' | 'currency' | 'market'>; detail: RowDetail | null; error: string | null; again: () => void; t: WasteTasks
  /** Why nothing may be sent. */ held: string | null
  /** A row that a press there blocks; null: that place has no row of its own. */ there: (p: At) => Row | null
  /** The row of this window: what a press is written down under when the place has no row. */ row: Any
  onOpen: (id: string) => void; /** Days that the numbers cover. */ days: number; one: string; /** Said over the first table. */ title: string
}
export function WhereTab(p: WhereProps) {
  const { detail, t } = p
  if (p.error) return <NotRead what="The places" onRetry={p.again}>{p.error}</NotRead>
  if (!detail) return <ReadingRows label="the places" />
  const act = (x: At) => {
    const mine = x.rowId === p.id
    if (mine) return <span className="ads-muted">This one</span>
    if (x.state !== 'RUNNING') return x.rowId ? <Button size="sm" onClick={() => p.onOpen(x.rowId!)}>Open</Button> : null
    const row = p.there(x), done = row ? t.acts[row.id] : null, no = p.held ?? (x.held ? holdFrom(x.held.reason)?.why ?? holdOf(x.held)!.why : null)
    if (done) return <span className="ads-sub">{done.words}</span>
    if (row) return <Button size="sm" heldReason={no} onClick={() => void t.stopRows([row])}>Block here too</Button>
    const item: WasteItem | null = x.adGroup ? { rowId: p.id, action: 'NEGATE_EXACT', where: 'adGroup', adGroupId: x.adGroup.id } : null
    return item && <Button size="sm" heldReason={no ?? ((x.d?.orders ?? 0) > 0 ? 'It sold there' : null)} onClick={() => void t.send('stop', [p.row], [{ id: p.row.id, items: [item] }], { always: true })}>Block here too</Button>
  }
  return (
    <div className="ads-col ads-gap">
      <News t={t} />
      <Card header={p.title} description={`${p.days} days. Clicks and money count until 3 days ago.`} headingLevel={3}>{detail.runsIn.length ? <SummaryTable label={p.title} density="roomy" stackOnPhone columns={['Campaign', 'Spent', 'Sold', 'State', '']} widths={[undefined, '114px', '64px', '16%', '146px']} align={[undefined, 'right', 'right', undefined, 'right']} rows={detail.runsIn.map((x, i) => ({ id: `${i}:${x.adGroup?.id ?? x.campaign.id}`, cells: [<Place key="p" campaign={x.campaign} adGroup={x.adGroup} />, <Spent key="m" w={p.w} x={x} days={p.days} />, x.d?.orders ?? '–', <Tag key="t" tone={STATE[x.state].tone}>{STATE[x.state].word}</Tag>, <span key="a">{act(x)}</span>] }))} /> : <p className="ads-sub">It runs in no other place now.</p>}</Card>
      <Card header="Blocked already" headingLevel={3}>{detail.blockedIn.length ? <SummaryTable label="Blocked in" density="roomy" stackOnPhone columns={['Campaign', 'Block', 'By', '']} widths={[undefined, '24%', '18%', '104px']} align={[undefined, undefined, undefined, 'right']} rows={detail.blockedIn.map((x, i) => ({ id: `${i}:${x.rowId ?? ''}`, cells: [<Place key="p" campaign={x.campaign} adGroup={x.adGroup} />, <span key="b" className="ads-two-line ads-h-long"><b>{matchSaid(x.match).replace(/^./, (c) => c.toUpperCase())}</b>{x.state !== 'NEGATED' && <em>{x.state === 'NOT_AT_AMAZON' ? 'Amazon never took it: it stops nothing' : 'switched off: it stops nothing'}</em>}</span>, ownerWord(x.owner), x.rowId && x.rowId !== p.id ? <Button key="o" size="sm" onClick={() => p.onOpen(x.rowId!)}>Open</Button> : ''] }))} /> : <p className="ads-sub">No block stops it anywhere.</p>}</Card>
    </div>
  )
}

export function HistoryTab({ items, error, again, extra = [], onBack, held, t, busy }: { items: HistoryItem[] | null; error: string | null; again: () => void; extra?: TimelineStep[]; onBack: (it: HistoryItem) => void; held: string | null; t: WasteTasks; busy: string | null }) {
  const steps = useMemo((): TimelineStep[] => [...extra, ...linesOf(items ?? []).map((l): TimelineStep => ({ key: l.key, at: l.at, tone: l.tone, label: l.label, detail: l.detail ?? undefined, ...(l.held === '' ? {} : { action: <Button size="xs" heldReason={l.held === null ? held ?? (busy === l.key ? 'One moment…' : null) : `It cannot go back: ${l.held.replace(/^./, (c) => c.toLowerCase())}`} onClick={() => onBack(l.item)}><Undo2 size={12} aria-hidden /> Take back</Button> }) }))], [items, extra, held, busy, onBack])
  if (error) return <NotRead what="The history" onRetry={again}>{error}</NotRead>
  if (!items) return <ReadingRows label="the history" />
  return <div className="ads-col ads-gap"><News t={t} />{steps.length ? <Timeline label="History" steps={steps} /> : <p className="ads-sub">Nothing happened with it in the last 90 days.</p>}</div>
}
