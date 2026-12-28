'use client'

/** "Page one" of a portfolio: which searches matter, how much of page one you want, two limits, and what the guard does and did. */
import { useEffect, useRef, useState } from 'react'
import { Info, Plus } from 'lucide-react'
import type { AdsOnePortfolio } from '@nexus/shared/ads-one'
import { Banner, EmptyState, Field, Listbox, Modal, ProgressBar, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, Tag, Toggle } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { savedLater } from '../../_parts/savedLater'
import { AdsLink } from '../../_frame'
import { count, dayWords, money, percent, readNumber, whenCap } from '../_manager/format'
import { Card, Go, NotRead, Reading, Table } from '../_manager/parts'
import { getJson, noteChange, useRead } from '../_manager/read'
import { post } from '../_manager/send'
import { ENOUGH_VIEWS, bidWords, canGuard, guardWords, nextStep, partOf, seenWords, type Cockpit, type CoverageSet, type LogRow, type Preview, type Term, type WeekRow } from './pageone'
import { NotDone } from '../../_parts/NotDone'
import type { Said } from '../../rules-automation/_rules/inOrder'
import { StepUp } from '../../rules-automation/_rules/StepUp'
import { lostWords } from '../../_shared/lostWords'
import { serverWords } from '../../_shared/serverWords'
import { NEEDS_MONEY } from '../../_shared/whole'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const GUARD = { off: { word: 'Off', tone: 'neutral' as const }, observe: { word: 'Watch', tone: 'info' as const }, auto: { word: 'Auto', tone: 'positive' as const } }
/** One write; null when it worked. */
async function write(method: 'POST' | 'PATCH', path: string, body: Record<string, unknown> = {}): Promise<string | null> {
  try { const { status, body: b } = await post({ method, path: `/api/advertising${path}`, body }); noteChange(); return status < 300 && b.ok !== false && !b.error ? null : serverWords(b.error, { currency: 'EUR', status }) } catch { return lostWords() }
}
/** For the look: after a lost answer it may be on, so it can be switched off again there. */
const told = (why: string | null): Said => (why === lostWords() ? { words: why, lost: true } : why)
const plural = (n: number) => `${n} ${n === 1 ? 'search' : 'searches'}`
const cents = (text: string): number | null => { const n = readNumber(text); return n == null || n <= 0 ? null : Math.round(n * 100) }

/** How much of page one you want for one search. It saves itself when the typing rests; not saved, the number of the server stands there again. */
function Want({ of, now, shut, save }: { of: string; now: number; shut: boolean; save: (v: number) => Promise<string | null> }) {
  const [typed, setTyped] = useState<number | null>(null), latest = useRef({ now, save }); latest.current = { now, save }
  const [later] = useState(() => savedLater((v: number) => { if (v === latest.current.now) setTyped(null); else void latest.current.save(v).then((why) => { if (why) setTyped(null) }) }))
  useEffect(() => { setTyped(null) }, [now])
  // Another tab or another page: what was typed is saved first.
  useEffect(() => () => later.now(), [later])
  return <PercentStepper size="sm" value={typed ?? now} min={0} max={100} step={5} suffix="%" disabled={shut} onChange={(v) => { setTyped(v); later.tell(v) }} onBlur={later.now} onKeyDown={(e) => { if (e.key === 'Enter') later.now() }} aria-label={`How much of page one you want for ${of}`} />
}

