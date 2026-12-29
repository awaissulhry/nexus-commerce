'use client'

/** After "Harvest": each search with its keyword and its bid, on its way, and the seconds in which it can still be stopped. */
import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { Swap } from '../../../_parts/Swap'
import type { RowSaid } from '../searches/harvestCalls'
import { isPage, nameOf, plural, type Row } from '../searches/searchModel'
import type { SearchTasks } from '../searches/useSearchTasks'

export interface Sent {
  rows: Row[]; said: Record<string, RowSaid>; blocks: number
  /** Where each keyword goes, and its bid. */
  to: Record<string, string>; bid: Record<string, string>
  /** The one campaign they all go to, when it is there already. */
  camp: string | null
}
const SHOWN = 100

export function Done({ sent, t, onClose, returnFocusTo }: { sent: Sent; t: SearchTasks; onClose: () => void; returnFocusTo?: () => HTMLElement | null }) {
  const good = sent.rows.filter((r) => sent.said[r.id]?.ok), left = sent.rows.filter((r) => !sent.said[r.id]?.ok), going = good.filter((r) => t.acts[r.id]), stopped = good.length > 0 && !going.length, word = sent.rows.every((r) => isPage(r.c)) ? 'product target' : 'keyword', n = good.length
  /** Stop was pressed here: why it did not work stands in this window, the list with its line is behind it. */
  const [asked, setAsked] = useState(false), no = asked && !stopped && !t.stopping ? t.news?.no ?? [] : []
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} returnFocusTo={returnFocusTo} title={stopped ? 'Stopped: nothing was sent' : n ? `${plural(n, word)} on ${n === 1 ? 'its' : 'their'} way` : 'It was not sent'} subtitle={stopped || !n ? undefined : t.time ?? (n === 1 ? 'Amazon gets it now.' : 'Amazon gets them now.')}
      footer={<>{n > 0 && <Button heldReason={t.stopping ? 'One moment…' : stopped ? 'It is stopped' : t.can.length ? null : 'The time to stop it is over. You can take it back under “Harvested”'} onClick={() => { setAsked(true); void t.stop(t.can) }}><Undo2 size={13} aria-hidden /> <Swap now={t.stopping ? 'Stopping…' : 'Stop'} all={['Stopping…']} /></Button>}{sent.camp && <Button asChild><AdsLink href={sent.camp}>Open the campaign</AdsLink></Button>}<span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="ads-col ads-gap">
        {no.length > 0 && <Banner tone="danger" title="It was not stopped">{no.join(' ')}</Banner>}
        {stopped ? <Banner tone="info" title="The searches stand in the list as before">You can harvest them again.</Banner> : n > 0 && <Banner tone="success" title={`${plural(n, `new ${word}`)}, ${plural(sent.blocks, 'block')}`}>After 10 days, when there are enough clicks, Nexus tells you if it helped. You can take it back at any time: the keyword stops and the blocks open again.</Banner>}
        <SummaryTable label="What was sent" density="roomy" stackOnPhone columns={['Search', 'Now a keyword in', 'Bid', 'State']} widths={['32%', '34%', '14%', '20%']} align={[undefined, undefined, 'right', 'right']} rows={[...left, ...good].slice(0, SHOWN).map((r) => { const s = sent.said[r.id]; return { id: r.id, cells: [<b key="q" className="ads-h-wrap">{nameOf(r.c)}</b>, <span key="t" className="ads-h-wrap">{s?.ok ? sent.to[r.id] ?? '–' : s?.words ?? 'No answer'}</span>, s?.ok ? sent.bid[r.id] ?? '–' : '–', !s?.ok ? <Tag key="s" tone="warning">Not sent</Tag> : t.acts[r.id] ? <Tag key="s" tone="info">On its way</Tag> : <Tag key="s">Stopped</Tag>] } })} />
        {sent.rows.length > SHOWN && <p className="ads-sub">and {sent.rows.length - SHOWN} more</p>}
      </div>
    </Modal>
  )
}
