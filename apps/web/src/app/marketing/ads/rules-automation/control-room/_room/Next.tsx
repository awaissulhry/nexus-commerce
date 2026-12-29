'use client'

/** Tab Next 24 hours: how many changes in which hour, what the plans will do, and who looks when. */
import { useMemo, useState } from 'react'
import { Clock } from 'lucide-react'
import { nowOf, type AdsRoom, type AdsRoomHelper, type AdsRoomNext } from '@nexus/shared/ads-room'
import { DayBars } from '@/design-system/charts/day-bars'
import { Banner } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { Card } from '../../../_parts/Card'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { Table } from '../../../_parts/Table'
import { plainWords } from '../../../_shared/serverWords'
import { listOf, plural } from '../../../_today/values'
import { count } from '../../../campaigns/_manager/format'
import { useRead } from '../../dayparting/_data/api'
import { nameOf } from './model'
import { atWords, holdWords, lookRows, notesOf, together, whatWords, whoWords } from './next'

const SHOWN = 12
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** `amazon`, `ebay`: chosen in the bar "Where". What is planned for an hour is of Amazon alone. */
export function Next({ room, list, amazon, ebay, onOpen }: { room: AdsRoom | null; list: readonly AdsRoomHelper[] | null; amazon: boolean; ebay: boolean; onOpen: (id: string) => void }) {
  const read = useRead<AdsRoomNext>('room/next', { every: 300_000 }), n = read.data, [who, setWho] = useState('can'), [all, setAll] = useState(false)
  const lines = useMemo(() => (n ? together(n.lines) : []), [n]), rows = useMemo(() => (n && list && room ? lookRows(list, n.looks, (h) => nowOf(h, h.step, room[h.channel])) : []), [n, list, room]), can = rows.filter((r) => r.can), shown = who === 'can' ? can : rows
  if (read.error && !n) return <NotRead what="The next 24 hours" onRetry={() => void read.again()}>The plans go on as before. {read.error}</NotRead>
  if (!n) return <ReadingLines rows={8} label="the next 24 hours" />
  const held = room && [amazon ? holdWords('Amazon', room.amazon) : null, ebay ? holdWords('eBay', room.ebay) : null].filter((x): x is string => !!x), sum = n.hours.reduce((s, h) => s + h.n, 0), top = lines.find((l) => l.noCap && l.kind !== 'rules'), first = all ? lines : lines.slice(0, SHOWN), windowed = (id: string) => /^(rule|ebay|engine):/.test(id)
  return (
    <>
      {n.unread.length > 0 && <NotRead what={cap(listOf(n.unread))} onRetry={() => void read.again()}>They are missing below. This does not mean that they do nothing.</NotRead>}
      {held && held.length > 0 && <Banner tone="warning" title={listOf(held)}>{held.some((h) => h.startsWith('Amazon')) ? 'Nothing below changes your Amazon ads by itself, except bids that go down. This is what the plans would do.' : 'The rules of eBay change nothing by themselves now.'}</Banner>}
      {!amazon ? <Card title="No plan by the hour on eBay" sub="eBay tells its numbers by the day, so nothing is planned for an hour there."><p className="ads-sub">Its rules look by their own clock: see below.</p></Card> : <Card title={sum ? `About ${count(sum)} ${sum === 1 ? 'change' : 'changes'} in the next 24 hours` : 'No plan changes anything in the next 24 hours'} sub={`Plans know their hour. Rules can only guess: they look first, then decide. ${n.timezone === 'Europe/Rome' ? 'Times are Rome time.' : `Times are of ${n.timezone.split('/').at(-1)!.replace('_', ' ')}.`}`}>
        {sum > 0 && <DayBars label="Changes planned, next 24 hours" height={120} start={`now ${atWords(n.hours[0]!.at, n.at, n.timezone)}`} end={atWords(n.hours.at(-1)!.at, n.at, n.timezone).toLowerCase()} labels={{ idle: 'Point at an hour to see its changes', idleTouch: 'Tap an hour to see its changes' }} days={n.hours.map((h) => ({ id: h.at, value: h.n, label: `${cap(atWords(h.at, n.at, n.timezone))}: ${h.n ? `about ${plural(h.n, 'change')}` : 'nothing planned'}` }))} />}
        {first.length > 0 && <Table label="Next 24 hours" density="roomy" stackOnPhone columns={['When', 'Who', 'What', 'Note', 'Campaigns', '']} widths={['14%', '14%', '32%', '21%', '10%', '9%']} align={[undefined, undefined, undefined, undefined, 'right', 'right']} rows={first.map((l) => { const notes = notesOf(l, n.at, n.timezone); return { id: l.id, cells: [<b key="b">{atWords(l.at, n.at, n.timezone)}</b>, <Tag key="t" tone="info">{whoWords(l)}</Tag>, <span key="w" className="ads-wraps">{whatWords(l)}</span>, notes.length ? <span key="n" className="ads-row tight">{notes.map((x) => <Tag key={x.words} tone={x.tone}>{x.words}</Tag>)}</span> : '', l.kind === 'rules' ? <span key="r" className="ads-muted">Not known</span> : count(l.n), <Button key="o" size="sm" asChild><AdsLink href={l.href}>Open</AdsLink></Button>] } })} />}
        {lines.length > first.length && <div><Button size="sm" onClick={() => setAll(true)}>Show {lines.length - first.length} more</Button></div>}
        {top && <p className="ads-check warn"><Clock size={14} aria-hidden /><span>{cap(atWords(top.at, n.at, n.timezone))} a level begins that has no highest click price ({top.name}). Then only the limit of Amazon counts.</span></p>}
      </Card>}
      <Card title="Who looks when" sub="When each helper looks, not what it will decide." right={<SegmentedControl size="sm" ariaLabel="Which helpers" value={who} onChange={setWho} options={[{ value: 'can', label: `Can change ads now ${can.length}` }, { value: 'all', label: `All ${rows.length}` }]} />}>
        {shown.length ? <Table narrow label="Who looks when" density="roomy" stackOnPhone columns={['Helper', 'It looks', 'Can it change ads now?', 'Looks in 24 hours', 'Next']} widths={['26%', '19%', '27%', '12%', '16%']} align={[undefined, undefined, undefined, 'right', 'right']} rows={shown.map((r) => ({ id: r.h.id, cells: [
          windowed(r.h.id) ? <Button key="n" variant="link" inline wrap onClick={() => onOpen(r.h.id)}>{nameOf(r.h)}</Button> : nameOf(r.h), cap(plainWords(r.looks.every ?? '') || r.looks.every || 'Not known'), <span key="c" className="ads-two-line ads-wraps"><span><Tag tone={r.can ? 'positive' : 'neutral'}>{r.answer}</Tag></span>{r.why && <em>{r.why}</em>}</span>, r.looks.fires === null ? 'Not known' : count(r.looks.fires), r.looks.next ? atWords(r.looks.next, n.at, n.timezone) : 'Not known'] }))} /> : <p className="ads-sub">No helper can change your ads by itself now.</p>}
      </Card>
    </>
  )
}
