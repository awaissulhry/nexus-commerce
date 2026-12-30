'use client'

/**
 * One bid for all lines of a search: a number, what it does to each line, the money, one press. After it: each line on its way,
 * 20 seconds to stop all of them, then what Amazon said, and one way back for all. "Decide later" writes it down and sends
 * nothing: it then waits for a yes, here and on Suggestions.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Undo2 } from 'lucide-react'
import { Banner, Countdown, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { waitWords } from '../../_parts/stopTime'
import { Go, Later, ReadingRows } from '../_searches/parts'
import { useDetail } from '../_searches/useDetail'
import type { RowSaid } from '../_searches/useActs'
import { cash, plural } from '../_searches/words'
import { currencyOf, currencySymbol } from '../bid/_shared/format'
import { centsOf, heardOf, highest, linesFor, matchWord, perDay, sendingOf, usual } from './bidLines'
import type { Row } from './rank'
import { keepBid, readChanges, readLook, readTerm, takeBack, type Asked, type BidsSent } from './rankApi'
import type { BidLook, RankLine } from './rankTypes'
import type { RankTasks } from './useRankTasks'

const CAMPAIGN = (id: string) => `/marketing/ads/campaigns/${encodeURIComponent(id)}`
interface After { sent: BidsSent; cents: number; lines: RankLine[]; at: number }

/** What the server says about this number. A later number passes an earlier one. */
function useLook(market: string, word: string, cents: number | null, sleeping: boolean) {
  const key = cents === null ? '' : `${cents}|${sleeping}`, [got, setGot] = useState<{ key: string; look: BidLook | null; error: string | null } | null>(null), [round, setRound] = useState(0)
  useEffect(() => {
    if (cents === null) return
    let live = true
    const t = window.setTimeout(() => { readLook(market, word, cents, sleeping).then((look) => { if (live) setGot({ key, look, error: null }) }, (e: Error) => { if (live) setGot({ key, look: null, error: e.message }) }) }, round ? 0 : 250)
    return () => { live = false; window.clearTimeout(t) }
  }, [key, market, word, round]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = got?.key === key ? got : null
  return { look: mine?.look ?? null, error: mine?.error ?? null, reading: cents !== null && !mine, again: () => { setGot(null); setRound((n) => n + 1) } }
}

export function BidWindow({ r, asked, t, held, limitsHref, onClose }: { r: Row; asked: Asked; t: RankTasks; held: string | null; limitsHref: string; onClose: () => void }) {
  const read = useDetail(r.id, () => readTerm(asked, r.q)), all = read.a?.lines ?? null, sign = currencySymbol(currencyOf(r.market)), land = marketName(r.market)
  const [text, setText] = useState<string | null>(null), [wake, setWake] = useState(false), [after, setAfter] = useState<After | null>(null), [keeping, setKeeping] = useState(false), [wrong, setWrong] = useState<string | null>(null)
  const middle = useMemo(() => (all ? usual(all) : null), [all]), from = middle ?? r.bids?.bidCents ?? null
  // The number that a person most likely wants: 10% over the bid of now.
  const typed = text ?? (from ? (Math.round(from * 1.1) / 100).toFixed(2) : ''), cents = centsOf(typed), tooLow = cents !== null && cents < 5, tooHigh = cents !== null && cents > 10_000, good = cents !== null && !tooLow && !tooHigh ? cents : null
  const look = useLook(r.market, r.q, good, wake), lines = useMemo(() => (all ? linesFor(all, look.look, r.market) : []), [all, look.look, r.market]), on = lines.filter((l) => !l.why)
  const more = good === null ? null : perDay(lines, good), top = all ? highest(all) : null, over = look.look?.ceiling.verdict === 'REFUSED', sleeps = all?.some((l) => l.state === 'sleeps') ?? false, waits = look.look?.committed.pendingCount ?? 0
  const why = held ?? r.block ?? (cents === null ? 'Type a bid, like 0.45' : tooLow ? `The lowest bid is ${cash(r, 5)}. To stop a word, use “Pause” on Bids` : tooHigh ? `Type a bid under ${cash(r, 10_000)}` : look.reading ? 'One moment…' : look.error ? 'Nexus could not look at it yet' : !on.length ? 'No bid changes' : over ? `Over the money of today for ${land}` : t.busy || keeping ? 'One moment…' : null)
  const step = (k: number) => { if (from) setText((Math.max(5, Math.round(from * k)) / 100).toFixed(2)) }

  const send = async () => {
    setWrong(null)
    const sent = await t.setAll(r, good!, wake)
    if (sent.said.ok) setAfter({ sent, cents: good!, lines: on.map((l) => l.line), at: Date.now() }); else { setWrong(sent.said.words); look.again() }
  }
  const later = async () => {
    setKeeping(true); setWrong(null)
    const out = await keepBid(r.market, r.q, good!, wake)
    setKeeping(false)
    if (!out.ok) { setWrong(out.words); return }
    await t.tell('later', [r], { rows: { [r.id]: { ok: true, words: 'Waits for you' } }, queued: [], codes: [] })
    onClose()
  }
  if (after) return <Sent r={r} asked={asked} after={after} t={t} onClose={onClose} />

  const middleSaid = middle === null ? '' : ` Most bids are near ${cash(r, middle)} now.`
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={`Set all bids for “${r.q}”`} subtitle={all ? `${plural(new Set(all.map((l) => l.campaignId)).size, 'campaign')} in ${land}, ${plural(all.length, 'keyword')}.${middleSaid}` : `Amazon ${land}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Later>{on.length > 0 && !why ? `You can stop it for ${waitWords()}.` : ''}</Later><span className="ads-grow" /><Button heldReason={why} onClick={() => void later()}><Swap now={keeping ? 'Saving…' : 'Decide later'} all={['Saving…']} /></Button><Button variant="primary" heldReason={why} onClick={() => void send()}><Swap icon={<Check size={14} aria-hidden />} now={t.busy ? 'Sending…' : `Set ${plural(on.length, 'bid')}`} all={['Sending…', `Set ${plural(all?.length ?? 0, 'bid')}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        {read.error ? <NotRead what="The bids of this word" onRetry={read.again}>{read.error}</NotRead> : !all ? <ReadingRows label="the bids" n={4} /> : <>
          <div className="ads-row ads-r-set"><b id="rank-set">Set every bid to</b><Input fieldClassName="ads-r-price" prefix={sign} inputMode="decimal" aria-labelledby="rank-set" value={typed} aria-invalid={cents === null || tooLow || tooHigh} onChange={(e) => setText(e.target.value)} />
            <SegmentedControl size="sm" ariaLabel="Quick steps from the bid of now" value="" onChange={(k) => step(Number(k))} options={[{ value: '0.9', label: '10% less' }, { value: '1.1', label: '10% more' }, { value: '1.2', label: '20% more' }]} />
            {top !== null && good !== null && good > top && <Button size="sm" onClick={() => setText((top / 100).toFixed(2))}>Use {cash(r, top)}: every open campaign allows it</Button>}
            <span className="ads-grow" />{more !== null && on.length > 0 && <span className="ads-sub">About <b>{cash(r, Math.round(Math.abs(more)))} {more >= 0 ? 'more' : 'less'} a day</b></span>}</div>
          {wrong && <Banner tone="danger" title="Nothing was sent">{wrong}</Banner>}
          {look.error && <NotRead what="What this number does" onRetry={look.again}>{look.error}</NotRead>}
          {over && <Banner tone="danger" icon={<AlertTriangle size={18} aria-hidden />} title={`Over the money of today for ${land}`} action={<Button size="sm" asChild><AdsLink href={limitsHref}>Open the limit…</AdsLink></Button>}>{look.look!.ceiling.remainingCents !== null ? `Your limit has ${cash(r, Math.max(0, look.look!.ceiling.remainingCents))} left today, so Nexus would refuse all of them. ` : ''}Write a lower bid.</Banner>}
          <SummaryTable label="Bids" density="roomy" stackOnPhone columns={['Campaign', 'Match', 'Now', 'New', 'Note']} widths={[undefined, '78px', '108px', '108px', '32%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={lines.map(({ line: l, why: no }) => ({ id: l.id, tone: no ? 'muted' as const : undefined, cells: [
            <span key="c" className="ads-two-line ads-h-long"><b><Go href={CAMPAIGN(l.campaignId)}>{l.campaign}</Go></b><em>{l.adGroup}</em></span>, <Tag key="m">{matchWord(l.match)}</Tag>, cash(r, l.bidCents),
            no || good === null ? <span key="n" className="ads-muted">–</span> : <b key="n">{cash(r, good)}</b>,
            no ? <span key="w" className="ads-two-line ads-h-long"><b>Left out</b><em>{no.words}{no.fix === 'open' && <> <AdsLink className="ads-link" href={CAMPAIGN(l.campaignId)}>Open the campaign</AdsLink></>}</em></span> : l.state === 'paused' ? <span key="p" className="ads-sub">It is paused: the bid counts when it runs again</span> : '',
          ] }))} />
          {sleeps && <Checkbox checked={wake} onChange={(e) => setWake(e.target.checked)} label="Also wake up bids that sleep. Somebody put them very low on purpose." />}
          <div className="ads-col">
            {look.look && !over && <span className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span>{look.look.ceiling.capCents === null ? `No limit for the money of a day is set for ${land}.` : `Fits your money of today for ${land}${look.look.ceiling.remainingCents !== null ? `: ${cash(r, look.look.ceiling.remainingCents)} is left` : ''}.`}{waits > 0 && ` ${plural(waits, 'other change')} for ${land} still ${waits === 1 ? 'waits' : 'wait'} for your yes.`}</span></span>}
            <span className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span>You can take all of them back together for 24 hours. A rule or a plan can change these bids again later.</span></span>
          </div></>}
      </div>
    </Modal>
  )
}

