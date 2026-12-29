'use client'

/** The card on top: is Nexus on, how far may each shop go, one Stop. And its question before a switch moves. */
import { Swap } from '../../../_parts/Swap'
import { useState } from 'react'
import { MessageSquareText, Pause, Play, Square } from 'lucide-react'
import type { AdsRoom, AdsRoomDial, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { Autonomy } from '@/app/settings/ai/claude/claudeWords'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Skeleton, Tooltip } from '@/design-system/primitives'
import { AdsLink, ChannelMark } from '../../../_frame'
import { listWords } from '../../../_where/whereModel'
import { whenWords } from '../../../campaigns/_manager/format'
import { AI_HIDDEN, DIAL_MEANS, SHOP, stopWords, WORD, type Head, type Shop, startSays } from './model'
import { haltShop, putDial } from './saves'
import { NotDone } from '../../../_parts/NotDone'

const STEPS = (['OFF', 'ASK', 'AUTO'] as const).map((value) => ({ value, label: WORD[value] }))
const PLACES = [{ value: 'OFF', label: 'Off', disabled: true, title: 'There is no switch for all of Claude. Switch each kind off in its window' }, { value: 'ASK', label: 'Ask me' }, { value: 'AUTO', label: 'Auto' }]

export function Dials({ head, room, claude, claudeUnread, claudeHidden, held, heldClaude, onDial, onClaude, onStop, onStart }: {
  head: Head; room: AdsRoom | null; claude: Autonomy | null; claudeUnread: boolean; /** This person may not see the AI. */ claudeHidden?: boolean; /** Why a person may not move them. */ held: string | null; heldClaude: string | null
  onDial: (shop: Shop, to: AdsRoomStep) => void; onClaude: (pause: boolean) => void; onStop: () => void; onStart: () => void
}) {
  const stopped = !!room?.amazon?.stopped || !!room?.ebay?.stopped, all = !!room?.amazon?.stopped && !!room?.ebay?.stopped
  const dial = (shop: Shop) => {
    const d = room?.[shop] ?? null, why = held ?? (room?.amazon?.serverStop && shop === 'amazon' ? 'The server stops all of Nexus. Nobody can move it here' : null)
    const seg = d ? <SegmentedControl size="sm" ariaLabel={`${SHOP[shop]}, at most`} value={d.step} disabled={!!why} onChange={(v) => onDial(shop, v as AdsRoomStep)} options={[...STEPS]} /> : room ? <span className="ads-muted">Not read</span> : <Skeleton width={190} height={30} />
    return <div key={shop}><span className="who"><ChannelMark channel={shop === 'amazon' ? 'AMAZON' : 'EBAY'} /><b>{SHOP[shop]}</b>{d?.stopped ? <em>stopped</em> : d?.markets?.length ? <em>{listWords(d.markets.map((m) => adsMarketName(m.market)))} stopped</em> : null}</span>{why && d ? <Tooltip label={why} portal><span tabIndex={0}>{seg}</span></Tooltip> : seg}</div>
  }
  const cl = claude ? <SegmentedControl size="sm" ariaLabel="Claude, at most" value={claude.paused ? 'ASK' : 'AUTO'} disabled={!!heldClaude} onChange={(v) => onClaude(v === 'ASK')} options={PLACES} /> : claudeHidden ? <span className="ads-muted" title={AI_HIDDEN}>Hidden from you</span> : claudeUnread ? <span className="ads-muted">Not read</span> : <Skeleton width={190} height={30} />
  return (
    <section className="ads-cr-master" aria-label="Is Nexus on">
      <div className="now"><span className="dot" data-s={head.tone} aria-hidden /><div role="status"><h3>{head.title}</h3>{head.says && <p>{head.says}</p>}</div></div>
      <div className="dials">{dial('amazon')}{dial('ebay')}<div><span className="who"><MessageSquareText size={16} aria-hidden /><b>Claude</b></span>{heldClaude && claude ? <Tooltip label={heldClaude} portal><span tabIndex={0}>{cl}</span></Tooltip> : cl}</div></div>
      <div className="acts">
        {stopped && <Button variant="success" heldReason={held ?? (room?.amazon?.serverStop ? 'The server stops all of Nexus. Only a new version changes that' : null)} onClick={onStart}><Play size={13} aria-hidden /> Start again…</Button>}
        {!all && <Button variant="danger-outline" heldReason={held} onClick={onStop}><Square size={13} aria-hidden /> Stop everything</Button>}
      </div>
    </section>
  )
}

