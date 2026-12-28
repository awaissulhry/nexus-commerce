'use client'

/** What works: did the changes of Nexus help, and what did we learn? Lessons, the switch that takes back what made it worse, and the tests that are planned. */
import { useState } from 'react'
import { CircleHelp, FlaskConical, ThumbsDown, ThumbsUp, Undo2 } from 'lucide-react'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { AdsRoom, AdsRoomHelper } from '@nexus/shared/ads-room'
import type { AdsTodayStep } from '@nexus/shared/ads-today'
import type { AdsWorkLesson, AdsWorks } from '@nexus/shared/ads-works'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Listbox } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, AdsPage, marketName, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead, ReadingLines } from '../../_parts/states'
import { StepIs, StepPick } from '../../_today/Step'
import { useAddress } from '../../_today/useAddress'
import { listOf, plural } from '../../_today/values'
import { count } from '../../campaigns/_manager/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { wordsOf } from '../../rules-automation/control-room/_room/lines'
import { saveStep } from '../../rules-automation/control-room/_room/saves'
import { closedWords, SAYS } from '../../rules-automation/control-room/_room/model'
import { BackWindow, StopWindow } from './windows'
import { earlyWords, enoughWords, helperOf, lessonName, lessonSays, makerName, marketsOf, moreHref, stopHeld, TESTS, VERDICT } from './model'
import './works.css'

const DAYS = [{ value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '365', label: 'Last year' }], JUDGE = 'engine:auto-undo'
type Only = 'better' | 'same' | 'worse'
const HAS: Readonly<Record<Only, (l: AdsWorkLesson) => boolean>> = { better: (l) => l.verdict === 'helps', same: (l) => l.verdict === 'little', worse: (l) => l.verdict === 'worse' }
const last4weeks = () => { const end = Date.now() - 86_400_000, d = (n: number) => new Date(n).toISOString().slice(0, 10); return { from: d(end - 27 * 86_400_000), to: d(end) } }

