'use client'

/**
 * After "Build", for every maker, and for a start of before: how far it is, an answer that got lost, what the shop took, raise
 * the bids, take it back. What it says stands in `launch.ts` and `after.ts`; the writes are the ones of the Ad Manager.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { CircleX, Moon, RefreshCw, Rocket, TrendingUp } from 'lucide-react'
import { Banner, Disclosure, Field, JobProgress, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, RadioCard, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import type { AdsStartDetail, AdsStartPart, AdsStartProgress } from '@nexus/shared/ads-makers'
import { ChannelMark } from '../../_frame'
import { ADS_ROOT } from '../../_frame/menu'
import { NEEDS_ADS } from '../../_shared/whole'
import { NotRead } from '../../_parts/states'
import { money, unitsOf } from '../../campaigns/_manager/format'
import { DoneFoot, Leave, OnTheWay, outcomeWords, PastLimits, Results, useFlow } from '../../campaigns/_manager/windows/flow'
import { Go } from '../../campaigns/_manager/parts'
import { goesSays } from '../../campaigns/_manager/wait'
import { readBackAgain, readStart } from './api'
import { backStepsOf, backWhy, goSteps, isPaused, loose, madeFrom, reachable, type How } from './after'
import { allRight, differences, isKept, isThere, lookedAgain, readable, type Made, type MadeState, type ReadBack } from './launch'
import { Planned } from './parts'
import { finishOf, useLaunch } from './useLaunch'
import '../../campaigns/_manager/manager.css'
import './makers.css'

const many = (n: number) => `${n} ${n === 1 ? 'campaign' : 'campaigns'}`
const UNSEEN = { word: 'Not seen yet', tone: 'warning' as const }
const WORD: Readonly<Record<MadeState, { word: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' }>> = { arrived: { word: 'Arrived', tone: 'positive' }, part: { word: 'Only a part', tone: 'warning' }, refused: { word: 'Refused', tone: 'danger' }, unknown: { word: 'Not known', tone: 'neutral' }, kept: { word: 'Only in Nexus', tone: 'neutral' } }
export const shopOf = (channel: 'amazon' | 'ebay' | 'both'): string => (channel === 'both' ? 'the shops' : channel === 'ebay' ? 'eBay' : 'Amazon')

// ── while it is built ────────────────────────────────────────────────────────

export function BuildingWindow({ campaigns, progress, lost, names, shop, onAgain, onClose }: { campaigns: number; progress: AdsStartProgress | null; lost: boolean; names: readonly string[]; shop: string; onAgain: () => void; onClose: () => void }) {
  if (lost) return (
    <Modal open onClose={onClose} size="md" title="No answer yet" footer={<><Button onClick={onClose}>Close</Button><span className="ads-grow" /><Button variant="primary" onClick={onAgain}>Ask again</Button></>}>
      <Banner tone="warning" title="The start may still run">Nexus did not get an answer in time. Ask again in a moment: Nexus waits for the same start. Nothing is built twice.</Banner>
    </Modal>
  )
  const done = progress?.done ?? 0, all = progress?.total || campaigns, end = done >= all && all > 0
  return (
    <Modal open onClose={onClose} size="md" title={`Nexus builds ${many(campaigns)}`} subtitle="You can close this window and the page: it goes on. You find it again under “Started before”." footer={<><span className="ads-grow" /><Button onClick={onClose}>Close, go on in the back</Button></>}>
      <div className="ads-col ads-gap">
        <JobProgress label={end ? `Looking at ${shop} once more` : all === 1 ? 'Building it' : `Campaign ${Math.min(done + 1, all)} of ${all}`} value={progress ? done : undefined} max={all} detail={progress?.campaign ?? undefined} />
        <SummaryTable label="Campaigns" density="roomy" stackOnPhone={false} columns={['Campaign', '']} widths={['72%', '28%']} align={[undefined, 'right']} rows={names.slice(0, 14).map((n, i) => ({ id: `${i}`, tone: progress && i >= done ? 'muted' as const : undefined, cells: [<span key="n" className="ads-any">{n}</span>, <span key="s" className="ads-sub">{!progress ? '' : i < done ? 'Sent' : i === done ? 'Now' : 'Waits'}</span>] }))} />
        {names.length > 14 && <span className="ads-small ads-muted">and {names.length - 14} more</span>}
      </div>
    </Modal>
  )
}

// ── what was made ────────────────────────────────────────────────────────────

export type View = 'receipt' | 'raise' | 'back'
export interface StartWindowProps {
  made: Made
  /** Just built, or a start of before. */
  fresh?: boolean
  channel: 'amazon' | 'ebay' | 'both'
  view?: View
  onClose: () => void
  /** The campaigns changed: the list behind it is read again. */
  onChanged?: () => void
  /** Read already, for a start of before. */
  start?: AdsStartDetail
  /** What else is said about this start (rules that came along, days that were not taken). */
  children?: ReactNode
}
const SAYS = (m: Made, live: AdsStartDetail | null, eb: boolean): { title: string; sub: string } => {
  const day = m.dayCents ? money(m.dayCents, m.currency) : null, bids = live?.bids ?? (m.startAt === 'full' ? 'full' : m.startAt)
  if (bids === 'low') return { title: 'Built. Now look, then raise the bids.', sub: 'Every bid is very low now: almost nothing is spent.' }
  if (bids === 'paused') return { title: 'Built. It is paused now.', sub: 'It costs nothing until you start it.' }
  if (bids === 'gone') return { title: 'Taken back.', sub: 'None of its campaigns runs any more.' }
  return { title: 'Built. It runs now.', sub: eb && !day ? 'You pay only when it sells.' : day ? `It costs about ${day} a day from now.` : 'It spends from now.' }
}