const WIDTHS = ['44%', '56%'], ALIGN = [undefined, 'left' as const]
/** One switch: another step, or this shop alone stopped or started. Nothing is sent before a yes. */
export function DialWindow({ shop, dial, to, held, onClose, onDone }: { shop: Shop; dial: AdsRoomDial; to: AdsRoomStep; held: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [sure, setSure] = useState(false), [starts, setStarts] = useState(false), [busy, setBusy] = useState(false), /** The other button works: Stop only, Start only. */ [turns, setTurns] = useState(false), [bad, setBad] = useState<string | null>(null), [real, setReal] = useState<AdsRoomStep | null>(null)
  // `real`: somebody else put it lower since the page was read, and the press found that out.
  const from = real ?? dial.step, name = SHOP[shop], begins = dial.stopped ? startSays(shop, from) : [], up = roomRank(to) > roomRank(from), same = to === from, rows = (DIAL_MEANS[shop][to] ?? []).map(([who, what]) => ({ id: who, cells: [<b key="who">{who}</b>, what] }))
  const act = async (work: () => Promise<string | null>, good: string) => { if (busy) return; setBusy(true); setTurns(true); setBad(null); const why = await work(); setBusy(false); setTurns(false); if (why) setBad(why); else onDone(good) }
  const put = async () => { if (busy) return; setBusy(true); setBad(null); const said = await putDial(shop, to as 'OFF' | 'ASK' | 'AUTO', sure); setBusy(false); if (said && typeof said === 'object') setReal(said.up); else if (said) setBad(said); else onDone(`${name} is on ${WORD[to]}.`) }
  return (
    <Modal open sheet onClose={() => { if (!busy) onClose() }} size="md" title={same ? name : `${name}: from ${WORD[from]} to ${WORD[to]}?`} subtitle={same ? undefined : 'It starts at the next look of each helper.'}
      footer={<>
        {dial.stopped ? <Button heldReason={held ?? (starts ? null : 'Tick the box first')} disabled={busy} onClick={() => void act(() => haltShop(shop, false), `${name} is started again.`)}><Play size={13} aria-hidden /> <Swap now={turns ? 'Starting…' : `Start only ${name}`} all={['Starting…', `Start only ${name}`]} /></Button> : <Button variant="danger-outline" heldReason={held} disabled={busy} onClick={() => void act(() => haltShop(shop, true), `${name} is stopped.`)}><Pause size={13} aria-hidden /> <Swap now={turns ? 'Stopping…' : `Stop only ${name}`} all={['Stopping…', `Stop only ${name}`]} /></Button>}
        <span className="grow" /><Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} heldReason={held ?? (same ? 'It is there already' : up && !sure ? 'Tick the box first' : null)} onClick={() => void put()}><Swap now={busy && !turns ? 'Saving…' : `Put ${name} on ${WORD[to]}`} all={['Saving…', `Put ${name} on ${WORD[to]}`]} /></Button>
      </>}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title="Not saved" words={bad} />}
        {real && <Banner tone="warning" title={`Somebody put ${name} on ${WORD[real]} since`}>Nothing was sent. {WORD[to]} lets it do more than now, so tick the box first.</Banner>}
        {dial.stopped && <Banner tone="warning" title={`${name} is stopped`}>{stopWords(dial, dial.since ? whenWords(dial.since) : null)} The new step counts only after Start.</Banner>}
        {dial.stopped && <><SummaryTable label="What starts" density="roomy" columns={[`Start only ${name}`, 'How']} widths={WIDTHS} align={ALIGN} rows={begins.map(([who, what]) => ({ id: who, cells: [<b key="who">{who}</b>, what] }))} /><Checkbox checked={starts} onChange={(e) => setStarts(e.target.checked)} label="I understand: after Start, helpers on Auto change my ads by themselves." /></>}
        <SummaryTable label="What it means" density="roomy" columns={['Who', 'What it means']} widths={WIDTHS} align={ALIGN} rows={rows} />
        {up && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label="I understand: what they change stays changed when I lower the switch again." />}
        {shop === 'ebay' && <p className="ads-sub">How much eBay may cost in a month stands in <AdsLink className="ads-link" href="/marketing/ads/ebay/automation">the rules of eBay</AdsLink>. Stop also holds your own changes on eBay.</p>}
      </div>
    </Modal>
  )
}
/** Claude goes on, or waits for a yes each time. */
export function ClaudeSwitch({ pause, held, onClose, onYes }: { pause: boolean; held: string | null; onClose: () => void; onYes: () => Promise<string | null> }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const rows = pause ? [['Kinds on Auto', 'Ask you, each time, in all of Nexus'], ['Changes in their 20 seconds', 'Go back to you']] : [['Kinds on Auto', 'Run alone again, inside their limits'], ['All other kinds', 'Ask you, as before']]
  return (
    <Modal open sheet onClose={() => { if (!busy) onClose() }} size="md" title={pause ? 'Claude: ask me each time?' : 'Claude: go on?'} subtitle="It counts for all of Nexus, not only for the ads."
      footer={<><span className="grow" /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={held ?? (!pause && !sure ? 'Tick the box first' : null)} onClick={() => { setBusy(true); void onYes().then((why) => { setBusy(false); setBad(why) }) }}>{busy ? 'Saving…' : pause ? 'Ask me each time' : 'Go on'}</Button></>}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title="Not saved" words={bad} />}
        <SummaryTable label="What it means" density="roomy" columns={['What', 'What it means']} widths={WIDTHS} align={ALIGN} rows={rows.map(([a, b]) => ({ id: a!, cells: [<b key="a">{a}</b>, b] }))} />
        {!pause && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label="I understand: kinds on Auto change things without asking me." />}
      </div>
    </Modal>
  )
}