export function PageOne({ head, cockpit, cockpitError, held, onCockpit }: { head: AdsOnePortfolio; cockpit: Cockpit | null; cockpitError: string | null; held: string | null; onCockpit: () => void }) {
  const id = head.line.id, cur = head.line.currency, sign = '€', read = useRead<CoverageSet>(`/advertising/portfolios/${encodeURIComponent(id)}/coverage-set`), none = !!read.missing, set = read.data
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [limits, setLimits] = useState<{ cap?: string; acos?: string }>({}), [bids, setBids] = useState<Record<string, string>>({}), [now, setNow] = useState<Preview | null>(null), [pick, setPick] = useState<string[] | null>(null)
  const act = async (key: string, run: () => Promise<string | null>) => { setBusy(key); const why = await run(); setBusy(null); setError(why); read.again(); return why }
  // Switched on it raises and lowers bids by itself: that is looked at and ticked first. Off goes at once.
  const guardTo = (v: boolean) => write('PATCH', `/coverage-sets/${encodeURIComponent(set!.id)}`, { enabled: v }), [ask, setAsk] = useState(false)
  const term = (t: Term, patch: Record<string, unknown>) => act(t.id, () => write('PATCH', `/coverage-terms/${encodeURIComponent(t.id)}`, patch))
  const look = async () => { if (now) { setNow(null); return } setBusy('look'); try { const { status, body } = await post({ method: 'POST', path: `/api/advertising/coverage-sets/${encodeURIComponent(set!.id)}/preview`, body: {} }); if (status < 300) { setNow(body as unknown as Preview); setError(null) } else setError(serverWords(body.error, { currency: 'EUR', status })) } catch { setError('No answer from Nexus. Try again.') } finally { setBusy(null) } }
  if (read.error && !none && !set) return <NotRead what="Page one" why={read.error} again={() => read.again()} />
  if (!set && !none) return <Reading rows={6} label="page one" />
  const week = cockpit?.coverage ?? null, rows = week?.rows ?? [], free = canGuard(rows, set), on = !!set?.enabled, guard = GUARD[head.guard] ?? GUARD.off, terms = (set?.terms ?? []).filter((t) => t.status !== 'RETIRED'), names = new Map((cockpit?.products ?? []).flatMap((p) => (p.asin ? [[p.asin, p.sku ?? p.asin] as const] : [])))
  // Without the right to see money the limits and the highest bids are not shown, and so not changed: an empty field would take them away.
  const hidden = !!set && (set.acosCapPct === undefined || set.dailySpendCapCents === undefined || set.terms.some((t) => t.maxCpcCents === undefined)), shut = held ?? (hidden ? NEEDS_MONEY : null)
  const capNow = set?.dailySpendCapCents == null ? '' : (set.dailySpendCapCents / 100).toFixed(2), acosNow = set?.acosCapPct == null ? '' : String(set.acosCapPct), cap = limits.cap ?? capNow, acos = limits.acos ?? acosNow, moved = cap !== capNow || acos !== acosNow, bad = (cap.trim() && cents(cap) == null) || (acos.trim() && !((readNumber(acos) ?? 0) > 0)) ? 'Type a number over 0, or leave it empty' : null
  const add = <Button size="sm" variant="primary" heldReason={shut ?? (cockpitError ? 'The searches of the week could not be read' : !cockpit ? 'Reading the searches' : free.length ? undefined : week?.measured ? 'Every search Amazon measured is in the list' : 'Amazon measured no search of this product yet')} onClick={() => setPick([])}><Plus size={13} aria-hidden /> Add searches</Button>
  return (
    <div className="am-col am-gap">
      <Card title={<>Be seen on page one <Tag tone={guard.tone} title="What the guard may do in the whole business">{guard.word}</Tag></>} sub="You name the searches that matter. Nexus raises or lowers their bids to hold your part of page one, inside two limits."
        right={set ? <span className="am-lv"><Toggle checked={on} disabled={!!held || busy === 'on'} onChange={(v) => (v ? setAsk(true) : void act('on', () => guardTo(false)))} aria-label="Page one guard" /> <b>{on ? 'On' : 'Off'}</b></span> : undefined}>
        {error && <NotDone title="That did not work" words={error} />}
        {!set ? <EmptyState title="No searches are named yet" description={`Pick the searches that matter to this product, from Amazon’s own weekly report. Nothing is changed before you turn the guard on.`} action={add} /> : <>
          <div className="am-setbox"><Field label="At most a day" hint="Empty = no limit"><span className="am-w140"><Input size="sm" prefix={sign} inputMode="decimal" value={cap} disabled={!!shut} onChange={(e) => setLimits((x) => ({ ...x, cap: e.target.value }))} aria-label="At most a day" /></span></Field><Field label="Stop over ACoS" hint="Empty = no limit"><span className="am-w128"><Input size="sm" suffix="%" inputMode="decimal" value={acos} disabled={!!shut} onChange={(e) => setLimits((x) => ({ ...x, acos: e.target.value }))} aria-label="Stop over ACoS" /></span></Field>
            {hidden && <span className="am-sub">{NEEDS_MONEY}.</span>}
            {moved && <><Go size="sm" variant="primary" busy={busy === 'limits'} heldReason={bad} onClick={() => void act('limits', () => write('PATCH', `/coverage-sets/${encodeURIComponent(set.id)}`, { dailySpendCapCents: cents(cap), acosCapPct: acos.trim() ? readNumber(acos) : null })).then(() => setLimits({}))}>Save the limits</Go><Button size="sm" variant="quiet" onClick={() => setLimits({})}>Discard</Button></>}
            <span className="am-grow" /><Go size="sm" busy={busy === 'look'} active={!!now} onClick={() => void look()}>What would it do now?</Go>{add}</div>
          {terms.length ? <Table min={1100} label="Searches" density="roomy" stackOnPhone columns={['Search', 'Seen now', 'You want', 'Highest bid', 'Main product', 'Next step', 'Leave alone', 'On']} widths={[undefined, '164px', '146px', '140px', '172px', '136px', '100px', '66px']} rows={terms.map((t) => {
            const step = nextStep(t, on), text = bids[t.id] ?? (t.maxCpcCents == null ? '' : (t.maxCpcCents / 100).toFixed(2)), wrong = text.trim() !== '' && cents(text) == null
            const keep = () => { if (wrong || cents(text) === t.maxCpcCents) return; void term(t, { maxCpcCents: cents(text) }) }
            return { id: t.id, cells: [
              <span key="w" className="am-two"><b>{t.term}</b><em>{t.marketImpressions == null ? 'not measured this week' : `${count(t.marketImpressions)} views a week`}</em></span>, partOf(t.share) == null ? <span key="s" className="am-muted">Not measured</span> : <span key="s" className="am-share"><span><ProgressBar value={Math.min(100, partOf(t.share)!)} aria-label={`Seen ${seenWords(t.share)}`} /></span><span className="am-num">{seenWords(t.share)}</span></span>,
              t.targetSharePct === undefined ? <span key="n" className="am-muted" title={NEEDS_MONEY}>–</span> : <Want key="n" of={t.term} now={t.targetSharePct ?? 0} shut={!!shut || busy === t.id} save={(v) => term(t, { targetSharePct: v > 0 ? v : null })} />,
              <span key="b" className="am-w128"><Input size="sm" prefix={sign} inputMode="decimal" value={text} placeholder={hidden ? '–' : 'None'} disabled={!!shut} aria-invalid={wrong || undefined} onChange={(e) => setBids((x) => ({ ...x, [t.id]: e.target.value }))} onBlur={keep} onKeyDown={(e) => { if (e.key === 'Enter') keep() }} aria-label={`Highest bid for ${t.term}`} /></span>,
              <Listbox key="l" size="sm" width={140} ariaLabel={`Main product for ${t.term}`} value={t.leadAsin ?? ''} disabled={!!held || busy === t.id} onChange={(v) => term(t, { leadAsin: v || null })} options={[{ value: '', label: 'None' }, ...[...new Map([...(t.leadAsin ? [[t.leadAsin, names.get(t.leadAsin) ?? t.leadAsin] as const] : []), ...names])].map(([value, label]) => ({ value, label }))]} />,
              <Tag key="x" tone={step.tone}>{step.words}</Tag>, <Checkbox key="a" checked={t.isControl} disabled={!!held || busy === t.id} onChange={() => term(t, { isControl: !t.isControl })} aria-label={`Leave ${t.term} alone, to compare`} />, <Toggle key="o" checked={t.status === 'ACTIVE'} disabled={!!held || busy === t.id} onChange={(v) => term(t, { status: v ? 'ACTIVE' : 'PAUSED' })} aria-label={`Guard ${t.term}`} />,
            ] }
          })} /> : <EmptyState title="No search is in the list" description="Add the searches that matter." action={add} />}
          {now && <Doing now={now} currency={cur} />}
        </>}
      </Card>
      <Week cockpit={cockpit} error={cockpitError} again={onCockpit} set={set} held={held} onGuard={(w) => { const t = set?.terms.find((x) => x.term.toLowerCase() === w.toLowerCase() && x.status !== 'RETIRED'); if (t) term(t, { status: 'ACTIVE' }); else setPick([w]) }} />
      <Log campaigns={cockpit?.campaigns.map((c) => c.name) ?? null} currency={cur} on={on} />
      {ask && <StepUp onChanged={() => read.again()} onClose={() => setAsk(false)} up={{
        id: 'guard', name: `Page one guard of ${head.line.name}`, what: 'Page one guard', now: 'Off', next: 'On', ack: 'I understand: it may raise bids by itself to hold my part of page one.',
        note: `${plural(terms.filter((t) => t.status === 'ACTIVE').length)}. ${head.guard === 'auto' ? 'It raises and lowers their bids by itself, inside your two limits' : head.guard === 'observe' ? 'It only watches now: so it is set for the whole business' : 'It does nothing now: it is off for the whole business'}`,
        save: async () => told(await guardTo(true)), back: async () => told(await guardTo(false)),
      }} />}
      {pick && <TermWindow id={id} rows={free} start={pick} set={set} onClose={() => setPick(null)} onDone={() => read.again()} />}
    </div>
  )
}