export function StartWindow({ made, fresh, channel, view: first = 'receipt', onClose, onChanged, start, children }: StartWindowProps) {
  const router = useRouter(), noAds = usePermission('ads.campaigns.manage') ? null : NEEDS_ADS, eb = channel === 'ebay', shop = shopOf(channel), Shop = shop.replace(/^t/, 'T')
  const [view, setView] = useState<View>(first), [back, setBack] = useState<ReadBack | null>(made.readBack), [looked, setLooked] = useState(made.readBack != null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdsStartDetail | null>(start ?? null), [unread, setUnread] = useState(false)
  const load = useCallback(async () => { if (!made.startId) return; setUnread(false); try { setDetail(await readStart(made.startId)) } catch { setUnread(true) } }, [made.startId])
  useEffect(() => { void load() }, [load])

  const again = async () => {
    setBusy(true); setBad(null)
    try { const v = await readBackAgain<ReadBack>(made.ids); setBack(readable(v)); setLooked(true); if (!readable(v)) setBad(`${shop} could not be read. It is often busy for a minute.`) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) }
    void load()
  }
  const changed = () => { void load(); onChanged?.() }, fin = useLaunch<unknown>(changed)
  if (view !== 'receipt') return <AfterWindow view={view} name={made.name} detail={detail} unread={unread} onRetry={() => void load()} onBack={() => setView('receipt')} onClose={onClose} onChanged={changed} />

  // After "Finish it" the start says itself what is there.
  const now = lookedAgain(fin.phase === 'done' && detail ? madeFrom(detail) : made, back), lines = now.lines, unseen = lines.filter((l) => l.unseen).length, ok = lines.filter((l) => l.state === 'arrived').length, there = lines.filter(isThere).length, kept = lines.filter(isKept).length, no = lines.length - there - kept, test = kept > 0 && !there && !no, off = differences(back), whole = now
  const cut = detail?.state === 'stopped', finish = detail?.finish ? <Go variant="primary" room="Finishing…" heldReason={noAds} busy={fin.phase === 'building'} onClick={() => { if (fin.phase === 'lost') { fin.again(); return } const f = finishOf(detail.channel, detail.id); fin.press(f.url, f.body) }}>{fin.phase === 'lost' ? 'Ask again' : fin.phase === 'building' ? 'Finishing…' : 'Finish it'}</Go> : null
  const missing = eb && !!detail && loose(detail).length > 0, right = !missing && (allRight(whole) || (lines.length > 0 && ok === lines.length && eb)), notRead = !eb && !back, s = SAYS(made, detail, eb), live = detail ? reachable(detail.campaigns) : []
  const canRaise = detail ? goSteps(detail, detail.campaigns).length > 0 : made.startAt !== 'full' && made.ids.length > 0, paused = live.length > 0 && live.every(isPaused)
  return (
    <Modal open onClose={onClose} size="lg" title={fresh ? (test ? 'Built in Nexus only: this is a test' : there ? s.title : 'Nothing was built') : made.name} subtitle={cut ? 'Nexus ended while it was being built.' : test ? `Nothing went to ${shop}. Nothing runs and nothing costs.` : there || !fresh ? `${unseen ? `${Shop} took ${there} of ${many(lines.length)}, and ${there - unseen} of them ${there - unseen === 1 ? 'shows' : 'show'} by now` : `${there} of ${lines.length} ${lines.length === 1 ? 'campaign is' : 'campaigns are'} at ${shop}`}. ${s.sub}` : 'Look below why. Repair it on the page and build again.'}
      footer={<>
        {made.startId && there > 0 && <Button heldReason={noAds ?? (detail && !live.length ? 'None of its campaigns runs any more' : null)} onClick={() => setView('back')}>Take back…</Button>}
        {!eb && made.ids.length > 0 && <Go room="Looking…" busy={busy} onClick={() => void again()}><RefreshCw size={13} aria-hidden /> Check again</Go>}
        <span className="ads-grow" />
        {(there > 0 || test) && <Button variant={canRaise || finish ? undefined : 'primary'} onClick={() => { onClose(); router.push(`${ADS_ROOT}/campaigns?level=campaigns`) }}>See the campaigns</Button>}
        {finish}
        {canRaise && !finish && <Button variant="primary" heldReason={noAds} onClick={() => setView('raise')}>{paused ? <><Rocket size={14} aria-hidden /> Start it…</> : <><TrendingUp size={14} aria-hidden /> Raise the bids…</>}</Button>}
        {!there && !test && !finish && <Button variant="primary" onClick={onClose}>{fresh ? 'Back to the page' : 'Close'}</Button>}
      </>}>
      <div className="ads-col ads-gap">
        {cut ? <Banner tone="warning" title="It broke off in the middle">{`${there} of ${detail.asked} ${detail.asked === 1 ? 'campaign' : 'campaigns'} ${there === 1 ? 'is' : 'are'} at ${shop}, as far as Nexus knows. `}{detail.finish ? `“Finish it” looks first what is at ${shop}, and makes only what is missing. Nothing is built twice.` : 'Look at them in the Ad Manager.'}</Banner>
          : test ? <Banner tone="info" title={`Test mode: ${shop} got nothing`}>It stands in the Ad Manager, in Nexus only. Do not build it once more: it would stand there twice.</Banner>
          : !there ? <Banner tone="danger" title={`${Shop} took nothing`}>Nothing runs and nothing costs. The line says why.</Banner>
          : no ? <Banner tone="warning" title={`${many(no)} did not arrive`}>The others are at {shop}. The line says why. Repair it, then build only that one again: a name that is there already is never built twice.</Banner>
          : unseen && ok + unseen + kept === lines.length ? <Banner tone="warning" title={`Amazon does not show ${unseen === 1 ? 'one campaign' : many(unseen)} yet`}>Amazon took {unseen === 1 ? 'it' : 'them'} and gave {unseen === 1 ? 'it a number' : 'each a number'}. To show {unseen === 1 ? 'it' : 'them'} often takes a minute: press “Check again”. Do not build {unseen === 1 ? 'it' : 'them'} once more.</Banner>
          : ok + kept < lines.length ? <Banner tone="warning" title={`${many(lines.length - ok - kept)} arrived, but not with everything`}>The line says what is missing or different. {finish ? '“Finish it” sends only that.' : 'Add it in the Ad Manager: the campaign is there already.'}</Banner>
          : missing ? <Banner tone="warning" title="The campaign is there, but not with everything">What is missing stands below. {finish ? '“Finish it” sends only that.' : 'Add it in the Ad Manager.'}</Banner>
          : right ? <Banner tone="success" title="Everything arrived">{eb ? 'eBay took the campaign and all its parts.' : 'Names, budgets, products and words at Amazon are the same as you asked.'}</Banner>
          : notRead ? <Banner tone="warning" title={fresh || looked ? `Built, but ${shop} could not be read back` : `All were sent. Nobody has looked at ${shop} again`}>{fresh || looked ? `The campaigns were sent. If all is right there, Nexus does not know yet. ${shop} is often busy for a minute: press “Check again”.` : 'Press “Check again” to compare what is there with what you asked.'}</Banner>
          : <Banner tone="warning" title={`${off.length} ${off.length === 1 ? 'thing is' : 'things are'} different at Amazon`}>The campaigns are there. Look at the list under them.</Banner>}
        {kept > 0 && !test && <Banner tone="info" title={`Test mode: ${many(kept)} only in Nexus`}>Nothing of it went to the shop. Do not build it once more.</Banner>}
        {fin.words && <Banner tone="warning" title="Not finished yet">{fin.words}</Banner>}
        {fin.phase === 'lost' && <Banner tone="warning" title="No answer yet">It may still run. Asking again waits for the same work: nothing is built twice.</Banner>}
        {bad && <p className="ads-check mk-bad"><CircleX size={14} aria-hidden /><span>{bad}</span></p>}
        {lines.length > 0 && <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', `At ${shop}`, 'Good to know']} widths={['46%', '18%', '36%']} align={[undefined, undefined, 'left']} rows={lines.slice(0, 20).map((l) => { const w = l.unseen ? UNSEEN : WORD[l.state]; return { id: l.key, cells: [<span key="c" className="mk-lv"><ChannelMark channel={l.channel} size={14} /><b>{l.name}</b></span>, <Tag key="t" tone={w.tone}>{w.word}</Tag>, <span key="s" className="ads-any">{l.says || '–'}</span>] } })} />}
        {lines.length > 20 && <span className="ads-small ads-muted">and {lines.length - 20} more{ok === lines.length ? ', all arrived' : ''}</span>}
        {off.length > 0 && <Disclosure open summary={`What is different (${off.length})`}><SummaryTable label="What is different" density="roomy" stackOnPhone columns={['What', 'Name', 'Different']} widths={['18%', '34%', '48%']} align={[undefined, undefined, 'left']} rows={off.slice(0, 40).map((d) => ({ id: d.key, cells: [d.kind, <span key="w" className="ads-any">{d.what}</span>, <span key="s" className="ads-any">{d.says}</span>] }))} />{off.length > 40 && <span className="ads-small ads-muted">and {off.length - 40} more</span>}</Disclosure>}
        {detail && loose(detail).length > 0 && !fresh && <Banner tone="warning" title="Not everything went as asked"><ul className="mk-list">{loose(detail).slice(0, 12).map((p) => <li key={p}>{p}</li>)}</ul></Banner>}
        {children}
      </div>
    </Modal>
  )
}

// ── raise, or take back ──────────────────────────────────────────────────────

const bidWords = (c: { from: number; to: number } | null, currency: string): string => (!c ? '–' : c.from === c.to ? money(c.from, currency) : `${money(c.from, currency)} to ${money(c.to, currency)}`)
const HOW: ReadonlyArray<{ how: How; title: string; says: string; ebay?: { title: string; says: string } }> = [
  { how: 'sleep', title: 'Sleep', says: 'All bids go down to the lowest one. It wakes up in a minute, with the bids of today.' },
  { how: 'pause', title: 'Pause', says: 'They stop. Starting again can take an hour.', ebay: { title: 'Pause', says: 'eBay stops the ads until you start them again.' } },
  { how: 'archive', title: 'Archive for ever', says: 'They never come back. All their numbers stop.', ebay: { title: 'End for ever', says: 'They never come back. All their numbers stop.' } },
]
function AfterWindow({ view, name, detail, unread, onRetry, onBack, onClose, onChanged }: { view: 'raise' | 'back'; name: string; detail: AdsStartDetail | null; unread: boolean; onRetry: () => void; onBack: () => void; onClose: () => void; onChanged: () => void }) {
  const flow = useFlow(onChanged), group = useId(), [picked, setPicked] = useState<How | null>(null), [typed, setTyped] = useState(''), done = flow.phase === 'done', raise = view === 'raise'
  if (!detail) return <Modal open onClose={onClose} size="lg" title={raise ? `Raise the bids of ${name}` : `Take ${name} back`} footer={<><Button onClick={onBack}>Back</Button><span className="ads-grow" /></>}>{unread ? <NotRead what="This start" onRetry={onRetry}>Nothing was changed.</NotRead> : <JobProgress label="Reading its campaigns" />}</Modal>
  const eb = detail.channel === 'ebay', list = detail.campaigns, up = goSteps(detail, list), cur = detail.currency, all = list.filter((c) => up.some((s) => s.line.id === c.id)), startIt = all.length > 0 && all.every(isPaused)
  // Sleep stands first and is the picked one: the way for a stop that is not for ever. Where it is not possible, the next one that is.
  const how = picked ?? HOW.find((h) => !backWhy(detail, list, h.how))?.how ?? 'archive', steps = raise ? up : backStepsOf(detail, list, how), day = all.reduce((a, c) => a + (c.dailyBudgetCents ?? 0), 0)
  const why = steps.length ? how === 'archive' && !raise && typed.trim() !== detail.name.trim() ? 'Type the name first' : null : raise ? 'Its bids are not low, and nothing is paused' : backWhy(detail, list, how) ?? 'Nothing to change'
  const verb = raise ? `${startIt ? 'Start it' : 'Start spending'}${day ? `, about ${money(day, cur)} a day` : ''}` : how === 'sleep' ? 'Let them sleep' : how === 'pause' ? 'Pause them' : eb ? 'End for ever' : 'Archive them for ever'
  return (
    <>
      <Modal open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : raise ? `${startIt ? 'Start' : 'Raise the bids of'} ${detail.name}` : `Take ${detail.name} back`}
        subtitle={done ? undefined : raise ? `From then on the ads spend money. ${goesSays(steps)}` : `${many(detail.arrived)} ${detail.arrived === 1 ? 'was' : 'were'} built in one go. Choose how far back. It goes at once.`}
        footer={done ? <DoneFoot flow={flow} onClose={onClose} /> : <><Button onClick={onBack}>Back</Button><OnTheWay flow={flow} all={steps.length} /><span className="ads-grow" /><Leave flow={flow} onClose={onClose} /><Go variant={!raise && how === 'archive' ? 'danger' : 'primary'} heldReason={why} busy={flow.phase === 'sending'} onClick={() => flow.start(steps)}>{raise && <Rocket size={14} aria-hidden />} {verb}</Go></>}>
        <div className="ads-col ads-gap">
          {done ? <Results outcomes={flow.outcomes} noun="Campaign" /> : raise ? <>
            {!startIt && <div className="ads-three"><RadioCard name={group} checked selected onChange={() => undefined} title="Full bids now" description="The bids you planned, at once." /><RadioCard name={group} checked={false} disabled title={<span className="mk-lv">Half first <Planned /></span>} description="Half of the planned bids. Nexus gives back all of a bid or nothing today." /><RadioCard name={group} checked={false} disabled title={<span className="mk-lv">Amazon’s idea <Planned /></span>} description="What others pay for these words now." /></div>}
            <SummaryTable label="Bids" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'New bid', 'Budget a day']} widths={['46%', '18%', '20%', '16%']} align={[undefined, 'right', 'right', 'right']} rows={all.slice(0, 30).map((c) => ({ id: c.id, cells: [<b key="b" className="ads-any">{c.name}</b>, isPaused(c) ? 'Paused' : c.low ? money(c.bidNowCents ?? Math.round(0.02 * unitsOf(cur)), cur) : '–', <b key="n">{isPaused(c) ? money(c.bidNowCents, cur) : bidWords(c.plannedBidCents ?? null, cur)}</b>, money(c.dailyBudgetCents, cur)] }))} />
            {all.length > 30 && <span className="ads-small ads-muted">and {all.length - 30} more</span>}
            <p className="ads-sub">The table shows the start bid of each campaign. A keyword with a bid of its own gets its own bid.</p>
          </> : <>
            <div className={eb ? 'ads-two' : 'ads-three'}>{HOW.filter((h) => !eb || h.how !== 'sleep').map((h) => { const no = backWhy(detail, list, h.how), t = (eb && h.ebay) || h; return <RadioCard key={h.how} name={group} checked={how === h.how} selected={how === h.how} disabled={!!no} onChange={() => { setPicked(h.how); setTyped('') }} leading={h.how === 'sleep' ? <Moon size={16} aria-hidden /> : undefined} title={t.title} description={no ? `${no}.` : t.says} /> })}</div>
            {how === 'archive' && <><Banner tone="danger" title="This cannot be taken back">{eb ? 'eBay ends' : 'Amazon archives'} {many(steps.length)} for ever.</Banner><Field label={`Type ${detail.name} to go on`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type the name" /></Field></>}
          </>}
        </div>
      </Modal>
      <PastLimits flow={flow} />
    </>
  )
}

