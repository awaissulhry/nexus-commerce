'use client'

/** The right side: the rule in one sentence, a test with the numbers of today, and what is good to know. When nothing is found it says why, and gives one button. */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, Download, FlaskConical, Info, ShieldCheck } from 'lucide-react'
import type { RuleTryAnswer, RuleTryRow } from '@nexus/shared/ads-rule-maker'
import { Modal, SummaryTable } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { Line, RuleWords, listed, placeLabel, upper } from './bits'
import { windowDays, type RuleDraft } from './draft'
import { KINDS, plural, signOf, type Kind } from './kinds'
import { againstLimits, askSaid, columnsOf, funnelOf, lineWhy, missSaid, moveOf, numberSaid, reasonOf, staySaid, tagSaid, type Reason, type Why } from './outcome'
import type { TryState } from './tryRun'

const whole = (cents: number, sign: string) => `${sign}${Math.round(cents / 100).toLocaleString('en-GB')}`
const amount = (r: RuleTryRow, which: 'now' | 'next', k: Kind): string => {
  const v = k.moves === 'place' ? (which === 'now' ? r.nowPct : r.nextPct) : which === 'now' ? r.nowCents : r.nextCents
  return v == null ? '–' : k.moves === 'place' ? `${v}%` : `${signOf(r.market)}${(v / 100).toFixed(2)}`
}
const asWords = (r: RuleTryRow): string => { const kinds = [...new Set((r.goesTo ?? []).map((g) => g.as))]; return kinds.length ? kinds.join(' + ') : 'exact' }
const bidOf = (r: RuleTryRow): string => { const v = r.goesTo?.find((g) => g.bidCents != null)?.bidCents; return v == null ? 'its own bid' : `${signOf(r.market)}${(v / 100).toFixed(2)}` }
/** What happens to a search, in two words. */
const doesTo = (k: Kind, r: RuleTryRow): string => (r.pauses ? 'pause' : k.moves === 'harvest' ? `${upper(asWords(r))}, ${bidOf(r)}` : `Block, ${asWords(r)}`)
const goesTo = (r: RuleTryRow): string => { const g = r.goesTo?.[0]; if (!g) return r.pauses ? 'its own ad group' : '–'; const more = (r.goesTo!.length - 1) + (r.goesMore ?? 0); return `${g.campaign}${more ? `, and ${more} more` : ''}` }
const blockedAs = (r: RuleTryRow): string => { if (r.pauses) return 'Paused in its own ad group'; const whole2 = r.goesTo?.some((g) => g.whole), own = r.goesTo?.some((g) => !g.whole); return r.goesTo?.length ? `${asWords(r)}, ${whole2 && own ? 'ad group + campaign' : whole2 ? 'campaign' : 'ad group'}` : '–' }

