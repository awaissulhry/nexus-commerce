'use client'

/** The windows that send new percents of places: "Look and save" of what was typed, the same change for many, and paying less where a campaign loses money. */
import { limitsWords, plainWords, serverWords } from '../../../_shared/serverWords'
import { useMemo, useState } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { EmptyState, Modal } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, RadioCard, SegmentedControl } from '@/design-system/primitives'
import { queued, sendLines, WAITS_SHORT, wayBack, waysOf, wentWords, type Ways } from '../../../_parts/money/back'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { euro, many, pct } from '../../../_parts/money/format'
import type { Line } from '../../../_parts/money/parts'
import { Review, type Results } from '../../../_parts/money/Review'
import { waitWords } from '../../../_parts/stopTime'
import { emitAdsChange } from '../../_shared/adsBus'
import { acosAt, at, clickAt, keepBest, lowerBid, placeName, PLACES, stayWords, weakOf, type LessStay, type PlaceCamp, type PlaceKey, type Weak } from '../_data/places'
import { useRead } from '../../dayparting/_data/api'
import { justMovedWords, movedCount, type JustMoved } from '../../../_parts/money/justMoved'
import { costSay, manyOf, requestOf, type Edit, type How } from '../_model/draft'
import { Table } from '../../../_parts/money/Fit'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

/** New percents to Amazon, in parts of 25 campaigns; the answer for each line of the window. */
export async function sendPlaces(edits: ReadonlyArray<Pick<Edit, 'key' | 'c' | 'place' | 'to'>>, reason?: string): Promise<{ results: Results; ways: Ways }> {
  const ask = requestOf(edits), said = new Map<string, Line>()
  for (let i = 0; i < ask.length; i += 25) {
    const part = ask.slice(i, i + 25), { lines, all } = await sendLines<Line>('money-pages/set-places', { changes: part, ...(reason ? { reason } : {}) })
    for (const l of lines ?? part.map((c): Line => ({ id: c.id, ok: all.ok, ...(all.ok ? { note: all.words, queue: all.queue } : { error: all.words }) }))) said.set(l.id, l)
  }
  emitAdsChange('ads.placement.changed')
  const ways = waysOf([...said.values()])
  return { ways: Object.fromEntries(edits.map((e) => [e.key, ways[e.c.id]])), results: Object.fromEntries(edits.map((e) => { const l = said.get(e.c.id); return [e.key, !l ? { ok: false, words: 'No answer for this one' } : l.ok ? { ok: true, words: l.same ? 'It has this already' : wentWords(l, 'Sent to Amazon') } : { ok: false, words: l.asks?.length ? `Not sent: ${limitsWords(l.asks)}` : l.error ? serverWords(l.error) : 'Not sent' }] })) }
}
export function SendReview({ edits, title, atOnce, onSent, onClose }: { edits: readonly Edit[]; title?: string; /** Every line was seen in the window before. */ atOnce?: boolean; /** Which lines went. */ onSent: (went: string[]) => void; /** What the server said; null: nothing was sent. */ onClose: (r: Results | null) => void }) {
  const [fixed] = useState(edits), [ways, setWays] = useState<Ways>({}), n = fixed.length
  return <Review atOnce={atOnce} title={title ?? `Look at ${many(n, 'place')}`} saveLabel={`Send ${n} to Amazon`} doneVerb="sent" summary={`${WAITS_SHORT}, so you can stop it. Then you can take it back for 7 days.`}
    changes={fixed.map((e) => ({ id: e.key, where: e.c.name, what: placeName(e.place), now: `+${e.from}%`, next: `+${e.to}%`, note: costSay(e.c, e.from, e.to!, (c) => euro(c, e.c.currency)) || undefined }))}
    send={async () => { const r = await sendPlaces(fixed); setWays(r.ways); onSent(Object.entries(r.results).filter(([, x]) => x.ok).map(([k]) => k)); return r.results }} queued={queued(ways)} back={Object.values(ways).some(Boolean) ? (went, stop) => wayBack(Object.fromEntries(went.map((k) => [k, ways[k]])), 'ads.placement.changed', stop) : null} onClose={onClose} />
}