function Doing({ now, currency }: { now: Preview; currency: string | null }) {
  return (
    <section className="am-doc" aria-label="What it would do now"><section><h4 className="am-h">What it would do now</h4><p className="am-sub">{count(now.termsEvaluated)} searches looked at: {now.ups} up, {now.downs} down, {now.holds} stay.{now.controlsSkipped > 0 && ` ${now.controlsSkipped} left alone.`} Nothing is sent.</p></section>
      {now.decisions.length > 0 && <Table min={780} label="What it would do now" density="roomy" stackOnPhone columns={['Search', 'What', 'Bid', 'Why', 'Campaign']} widths={['23%', '9%', '16%', '26%', '26%']} align={[undefined, undefined, 'right', 'left', 'left']} rows={now.decisions.map((d, i) => ({ id: `${d.term}${i}`, cells: [<b key="b">{d.term}</b>, <Tag key="t" tone={d.action === 'hold' ? 'neutral' : 'info'}>{d.action === 'up' ? 'Up' : d.action === 'down' ? 'Down' : 'Stays'}</Tag>, <b key="n" className={d.action === 'hold' ? 'am-muted' : 'am-new'}>{bidWords(d, currency)}</b>, guardWords(d.reason), <span key="c" className="am-sub">{d.campaignName}</span>] }))} />}
    </section>
  )
}