export interface LiveProps {
  d: RuleDraft
  sign: string
  run: TryState
  why: Why | null
  /** The market in words, '' for all. */
  market: string
  onFix: (w: Why) => void
  /** The words of the save button. */
  save: string
  /** The newest day a rule reads, for each kind of ad. */
  until: { sp: string; other: string } | null
  /** null: not read. */
  protectedWords: number | null
  /** A rule Nexus made: this page cannot test an action it does not have. */
  noTest?: ReactNode
}
export function RuleLive({ d, sign, run, why, market, onFix, save, until, protectedWords, noTest }: LiveProps) {
  const [open, setOpen] = useState(false)
  const k = KINDS[d.kind], waste = d.kind === 'negative-targeting' && d.waste.on && !d.closed, pauses = waste && d.waste.kind === 'PAUSE_KEYWORD'
  // "Stop waste alone" is a test of its own: what Nexus offers to the checks has passed it already.
  const live: Kind = waste ? { ...k, ...(pauses ? { thing: 'keyword', things: 'keywords' } : {}), floor: { ...k.floor, none: 'passed the safe test', out: 'sold, or too little for the safe test' } } : k, a = run.state === 'ready' ? run.answer : null
  const days = a?.days ?? (waste ? Number(d.waste.windowDays) || 60 : k.days ? windowDays(d) : 30)
  const reason = why && reasonOf(live, why, { answer: a, market, days, daysMay: k.days != null, words: run.state === 'refused' ? run.error : undefined })
  const low = d.numbers.low.trim(), high = d.numbers.high.trim(), unit = (v: string) => (k.moves === 'place' ? `${v}%` : `${sign}${/^\d+\.\d$/.test(v) ? `${v}0` : v}`)
  const limits = !d.closed && !!k.low && (low || high), most = Number(d.numbers.things) || 10
  return (
    <div className="ads-live">
      <section>
        <h4>In plain words</h4>
        <RuleWords d={d} sign={sign} />
        {limits && <p className="say ads-muted">{low && <>Never under {unit(low)}</>}{low && high && ' and never over '}{!low && high && 'Never over '}{high && unit(high)}.</p>}
      </section>
      <section aria-live="polite" aria-busy={run.state === 'reading'}>
        <h4>If it ran today</h4>
        {noTest ?? (reason ? (
          <>
            <div className="ads-row"><span className="big">{why === 'notRead' || why === 'wrong' || why === 'refused' ? '?' : 0}</span><b className="ads-grow">{reason.title}</b></div>
            <p className="ads-sub">{reason.text}</p>
            {a && !['notRead', 'pick', 'wrong', 'refused'].includes(why!) && <Funnel k={live} a={why === 'numbers' ? { ...a, seen: 0, inMarket: 0, fits: 0 } : a} market={market} />}
            {reason.fix && <Button size="sm" onClick={() => onFix(why!)}>{reason.fix}</Button>}
            {why === 'fit' && a && a.misses.length > 0 && <Button size="sm" onClick={() => setOpen(true)}><FlaskConical size={13} aria-hidden /> See why</Button>}
          </>
        ) : a ? <Found d={d} k={live} a={a} days={days} onOpen={() => setOpen(true)} /> : <Testing />)}
        {open && a && <TryWindow d={d} k={live} a={a} days={days} market={market} why={why} reason={reason} until={until} onFix={() => { setOpen(false); if (why) onFix(why) }} onClose={() => setOpen(false)} />}
      </section>
      <section>
        <h4>Good to know</h4>
        <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>Nothing changes at Amazon when you press {save}.</span></span>
        {a && !why && a.fits > most && !d.closed && <span className="ads-check"><Info size={14} aria-hidden /><span>Only <b>{most} a day</b>: that is your limit. The others wait for the next day.</span></span>}
        {waste && !why && <span className="ads-check ok"><Check size={14} aria-hidden /><span>“Stop waste alone” is on: the safe test of step 4 counts, too.</span></span>}
        {d.openedOnTick && !d.closed && d.rhythm.frequency === 'Every 15 min' && <span className="ads-check ok"><Check size={14} aria-hidden /><span>It checks every 15 minutes.</span></span>}
        <Known d={d} k={live} a={why ? null : a} protectedWords={protectedWords} />
        <span className="ads-check ok"><Check size={14} aria-hidden /><span>Every change can be taken back{k.groups ? ' from the page' : k.moves === 'bid' ? ' for 24 hours' : ' for 7 days'}.</span></span>
      </section>
    </div>
  )
}
const Testing = () => <div className="ads-col" role="status" aria-label="Testing the rule with the numbers of today"><Skeleton width="62%" height={24} /><Skeleton width="100%" /><Skeleton width="88%" /><Skeleton width="94%" /></div>