export function SetWindow({ rows, onSent, onClose }: { rows: readonly PlaceCamp[]; onSent: () => void; onClose: (r: Results | null) => void }) {
  const boxes = useBoxes(), [how, setHow] = useState<How>('set'), [on, setOn] = useState<PlaceKey[]>(['top']), [v, setV] = useState<Record<PlaceKey, number>>({ top: 50, rest: 0, page: 20 }), [look, setLook] = useState(false), list = manyOf(rows, how, on, v), go = list.filter((m) => m.changes.length), out = list.length - go.length, middle = rows.map((r) => r.middleBidCents).filter((x): x is number => x != null).sort((a, b) => a - b), bid = middle.length ? middle[Math.floor(middle.length / 2)]! : null, currency = rows[0]?.currency
  const edits: Edit[] = go.flatMap((m) => m.changes.map((c) => ({ key: `${m.c.id}:${c.place}`, c: m.c, place: c.place, from: c.from, to: c.to, fault: null })))
  if (look) return <SendReview atOnce edits={edits} title={`Set the places of ${many(go.length, 'campaign')}`} onSent={onSent} onClose={onClose} />
  return (
    <BoxesOf boxes={boxes}><Modal open className="ads-m-top" onClose={() => onClose(null)} size="xl" title={`Set the places of ${many(rows.length, 'campaign')}`} subtitle="Only the places you tick change. The others stay as they are." footer={<><span className="ads-sub">{go.length} {go.length === 1 ? 'changes' : 'change'}{out > 0 && `, ${out} ${out === 1 ? 'is' : 'are'} left out`}</span><span className="ads-grow" /><Button onClick={() => onClose(null)}>Cancel</Button><Button variant="primary" heldReason={!on.length ? 'Tick a place first' : boxes.why ? boxes.why : go.length ? null : 'Nothing would change'} onClick={() => setLook(true)}>Send {go.length} to Amazon</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-three" role="radiogroup" aria-label="How">{([['set', 'Set to', 'The same % for each.'], ['up', 'Raise by', 'Points on top: +50% becomes +60%.'], ['down', 'Lower by', 'Points less, never under 0%.']] as const).map(([k, t, s]) => <RadioCard key={k} name="how" checked={how === k} selected={how === k} onChange={() => setHow(k)} title={t} description={s} />)}</div>
        <div className="ads-places">{PLACES.map((p) => { const is = on.includes(p.key), cost = bid == null ? null : how === 'set' ? clickAt({ middleBidCents: bid }, v[p.key]) : null; return <div key={p.key} className="pl" data-on={is}><Checkbox checked={is} onChange={(e) => setOn(e.target.checked ? [...on, p.key] : on.filter((x) => x !== p.key))} label={<b>{p.name}</b>} />{is ? <><PercentStepper size="sm" value={v[p.key]} min={0} max={900} step={5} suffix="%" aria-label={`${p.name}, percent`} onChange={(x) => setV({ ...v, [p.key]: x })} /><span className="ads-sub">{cost != null ? <>a click of {euro(bid, currency)} costs up to <b>{euro(cost, currency)}</b></> : <span className={how === 'set' ? 'ads-ghost' : undefined} aria-hidden={how === 'set' || undefined}>points</span>}</span></> : <span className="ads-sub">stays as it is</span>}</div> })}</div>
        <Table label="Before and after" density="roomy" stackOnPhone columns={['Campaign', 'Before → after', 'Note']} align={[undefined, undefined, 'left']} widths={['40%', '26%', '34%']} rows={[...go, ...list.filter((m) => !m.changes.length)].map((m) => ({ id: m.c.id, tone: m.changes.length ? undefined : 'muted' as const, cells: [<b key="n">{m.c.name}</b>, m.changes.length ? <span key="b" className="ads-row">{m.changes.map((c) => <span key={c.place} className="ads-ba">{on.length > 1 && <em className="ads-m-pl">{PLACES.find((p) => p.key === c.place)!.short}</em>}+{c.from}% <ArrowRight size={11} aria-label="to" /> <b>+{c.to}%</b></span>)}</span> : <span key="b" className="ads-muted">{on.map((k) => `+${at(m.c, k).pct}%`).join(', ') || '–'}</span>, m.changes.length ? <span key="w">{m.held.length ? `${m.held.map((h) => placeName(h.place)).join(' and ')} left out: ${m.held[0]!.why}` : 'Goes to Amazon'}</span> : <span key="w">{m.out ? `Left out: ${m.out}` : 'Tick a place'}</span>] }))} />
      </div>
    </Modal></BoxesOf>
  )
}

// ── pay less in the weak places ──
const STEPS = [10, 15, 20, 30]
interface Less { /** Bids that a limit holds: the campaign goes only with a yes to these. */ stay: LessStay | null; moved: JustMoved | null; c: PlaceCamp; best: PlaceKey; now: number; next: number | null; bid: number }
/**
 * What was changed in the last days waits for its own numbers: it has no tick, and a person can still set it. Where a limit holds some bids the
 * campaign has no tick either: it goes with a yes to exactly these bids, else not at all.
 */
export function useLess(rows: readonly Pick<Weak, 'c' | 'best' | 'moved'>[], now = new Date()) {
  const [less, setLess] = useState(20), [flipped, setFlipped] = useState<Readonly<Record<string, boolean>>>({}), no = useMemo(() => new Set(rows.filter((r) => !(flipped[r.c.id] ?? !r.moved)).map((r) => r.c.id)), [rows, flipped]), [clock] = useState(now), [yes, setYes] = useState<Readonly<Record<string, string>>>({})
  const look = useRead<{ lines: Array<{ id: string; stay: LessStay | null }> }>(rows.length ? `money-pages/pay-less?lessPct=${less}&at=${rows.map((r) => `${encodeURIComponent(r.c.id)}:${r.best}`).join(',')}` : null, { keep: false }), stays = useMemo(() => new Map((look.data?.lines ?? []).map((l) => [l.id, l.stay])), [look.data])
  const list = useMemo(() => rows.map((r): Less => { const pct = at(r.c, r.best).pct; return { ...r, stay: stays.get(r.c.id) ?? null, now: pct, next: keepBest(pct, less), bid: lowerBid(r.c.middleBidCents ?? 0, less) } }), [rows, less, stays])
  // The yes is to these bids at this %: another % or another limit asks again.
  const said = (l: Less) => !l.stay || yes[l.c.id] === JSON.stringify([less, l.stay])
  const say = (l: Less, on: boolean) => { setYes((s) => ({ ...s, [l.c.id]: on ? JSON.stringify([less, l.stay]) : '' })); setFlipped((s) => ({ ...s, [l.c.id]: on })) }
  return { less, setLess, no, clock, said, say, flip: (id: string, on: boolean) => setFlipped((s) => ({ ...s, [id]: on })), list, on: list.filter((l) => l.next != null && !no.has(l.c.id) && said(l)) }
}
export function LessBody({ s }: { s: ReturnType<typeof useLess> }) {
  return (
    <div className="ads-col ads-gap"><div className="ads-row"><span>In the weak places pay</span><SegmentedControl size="sm" ariaLabel="How much less" value={String(s.less)} onChange={(v) => s.setLess(Number(v))} options={STEPS.map((v) => ({ value: String(v), label: `${v}% less` }))} /><span className="ads-sub">All bids of the campaign go down. The % of the best place goes up by as much, so a click there costs the same.</span></div>
      <Table label="Pay less in the weak places" density="roomy" stackOnPhone columns={['Pick', 'Campaign', 'Best place', 'Middle bid', 'Best place, %', 'A click there', 'Elsewhere']} widths={['52px', '29%', '15%', '15%', '15%', '12%', '10%']}
        rows={s.list.map((o) => ({ id: o.c.id, tone: o.next == null ? 'muted' as const : undefined, cells: [<Checkbox key="c" checked={o.next != null && !s.no.has(o.c.id) && s.said(o)} disabled={o.next == null || !s.said(o)} aria-label={`Pick ${o.c.name}`} onChange={(e) => s.flip(o.c.id, e.target.checked)} />, <span key="n" className="ads-two-line ads-wraps"><b>{o.c.name}</b>{o.moved && <em>{justMovedWords(o.moved, o.c.currency, s.clock)}</em>}{o.stay && o.next != null && <Checkbox checked={s.said(o) && !s.no.has(o.c.id)} onChange={(e) => s.say(o, e.target.checked)} label={<span className="ads-small">Do it all the same: {stayWords(o.stay, o.c.currency)}</span>} />}</span>, <span key="w" className="ads-two-line"><span>{placeName(o.best)}</span><em>ACoS {pct(acosAt(o.c, o.best))}</em></span>, <span key="b" className="ads-ba">{euro(o.c.middleBidCents, o.c.currency)} <ArrowRight size={11} aria-label="to" /> <b>{euro(o.bid, o.c.currency)}</b></span>, o.next == null ? <span key="p">Not possible: it would need more than +900%</span> : <span key="p" className="ads-ba">+{o.now}% <ArrowRight size={11} aria-label="to" /> <b>+{o.next}%</b></span>, <span key="s">{euro(clickAt(o.c, o.now), o.c.currency)}, same</span>, <b key="l" className="ads-m-good">{s.less}% less</b>] }))} />
      <span className="ads-check ok"><Check size={14} aria-hidden /><span>The % goes up only when Nexus took every lower bid. The bids and the % wait {waitWords()} and go together, so you can stop all of it with one press. Then you can take it back together for 24 hours.</span></span></div>
  )
}
/** Somebody changed the campaign since the page was read, or the first press did go: what it is now. */
const movedWords = (c: { middleBidCents?: number | null; pct: number }, currency: string | null) => `It is ${c.middleBidCents == null ? '' : `${euro(c.middleBidCents, currency)}, `}+${c.pct}% now. Nothing was sent. Look again`
/** Some bids were refused, or would be: what the server says, with its reason in plain words. */
export function lessWords(said: string, currency: string | null): string {
  const m = /^(\d+) of (\d+) bids were refused \((.*)\), so the % of the best place stays as it was\.(.*)$/s.exec(said)
  const w = /^(\d+) of (\d+) bids would be refused \((.*)\), so nothing of this campaign was changed\.$/s.exec(said)
  if (w) return `${w[1]} of ${w[2]} bids would be refused: ${plainWords(w[3], { currency })}. So nothing of this campaign was changed.`
  return m ? `${m[1]} of ${m[2]} bids ${m[1] === '1' ? 'was' : 'were'} refused: ${plainWords(m[3], { currency })}. So the % of the best place stays as it was.${m[4]}` : plainWords(said, { currency }) || said
}
export function LessReview({ list, less, onSent, onClose }: { list: readonly Less[]; less: number; onSent: () => void; onClose: () => void }) {
  const [fixed] = useState(list), [ways, setWays] = useState<Ways>({})
  return <Review title={`Pay ${less}% less in the weak places of ${many(fixed.length, 'campaign')}`} saveLabel={`Send ${fixed.length} to Amazon`} doneVerb="sent" summary={`All bids of these campaigns and one % each. ${WAITS_SHORT}, so you can stop all of it. Then you can take it back together for 24 hours.`}
    changes={fixed.map((o) => ({ id: o.c.id, where: o.c.name, what: <>All bids, and {placeName(o.best).toLowerCase()}</>, now: `${euro(o.c.middleBidCents, o.c.currency)}, +${o.now}%`, next: `${euro(o.bid, o.c.currency)}, +${o.next}%`, note: o.stay ? stayWords(o.stay, o.c.currency) : `A click at the best place still costs ${euro(clickAt(o.c, o.now), o.c.currency)}` }))}
    send={async () => {
      const { lines, all } = await sendLines<Line & { changed?: { middleBidCents?: number | null; pct: number } }>('money-pages/pay-less', { campaigns: fixed.map((o) => ({ id: o.c.id, best: o.best, saw: { middleBidCents: o.c.middleBidCents ?? null, pct: o.now }, ...(o.stay ? { keep: o.stay } : {}) })), lessPct: less }), got = lines ?? fixed.map((o): Line & { changed?: undefined } => ({ id: o.c.id, ok: all.ok, ...(all.ok ? { note: all.words, queue: all.queue } : { error: all.words }) })), by = new Map(got.map((l) => [l.id, l]))
      emitAdsChange('ads.placement.changed'); emitAdsChange('ads.bid.changed'); setWays(waysOf(got)); onSent()
      return Object.fromEntries(fixed.map((o) => { const l = by.get(o.c.id); return [o.c.id, l?.ok ? { ok: true, words: wentWords(l, 'On its way') } : { ok: false, words: l?.changed ? movedWords(l.changed, o.c.currency) : (l?.error && lessWords(l.error, o.c.currency)) || 'No answer for this one' }] }))
    }} queued={queued(ways)} back={Object.keys(ways).length ? (_went, stop) => wayBack(ways, 'ads.placement.changed', stop) : null} onClose={onClose} />
}
/** At most this many in one request: every campaign is all its keywords. */
const AT_ONCE = 20
export function LessWindow({ campaigns, asked, onSent, onClose }: { campaigns: readonly PlaceCamp[]; /** Only these, when a person ticked some. */ asked: readonly string[] | null; onSent: () => void; onClose: () => void }) {
  const all = useMemo(() => weakOf(asked ? campaigns.filter((c) => asked.includes(c.id)) : campaigns), [campaigns, asked]), rows = useMemo(() => all.slice(0, AT_ONCE), [all]), s = useLess(rows), [look, setLook] = useState(false), left = asked ? asked.length - all.length : 0, fresh = all.filter((w) => !w.moved).length
  if (look) return <LessReview list={s.on} less={s.less} onSent={onSent} onClose={onClose} />
  return (
    <DetailModal open onClose={onClose} title="Pay less in the weak places" subtitle={rows.length ? `${fresh ? `${many(fresh, 'campaign')} ${fresh === 1 ? 'sells' : 'sell'} well at one place and ${fresh === 1 ? 'loses' : 'lose'} money at another. ` : ''}Keep the good place, pay less for the rest. ${movedCount(all.length - fresh, fresh > 0)}`.trim() : undefined}
      footer={<><span className="ads-sub">{all.length > rows.length ? `The ${rows.length} that lose the most come first. ` : ''}{left > 0 ? `${many(left, 'campaign')} you ticked ${left === 1 ? 'is' : 'are'} left out: they have no weak place, or somebody else sets them.` : 'Campaigns with an hourly plan are left out: there the plan decides.'}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={s.on.length ? null : 'Pick a campaign first'} onClick={() => setLook(true)}>Look and save…</Button></>}>
      {rows.length ? <LessBody s={s} /> : <EmptyState title="Nothing to do here" description="No campaign sells well at one place and loses money at another." />}
    </DetailModal>
  )
}