/** All searches Amazon measured for the products of this portfolio in one week. */
function Week({ cockpit, error, again, set, held, onGuard }: { cockpit: Cockpit | null; error: string | null; again: () => void; set: CoverageSet | null; held: string | null; onGuard: (term: string) => void }) {
  const [most, setMost] = useState(25), week = cockpit?.coverage
  if (error && !cockpit) return <NotRead what="The searches of the week" why={error} again={again} />
  if (!cockpit) return <Reading rows={5} label="the searches of the week" />
  const has = new Set((set?.terms ?? []).filter((t) => t.status === 'ACTIVE').map((t) => t.term.toLowerCase())), rows = week?.rows ?? [], from = week?.week, to = from ? new Date(Date.parse(from) + 6 * 86_400_000).toISOString().slice(0, 10) : null
  return (
    <Card title="All searches of these products, one week" sub={from ? `From Amazon’s report of ${dayWords(from)} to ${dayWords(to!)}. “Seen by all” is everybody on page one, “ours” only these products.` : undefined}>
      {!rows.length ? <EmptyState title="Amazon measured nothing here yet" description="Its weekly report reads the products with the most ads first. This does not mean that nobody sees you." /> : <>
        <Table min={820} label="All searches of the week" density="roomy" stackOnPhone columns={['Search', 'Seen by all', 'Ours', 'Our part', 'Our products on page one', 'Our keywords for it', '']} widths={['27%', '12%', '11%', '10%', '15%', '13%', '12%']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']} rows={rows.slice(0, most).map((r) => ({ id: r.term, cells: [
          <b key="b">{r.term}</b>, count(r.marketImpressions), count(r.ourImpressions), <b key="p">{partOf(r.share) == null ? '–' : percent(partOf(r.share), 0)}</b>, r.ourAsins || <span key="n" className="am-muted">None</span>, r.targets || <span key="k" className="am-warnword">None</span>,
          has.has(r.term.toLowerCase()) ? <span key="g" className="am-small am-sub">Is guarded</span> : <Button key="g" size="sm" heldReason={held ?? (r.marketImpressions < ENOUGH_VIEWS ? `Fewer than ${count(ENOUGH_VIEWS)} views a week: too few to guard` : undefined)} onClick={() => onGuard(r.term)} aria-label={`Guard ${r.term}`}>Guard it</Button>,
        ] }))} />
        {rows.length > most && <div className="am-row"><Button size="sm" onClick={() => setMost(rows.length)}>See all {rows.length}</Button></div>}
        <p className="am-help"><Info size={14} aria-hidden /><span>Many people search it and you have no keyword for it: that is your next keyword. All products together stand in <AdsLink className="am-link" href="/marketing/ads/analytics">Analytics</AdsLink>.</span></p></>}
    </Card>
  )
}

