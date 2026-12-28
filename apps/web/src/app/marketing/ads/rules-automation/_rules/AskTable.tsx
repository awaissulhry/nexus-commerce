'use client'

/**
 * The questions that wait, one line each: a tick, the keyword and where it is, why, the bid now, the new one in a small box,
 * and what it means. The same table in the window of all rules and in the tab "Waiting" of one. After a yes or a no the last
 * column says what became of each line.
 */
import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight, LockKeyhole } from 'lucide-react'
import { SummaryTable } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import { Button, Checkbox, Input, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { stopAll } from '../../_parts/press'
import type { Stopped } from '../../_parts/stopChange'
import { secondsLeft, stopSays, wayBackSays, type Queued } from '../../_parts/stopTime'
import { emitAdsChange } from '../_shared/adsBus'
import { lostSaid, saysLost } from '../../_shared/lostWords'
import { changedSaid, type Changed } from '../../_shared/shown'
import { afterAnswer, keeper, linesNow, sameCard, type How, type Newer } from '../../_shared/waitingList'
import { currencySymbol } from '../bid/_shared/format'
import { BRAIN_MEANS, bidOf, boxProblem, boxText, countAsks, isOwn, lineWith, means, ownSaid, type AskCount, type AskLine } from './asks'

/** How a page says yes or no to its questions, and takes that back. */
export interface AskCalls {
  /** `own`: the number the person wrote in place of the one that was asked, in cents. */
  decide: (lines: readonly AskLine[], yes: boolean, own: (l: AskLine) => number | null) => Promise<Record<string, Answered>>
  /** Is there a way back for what just went? */
  canGoBack: (lines: readonly AskLine[], yes: boolean) => Promise<boolean>
  back: (lines: readonly AskLine[], yes: boolean, results: Readonly<Record<string, Answered>>) => Promise<Record<string, Answered>>
  /** Stops what still waits its seconds, when it is not a change in the queue. */
  stop?: (queueId: string) => Promise<Stopped>
  /** What a question is about: "Keyword", "Search". */
  noun: string
  /** What a no does. */
  no: string
  /** Where a yes goes back, when that is not here: said once it cannot be stopped any more. */
  later?: string
}
const STOPPED = 'Stopped: it waits again'
export interface Decided { yes: boolean; /** What went was taken back. */ back?: boolean; results: Record<string, Answered>; lines: AskLine[] }
/** `queue`: what of this yes still waits and can be stopped. */
export interface Answered { /** The answer was lost, and the server had the press already. */ known?: true; ok: boolean; words: string; /** It moved since the page was read: nothing was sent, and this is what it is now. */ changed?: Changed | { now: string; next: string; stamp?: string }; queue?: Queued[]; /** What asks for it back when it did not go through a queue. */ handle?: string; /** Where the person can do it by hand. */ go?: { href: string; words: string } }
export interface Asks {
  /** The questions as they are now: with the numbers of an answer until the list has them too. */
  lines: AskLine[] | null
  yes: ReadonlySet<string>; flip: (ids: readonly string[], on: boolean) => void
  text: Readonly<Record<string, string>>; write: (id: string, t: string) => void
  count: (shown: readonly AskLine[]) => AskCount
  decided: Decided | null; busy: string | null
  decide: (lines: readonly AskLine[], yes: boolean) => Promise<void>
  /** Puts back what the last yes or no did; null when there is nothing to put back. */
  back: (() => Promise<void>) | null
  /** Stops what of the last yes still waits its seconds; its question waits again. */
  stop: () => Promise<void>
  noun: string; no: string; later?: string
  clear: () => void
}

/** The rule wrote its new number down before the value moved: the answer is newer, while the value of now (eBay: the question) is the same one. */
const HOW: How<AskLine> = {
  same: (l, n) => (l.ebay ? n.seen?.stamp === l.seen?.stamp && n.seen?.next === l.seen?.next : n.nowCents === l.nowCents && sameCard(n.shown?.stamp, l.shown?.stamp)), take: (l, n) => ({ ...l, now: n.now, next: n.next, nowCents: n.nowCents, nextCents: n.nextCents, shown: n.shown, seen: n.seen }),
}
const kept = keeper<AskLine>()
/** The ticks, the numbers of the person, and the yes or no itself. Every line starts ticked; a later read keeps the choice. */
export function useAsks(read: readonly AskLine[] | null, after: () => void, calls: AskCalls): Asks {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()), [text, setText] = useState<Record<string, string>>({}), [decided, setDecided] = useState<Decided | null>(null), [busy, setBusy] = useState<string | null>(null), [undoable, setUndoable] = useState(false), [newer, setNewer] = useState<Newer<AskLine>>(kept.now)
  const lines = useMemo(() => (read ? linesNow(read, newer, HOW) : null), [read, newer])
  const yes = useMemo(() => new Set((lines ?? []).filter((l) => !off.has(l.id)).map((l) => l.id)), [lines, off])
  const flip = useCallback((ids: readonly string[], on: boolean) => setOff((s) => { const n = new Set(s); for (const id of ids) { if (on) n.delete(id); else n.add(id) } return n }), [])
  const write = useCallback((id: string, t: string) => setText((s) => ({ ...s, [id]: t })), [])
  const tell = (bids: boolean) => { emitAdsChange('ads.suggestion.changed'); if (bids) emitAdsChange('ads.bid.changed'); after() }

  const decide = async (asked: readonly AskLine[], say: boolean) => {
    setBusy(say ? 'Sending…' : 'Saving…')
    const results = await calls.decide(asked, say, (l) => (isOwn(l, text) ? bidOf(l, text) : null))
    const went = asked.filter((l) => results[l.id]?.ok)
    setUndoable(went.length > 0 && await calls.canGoBack(went, say))
    const now = afterAnswer(asked, (l) => lineWith(l, results[l.id]?.changed))
    if (now.moved.length) { setNewer(kept.add(now.newer)); flip(now.moved, false); setText((s) => Object.fromEntries(Object.entries(s).filter(([id]) => !now.newer[id]))) }
    setDecided({ yes: say, results, lines: now.lines }); setBusy(null); tell(say)
  }
  const back = async () => {
    if (!decided) return
    setBusy('Taking back…')
    const good = decided.lines.filter((l) => decided.results[l.id]?.ok && decided.results[l.id]!.words !== STOPPED)
    setDecided({ ...decided, back: true, results: { ...decided.results, ...await calls.back(good, decided.yes, decided.results) } }); setUndoable(false); setBusy(null); tell(decided.yes)
  }
  const stop = async () => {
    if (!decided) return
    setBusy('Stopping…')
    const next = { ...decided.results }, stops = await stopAll(queueOf(decided), calls.stop)
    for (const l of decided.lines) {
      const queue = next[l.id]?.queue
      if (!queue?.length) continue
      const late = queue.map((q) => stops.get(q.queueId)!).find((x) => !x.ok)
      // Nexus could not decide it: "Stop" stays.
      next[l.id] = late ? { ok: true, words: `On its way. ${late.words}`, ...(late.again ? { queue } : {}) } : { ok: true, words: STOPPED }
    }
    setDecided({ ...decided, results: next }); setUndoable(undoable && Object.values(next).some((r) => r.ok && r.words !== STOPPED)); setBusy(null); tell(true)
  }
  return { lines, yes, flip, text, write, stop, count: (shown) => countAsks(shown, yes, text), decided, busy, decide, back: undoable ? back : null, clear: () => { setDecided(null); setUndoable(false) }, noun: calls.noun, no: calls.no, later: calls.later }
}