export function WhatWorks() {
  const [q, put] = useAddress(), where = useWhere(), days = DAYS.some((d) => d.value === q.get('days')) ? q.get('days')! : '30', onAmazon = !where.ready || where.has('AMAZON'), markets = marketsOf(where.choice), only = (['better', 'same', 'worse'] as const).find((x) => x === q.get('only')) ?? null, win = q.get('win')
  const read = useRead<AdsWorks>(where.ready && onAmazon ? `works?${new URLSearchParams({ days, ...(markets ? { markets: markets.join(',') } : {}) })}` : null), room = useRead<AdsRoom>(onAmazon ? 'room/helpers' : null), [weeks] = useState(last4weeks), orders = useRead<AdsPlacesSummary>(where.ready && onAmazon ? `places/summary?${new URLSearchParams({ ...where.query, ...weeks, channels: 'amazon' })}` : null)
  const mayRules = usePermission('ads.automation.manage'), mayAds = usePermission('ads.campaigns.manage'), w = read.data, judge = room.data?.helpers.find((h) => h.id === JUDGE) ?? null, [stop, setStop] = useState<{ l: AdsWorkLesson; h: AdsRoomHelper } | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const total = w ? w.counts.better + w.counts.same + w.counts.worse : 0, list = (w?.lessons ?? []).filter((l) => !only || HAS[only](l)), tile = (id: Only) => ({ active: only === id, onClick: () => put({ only: only === id ? null : id }) }), sold = orders.data?.channels.find((c) => c.channel === 'AMAZON')?.numbers.orders ?? null
  const move = async (to: AdsTodayStep) => { if (!judge) return; setBusy(true); setBad(wordsOf(await saveStep(judge, judge.step, to))); setBusy(false); void room.again() }
  return (
    <AdsPage where title="What works" subtitle="Did it help, and what did we learn from it." actions={<Listbox size="sm" ariaLabel="Days" value={days} onChange={(v) => put({ days: v === '30' ? null : String(v) })} options={DAYS} />}>
      {!onAmazon ? <Card title="eBay is not judged yet" sub="eBay tells its sales up to 30 days late, so a before and after says little."><p><b>Planned:</b> the judge for eBay rates, 30 days after a change.</p><div><Button size="sm" onClick={() => where.set({ channels: ['amazon'], places: null })}>Show Amazon</Button></div></Card>
        : read.error && !w ? <NotRead what="The results" onRetry={() => void read.again()}>{read.error}</NotRead> : !w ? <ReadingLines rows={8} label="the results" /> : <>
          <Tiles minTileWidth={180} metrics={[
            { label: 'Changes judged', value: count(total), accent: 'var(--nds-primary)', hint: `that Nexus made alone on Amazon${markets ? `, ${listOf(markets.map((m) => marketName(m)))}` : ''}`, onClick: () => put({ only: null }) }, { label: 'Better', value: count(w.counts.better), accent: 'var(--nds-success)', hint: total ? `${Math.round((w.counts.better / total) * 100)} of 100 helped` : 'None yet', ...tile('better') },
            { label: 'The same', value: count(w.counts.same), accent: 'var(--nds-text-3)', hint: 'No difference that we can see', ...tile('same') }, { label: 'Worse', value: count(w.counts.worse), accent: 'var(--nds-danger)', hint: 'More cost or fewer sales after it', ...tile('worse') },
          ]} />
          {!total && <Banner tone="info" title="Too early to say">Nexus needs three full days after a change, and 10 cases of one kind, before it writes a lesson.{w.counts.few ? ` ${plural(w.counts.few, 'change')} had too few numbers.` : ' It judges only what a helper changed alone.'}</Banner>}
          <section className="ads-card ads-w-undo"><span className="ic"><Undo2 size={20} aria-hidden /></span>
            <div className="t"><h3>Take back what made it worse</h3><p>{!judge ? (room.error ? 'Its switch could not be read.' : 'Reading its switch…') : SAYS[judge.step]}. {w.worse.length ? <><b>{plural(w.worse.length, 'change')}</b> made it worse and still {w.worse.length === 1 ? 'stands' : 'stand'}.</> : 'No change that made it worse still stands.'}</p>{bad && <p className="ads-w-bad" role="alert">Not saved. {bad}</p>}</div>
            {judge && (mayRules ? <StepPick value={judge.step} onChange={(s) => void move(s)} busy={busy} name="Take back what made it worse" width={150} held={{ AUTO: closedWords(judge.closed, judge)?.why ?? 'Planned: it needs its own yes of an owner' }} /> : <StepIs step={judge.step} />)}
            {w.worse.length > 0 && <Button variant="tonal" onClick={() => put({ win: 'back' }, true)}>Look at {w.worse.length === 1 ? 'it' : `the ${w.worse.length}`}…</Button>}</section>
          <Card title="Lessons" sub="One card for each kind of change and its helper, from 10 cases on. The first answer comes about a week after the change." right={only ? <Button size="sm" onClick={() => put({ only: null })}>Show all</Button> : undefined}>
            {list.length ? <div className="ads-w-lessons">{list.map((l) => { const h = helperOf(l, room.data?.helpers ?? null); return <Lesson key={l.id} l={l} h={h} held={stopHeld(l, h, mayRules)} onStop={() => h && setStop({ l, h })} /> })}</div> : <p className="ads-sub">{only ? 'No lesson of this kind.' : 'No kind of change has 10 cases here yet. Choose more markets or more days to learn from all of them.'}</p>}
            {w.early.length > 0 && <p className="ads-w-early"><CircleHelp size={14} aria-hidden /><span><b>Too early to say, under 10 cases:</b> {earlyWords(w.early)}. Hourly plans change all day, so a single change of them is not judged. eBay is not judged yet.</span></p>}
          </Card>
          <Card title="Tests" sub="A test proves more than a before and after: one thing changes, and all helpers stay away. Nexus cannot run one yet." right={<Tag>Planned</Tag>}>
            <div className="ads-w-tests">{TESTS.map((t) => { const e = enoughWords(sold, t.need); return <article key={t.id}><header><FlaskConical size={16} aria-hidden /><b>{t.q}</b></header><p>{t.how}</p><p className="ads-sub">{t.weeks} weeks. Enough orders? <Tag tone={e.ok ? 'positive' : e.ok === null ? 'neutral' : 'warning'}>{e.ok ? 'Yes' : e.ok === null ? 'Not known' : 'Not yet'}</Tag> {e.ok !== null && e.word}</p></article> })}</div>
          </Card>
        </>}
      {win === 'back' && w && w.worse.length > 0 && <BackWindow list={w.worse} held={mayAds ? null : 'Needs the permission to change campaigns'} onClose={() => put({ win: null })} onChanged={() => void read.again()} />}
      {stop && <StopWindow {...stop} onClose={() => setStop(null)} onChanged={() => { void room.again() }} />}
    </AdsPage>
  )
}
function Lesson({ l, h, held, onStop }: { l: AdsWorkLesson; h: AdsRoomHelper | null; held: string | null; onStop: () => void }) {
  const v = VERDICT[l.verdict], words = `${l.better} better, ${l.same} the same, ${l.worse} worse`
  return (
    <article data-v={l.verdict}><header><h4>{lessonName(l)}</h4><Tag tone={v.tone}>{v.word}</Tag></header>
      <p><b>{l.n} times.</b> {words}.</p>
      <StageBar label={`${lessonName(l)}: ${words}`} variant="meter" words={<span />} wordsText={words} segments={[{ id: 'b', label: 'better', value: l.better, tone: 'good' }, { id: 's', label: 'the same', value: l.same, tone: 'neutral' }, { id: 'w', label: 'worse', value: l.worse, tone: 'bad' }]} />
      <p className="say">{lessonSays(l)}</p>
      <p className="by">{l.markets.length ? `${listOf(l.markets.map((m) => marketName(m)))} · ` : ''}{h ? <AdsLink className="ads-link" href={moreHref(h)}>{makerName(l.maker)}</AdsLink> : makerName(l.maker)}{h ? <> <StepIs step={h.step} /></> : ''}</p>
      <footer>{h && <Button size="sm" variant={l.verdict === 'helps' ? 'tonal' : 'secondary'} asChild><AdsLink href={moreHref(h)} aria-label={`Do more: the limits of ${makerName(l.maker)}`}><ThumbsUp size={13} aria-hidden /> Do more…</AdsLink></Button>}<Button size="sm" variant={l.verdict === 'worse' ? 'tonal' : 'secondary'} heldReason={held ?? undefined} onClick={onStop}><ThumbsDown size={13} aria-hidden /> Stop doing this…</Button></footer>
    </article>
  )
}
