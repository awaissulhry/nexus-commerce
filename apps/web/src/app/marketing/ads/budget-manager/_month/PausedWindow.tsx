'use client'

/**
 * What Nexus paused at the month limit, because very low bids do not stop it: each campaign, when it comes back by itself, and one press to bring it back now.
 * "Keep it off after 1 January too" has no way back in Nexus (it lets go of the campaign, and Brands and Display are switched on at Amazon only), so it is asked
 * once before. For one that waits for a person the two buttons are the question itself.
 */
import { useState } from 'react'
import type { AdsMonthRow } from '@nexus/shared/ads-month'
import { Banner, Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { ChannelMark } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { many } from '../../_parts/money/format'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import { dayLong } from './MonthTab'
import { asksWords, dayWords, listWords, pausedLine, placeWords } from '../_model/month'

/** The way back of a campaign that stays off. */
const ONLY_THERE = 'Nexus does not switch it on again. You can do that only at Amazon.'
type What = 'bring-back' | 'keep-off'
/** Pressed, and Nexus had let go of them already. `one`: it was a press on one campaign. */
interface Gone { what: What; one: { id: string; name: string } | null }
type Told = { tone: 'success' | 'danger' | 'info' | 'warning'; title: string; words?: string }
type Done = { items?: Array<{ campaignId: string; name: string; ok: boolean; why: string | null }>; error?: string }
/** `waits`: everything is stopped, so nothing comes back by itself before a person presses Start. */
export function PausedWindow({ rows, held, waits, onChanged, onClose }: { rows: readonly AdsMonthRow[]; held: string | null; waits: boolean; onChanged: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null), [told, setTold] = useState<Told | null>(null), [gone, setGone] = useState<Gone | null>(null), [sure, setSure] = useState<{ id: string; name: string; late: boolean } | null>(null)
  const list = rows.flatMap((r) => (r.brands?.paused?.campaigns ?? []).map((c) => ({ ...c, r }))).sort((a, b) => Number(!!b.asks) - Number(!!a.asks)), back = rows.map((r) => r.brands?.paused?.backOn).find(Boolean), first = back ? dayWords(back.slice(0, 7), Number(back.slice(8))) : 'the 1st', kept = rows.flatMap((r) => (r.brands?.keptOff ?? []).map((c) => ({ ...c, r })))
  /** What became of a campaign that Nexus had let go of is known when the month is read again. */
  const letGo = ({ what, one }: Gone): Told => {
    const title = 'Nothing was changed', has = (some: ReadonlyArray<{ id: string }>) => some.some((c) => c.id === one?.id)
    if (!one || has(list)) return { tone: 'info', title, words: `Nexus does not hold ${one ? 'it' : 'them'} off any more.` }
    return has(kept) ? { tone: 'info', title: `“${one.name}” is off already`, words: `${title}: somebody chose to keep it off.` } : { tone: 'warning', title: `“${one.name}” is on again at Amazon`, words: `${title}.${what === 'keep-off' ? ' To keep it off, switch it off there.' : ''}` }
  }
  const said = gone ? letGo(gone) : told
  const send = async (what: What, ids: string[]) => {
    setSure(null); setBusy(ids.length === 1 ? `${what}|${ids[0]}` : 'all'); setTold(null); setGone(null)
    const a = await call<Done>('POST', `money-pages/month/${what}`, { campaignIds: ids }), items = a.ok ? (a.body?.items ?? []) : [], bad = items.filter((x) => !x.ok), good = items.length - bad.length, who = good > 3 ? many(good, 'campaign') : listWords(items.map((x) => `“${x.name}”`)) || many(good, 'campaign')
    setBusy(null)
    if (a.ok && !items.length) setGone({ what, one: ids.length === 1 ? list.find((c) => c.id === ids[0]) ?? null : null })
    else setTold(!a.ok ? { tone: 'danger', title: 'Nothing changed', words: a.error } : bad.length ? { tone: 'danger', title: good ? `${many(bad.length, 'campaign')} did not go` : 'It did not go yet', words: `${bad.map((x) => `${x.name}: ${x.why ?? 'not sent'}`).join('. ')}.${what === 'bring-back' ? ' Nexus asks again by itself.' : ''}` }
      : what === 'bring-back' ? { tone: 'success', title: `${who} ${good === 1 ? 'comes' : 'come'} back now`, words: `${good === 1 ? 'It stays' : 'They stay'} on for the rest of the month, also over the limit.` } : { tone: 'success', title: `${who} stays off`, words: ONLY_THERE })
    emitAdsChange('ads.budget.changed'); onChanged()
  }
  // One that waits for a person has a choice of its own, and is in no "all".
  const free = list.filter((c) => !c.coming && !c.asks), asks = list.filter((c) => c.asks), why = busy ? 'One moment…' : held ?? undefined
  const nameOf = (c: { name: string; r: AdsMonthRow }) => <span className="ads-m-rn" key="n"><ChannelMark channel="amazon" size={18} /><span className="ads-two-line"><b>{c.name}</b><em>{placeWords(c.r)}</em></span></span>
  /** The limit does not hold a late one any more: only the way back is still open. */
  const keep = (late: boolean) => (late ? 'Keep it off' : `Keep it off after ${first} too`)
  return <><Modal open onClose={onClose} size="xl" title="Paused at the month limit" subtitle={pausedLine(rows, first, waits)}
    footer={<>{list.length > 0 && <span className="ads-sub">What you bring back stays on for the rest of the month.</span>}<span className="ads-grow" /><Button onClick={onClose}>Close</Button>{free.length > 1 && <Button variant="primary" heldReason={why} onClick={() => void send('bring-back', free.map((c) => c.id))}>Bring all {free.length} back</Button>}</>}>
    <div className="ads-col ads-gap">
      {said && <Banner tone={said.tone} title={said.title}>{said.words}</Banner>}
      {asks.length > 0 && <Banner tone="danger" title={asksWords(rows)}>Amazon gave no answer when Nexus switched {asks.length === 1 ? 'it' : 'them'} on or off. So Nexus does not know if a person switched {asks.length === 1 ? 'it' : 'them'} off, and does nothing by itself.</Banner>}
      {list.length + kept.length > 0 && <Table label="Paused by Nexus" density="roomy" stackOnPhone columns={['Campaign', 'Off since', 'Now', 'Your choice']} widths={['34%', '14%', '16%', '36%']} align={[undefined, undefined, undefined, 'left']} rows={list.map((c) => ({ id: c.id, cells: [
        nameOf(c), dayLong(c.since),
        <Tag key="s" tone={c.asks || c.late ? 'danger' : c.coming ? 'info' : c.arrived ? 'warning' : 'neutral'}>{c.asks ? 'Waits for you' : c.late ? 'Still off: Nexus asks on' : c.coming ? 'On its way back' : c.arrived ? 'Paused' : 'Amazon is asked'}</Tag>,
        c.coming && !c.late ? <span className="ads-sub" key="b">Nothing to do</span> : <span className="ads-row ads-m-choice" key="b"><Button size="sm" heldReason={why} onClick={() => void send('bring-back', [c.id])}>{c.asks ? 'Switch it on' : c.late ? 'Ask again' : 'Bring back'}</Button><Button size="sm" variant="link" heldReason={why ?? (c.arrived ? undefined : 'Amazon has not switched it off yet')} onClick={() => (c.asks ? void send('keep-off', [c.id]) : setSure(c))}>{c.asks ? 'Leave it off' : keep(c.late)}</Button></span>,
      ] })).concat(kept.map((c) => ({ id: c.id, cells: [nameOf(c), dayLong(c.since), <Tag key="s" tone="neutral">Stays off</Tag>, <span className="ads-sub" key="b">Somebody chose that. Switch it on at Amazon</span>] })))} />}
    </div>
  </Modal>
    {sure && <Modal open onClose={() => setSure(null)} size="sm" initialFocus="dialog" title={`Keep “${sure.name}” off${sure.late ? '' : ` after ${first} too`}?`} footer={<><Button onClick={() => setSure(null)}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={why} onClick={() => void send('keep-off', [sure.id])}>Keep it off</Button></>}>{ONLY_THERE}</Modal>}
  </>
}