/** A campaign that is made piece by piece stopped half way: what is there, why it stopped, and the three ways on. */
export function HalfWindow({ name, parts, on, shop, onArchive, archiveHeld, finish, onClose }: { name: string; parts: readonly AdsStartPart[]; on: boolean; shop: string; onArchive: () => void; archiveHeld?: string | null; finish: ReactNode; onClose: () => void }) {
  const no = parts.find((p) => p.state === 'refused') ?? parts.find((p) => p.state === 'waiting'), there = parts.filter((p) => p.state === 'made').map((p) => p.part.toLowerCase())
  return (
    <Modal open onClose={onClose} size="lg" title="Only a part was made" subtitle={`${name}. Nothing was deleted: finish it, or archive it.`} footer={<><Button heldReason={archiveHeld} onClick={onArchive}>Archive what is there…</Button><span className="ads-grow" /><Button onClick={onClose}>{on ? 'Leave it' : 'Leave it, paused'}</Button>{finish}</>}>
      <div className="ads-col ads-gap">
        {no && <Banner tone="danger" title={no.state === 'refused' ? `${shop} did not take ${no.part === 'Who sees it' ? 'who sees it' : `the ${no.part.toLowerCase()}`}` : `${no.part}: not sent yet`}>{there.length ? `At ${shop} now${on ? '' : ', paused'}: ${there.join(' and ')}. Without the rest nothing is shown, so nothing is spent.` : 'Nothing runs and nothing costs.'}</Banner>}
        <Parts parts={parts} shop={shop} />
      </div>
    </Modal>
  )
}