function Log({ campaigns, currency, on }: { campaigns: string[] | null; currency: string | null; on: boolean }) {
  const read = useRead<{ rows: LogRow[] }>('/advertising/coverage-engine/log?days=14'), rows = campaigns && (read.data?.rows ?? []).filter((r) => r.campaignName && campaigns.includes(r.campaignName))
  if (read.error && !read.data) return <NotRead what="What the guard did" why={read.error} again={() => read.again()} />
  return (
    <Card title="What it did" sub="Only for this portfolio, the last 14 days.">
      {!read.data || !rows ? <Reading rows={3} label="what the guard did" /> : !rows.length ? <EmptyState title="It moved no bid yet" description={on ? 'It looks every morning. A line comes when a bid would really move.' : 'The guard is off, so it does not look here.'} />
        : <Table min={860} label="What it did" density="roomy" stackOnPhone columns={['When', 'Search', 'What it saw', 'What it did', 'Campaign']} widths={['13%', '22%', '25%', '20%', '20%']} align={[undefined, undefined, 'left', 'left', 'left']} rows={rows.slice(0, 50).map((r, i) => ({ id: `${r.at}${i}`, cells: [whenCap(r.at), <b key="b">{r.term ?? '–'}</b>, guardWords(r.reason), `${r.kind === 'observed' ? 'Would ' : ''}${r.action === 'up' ? (r.kind === 'observed' ? 'raise' : 'Raised') : r.kind === 'observed' ? 'lower' : 'Lowered'} ${r.toCents === undefined ? 'the bid' : `${money(r.fromCents, currency)} → ${money(r.toCents, currency)}`}${r.kind === 'observed' ? ' (Watch)' : ''}`, <span key="c" className="am-sub">{r.campaignName}</span>] }))} />}
      <p className="am-help"><Info size={14} aria-hidden /><span>“Leave alone” keeps a search out of it. So you see if the others grow by the guard, or by the season.</span></p>
    </Card>
  )
}