/** What the page knows beside the numbers: a pause asks, other rules, a schedule or an hourly plan on the same campaigns. */
function Known({ d, k, a, protectedWords }: { d: RuleDraft; k: Kind; a: RuleTryAnswer | null; protectedWords: number | null }) {
  const warn = (key: string, text: ReactNode) => <span className="ads-check warn" key={key}><AlertTriangle size={14} aria-hidden /><span>{text}</span></span>
  const plans = a ? a.rows.filter((r) => r.tag === 'plan').length : 0, others = a?.others ?? [], against = a ? againstLimits(a.rows, d.parts) : { down: 0, up: 0 }
  const noTop = k.moves === 'bid' && !d.closed && !d.numbers.high.trim() && d.parts.some((p) => ['incPct', 'incAbs', 'targetAcos', 'curBidTargetAcos', 'revPerClick'].includes(p.op))
  return (
    <>
      {!d.closed && d.parts.some((p) => p.op === 'pauseTarget') && warn('pause', 'A pause always asks you, also on Auto.')}
      {noTop && warn('top', <>There is <b>no highest bid</b>. A rule that raises bids can go up without an end.</>)}
      {against.down > 0 && warn('down', <><b>{plural(against.down, k.thing, k.things)} {against.down === 1 ? 'goes' : 'go'} down</b>, although the rule raises: {against.down === 1 ? 'it is' : 'they are'} over your highest. Raise that limit, or leave it empty.</>)}
      {against.up > 0 && warn('up', <><b>{plural(against.up, k.thing, k.things)} {against.up === 1 ? 'goes' : 'go'} up</b>, although the rule lowers: {against.up === 1 ? 'it is' : 'they are'} under your lowest. Lower that limit.</>)}
      {plans > 0 && warn('plan', <><b>{plans} of them</b> {plans === 1 ? 'has' : 'have'} an hourly plan. There the plan decides the place, not this rule.</>)}
      {(a?.schedules ?? 0) > 0 && warn('schedule', <><b>{plural(a!.schedules, 'campaign')}</b> also {a!.schedules === 1 ? 'has' : 'have'} a budget schedule. In its hours the schedule decides.</>)}
      {others.length > 0 && warn('others', <><b>{others[0].campaigns} of these campaigns</b> {others[0].campaigns === 1 ? 'is' : 'are'} also in “{others[0].name}”{others.length > 1 ? ` and ${plural(others.length - 1, 'other rule')}` : ''}. More than one rule can change the same {k.moves === 'budget' ? 'budget' : k.moves === 'place' ? 'place' : 'bid'}.</>)}
      {!!protectedWords && (k.moves === 'negative' || (k.moves === 'harvest' && d.negateInSource)) && <span className="ads-check ok"><Check size={14} aria-hidden /><span><b>{plural(protectedWords, 'protected word')}</b> {protectedWords === 1 ? 'is' : 'are'} never blocked.</span></span>}
    </>
  )
}

function Funnel({ k, a, market }: { k: Kind; a: RuleTryAnswer; market: string }) {
  const { steps, stop } = funnelOf(k, a, market), top = steps[0].n
  return <ol className="ads-r-funnel">{steps.map((s, i) => <li key={s.words} data-stop={i === stop}><b>{s.n.toLocaleString('en-GB')}</b><span>{s.words}</span><i style={{ '--w': `${top ? Math.max(s.n ? 2 : 0, (s.n / top) * 100) : 0}%` } as never} /></li>)}</ol>
}