const Place = ({ p }: { p: { name: string; href: string | null } }) => (p.href ? <AdsLink className="ads-link" href={p.href}>{p.name}</AdsLink> : <>{p.name}</>)

/** Every change that one yes sends. On a phone it opens in its card; in the table in a row of its own, so that nothing beside it moves. */
const List = ({ lines }: { lines: readonly string[] }) => <ul className="ads-b-alsolist">{lines.map((x, i) => <li key={i}>{x}</li>)}</ul>

export function AskTable({ label, lines, a }: { label: string; lines: readonly AskLine[]; a: Asks }) {
  // Big numbers and long names of campaigns need the table that becomes blocks when it has no room.
  const Grid = lines.some((l) => l.box) ? Table : SummaryTable
  const box = lines.some((l) => l.own || l.box), done = a.decided, phone = useNarrow(), [opened, setOpened] = useState<ReadonlySet<string>>(new Set()), turn = (id: string) => setOpened((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  // The boxes of numbers that are no bids are all as wide as the longest one asked for, so they stand under each other; one with a longer number of the person's own grows alone.
  const widest = Math.max(4, ...lines.map((l) => (l.box ? boxText(l, {}).length : 0)))
  const open = lines.filter((l) => !l.held), all = open.length > 0 && open.every((l) => a.yes.has(l.id)), some = open.some((l) => a.yes.has(l.id))
  return (<>
    {!done && lines.length > 1 && <div className="ads-row"><Checkbox checked={all} ref={(el) => { if (el) el.indeterminate = some && !all }} onChange={(e) => a.flip(lines.map((l) => l.id), e.target.checked)} label={all ? `All ${lines.length} picked` : `Pick all ${lines.length}`} /></div>}
    <Grid label={label} density="roomy" stackOnPhone columns={['Pick', a.noun, 'Why', 'Now', 'New', done ? 'What happened' : 'What it means']}
      widths={box ? ['52px', '29%', done ? '20%' : '27%', '9%', done ? '10%' : '14%', done ? '28%' : '17%'] : ['52px', undefined, done ? '20%' : '24%', '108px', '108px', done ? '27%' : '19%']} align={[undefined, undefined, undefined, 'right', 'right', done ? 'left' : undefined]}
      rows={lines.flatMap((l) => {
        const r = done?.results[l.id], bad = boxProblem(l, a.text), shows = !!l.also && opened.has(l.id)
        return [{ id: l.id, tone: l.held ? 'muted' as const : undefined, cells: [
          <span key="c" className="ads-b-pick">{l.held && !done ? <Tooltip label={`${l.held}. A no is possible.`} portal><span className="ads-b-shut"><Checkbox checked={a.yes.has(l.id)} aria-label={`Pick ${l.name} for a no: ${l.held}`} onChange={(e) => a.flip([l.id], e.target.checked)} /><LockKeyhole size={12} aria-hidden /></span></Tooltip>
            : <Checkbox checked={a.yes.has(l.id)} disabled={!!done} aria-label={`Pick ${l.name}`} onChange={(e) => a.flip([l.id], e.target.checked)} />}</span>,
          <span key="n" className="ads-two-line ads-wraps"><b>{l.href ? <Place p={{ name: l.name, href: l.href }} /> : l.name}{l.match && <i className="ads-b-match">{l.match}</i>}</b><em>{l.sub ?? <>{l.to && `${l.to} `}{l.campaign ? <Place p={l.campaign} /> : 'No campaign'}{l.adGroup && <>, <Place p={l.adGroup} /></>}</>}</em>{l.also && <span className="ads-b-also"><Button size="xs" variant="link" inline wrap aria-expanded={shows} onClick={() => turn(l.id)}>{shows ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />} {l.also.tag}</Button>{shows && phone && <List lines={l.also.lines} />}</span>}</span>,
          <span key="w" className="ads-b-why">{l.held ? <b>{l.held}</b> : l.why}{l.brain && <Tooltip label={BRAIN_MEANS} portal><span tabIndex={0}><Tag tone="info">Brain decides</Tag></span></Tooltip>}<em>{l.held ? l.why : l.age}</em></span>,
          l.now,
          l.own && !done ? <span key="x" className="ads-b-new" data-box={l.box ? '' : undefined} style={l.box && ({ '--w': `${Math.max(widest, boxText(l, a.text).length) + 1}ch` } as CSSProperties)}><Input size="sm" className="ads-b-own" inputMode="decimal" maxLength={l.box?.most ?? 7} prefix={l.box ? l.box.before : currencySymbol(l.currency)} suffix={l.box?.after} value={boxText(l, a.text)} aria-invalid={!!bad || undefined} title={bad ?? undefined} onChange={(e) => a.write(l.id, e.target.value)} aria-label={`${l.box?.what ?? 'New bid'} of ${l.name}, you may change it`} />{bad ? <em data-bad>{bad}</em> : isOwn(l, a.text) && <em>Nexus: {l.next}</em>}</span>
            : <b key="x">{isOwn(l, a.text) && done?.yes ? ownSaid(l, a.text) : l.next}</b>,
          done ? r ? r.ok && r.words.length < 34 ? <Tag key="r" tone={done.yes ? 'positive' : 'neutral'}>{r.words}</Tag> : <span key="r" className={`ads-small ads-wraps${r.ok ? '' : ' ads-b-bad'}`}>{r.words}{r.go && <> <AdsLink className="ads-link" href={r.go.href}>{r.go.words}</AdsLink></>}</span> : <span key="r" className="ads-muted">Still waits</span> : <span key="e" className={l.held ? 'ads-muted' : undefined}>{l.effect && !l.held ? l.effect : means(l, a.text)}</span>,
        ] }, ...(shows && !phone ? [{ id: `${l.id}+`, tone: l.held ? 'muted' as const : undefined, cells: ['', <List key="l" lines={l.also!.lines} />, '', '', '', ''] }] : [])]
      })} />
  </>)
}

/** "9 of 10 picked. 1 cannot get a yes." and what a number of your own means. */
export function AskSaid({ shown, a }: { shown: readonly AskLine[]; a: Asks }) {
  const c = a.count(shown)
  return <span className="ads-sub">{c.can.length} of {shown.length} picked.{c.shut > 0 && ` ${c.shut} cannot get a yes.`}{c.own > 0 && ` ${c.own} with your own number: it does not count for Auto.`} {a.no}</span>
}
/** Where nothing takes it back here later: only how long it can still be stopped. */
const stopping = (d: Decided, went: number, now: number): string => { const can = queueOf(d).filter((q) => q.stopAt > now); return can.length ? ` ${stopSays(can.length, secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), went)}` : '' }
/** What of the last yes can still be stopped. */
export const queueOf = (d: Decided | null): Queued[] => Object.values(d?.results ?? {}).flatMap((r) => r.queue ?? [])
/** Every line moved since the page was read: nothing went, and the way on is to look at the new numbers in this window. */
export const nothingWent = (d: Decided): boolean => { const all = Object.values(d.results); return all.some((r) => r.changed) && !all.some((r) => r.ok) }
/** After the yes or the no: what happened, in one sentence, and how long it can be stopped or go back. `now`: the clock. */
export function DecidedSaid({ d, now, back, later }: { d: Decided; now: number; back: boolean; later?: string }) {
  const all = Object.entries(d.results), moved = all.filter(([, r]) => r.changed).length, ok = all.filter(([, r]) => r.ok), stopped = ok.filter(([, r]) => r.words === STOPPED).length, brain = d.lines.filter((l) => l.brain && d.results[l.id]?.ok).length, dark = all.filter(([, r]) => !r.ok && !r.changed && saysLost(r.words)).length, bad = all.length - ok.length - moved - (d.back ? 0 : dark), went = ok.length - brain - stopped
  if (d.back) return <span className="ads-b-said" data-bad={bad > 0}>{ok.length > 0 && <b>{ok.length === 1 ? 'Taken back. The question waits again.' : `${ok.length} taken back. The questions wait again.`}</b>}{bad > 0 && ` ${bad} not: the line says why.`}</span>
  if (all.some(([, r]) => r.known && r.queue?.length)) return <span className="ads-b-said"><b>Nexus got it, and nothing was sent twice.</b>{stopping(d, went, now)} The list shows what waits.</span>
  if (moved > 0 && moved === all.length) return <span className="ads-b-said" data-bad><b>{changedSaid(moved, all.length)}. Nothing was sent.</b> The new numbers stand in the list: look, and say yes again.</span>
  if (dark > 0 && dark === all.length) return <span className="ads-b-said" data-bad><b>{lostSaid(dark, all.length, d.yes)}</b></span>
  if (!d.yes) return <span className="ads-b-said" data-bad={bad + dark > 0}><b>{ok.length} times no, saved.</b> Nothing goes to the shop.{dark > 0 && ` ${lostSaid(dark, all.length, false)}`}{bad > 0 && ` ${bad} refused: the line says why.`}</span>
  return <span className="ads-b-said" data-bad={bad + dark > 0}><b>{[went > 0 || !(brain || stopped) ? `${went} on ${went === 1 ? 'its' : 'their'} way.` : '', stopped ? `${stopped} stopped, nothing was sent.` : ''].filter(Boolean).join(' ')}</b>{brain > 0 && ` ${brain} given to the Brain.`}{moved > 0 && ` ${changedSaid(moved, all.length)}, and ${moved === 1 ? 'waits with its new number' : 'wait with their new numbers'}.`}{dark > 0 && ` ${lostSaid(dark, all.length, true)}`}{bad > 0 && ` ${bad} refused: the line says why.`}{went > 0 && (back ? ` ${wayBackSays(queueOf(d), went, now)}` : stopping(d, went, now) || (later && ` ${later}`))}</span>
}
