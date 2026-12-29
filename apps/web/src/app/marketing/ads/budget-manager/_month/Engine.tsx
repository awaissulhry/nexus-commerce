'use client'

/** Do the two helpers work for real, what do they do at their next look, and how the page works. */
import { useState } from 'react'
import type { AdsMonthAnswer, AdsNextLook } from '@nexus/shared/ads-month'
import { Banner, Modal } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import type { Where } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { euro, euro0, many } from '../../_parts/money/format'
import { NotRead, ReadingLines } from '../../_parts/states'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { hourWords } from '../_parts'
import { countLook, daysWords, DOES, ENGINE, marketSays, nothingToDo } from '../_model/engine'
import { dayWords, lineOf, monthName } from '../_model/month'
import { Swap } from '../../_parts/Swap'

export function EngineLine({ m, where, open, market, onLook }: { m: AdsMonthAnswer; where: Where; held: string | null; open: boolean; market: string | null; onLook: (on: boolean) => void }) {
  const look = useRead<AdsNextLook>('money-pages/month/next-look', { every: 300_000 }), [word, , tone] = ENGINE[m.engine.state], means = ENGINE[m.engine.state][1]
  const mine = new Set(m.rows.filter((r) => where.has(r.channel, r.market)).map((r) => r.place)), c = look.data ? countLook(look.data, mine) : null, next = hourWords(m.engine.nextLookAt), works = m.engine.state === 'on'
  // The two helpers are of Amazon. With only eBay chosen their state says nothing about these months.
  if (where.only('ebay')) return <div className="ads-m-engine"><Tag>Not on eBay</Tag><span>“Keep the pace” and “Stop at the limit” work on Amazon. When the month of one eBay market is spent, all eBay rules of Nexus stop. The ads go on until you stop them.</span></div>
  const say = !c ? (look.error ? 'What comes next could not be read' : 'Reading what comes next') : nothingToDo(c) ? <>{next && <>Next look <b>{next}</b>: </>}nothing to change here</>
    : <>{next && <>Next look <b>{next}</b>: </>}<b>{c.down}</b> {c.down === 1 ? 'budget goes' : 'budgets go'} down, <b>{c.up}</b> {c.up === 1 ? 'goes' : 'go'} up, <b>{c.refused}</b> {c.refused === 1 ? 'is' : 'are'} not sent, <b>{c.stops}</b> {c.stops === 1 ? 'market stops' : 'markets stop'}{c.pauses > 0 && <>, <b>{c.pauses}</b> {c.pauses === 1 ? 'campaign is' : 'campaigns are'} paused</>}</>
  return <>
    <div className="ads-m-engine"><span title={m.engine.why ?? undefined}><Tag tone={tone}>{word}</Tag></span><span>{works ? daysWords(m, hourWords(m.engine.lastLookAt)) : means}</span><span className="ads-grow" />{works && <span>{say}</span>}<Button size="sm" onClick={() => onLook(true)}><Swap now={works ? 'Look at it…' : 'What it would do…'} all={['Look at it…', 'What it would do…']} /></Button></div>
    {open && <NextWindow m={m} read={look} first={market} onClose={() => onLook(false)} />}
  </>
}