/** Nothing more comes for a line that stands there. */
const ENDED: ReadonlySet<string> = new Set(['live', 'failed', 'cancelled', 'replaced', 'undone'])
/** After the press: each line, and what became of it when its time is over. */
function Sent({ r, asked, after, t, onClose }: { r: Row; asked: Asked; after: After; t: RankTasks; onClose: () => void }) {
  const { sent, cents, lines } = after, [round, setRound] = useState(0), [back, setBack] = useState<RowSaid | 'busy' | null>(null)
  const is = sendingOf({ waits: t.can.some((q) => q.rows.includes(r.id)), marked: !!t.acts[r.id], back }), waitsNow = is === 'waits', stoppedHere = is === 'stopped'
  // When the time to stop is over the server says what Amazon answered: asked again a few times, then the button asks.
  const heard = useDetail(waitsNow || stoppedHere ? null : `${r.id}|${after.at}`, () => readChanges(asked.market, r.q, 1), round), tries = useRef(0)
  const news = useMemo(() => heardOf(heard.a?.items ?? [], cents, after.at), [heard.a, cents, after.at])
  const set = new Set(sent.normal), open = lines.some((l) => sent.lines[l.id]?.ok !== false && !set.has(l.id) && !ENDED.has(news.get(l.id)?.state ?? 'waiting'))
  useEffect(() => { if (!heard.a || !open || tries.current >= 6) return; const w = window.setTimeout(() => { tries.current++; setRound((n) => n + 1) }, 5000); return () => window.clearTimeout(w) }, [heard.a, open])
  const undoId = sent.undo ?? [...news.values()].find((c) => c.undo)?.undo ?? null, n = lines.filter((l) => sent.lines[l.id]?.ok !== false).length
  const stands = lines.filter((l) => sent.lines[l.id]?.ok !== false && !['failed', 'cancelled', 'replaced', 'undone'].includes(news.get(l.id)?.state ?? '')).length
  /** Without those whose hour had this number in force already: they are set, and nothing of them was sent. */
  const goes = lines.filter((l) => sent.lines[l.id]?.ok !== false && !set.has(l.id)).length
  const putBack = async () => { setBack('busy'); const out = await takeBack(undoId!); setBack(out); t.clear(); setRound((x) => x + 1) }
  const say = (l: RankLine) => {
    const now = sent.lines[l.id], c = news.get(l.id), state = c?.state
    if (now && !now.ok) return <Refused words={now.words} />
    if (stoppedHere) return <Tag tone="neutral">Stopped</Tag>
    if (state === 'undone') return <Tag tone="neutral">Taken back</Tag>
    if (state === 'replaced') return <span className="ads-sub">A newer change took its place</span>
    if (state === 'failed' || state === 'cancelled') return <Refused words={c!.why ?? 'It did not go'} />
    if (set.has(l.id)) return <Tag tone="positive">Your normal bid now</Tag>
    return state === 'live' ? <Tag tone="positive">Set, Amazon said yes</Tag> : <Tag tone="info">On its way</Tag>
  }
  const title = is === 'back' ? 'Taken back' : stoppedHere ? 'Stopped' : waitsNow ? `${plural(goes, 'bid')} on ${goes === 1 ? 'its' : 'their'} way` : open ? `${plural(n, 'bid')} sent` : stands ? `${plural(stands, 'bid')} set` : 'No bid was set'
  const stops = t.can.filter((q) => q.rows.includes(r.id))
  return (
    <Modal key="sent" open size="xl" initialFocus="dialog" onClose={onClose} title={title} subtitle={stoppedHere ? 'Nothing was sent.' : waitsNow && stops[0] ? <Countdown to={stops[0].stopAt} label={(x) => `Goes to Amazon in ${x}. Until then you can stop it without a trace.`} doneLabel="Sent" className="ads-wraps" /> : back && back !== 'busy' && back.ok ? back.words : 'You can take them back together for 24 hours.'}
      footer={<>{waitsNow ? <Button heldReason={t.stopping ? 'One moment…' : null} onClick={() => void t.stop(stops)}><Swap icon={<Undo2 size={14} aria-hidden />} now={t.stopping ? 'Stopping…' : 'Stop it'} all={['Stopping…']} /></Button> : !stoppedHere && is !== 'back' ? <Button heldReason={back === 'busy' ? 'One moment…' : undoId ? null : 'It has no way back: look under “History” of the word'} onClick={() => void putBack()}><Swap icon={<Undo2 size={14} aria-hidden />} now={back === 'busy' ? 'Taking back…' : n === 1 ? 'Take it back' : `Take back all ${n}`} all={['Taking back…']} /></Button> : null}<span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="ads-col ads-gap">
        {back && back !== 'busy' && !back.ok && <Banner tone="warning" title="Not taken back">{back.words}</Banner>}
        {!stoppedHere && !back && stands > 0 && <Banner tone={stands < n ? 'warning' : 'success'} title={`${stands < n ? `${stands} of ${plural(n, 'bid')}` : plural(n, 'bid')} ${waitsNow || open ? 'will be' : stands === 1 ? 'is' : 'are'} ${cash(r, cents)}`}>The next Amazon report shows if more buyers see you.</Banner>}
        {heard.error && <NotRead what="The answer of Amazon" onRetry={heard.again}>The bids are sent all the same. {heard.error}</NotRead>}
        <SummaryTable label="Bids" density="roomy" stackOnPhone columns={['Campaign', 'Match', 'Before', 'New', 'Result']} widths={[undefined, '78px', '108px', '108px', '32%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={lines.map((l) => ({ id: l.id, cells: [<span key="c" className="ads-two-line ads-h-long"><b>{l.campaign}</b><em>{l.adGroup}</em></span>, <Tag key="m">{matchWord(l.match)}</Tag>, cash(r, l.bidCents), stoppedHere || news.get(l.id)?.state === 'undone' ? <span key="n" className="ads-muted">–</span> : <b key="n">{cash(r, cents)}</b>, <span key="r">{say(l)}</span>] }))} />
      </div>
    </Modal>
  )
}
const Refused = ({ words }: { words: string }) => <span className="ads-two-line ads-h-long"><span><Tag tone="danger">Refused</Tag></span><em>{words}</em></span>