/** A start of before: read it, then the same window. */
export function StartedBefore({ id, view, onClose, onChanged, finish }: { id: string; view?: View; onClose: () => void; onChanged?: () => void; /** The way to finish one that is half made. */ finish?: (d: AdsStartDetail) => ReactNode }) {
  const [back, setBack] = useState(false), [d, setD] = useState<AdsStartDetail | null>(null), [bad, setBad] = useState(false), [round, setRound] = useState(0)
  useEffect(() => { let alive = true; setBad(false); readStart(id).then((x) => { if (alive) setD(x) }).catch(() => { if (alive) setBad(true) }); return () => { alive = false } }, [id, round])
  if (!d) return <Modal open onClose={onClose} size="lg" title="A start of before" footer={<><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>{bad ? <NotRead what="This start" onRetry={() => setRound((n) => n + 1)}>It may be gone, or Nexus could not be reached. Nothing was changed.</NotRead> : <JobProgress label="Reading it" />}</Modal>
  const left = reachable(d.campaigns)
  if (!back && !view && !d.finish && left.length > 0 && d.parts.some((p) => p.state !== 'made')) return <HalfWindow name={d.name} parts={d.parts} on={!left.every(isPaused)} shop={shopOf(d.channel)} archiveHeld={d.mine ? null : 'Change it where it was made'} onArchive={() => setBack(true)} finish={finish?.(d)} onClose={onClose} />
  return <StartWindow made={madeFrom(d)} channel={d.channel} view={back ? 'back' : d.mine ? view : 'receipt'} onClose={onClose} onChanged={onChanged} start={d}>{d.parts.length > 0 && <Parts parts={d.parts} shop={shopOf(d.channel)} />}</StartWindow>
}
const PART: Readonly<Record<AdsStartPart['state'], { word: string; tone: 'positive' | 'danger' | 'neutral' }>> = { made: { word: 'Made', tone: 'positive' }, refused: { word: 'Refused', tone: 'danger' }, waiting: { word: 'Not sent', tone: 'neutral' } }
export const Parts = ({ parts, shop }: { parts: readonly AdsStartPart[]; shop: string }) => (
  <SummaryTable label="Parts" density="roomy" stackOnPhone columns={['Part', `At ${shop}`, 'Why']} widths={['30%', '20%', '50%']} align={[undefined, undefined, 'left']} rows={parts.map((p) => ({ id: p.part, cells: [<b key="b">{p.part}</b>, <Tag key="t" tone={PART[p.state].tone}>{PART[p.state].word}</Tag>, <span key="w" className="ads-any">{p.why ?? '–'}</span>] }))} />
)
