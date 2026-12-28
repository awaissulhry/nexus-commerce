'use client'

/** One search where two of our campaigns want the same buyer: who stays, and how the others stop there. And the same for all clear ones at once. */
import { useState } from 'react'
import { Ban } from 'lucide-react'
import type { AdsClash } from '@nexus/shared/ads-insight'
import { Banner, Disclosure, Modal } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, RadioCard, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { LaterSays, SentFoot, sentState } from '../_insight/parts'
import { Table } from '../_parts/Table'
import { Wraps } from '../_parts/Wraps'
import { count, money, percent } from '../campaigns/_manager/format'
import { plural, searches } from '../rules-automation/_searches/words'
import { matchWord } from '../rules-automation/keyword-tracker/bidLines'
import { asleepOf, blockHeld, canStop, changesOf, CLEAR, firstHow, goOf, runningOf, secondOf, stayOf, whyStays, type How } from './clash'
import type { ClashActs } from './useClashActs'

const hrefOf = (id: string) => `/marketing/ads/campaigns/${encodeURIComponent(id)}`, AGAIN: Readonly<Record<How, string>> = { block: 'You open the search again on Negative targeting.', low: 'You raise the bids again on the page of the campaign.' }

export function ClashWindow({ c, t, held, nav, onLeave, onClose }: { c: AdsClash; t: ClashActs; held: string | null; nav?: DetailNav; onLeave: () => void; onClose: () => void }) {
  const [stay, setStay] = useState(c.stay), [how, setHow] = useState<How>(firstHow(c)), [pressed, setPressed] = useState(false), running = runningOf(c), others = goOf(c, stay), asleep = asleepOf(c), n = changesOf(c, stay, how), also = Math.max(0, ...others.map((s) => s.alsoSells)), state = sentState(t, [c.id], pressed), hide = c.secondCents === undefined
  return (
    <DetailModal open onClose={onClose} nav={nav} title={<Wraps>{c.word}</Wraps>} subtitle={`${running.length === 2 ? 'Two' : count(running.length)} of your campaigns want the same buyer. Amazon shows only one of them. Choose who stays.`}
      meta={<><Tag tone={CLEAR[c.clear].tone}>{CLEAR[c.clear].word}</Tag><Tag>{matchWord(c.match)}</Tag>{c.bothTop && <Tag tone="warning">Both want the top</Tag>}{c.product && <Tag>{c.product.name}</Tag>}<Tag>{marketName(c.market)}</Tag><Tag>Last 30 days</Tag></>}
      footer={state !== 'no' ? <SentFoot t={t} ids={[c.id]} state={state} n={n} later={AGAIN[how]} onClose={onClose} />
        : <><Button heldReason={held} onClick={onLeave}>{c.left ? 'Count it again' : 'Leave it so'}</Button><LaterSays>Your ad goes on in “{stayOf(c, stay).campaign.name}”.</LaterSays><span className="ads-grow" /><Button variant="primary" heldReason={held ?? canStop(c)} onClick={() => { setPressed(true); void t.stopSecond([{ c, stay, how }]) }}><Ban size={14} aria-hidden /> Stop {others.length} here</Button></>}>
      <div className="ads-col ads-gap">
        {c.clear === 'unknown' ? <Banner tone="info" title="Leave this one alone">{whyStays(c)}</Banner> : <p className="ads-sub">{whyStays(c)}</p>}
        <Table label="Campaigns" columns={['Who stays', 'Campaign', 'Bid', 'Top', 'Seen', 'Clicks', 'Spend', 'Sales', 'ACoS']} widths={['112px', undefined, '8%', '8%', '9%', '8%', '9%', '9%', '9%']} align={[undefined, undefined, 'right', 'right', 'right', 'right', 'right', 'right', 'right']} rows={running.map((s) => { const on = s.campaign.id === stay; return { id: s.campaign.id, cells: [
          <Button key="b" size="xs" variant={on ? 'success' : undefined} aria-pressed={on} disabled={pressed} onClick={() => setStay(s.campaign.id)}>{on ? 'Stays' : 'Goes'}</Button>, <span key="n" className="ads-two-line ads-i-long"><b><AdsLink className="ads-link" href={hrefOf(s.campaign.id)}>{s.campaign.name}</AdsLink></b><em>{s.portfolio ?? 'No portfolio'}{s.alsoSells > 0 ? `, also sells ${plural(s.alsoSells, 'other product')}` : ''}</em></span>,
          s.bidCents === undefined ? 'Hidden' : money(s.bidCents, c.currency), `+${s.top}%`, count(s.views), count(s.clicks), hide ? 'Hidden' : money(s.spendCents, c.currency), hide ? 'Hidden' : money(s.salesCents, c.currency, true), s.acosPct === undefined ? 'Hidden' : s.acosPct === null ? <span key="a" className="ads-muted">No sale</span> : percent(s.acosPct, 0)] } })} />
        {asleep.length > 0 && <Disclosure summary={`${plural(asleep.length, 'more campaign has', 'more campaigns have')} this word, but ${asleep.length === 1 ? 'it is' : 'they are'} off`}><p className="ads-sub">{asleep.map((s) => s.campaign.name).join(', ')}</p></Disclosure>}
        <h4 className="ads-h">How to stop the {others.length === 1 ? 'other' : 'others'}</h4>
        <div className="ads-two" role="radiogroup" aria-label="How to stop the others">
          <RadioCard name="clash-how" checked={how === 'block'} selected={how === 'block'} disabled={!!blockHeld(c) || pressed} onChange={() => setHow('block')} title={<>Block the search there {firstHow(c) === 'block' && <Tag tone="info">Best</Tag>}</>} description={blockHeld(c) ?? 'Only this exact search is blocked in the other campaigns. All their other words go on.'} />
          <RadioCard name="clash-how" checked={how === 'low'} selected={how === 'low'} disabled={pressed} onChange={() => setHow('low')} title={<>Set the lowest bid there {firstHow(c) === 'low' && <Tag tone="info">Best</Tag>}</>} description="The keyword stays and pays almost nothing. Good when you want to try it again later. A rule or a plan can raise it again." />
        </div>
        {also > 0 && <Banner tone="warning" title="They sell other products too">{how === 'block' ? 'A block hides those products in this search as well.' : 'The lowest bid counts for those products as well.'} Look first if you want that.</Banner>}
      </div>
    </DetailModal>
  )
}