function Change({ k, r }: { k: Kind; r: RuleTryRow }) {
  if (r.pauses) return <b>pause</b>
  if (k.groups) return <><ArrowRight size={11} aria-label="to" /><b>{doesTo(k, r)}</b></>
  return <><span>{amount(r, 'now', k)}</span><ArrowRight size={11} aria-label="to" /><b>{amount(r, 'next', k)}</b></>
}
function Found({ d, k, a, days, onOpen }: { d: RuleDraft; k: Kind; a: RuleTryAnswer; days: number; onOpen: () => void }) {
  const go = a.rows.filter((r) => !r.stays), up = go.filter((r) => moveOf(r) === 'up').length, down = go.filter((r) => moveOf(r) === 'down').length
  const works = d.parts.some((p) => ['targetAcos', 'curBidTargetAcos', 'revPerClick', 'setCpc'].includes(p.op)), stay = a.stays - a.noAnswer
  const outOf = a.inMarket === a.seen ? a.total : a.inMarket, sign = signOf(d.market)
  return (
    <>
      <div className="ads-row ads-nowrap"><span className="big">{a.changes.toLocaleString('en-GB')}</span><span className="ads-sub ads-grow">of {plural(outOf, k.thing, k.things)} would change.{a.spendCents != null && a.salesCents != null && <> In {days} days {a.fits === 1 ? 'it' : 'they'} cost <b>{whole(a.spendCents, sign)}</b> and sold <b>{whole(a.salesCents, sign)}</b>.</>}</span></div>
      {go.length > 0 && <ul className="ads-try">{go.slice(0, 4).map((r) => <li key={`${r.id} ${r.place ?? ''}`}><span className="nm" title={r.campaign && r.campaign !== r.name ? `${r.name}, ${r.campaign}` : r.name}>{r.name}</span><span className="ch"><Change k={k} r={r} /></span><span className="why">{lineWhy(k, r, d.parts[r.part]?.checks ?? [], signOf(r.market))}</span></li>)}</ul>}
      {works && up + down > 0 && <Line><b>{up} go up</b>, {down} go down.</Line>}
      {a.noAnswer > 0 && <Line tone="warn"><b>{a.noAnswer} get no answer:</b> no sale in these days. Their bid stays.</Line>}
      {stay > 0 && <Line>{a.changes ? `${stay} more fit, but stay as they are.` : `${stay} fit, but stay as they are.`}</Line>}
      {a.workedOut < a.fits && <Line>Nexus worked out the {a.workedOut.toLocaleString('en-GB')} with the most spend. {(a.fits - a.workedOut).toLocaleString('en-GB')} more fit.</Line>}
      <Button size="sm" onClick={onOpen}><FlaskConical size={13} aria-hidden /> {a.rows.length > 4 ? `See all ${a.rows.length}` : 'See the test'}</Button>
    </>
  )
}

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
/** "3 to 16 December": the days a rule reads, the newest one last. */
export function daysRead(days: number, until: string): string {
  return between(new Date(new Date(`${until}T00:00:00Z`).getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10), until)
}
const between = (from: string, to: string) => `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8, 10)) : dayMonth(from)} to ${dayMonth(to)}`
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

const Who = ({ r }: { r: RuleTryRow }) => <span className="ads-two-line"><b>{r.name}</b>{r.campaign && r.campaign !== r.name && <em>{r.campaign}</em>}</span>
const Note = ({ r }: { r: RuleTryRow }) => { const t = tagSaid(r); return t ? <span className="ads-two-line ads-r-note2"><Tag tone={t.tone}>{t.words}</Tag>{r.words && r.tag !== 'plan' && <em title={r.words}>{askSaid(r.words)}</em>}</span> : null }