function NextWindow({ m, read, first, onClose }: { m: AdsMonthAnswer; read: { data: AdsNextLook | null; error: string | null; again: () => Promise<void> }; first: string | null; onClose: () => void }) {
  const rows = m.rows.filter((r) => r.channel === 'AMAZON' && !r.tag), [place, setPlace] = useState(rows.find((r) => r.id === first || r.market === first)?.id ?? read.data?.markets.find((x) => x.acts)?.place ?? rows[0]?.id ?? ''), [show, setShow] = useState('all')
  const row = rows.find((r) => r.id === place), it = read.data?.markets.find((x) => x.place === place) ?? null, lines = it?.lines ?? [], n = (d: string) => lines.filter((l) => l.does === d).length, sent = n('down') + n('up'), closed = n('closed') + n('brain') + n('person')
  const shown = lines.filter((l) => show === 'all' || (show === 'go' ? l.does === 'down' || l.does === 'up' : show === 'closed' ? ['closed', 'brain', 'person'].includes(l.does) : l.does === show)), at = hourWords(m.engine.nextLookAt), over = row ? lineOf(row, {}, m).look : null
  return (
    <Modal open onClose={onClose} size="xxl" title={m.engine.state === 'on' && at ? `What the helpers do at ${at}` : 'What the helpers would do'} subtitle={row ? marketSays(it, row.name, row.channel, over?.overCents ?? null) : 'No market of Amazon is here.'}
      footer={<><span className="ads-sub">On eBay there is no “Keep the pace”.</span><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-row"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Market" value={place} onChange={(v) => { setPlace(v); setShow('all') }} options={rows.map((r) => ({ value: r.id, label: r.name }))} />{lines.length > 0 && <SegmentedControl size="sm" overflow="scroll" ariaLabel="Which campaigns" value={show} onChange={setShow} options={[{ value: 'all', label: `All ${lines.length}` }, { value: 'go', label: `Sent ${sent}` }, { value: 'refused', label: `Not sent ${n('refused')}` }, { value: 'closed', label: `Closed ${closed}` }]} />}</div>
        {m.engine.state !== 'on' && <Banner tone="info" title={ENGINE[m.engine.state][0]}>{ENGINE[m.engine.state][1]}</Banner>}
        {read.error && !read.data ? <NotRead what="The next look" onRetry={() => void read.again()}>The helpers work as before.</NotRead> : !read.data ? <ReadingLines rows={6} label="the next look" /> : <>
          {it && it.stops > 0 && <Banner tone="warning" title={`${row?.name}: ${many(it.stops, 'campaign')} ${it.stops === 1 ? 'gets' : 'get'} very low bids`}>Its money of {monthName(m.month)} is spent.{it.pauses ? '' : ' Nothing is paused.'}</Banner>}
          {it && !!it.pauses && <Banner tone="warning" title={`${row?.name}: ${many(it.pauses, 'campaign')} ${it.pauses === 1 ? 'is' : 'are'} paused`}>Very low bids do not stop Sponsored Brands, and Display that pays for views. Nexus switches {it.pauses === 1 ? 'it' : 'them'} on again on the 1st, or when you raise the limit.</Banner>}
          {it && it.givesBack > 0 && <Banner tone="info" title={`${row?.name}: ${many(it.givesBack, 'campaign')} ${it.givesBack === 1 ? 'gets' : 'get'} the bids back`}>The market is under its limit again.</Banner>}
          {n('refused') > 0 && <Banner tone="warning" title={`${many(n('refused'), 'change')} will not be sent`}>They go further than a budget may move in one day. Nexus then sends nothing, also not the part that is allowed. {over?.emptyDay ? `So ${row?.name} is not slow enough, and the money ends about ${dayWords(m.month, over.emptyDay)}. ` : ''}<b>Planned</b>: go down step by step, a part each day.</Banner>}
          {lines.length > 0 ? <Table label="Next look" density="roomy" stackOnPhone columns={['Campaign', `Spent in ${monthName(m.month)}`, 'Budget now', 'It wants', 'What happens', 'Why']} widths={['27%', '13%', '11%', '10%', '12%', '27%']} align={[undefined, 'right', 'right', 'right', undefined, 'left']}
            rows={shown.map((l) => ({ id: l.id, tone: l.does === 'closed' || l.does === 'same' ? 'muted' as const : undefined, cells: [<b key="b">{l.name}</b>, euro0(l.spendCents, it!.currency), euro(l.budgetCents, it!.currency), <b key="n">{euro(l.nextCents, it!.currency)}</b>, <Tag key="t" tone={DOES[l.does][1]}>{DOES[l.does][0]}</Tag>, l.why] }))} />
            : <p className="ads-sub">No campaign changes here at the next look.</p>}
        </>}
      </div>
    </Modal>
  )
}

const FAQ: ReadonlyArray<readonly [string, string]> = [
  ['What is this page for?', 'One budget for each market and month. You see every day if it fits. Two helpers keep to it when you want.'],
  ['Does Nexus really change something now?', 'The line on top always says what the helpers may do now. All its words stand below.'],
  ['How does “Keep the pace” share the money?', 'It acts only when the month would go over. It takes the money that is left and the days that are left. Each campaign gets its part, by its part of the spend. So most budgets go down, and some go up. Never past your lowest and highest. A change over −30% or +50% (or €10) in one day is not sent at all: the old budget stays.'],
  ['What does “Stop at the limit” do?', 'All bids of the market go very low, to about €0.02. These campaigns are not paused: after a pause an ad must win its place at Amazon again. On the 1st, or when you raise the limit, all bids come back.'],
  ['What does “Pause Brands at the limit” do?', 'Very low bids do not stop Sponsored Brands, and Display that pays for views. So at the limit Nexus pauses them, and only them. On the 1st, or when you raise the limit, Nexus switches on again what it paused itself. What you or Amazon paused stays off. Switch one on yourself, and it stays on for the rest of the month. The switch is in the window of each market.'],
  ['How is the end of the month counted?', 'Spend of all read days, divided by these days, times the days of the month. Today is not counted: Amazon sends it tomorrow morning. A day here is a UTC day.'],
  ['Can I do all by hand?', 'Yes. Set both helpers to Off. Then this page only counts.'],
  ['What is the budget of next month?', 'Press the arrow to the next month. There you set the budget, each helper and the money for each day. “Every month” (planned) will copy them by itself.'],
  ['Two limits for one market?', 'The month budget here, and a limit in Ads settings › Limits. The lower one wins. This page always counts with the lower one and says where it comes from.'],
  ['Where do I see what changed?', 'In the tab “Who moved it”: every budget, from → to, who, why, and the way back.'],
]
export function HelpWindow({ onClose }: { onClose: () => void }) {
  return <Modal open onClose={onClose} size="lg" title="How the Budget Manager works" footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}><div className="ads-m-faq">{FAQ.map(([a, b]) => <div key={a}><b>{a}</b><p>{b}</p></div>)}<div><b>What can the line on top say?</b><Table label="What the line can say" density="roomy" stackOnPhone columns={['It says', 'What it means']} widths={['32%', '68%']} align={[undefined, 'left']} rows={Object.entries(ENGINE).map(([k, [w, t, tone]]) => ({ id: k, cells: [<Tag key="a" tone={tone}>{w}</Tag>, t] }))} /></div></div></Modal>
}

/** Nothing sends such a message yet, so the window shows the plan and has no button that saves nothing. */
export function EarlyWindow({ onClose }: { onClose: () => void }) {
  return <Modal open onClose={onClose} size="md" title="Tell me early" subtitle="Before the money is gone, not after." footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}><div className="ads-col ads-gap">
    <Banner tone="info" title="Planned: Nexus does not send these yet">Three of them stand on this page already: what does not fit, how much is used, and a month without a budget.</Banner>
    <ul className="ads-m-names"><li>When a budget will not last the month (with the speed of the last 3 and 7 days)</li><li>When a budget is used up to 80%</li><li>When a month starts without a budget</li><li>Every Monday: how the month goes</li></ul></div></Modal>
}