/** All clear ones in one press, each with the way that fits it. */
export function StopAllWindow({ list, t, held, onClose }: { list: readonly AdsClash[]; t: ClashActs; held: string | null; onClose: () => void }) {
  const [rows] = useState(() => list.slice(0, 100)), [pressed, setPressed] = useState(false), ids = rows.map((c) => c.id), state = sentState(t, ids, pressed), n = rows.reduce((x, c) => x + changesOf(c, c.stay, firstHow(c)), 0)
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={`Stop the second campaign in ${plural(rows.length, 'search', 'searches')}?`} subtitle="Only clear ones. “Look first” and “Not known” stay as they are."
      footer={state !== 'no' ? <SentFoot t={t} ids={ids} state={state} n={n} onClose={onClose} /> : <><Button onClick={onClose}>Cancel</Button><LaterSays>Goes to Amazon.</LaterSays><span className="ads-grow" /><Button variant="primary" heldReason={held ?? (rows.length ? null : 'None of them is clear')} onClick={() => { setPressed(true); void t.stopSecond(rows.map((c) => ({ c, stay: c.stay, how: firstHow(c) }))) }}><Ban size={14} aria-hidden /> Stop {rows.length}</Button></>}>
      <div className="ads-col ads-gap">
        {list.length > rows.length && <p className="ads-sub">The first {rows.length} of {searches(list.length)}: do the others after them.</p>}
        <Table narrow label="Clear searches" columns={['Buyers search', 'Stays', 'Goes', 'How', 'It cost']} widths={['24%', '27%', '27%', '12%', '10%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={rows.map((c) => { const go = goOf(c), said = t.acts[c.id]; return { id: c.id, cells: [<span key="w" className="ads-two-line ads-i-long"><b>{c.word}</b><em>{marketName(c.market)}{c.product ? ` · ${c.product.name}` : ''}</em></span>, stayOf(c).campaign.name, `${go[0]?.campaign.name ?? '–'}${go.length > 1 ? `, and ${go.length - 1} more` : ''}`, pressed && !said && state !== 'busy' && state !== 'stopped' ? 'Left out' : firstHow(c) === 'block' ? 'Blocked there' : 'Lowest bid', secondOf(c) === null ? 'Hidden' : money(secondOf(c), c.currency)] } })} />
        <p className="ads-sub">No keyword is deleted. A wide keyword goes on with its other searches; an exact one gets the lowest bid.</p>
      </div>
    </Modal>
  )
}