interface WindowProps { d: RuleDraft; k: Kind; a: RuleTryAnswer; days: number; market: string; why: Why | null; reason: Reason | null; until: LiveProps['until']; onFix: () => void; onClose: () => void }
/** The whole test. The numbers of the checks are columns, so a person can see why a line is here. Nothing is written. */
function TryWindow({ d, k, a, days, market, why, reason, until, onFix, onClose }: WindowProps) {
  const [more, setMore] = useState(false), [moreStay, setMoreStay] = useState(false)
  const go = a.rows.filter((r) => !r.stays), stay = a.rows.filter((r) => r.stays), heads = columnsOf(k, d.parts, a.rows[0]), place = k.moves === 'place', words = k.groups, harvest = k.moves === 'harvest'
  const notes = stay.length > 0 || go.some((r) => r.tag)
  const cols = [upper(k.thing), 'Market', ...(place ? ['Place'] : []), ...heads.map((h) => h.label), ...(harvest ? ['Goes to', 'Bid'] : words ? ['Blocked as', ...(notes ? ['Note'] : [])] : ['Now', 'New', ...(notes ? ['Note'] : [])])]
  const many = heads.length > 2
  const widths: Array<string | undefined> = words ? [many ? '27%' : '33%', '8%', ...heads.map(() => '10%'), undefined, harvest ? '10%' : '22%'] : [place ? '25%' : many ? '28%' : '32%', '8%', ...(place ? ['13%'] : []), ...heads.map(() => (many ? '9%' : '10%')), '8%', '8%', undefined]
  const left = new Set([upper(k.thing), 'Market', 'Place', 'Goes to', 'Blocked as', 'Note']), align = cols.map((c) => (left.has(c) ? 'left' as const : 'right' as const))
  const line = (r: RuleTryRow) => {
    const sign = signOf(r.market), numbers = heads.map((h) => numberSaid(k, h.metric, r.reads[h.key], sign)), base = [<Who key="who" r={r} />, r.market ?? '–', ...(place ? [placeLabel(r.place)] : []), ...numbers], note = r.stays ? <span className="ads-r-stay">{staySaid(k, r)}</span> : <Note r={r} />
    const cells = harvest ? [...base, r.stays ? staySaid(k, r) : goesTo(r), r.stays ? 'stays' : bidOf(r)] : words ? [...base, r.stays ? 'stays' : upper(blockedAs(r)), ...(notes ? [note] : [])] : [...base, amount(r, 'now', k), r.stays ? 'stays' : r.pauses ? <b key="p">pause</b> : <b key="n">{amount(r, 'next', k)}</b>, ...(notes ? [note] : [])]
    return { id: `${r.id} ${r.place ?? ''} ${r.part}`, tone: r.stays ? 'muted' as const : undefined, cells }
  }
  const file = async () => {
    const { toCsv, downloadCsv, csvFileName } = await import('@/design-system/grid/export/gridCsv')
    const value = (r: RuleTryRow, which: 'now' | 'next') => (place ? (which === 'now' ? r.nowPct : r.nextPct) : ((v) => (v == null ? null : v / 100))(which === 'now' ? r.nowCents : r.nextCents))
    downloadCsv(csvFileName('rule-test'), toCsv(a.rows, [
      { header: upper(k.thing), value: (r) => r.name }, { header: 'Campaign', value: (r) => r.campaign }, { header: 'Market', value: (r) => r.market }, ...(place ? [{ header: 'Place', value: (r: RuleTryRow) => placeLabel(r.place) }] : []),
      ...heads.map((h) => ({ header: h.label, value: (r: RuleTryRow) => r.reads[h.key] })),
      ...(words ? [{ header: harvest ? 'Goes to' : 'Blocked as', value: (r: RuleTryRow) => (r.stays ? '' : harvest ? goesTo(r) : blockedAs(r)) }, ...(harvest ? [{ header: 'Bid', value: (r: RuleTryRow) => (r.stays ? '' : bidOf(r)) }] : [])] : [{ header: 'Now', value: (r: RuleTryRow) => value(r, 'now') }, { header: 'New', value: (r: RuleTryRow) => (r.stays ? value(r, 'now') : r.pauses ? 'pause' : value(r, 'next')) }]),
      { header: 'Note', value: (r) => (r.stays ? staySaid(k, r) : [tagSaid(r)?.words, r.words && askSaid(r.words)].filter(Boolean).join(': ')) },
    ]))
  }
  return (
    <Modal open onClose={onClose} size="xxl" initialFocus="dialog" title={why && reason ? reason.title : `${plural(a.changes, k.thing, k.things)} would change today`} subtitle="A test with the numbers of today. Nothing is changed."
      footer={<>{!why && a.rows.length > 0 && <Button onClick={() => void file()}><Download size={14} aria-hidden /> Download list</Button>}<span className="ads-grow" />{why && reason?.fix && <Button onClick={onFix}>{reason.fix}</Button>}<Button variant="primary" onClick={onClose}>Back to the rule</Button></>}>
      <div className="ads-col ads-gap ads-r-test">
        {why && reason ? <><p className="ads-sub">{reason.text}</p><Funnel k={k} a={a} market={market} /></> : (
          <>
            {go.length > 0 && <SummaryTable label="Would change" density="roomy" stackOnPhone columns={cols} widths={widths} align={align} rows={(more ? go : go.slice(0, 7)).map(line)} />}
            {go.length > 7 && !more && <div><Button size="sm" onClick={() => setMore(true)}>Show {go.length - 7} more</Button></div>}
            {stay.length > 0 && <><h4 className="ads-r-h">{plural(a.stays, k.thing, k.things)} {a.stays === 1 ? 'fits, but stays as it is' : 'fit, but stay as they are'}</h4><SummaryTable label="Stay as they are" density="roomy" stackOnPhone columns={cols} widths={widths} align={align} rows={(moreStay ? stay : stay.slice(0, 5)).map(line)} />{stay.length > 5 && !moreStay && <div><Button size="sm" onClick={() => setMoreStay(true)}>Show {stay.length - 5} more</Button></div>}</>}
            {a.more > 0 && <Line>{plural(a.more, 'more fits', 'more fit')} and {a.more === 1 ? 'is' : 'are'} not in this list: it holds the ones with the most spend.</Line>}
          </>
        )}
        <Misses k={k} a={a} sign={signOf(d.market)} />
        <Facts d={d} k={k} a={a} days={days} until={until} />
      </div>
    </Modal>
  )
}
function Misses({ k, a, sign }: { k: Kind; a: RuleTryAnswer; sign: string }) {
  const out = a.total - a.seen, tags = a.misses.flatMap((m) => missSaid(k, m, sign)).sort((x, y) => y.n - x.n).slice(0, 4), other = a.seen - a.inMarket
  if (!tags.length && !out && !other) return null
  return <div className="ads-row ads-sub"><span>The others do not fit:</span>{tags.map((t) => <Tag key={t.words}>{t.n.toLocaleString('en-GB')}: {t.words}</Tag>)}{other > 0 && <Tag>{other.toLocaleString('en-GB')}: in another market</Tag>}{out > 0 && <Tag>{out.toLocaleString('en-GB')}: {k.floor.out}</Tag>}</div>
}
/** Where the numbers come from. For the share: the week of each market, and the markets that are left out. */
function Facts({ d, k, a, days, until }: { d: RuleDraft; k: Kind; a: RuleTryAnswer; days: number; until: LiveProps['until'] }) {
  const waste = d.kind === 'negative-targeting' && d.waste.on, used = a.weeks.filter((w) => w.used && w.from && w.to), out = a.weeks.filter((w) => !w.used), read30 = until ? `, ${daysRead(30, until.sp)}` : ''
  const weeks = [...new Set(used.map((w) => between(w.from!, w.to!)))], land = (m: string) => MARKET_NAME[m] ?? m
  return (
    <div className="ads-r-facts">
      {d.kind === 'sov' ? <>
        {used.length > 0 && <Line><b>Share:</b> Amazon’s week of {weeks.map((w) => `${w}, for ${listed(used.filter((x) => between(x.from!, x.to!) === w).map((x) => land(x.market)))}`).join('; ')}.</Line>}
        {out.length > 0 && <Line tone="warn"><b>Left out:</b> {out.map((w) => `${land(w.market)}, its newest week is ${w.why === 'notFull' ? 'not full yet' : 'older than 14 days'}`).join('. ')}. An old share moves no bid.</Line>}
        <Line><b>Spend, sales, orders, ACoS:</b> 30 days{read30}.</Line>
      </> : d.kind === 'keyword-tracker' ? <><Line><b>Searches:</b> the newest week of Amazon, never older than 14 days. It is one number, not a middle of many weeks.</Line><Line><b>Spend and ACoS:</b> 30 days{read30}.</Line></>
        : waste ? <><Line><b>Numbers:</b> {days} days. Clicks and spend until 3 days ago, orders until today. Days out of stock are left out.</Line><Line><b>The safe test of step 4</b> counts, too: more clicks and more spend than your checks ask for.</Line></>
        : <Line><b>Numbers:</b> {days} days{until ? `, ${daysRead(days, until.sp)}` : ''}. The newest days wait, because late sales still come in.</Line>}
      {k.moves === 'bid' && <Line><b>Bids:</b> read today at {clock(a.readAt)}.</Line>}
      {k.moves === 'bid' && a.low > 0 && <Line><b>Held low:</b> {plural(a.low, 'keyword is', 'keywords are')} low on purpose. Rules skip {a.low === 1 ? 'it, and its old bid comes back' : 'them, and their old bids come back'} when the stop ends.</Line>}
      {k.moves === 'place' && <Line><b>The % now:</b> read today at {clock(a.readAt)}. Where an hourly plan runs, it changes again in the next hour, so the plan decides there.</Line>}
      {a.asks > 0 && <Line><b>Asks you first:</b> {plural(a.asks, 'of them does', 'of them do')} not change alone, also when the rule is on Auto.</Line>}
    </div>
  )
}
