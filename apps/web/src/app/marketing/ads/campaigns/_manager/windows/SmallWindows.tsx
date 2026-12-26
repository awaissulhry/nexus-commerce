'use client'

/** Small questions about ad groups, keywords and ads: on, pause, archive, who sets the bid, a name, and the bids of many. */
import { useEffect, useMemo, useState } from 'react'
import type { AdsManagerGroupLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { Banner, Field, KeyValue, Modal, SummaryTable } from '@/design-system/components'
import { Input, SegmentedControl } from '@/design-system/primitives'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { isTest, type Plan } from '../changes'
import { underLowest } from '../lowest'
import { goesSays } from '../wait'
import { keywordWords } from '../levels'
import { money, readNumber, whenWords } from '../format'
import { Go, GoesTo } from '../parts'
import { getJson } from '../read'
import { SMALL_WORDS, bidOf, bidPlan, modePlan, namePlan, nextBid, runPlan, type BidHow, type RunTo, type SmallLine } from '../small'
import { Ask, DoneFoot, Leave, LeftOut, OnTheWay, PastLimits, Results, outcomeWords, useFlow } from './flow'
import type { WindowProps } from './Windows'
import { plainWords } from '../../../_shared/serverWords'
import { NEEDS_MONEY } from '../../../_shared/whole'

const nameOf = (l: SmallLine) => (l.level === 'keywords' ? keywordWords(l.name) : l.level === 'ads' ? l.product?.name ?? l.name : l.name)
const split = (lines: readonly SmallLine[], plan: (l: SmallLine) => Plan) => { const plans = lines.map((l) => ({ l, p: plan(l) })); return { steps: plans.flatMap(({ p }) => (p.state === 'change' ? [p.step] : [])), out: plans.flatMap(({ l, p }) => (p.state === 'out' ? [{ name: nameOf(l), why: p.why }] : [])), same: plans.filter(({ p }) => p.state === 'same').length } }
const shopOf = (lines: readonly SmallLine[]) => (lines.every((l) => l.channel === 'EBAY') ? 'eBay' : lines.some((l) => l.channel === 'EBAY') ? 'Amazon and eBay' : 'Amazon')

export function RunWindow({ to, lines, onClose, onChanged }: WindowProps & { to: RunTo; lines: SmallLine[] }) {
  const flow = useFlow(onChanged), { steps, out, same } = useMemo(() => split(lines, (l) => runPlan(l, to)), [lines, to])
  const w = SMALL_WORDS[lines[0]!.level], one = lines.length === 1, it = one ? `“${nameOf(lines[0]!)}”` : `${lines.length} ${w.many}`, shop = shopOf(lines), noun = w.many.charAt(0).toUpperCase() + w.many.slice(1)
  const W = { on: { title: `Turn ${it} on?`, sub: 'The ads can show again.', yes: 'Turn on' }, pause: { title: `Pause ${it}?`, sub: `${shop} stops ${one ? 'it' : 'them'} until you turn ${one ? 'it' : 'them'} on again. The numbers stay.`, yes: one ? 'Pause' : `Pause ${steps.length}` }, archive: { title: `Archive ${it} for ever?`, sub: `${one ? 'It' : 'They'} can never come back. For a short stop use “Pause”.`, yes: `Archive ${one ? `the ${w.one}` : `${steps.length} ${w.many}`} for ever` } }[to]
  return <Ask {...W} flow={flow} steps={steps} out={out} danger={to === 'archive'} noun={noun} to={shop} onClose={onClose} test={lines.some(isTest)} held={!steps.length && same ? 'They are like this already' : null}>{to === 'on' && steps.length > 0 && <p className="am-sub">{goesSays(steps)}</p>}</Ask>
}

/** A keyword a person keeps off: a lock, and a question before it runs again. */
export function KeptWindow({ line, onClose, onChanged }: WindowProps & { line: AdsManagerKeywordLine }) {
  const flow = useFlow(onChanged), plan = runPlan(line, 'on', { release: true }), k = line.keptOff
  return (
    <Ask title={`You keep “${keywordWords(line.name)}” off`} yes="Turn on anyway" flow={flow} steps={plan.state === 'change' ? [plan.step] : []} out={plan.state === 'out' ? [{ name: keywordWords(line.name), why: plan.why }] : []} noun="Keyword" to={shopOf([line])} onClose={onClose} test={isTest(line)}>
      <KeyValue columns={1} phoneColumns={1} labelCase="sentence" items={[{ label: 'Since', value: whenWords(k?.since) }, { label: 'Until', value: k?.until ? whenWords(k.until) : 'You turn it on again. No rule and no plan does it' }, ...(k?.why ? [{ label: 'Why', value: k.why }] : [])]} />
      <p className="am-sub">If you turn it on, the lock ends: it spends again, and rules may change it again.</p>
    </Ask>
  )
}

export function ModeWindow({ to, lines, onClose, onChanged }: WindowProps & { to: 'MANUAL' | 'AUTO'; lines: AdsManagerKeywordLine[] }) {
  const flow = useFlow(onChanged), { steps, out } = useMemo(() => split(lines, (l) => modePlan(l as AdsManagerKeywordLine, to)), [lines, to]), it = lines.length === 1 ? `“${keywordWords(lines[0]!.name)}”` : `${lines.length} keywords`
  return <Ask title={to === 'MANUAL' ? `Only you set the bid of ${it}?` : `May Nexus set the bid of ${it} again?`} sub={to === 'MANUAL' ? 'The Brain leaves this bid alone until you give it back.' : 'The Brain may change it, inside your limits.'} yes={to === 'MANUAL' ? 'Only I set it' : 'Let Nexus set it'} flow={flow} steps={steps} out={out} noun="Keyword" to="Nexus" onClose={onClose} />
}

export function GroupNameWindow({ line, onClose, onChanged }: WindowProps & { line: AdsManagerGroupLine }) {
  const flow = useFlow(onChanged), [name, setName] = useState(line.name), plan = namePlan(line, name)
  return <Ask title={`A new name for “${line.name}”`} sub="Amazon gets the new name. All numbers stay." yes="Save the name" flow={flow} steps={plan.state === 'change' ? [plan.step] : []} out={plan.state === 'out' ? [{ name: line.name, why: plan.why }] : []} noun="Ad group" to="Amazon" onClose={onClose} test={isTest(line)} held={!name.trim() ? 'Type a name first' : plan.state === 'same' ? 'The name is the same as now' : null}><Field label="New name"><Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} /></Field></Ask>
}

