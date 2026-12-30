'use client'

/** What Nexus paused at the month limit, because very low bids do not stop it: each campaign, when it comes back by itself, and one press to bring it back now. */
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
import { asksWords, dayWords, placeWords } from '../_model/month'

type Done = { items?: Array<{ campaignId: string; name: string; ok: boolean; why: string | null }>; error?: string }
/** `waits`: everything is stopped, so nothing comes back by itself before a person presses Start. */
export function PausedWindow({ rows, held, waits, onChanged, onClose }: { rows: readonly AdsMonthRow[]; held: string | null; waits: boolean; onChanged: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<{ tone: 'success' | 'danger'; title: string; words?: string } | null>(null)
  const list = rows.flatMap((r) => (r.brands?.paused?.campaigns ?? []).map((c) => ({ ...c, r }))), back = rows.map((r) => r.brands?.paused?.backOn).find(Boolean), first = back ? dayWords(back.slice(0, 7), Number(back.slice(8))) : 'the 1st'
  const send = async (what: 'bring-back' | 'keep-off', ids: string[]) => {
    setBusy(ids.length === 1 ? `${what}|${ids[0]}` : 'all'); setSaid(null)
    const a = await call<Done>('POST', `money-pages/month/${what}`, { campaignIds: ids }), items = a.ok ? (a.body?.items ?? []) : [], bad = items.filter((x) => !x.ok), good = items.length - bad.length
    setBusy(null)
    setSaid(!a.ok ? { tone: 'danger', title: 'Nothing changed', words: a.error } : bad.length ? { tone: 'danger', title: good ? `${many(bad.length, 'campaign')} did not go` : 'It did not go yet', words: `${bad.map((x) => `${x.name}: ${x.why ?? 'not sent'}`).join('. ')}.${what === 'bring-back' ? ' Nexus asks again by itself.' : ''}` }
      : what === 'bring-back' ? { tone: 'success', title: `${many(good, 'campaign')} ${good === 1 ? 'comes' : 'come'} back now`, words: `${good === 1 ? 'It stays' : 'They stay'} on for the rest of the month, also over the limit.` } : { tone: 'success', title: 'It stays off', words: 'Nexus does not switch it on again. You can do that at Amazon.' })
    emitAdsChange('ads.budget.changed'); onChanged()
  }
  // One that waits for a person has a choice of its own, and is in no "all".
  const free = list.filter((c) => !c.coming && !c.asks), byNexus = list.filter((c) => !c.asks), asks = list.filter((c) => c.asks), several = byNexus.length !== 1, why = busy ? 'One moment…' : held ?? undefined
  return <Modal open onClose={onClose} size="xl" title="Paused at the month limit" subtitle={byNexus.length ? `Very low bids do not stop Sponsored Brands, and Display that pays for views. So Nexus paused ${several ? 'them' : 'it'}. ${waits ? `Everything is stopped now: ${several ? 'they come' : 'it comes'} back only after you press Start, on ${first} or when you raise the limit. “Bring back” works all the same.` : `${several ? 'They come' : 'It comes'} back by ${several ? 'themselves' : 'itself'} on ${first}, or when you raise the limit.`}` : asks.length ? 'They stay off until you choose.' : 'Nexus holds no campaign off now.'}
    footer={<>{list.length > 0 && <span className="ads-sub">What you bring back stays on for the rest of the month.</span>}<span className="ads-grow" /><Button onClick={onClose}>Close</Button>{free.length > 1 && <Button variant="primary" heldReason={why} onClick={() => void send('bring-back', free.map((c) => c.id))}>Bring all {free.length} back</Button>}</>}>
    <div className="ads-col ads-gap">
      {said && <Banner tone={said.tone} title={said.title}>{said.words}</Banner>}
      {asks.length > 0 && <Banner tone="danger" title={asksWords(rows)}>Amazon gave no answer when Nexus switched {asks.length === 1 ? 'it' : 'them'} on or off. So Nexus does not know if a person switched {asks.length === 1 ? 'it' : 'them'} off, and does nothing by itself.</Banner>}
      {list.length > 0 && <Table label="Paused by Nexus" density="roomy" stackOnPhone columns={['Campaign', 'Off since', 'Now', 'Your choice']} widths={['38%', '16%', '18%', '28%']} align={[undefined, undefined, undefined, 'left']} rows={list.map((c) => ({ id: c.id, cells: [
        <span className="ads-m-rn" key="n"><ChannelMark channel="amazon" size={18} /><span className="ads-two-line"><b>{c.name}</b><em>{placeWords(c.r)}</em></span></span>, dayLong(c.since),
        <Tag key="s" tone={c.asks || c.late ? 'danger' : c.coming ? 'info' : c.arrived ? 'warning' : 'neutral'}>{c.asks ? 'Waits for you' : c.late ? 'Still off: Nexus asks on' : c.coming ? 'On its way back' : c.arrived ? 'Paused' : 'Amazon is asked'}</Tag>,
        c.coming && !c.late ? <span className="ads-sub" key="b">Nothing to do</span> : <span className="ads-row tight" key="b"><Button size="sm" heldReason={why} onClick={() => void send('bring-back', [c.id])}>{c.asks ? 'Switch it on' : c.late ? 'Ask again' : 'Bring back'}</Button><Button size="sm" variant="link" heldReason={why ?? (c.arrived ? undefined : 'Amazon has not switched it off yet')} onClick={() => void send('keep-off', [c.id])}>Leave it off</Button></span>,
      ] }))} />}
    </div>
  </Modal>
}
