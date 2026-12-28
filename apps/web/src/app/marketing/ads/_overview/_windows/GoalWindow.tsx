'use client'

/**
 * One goal for all my ads: pick how much of a sale the ads may cost, read what would change, say yes to all or to some. The bids
 * come from the ideas of Nexus for that goal; nothing happens before the yes, and all of it is one press.
 */
import { useMemo, useState } from 'react'
import { Check, Scale, Sprout, TrendingUp } from 'lucide-react'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { Modal } from '@/design-system/components'
import { Button, Checkbox, RadioCard } from '@/design-system/primitives'
import { allFailed, Review, type Results } from '../../_parts/money/Review'
import { euro, euro0, many, pct } from '../../_parts/money/format'
import { newPress, pressIn, sendPress, stopAll } from '../../_parts/press'
import { OwnNumber } from '../../_parts/OwnNumber'
import { NotRead, ReadingLines } from '../../_parts/states'
import { sideBySide } from '../../_parts/words'
import { secondsLeft, waitWords, type Queued } from '../../_parts/stopTime'
import { plainWords } from '../../_shared/serverWords'
import { keywordWords } from '../../campaigns/_manager/levels'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { Table } from '../../_parts/money/Fit'
import { seesSpend } from '../../campaigns/_manager/overview'
import { goalLine, leavesWords } from '../../_shared/leaves'
import { goalsClosed } from '../../_shared/ownNumber'
import { NEEDS_LEAVES, NEEDS_MONEY } from '../../_shared/whole'
import { bidsSaid, GOALS, goalTarget, leavesOf, leftOutWords, linesOfGoal, losingOf, type BidStayed, type GoalId, type GoalLine, type IdeasAnswer } from '../_model/goal'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const ICON = { earn: <Sprout size={18} aria-hidden />, balance: <Scale size={18} aria-hidden />, grow: <TrendingUp size={18} aria-hidden /> }, FIRST = 12
export function GoalWindow({ summary, held, onClose }: { summary: AdsPlacesSummary | null; held: string | null; onClose: () => void }) {
  const boxes = useBoxes(), [g, setG] = useState<GoalId>('balance'), leaves = summary ? leavesOf(summary) : null, losing = summary ? losingOf(summary) : [], shut = goalsClosed(leaves, { markets: summary?.shop.profit?.places?.length }), [own, setOwn] = useState<number | null>(null), [sure, setSure] = useState(false), blind = !summary?.shop.sums.length || (summary.shop.profit && summary.shop.profit.sums.every((x) => x.leavesPct !== undefined)) ? null : seesSpend(summary) ? NEEDS_LEAVES : NEEDS_MONEY, goal = GOALS.find((x) => x.id === g)!, target = shut ? own : goalTarget(leaves, g), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [all, setAll] = useState(false), [go, setGo] = useState(false), [queue, setQueue] = useState<Queued[]>([])
  const read = useRead<IdeasAnswer>(target == null ? null : `recommendations?targetAcos=${(target / 100).toFixed(4)}`, { keep: false }), lines = useMemo(() => (read.data ? linesOfGoal(read.data) : []), [read.data]), on = lines.filter((l) => !off.has(l.id)), down = on.filter((l) => l.nextCents < l.nowCents).length, sum = (f: (l: GoalLine) => number) => { const by = new Map<string, number>(); for (const l of on) by.set(l.currency, (by.get(l.currency) ?? 0) + f(l)); return sideBySide([...by].map(([c, v]) => euro0(v, c))) }
  const send = async (): Promise<Results> => {
    const press = newPress(), ids = on.map((l) => l.id), a = await sendPress('/api/advertising/recommendations/apply', { kind: 'bid', payload: { changes: on.map((l) => ({ targetId: l.targetId, proposedBidCents: l.nextCents })) }, ...press }, press).catch(() => null)
    if (!a) return allFailed(ids, 'Nexus did not answer. Look at the change log before you send it again.')
    if (a.known) return Object.fromEntries(ids.map((id) => [id, a.known!]))
    const b = a.body as { ok?: boolean; error?: string; result?: { applied?: number; stayed?: BidStayed[] } } | null, p = pressIn(a.body)
    if (a.status >= 400 || !b?.ok) return allFailed(ids, plainWords(b?.error) || 'Nexus did not take it.')
    if (p?.stopped) return allFailed(ids, p.why ?? 'Stopped. Nothing was sent')
    if (p?.stopAt) setQueue([{ queueId: `press:${p.pressId}`, pressId: p.pressId, stopAt: p.stopAt }])
    emitAdsChange('ads.bid.changed')
    const words = p?.stopAt ? `Goes in ${waitWords(secondsLeft(p.stopAt, Date.now()))}` : 'On its way to Amazon'
    return bidsSaid(on, b.result ?? {}, words)
  }
  if (go) return <Review size={'xl ads-m-top' as 'xl'} atOnce title={`${shut ? 'Your own number' : goal.title}: change ${many(on.length, 'bid')}`} saveLabel={`Yes to ${on.length}`} summary={`They wait ${waitWords()} before they go to Amazon.`} changes={on.map((l) => ({ id: l.id, where: keywordWords(l.name), what: 'Bid', now: euro(l.nowCents, l.currency), next: euro(l.nextCents, l.currency) }))} send={send} queued={queue} stopOnly
    back={queue.length ? async (went) => { const s = [...(await stopAll(queue)).values()][0]; emitAdsChange('ads.bid.changed'); return Object.fromEntries(went.map((id) => [id, s?.ok ? { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' } : { ok: false, words: s?.words ?? 'It has gone already. Take it back in the change log' }])) } : null} onClose={onClose} />
  const why = held ?? (blind ? blind : boxes.why ? boxes.why : target == null ? (shut ? 'Type a number of your own' : 'What your products earn is not known') : shut && !sure ? 'Tick the box first' : !read.data ? 'Reading what would change' : on.length ? null : 'Nothing is picked')
  return (
    <BoxesOf boxes={boxes}><Modal open onClose={onClose} size="xl" title="One goal for all my ads" subtitle="Pick a goal. Nexus shows what would change. Nothing happens before your yes." footer={<><span className="ads-sub">Only campaigns that Nexus may change.{read.data && leftOutWords(read.data) && ` ${leftOutWords(read.data)}`}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={() => setGo(true)}><Check size={14} aria-hidden /> Yes to {on.length}</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-three">{GOALS.map((x) => <RadioCard key={x.id} name="goal" disabled={shut !== null} checked={!shut && g === x.id} selected={!shut && g === x.id} onChange={() => { setG(x.id); setOff(new Set()); setAll(false) }} leading={ICON[x.id]} title={x.title} description={`${x.text}${goalTarget(leaves, x.id) === null ? '' : ` ACoS up to ${goalTarget(leaves, x.id)}%.`}`} />)}</div>
        {shut && <OwnNumber why={shut} losing={losing} value={own} onChange={(n) => { setOwn(n); setSure(false); setOff(new Set()); setAll(false) }} sure={sure} onSure={setSure} />}
        {shut && target == null ? null : target == null ? <p className="ads-check warn"><span><b>{blind ? `${blind}.` : 'Nexus cannot count this yet.'}</b> {blind ? ['A goal is a part of what your products earn.', ...losing].join(' ') : summary ? 'It must know what your products earn: enter their costs first.' : 'The numbers of the page are still read.'}</span></p>
          : read.error && !read.data ? <NotRead what="What would change" onRetry={() => void read.again()}>Nothing was changed.</NotRead> : !read.data ? <ReadingLines rows={6} label="what would change" /> : <>
            <div className="ads-live"><section><h4>What would change</h4><p className="say">{on.length ? <><b>{many(on.length, 'bid')}</b>: {down} down, {on.length - down} up. In 30 days these keywords cost <b>{sum((l) => l.spendCents)}</b> and sold <b>{sum((l) => l.salesCents)}</b>.</> : 'Nothing: every bid fits this goal, or it waits for more clicks.'}</p><p className="ads-small ads-muted">{leavesWords(leaves!)} {goalLine(target, leaves)}{!shut && losing.length > 0 && ` ${losing.join(' ')}`} How much more or less it will cost, Nexus does not say: that is not counted yet. Each campaign with a goal of its own would then follow this one for these bids only.</p></section></div>
            {lines.length > 0 && <Table label="Changes" density="roomy" stackOnPhone columns={['Pick', 'Keyword', 'Bid', 'Why', 'Cost, 30 days']} widths={['52px', '32%', '19%', '33%', '14%']} align={[undefined, undefined, 'right', undefined, 'right']} rows={lines.slice(0, all ? 100 : FIRST).map((l) => ({ id: l.id, cells: [<Checkbox key="c" checked={!off.has(l.id)} aria-label={`Pick ${l.name}`} onChange={() => setOff((o) => { const n = new Set(o); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n })} />, <span key="n" className="ads-two-line"><b>{keywordWords(l.name)}</b><em>{l.match}</em></span>, <span key="b" className="ads-num">{euro(l.nowCents, l.currency)} → <b>{euro(l.nextCents, l.currency)}</b></span>, l.salesCents ? `ACoS ${pct(l.acos)}, the goal is ${pct(target)}` : `${many(l.clicks, 'click')}, no sale`, euro0(l.spendCents, l.currency)] }))} />}
            {lines.length > FIRST && !all && <span><Button size="sm" variant="link" onClick={() => setAll(true)}>Show all {lines.length}</Button></span>}</>}
      </div>
    </Modal></BoxesOf>
  )
}