type How = BidHow | 'idea'
interface Idea { targetId: string; low: number | null; mid: number | null; high: number | null }
/** Amazon's own suggested bid of each keyword, asked per ad group. Null: Amazon gave none. Nexus never puts its own number there. */
function useIdeas(lines: readonly SmallLine[], wanted: boolean) {
  const [got, setGot] = useState<{ ideas: Map<string, Idea> | null; why: string | null }>({ ideas: null, why: null })
  useEffect(() => {
    if (!wanted || got.ideas) return
    const groups = [...new Set(lines.flatMap((l) => (l.level === 'keywords' && l.channel === 'AMAZON' ? [l.group.id] : [])))].slice(0, 40)
    void Promise.all(groups.map((g) => getJson<{ rows: Idea[]; unavailable: string | null }>(`/advertising/bids/suggested?adGroupId=${encodeURIComponent(g)}`).catch((e: unknown) => ({ rows: [], unavailable: e instanceof Error ? e.message : String(e) }))))
      .then((all) => setGot({ ideas: new Map(all.flatMap((a) => a.rows.map((r) => [r.targetId, r] as const))), why: all.find((a) => a.unavailable)?.unavailable ?? null }))
  }, [wanted, got.ideas, lines])
  return got
}

/** One window for the bids of one or many: up, down, set, or Amazon's own idea; now → new for each. */
export function BidsWindow({ lines, how: h0, onClose, onChanged }: WindowProps & { lines: SmallLine[]; how?: 'idea' }) {
  const flow = useFlow(onChanged), words = lines.every((l) => l.level === 'keywords'), one = lines.length === 1, cur = lines[0]!.currency ?? 'EUR', sign = currencySymbol(cur)
  const [how, setHow] = useState<How>(h0 ?? (one ? 'set' : 'up')), hidden = lines.every((l) => bidOf(l) && bidOf(l)!.bidCents === undefined), [text, setText] = useState(one ? (hidden ? '' : ((bidOf(lines[0]!)?.bidCents ?? 0) / 100).toFixed(2)) : '10')
  const ideas = useIdeas(lines, words && how === 'idea'), n = readNumber(text)
  const tooLow = how === 'set' && n ? underLowest(lines[0]!, 'bid', Math.round(n * 100)) : null
  const plan = (l: SmallLine): Plan => {
    const b = bidOf(l), now = b?.bidCents ?? 0
    if (b && b.bidCents === undefined) return { state: 'out', now: money(b.bidCents, l.currency), why: NEEDS_MONEY }
    if (how === 'idea') { const idea = ideas.ideas?.get(l.id)?.mid; return idea == null ? { state: 'out', now: money(now, l.currency), why: l.channel === 'EBAY' ? 'eBay gives its ideas on the page of the campaign' : ideas.ideas ? 'Amazon has no idea for it now' : 'Asking Amazon…' } : bidPlan(l, idea) }
    return n == null || n <= 0 || tooLow ? { state: 'same', now: money(now, l.currency) } : bidPlan(l, nextBid(now, how, n, l.currency))
  }
  const { steps, out } = split(lines, plan), past = steps.filter((s) => s.past).length, done = flow.phase === 'done', noun = words ? 'Keyword' : 'Ad group', test = lines.some(isTest), low = lines.filter((l) => bidOf(l)?.lowNowCents != null).length
  return (
    <>
      <Modal className="am-win" open onClose={onClose} size="xl" title={done ? outcomeWords(flow.outcomes) : one ? `${words ? 'Bid of' : 'Start bid of'} “${nameOf(lines[0]!)}”` : words ? `Change bid of ${lines.length} keywords` : `Start bid of ${lines.length} ad groups`} subtitle={done ? undefined : `The normal bid of each one. ${goesSays(lines.map((line) => ({ to: 'shop', kind: 'bid', line })))}`}
        footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><GoesTo to={test ? 'Nexus' : shopOf(lines)} /><OnTheWay flow={flow} all={steps.length} /><span className="am-grow" /><Leave flow={flow} onClose={onClose} /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={hidden ? NEEDS_MONEY : how === 'idea' && !ideas.ideas ? 'Asking Amazon' : how !== 'idea' && !(n && n > 0) ? 'Type a number over 0 first' : tooLow ? tooLow : steps.length ? null : out.length ? 'Nothing here can be changed' : 'The bid is the same as now'} onClick={() => flow.start(steps)}>{one ? 'Save the bid' : `Save ${steps.length} bids`}</Go></>}>
        {done ? <Results outcomes={flow.outcomes} noun={noun} /> : (
          <div className="am-col am-gap">
            {!hidden && <div className="am-setbox"><Field label="Change it"><SegmentedControl size="sm" wrap ariaLabel="How" value={how} onChange={(v) => { setHow(v as How); if (v === 'set') setText(((bidOf(lines[0]!)?.bidCents ?? 50) / 100).toFixed(2)); else if (how === 'set') setText('10') }} options={[{ value: 'up', label: 'Up by %' }, { value: 'down', label: 'Down by %' }, { value: 'set', label: `Set to ${sign}` }, ...(words ? [{ value: 'idea', label: 'Amazon’s idea' }] : [])]} /></Field>{how !== 'idea' && <Field label={how === 'set' ? 'New bid' : 'How much'}><span className="am-w136"><Input data-autofocus size="sm" prefix={how === 'set' ? sign : undefined} suffix={how === 'set' ? undefined : '%'} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label="How much" /></span></Field>}<span className="am-sub">Past your own limits you get a question first.</span></div>}
            {how === 'idea' && ideas.why && <Banner tone="info" title="Amazon gave no ideas">{plainWords(ideas.why) || 'Try again later'}</Banner>}
            {low > 0 && <Banner tone="info" title={low === 1 ? '1 bid is held very low now' : `${low} bids are held very low now`}>You change the normal bid. It waits, and comes when the stop ends.</Banner>}
            {past > 0 && <Banner tone="warning" title={one ? 'This goes past a limit you set yourself' : `${past} of ${steps.length} ${past === 1 ? 'goes' : 'go'} past a limit you set yourself`}>You are asked before {past === 1 ? 'it is' : 'they are'} sent.</Banner>}
            {out.length > 0 && <LeftOut out={out} all={out.length === lines.length} />}
            <SummaryTable label="Bids" density="roomy" stackOnPhone columns={[noun, 'Where', 'Now', 'New', 'Good to know']} widths={['28%', '30%', '11%', '11%', '20%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={lines.slice(0, 40).map((l) => { const p = plan(l); return { id: l.key, cells: [<b key="n">{nameOf(l)}</b>, <span key="w" className="am-sub">{l.campaign.name}</span>, money(bidOf(l)?.bidCents, l.currency), p.state === 'change' ? <b key="x" className="am-new">{p.step.next}</b> : <span key="x" className="am-muted">{p.state === 'same' ? 'Stays' : 'Left out'}</span>, <span key="g" className={p.state === 'change' && p.step.past ? 'am-warnword' : 'am-sub'}>{p.state === 'change' ? p.step.past ?? p.step.note : p.state === 'out' ? p.why : '–'}</span>] } })} />
            {lines.length > 40 && <span className="am-small am-sub">and {lines.length - 40} more</span>}
          </div>
        )}
      </Modal>
      <PastLimits flow={flow} />
    </>
  )
}