/** Which searches matter: from Amazon's weekly report. What is not ticked comes into the list too, but switched off. */
function TermWindow({ id, rows, start, set, onClose, onDone }: { id: string; rows: WeekRow[]; start: string[]; set: CoverageSet | null; onClose: () => void; onDone: () => void }) {
  const boxes = useBoxes(), [on, setOn] = useState<ReadonlySet<string>>(new Set(start)), [want, setWant] = useState<Record<string, number>>({}), [bid, setBid] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const bad = [...on].some((w) => bid[w]?.trim() && cents(bid[w]!) == null), list = [...rows].sort((a, b) => Number(start.includes(b.term)) - Number(start.includes(a.term)) || b.marketImpressions - a.marketImpressions)
  const go = async () => {
    setBusy(true)
    const before = new Set((set?.terms ?? []).map((t) => t.id)), path = `/advertising/portfolios/${encodeURIComponent(id)}/coverage-set`
    let why = await write('POST', `/portfolios/${encodeURIComponent(id)}/coverage-set/seed`)
    if (!why) try {
      const got = await getJson<CoverageSet>(path), left = got.terms.filter((t) => on.has(t.term) || !before.has(t.id)), bads: string[] = []
      await Promise.all(Array.from({ length: 4 }, async () => { for (let t = left.shift(); t; t = left.shift()) { const w = await write('PATCH', `/coverage-terms/${encodeURIComponent(t.id)}`, on.has(t.term) ? { status: 'ACTIVE', targetSharePct: want[t.term] ?? 30, maxCpcCents: cents(bid[t.term] ?? '') } : { status: 'PAUSED' }); if (w) bads.push(`${t.term}: ${w}`) } }))
      if (bads.length) why = bads.slice(0, 3).join(' · ')
    } catch (e) { why = e instanceof Error ? e.message : String(e) }
    setBusy(false); onDone()
    if (why) setError(why); else onClose()
  }
  return (
    <BoxesOf boxes={boxes}><Modal className="am-win" open onClose={onClose} size="xl" title="Which searches matter?" subtitle={`From Amazon’s weekly search report: searches with ${count(ENOUGH_VIEWS)} views or more in this market.`} footer={<><span className="am-sub">{on.size} picked. The others come into the list too, switched off.</span><span className="am-grow" /><Button onClick={onClose}>Cancel</Button><Go variant="primary" busy={busy} heldReason={!on.size ? 'Pick a search first' : boxes.why ? boxes.why : bad ? 'One highest bid is no number' : null} onClick={() => void go()}>Guard {on.size || ''} {on.size === 1 ? 'search' : 'searches'}</Go></>}>
      <div className="am-col am-gap">{error && <Banner tone="danger" title="Not all of it worked">{error}</Banner>}
        <SummaryTable label="Searches" density="roomy" stackOnPhone columns={['Pick', 'Search', 'Seen by all', 'Seen now', 'You want', 'Highest bid']} widths={['56px', '30%', '12%', '12%', '20%', '20%']} align={[undefined, undefined, 'right', 'right', undefined, undefined]} rows={list.map((r) => ({ id: r.term, cells: [
          <Checkbox key="c" checked={on.has(r.term)} onChange={() => setOn((s) => { const n = new Set(s); if (!n.delete(r.term)) n.add(r.term); return n })} aria-label={`Pick ${r.term}`} />, <b key="b">{r.term}</b>, count(r.marketImpressions), seenWords(r.share),
          <PercentStepper key="n" size="sm" value={want[r.term] ?? 30} min={5} max={100} step={5} suffix="%" onChange={(v) => setWant((x) => ({ ...x, [r.term]: v }))} aria-label={`How much you want for ${r.term}`} />, <span key="m" className="am-w128"><Input size="sm" prefix="€" inputMode="decimal" placeholder="None" value={bid[r.term] ?? ''} onChange={(e) => setBid((x) => ({ ...x, [r.term]: e.target.value }))} aria-label={`Highest bid for ${r.term}`} /></span>,
        ] }))} /></div>
    </Modal></BoxesOf>
  )
}
