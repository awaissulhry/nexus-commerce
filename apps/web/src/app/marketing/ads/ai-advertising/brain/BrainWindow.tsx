'use client'

/** The Nexus Brain on one product in one market: what each part may do, what it would do, each campaign, what it did and why, clashes, did it help, limits and locks. */
import { useMemo, useState } from 'react'
import { CircleStop, Lock, Play } from 'lucide-react'
import type { AdsBrainProduct, AdsBrainStep } from '@nexus/shared/ads-brain'
import { ADS_BRAIN_MORE, ADS_BRAIN_PARTS } from '@nexus/shared/ads-brain'
import type { AdsTodayChange, AdsTodayLog } from '@nexus/shared/ads-today'
import { Banner, Field, Listbox, Modal, Thumbnail } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { SetRow } from '../../_insight/parts'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { waitWords } from '../../_parts/stopTime'
import { plainWords } from '../../_shared/serverWords'
import { changeWords, titleOf, underOf, whyOf } from '../../_today/change'
import { ChangeWindow } from '../../_today/ChangeWindow'
import { Planned } from '../../_parts/Planned'
import { StepIs, StepPick } from '../../_today/Step'
import { plural } from '../../_today/values'
import { count, whenCap } from '../../campaigns/_manager/format'
import { useRead } from '../../campaigns/_manager/read'
import { NewsLine } from '../../rules-automation/_searches/parts'
import type { BrainDiffDay } from '../../rules-automation/_rules/ruleApi'
import { setCampaigns, setLocks, setNumbers, saveBrainSteps, startParts, stopParts, type CampaignRow, type CampaignStep, type LockRow } from './brainApi'
import { ALL_PARTS, closedOf, heldWords, lockWords, numberFor, othersWords, ownStop, PART, placeOf, rowOf, SETTINGS, type LockKind, type Part, type PartRow } from './brainWords'
import { ALONE, LookSteps, StartAgain, worksAloneAgain } from './LookSteps'
import type { BrainActs } from './useBrainActs'
import { joined, wouldHarvest, wouldHours, wouldMoney, wouldNegatives, wouldState, wouldStructure } from './would'
import { TypedModal, useTypedKept } from '../../_parts/TypedKept'

const VIEW = '/advertising/automation/brain/view', STEPS_ALL: readonly AdsBrainStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
interface MapView {
  product: { enrolled: boolean; excluded: { by: string | null; at: string | null } | null; settings: Record<string, Record<string, unknown> & { source: string }>; levers: Record<string, { lock?: { by: string | null; at: string | null }; lockedThings?: Array<{ ref: string; by: string | null; at: string | null }> }> }
  campaigns: Array<{ campaignId: string; name: string; status: string; ownedBy: string; bidBrain: string; excluded: object | null; levers: { bids: { owner: string; ownerLock?: { source: string }; writers: Array<{ who: string; kind: string; state: string }> } } }>
}
type Tab = 'parts' | 'would' | 'camps' | 'did' | 'clash' | 'help' | 'limits'

export function BrainWindow({ p, ids, tab: asked, currency, t, held, onTab, onGo, onClose, onLeave }: { p: AdsBrainProduct; ids: readonly string[]; tab: string; currency: string; t: BrainActs; held: string | null; onTab: (id: string) => void; onGo: (id: string) => void; onClose: () => void; onLeave: () => void }) {
  const tab = (['parts', 'would', 'camps', 'did', 'clash', 'help', 'limits'].includes(asked) ? asked : 'parts') as Tab, of = `market=${p.market}&productId=${encodeURIComponent(p.productId)}`, map = useRead<MapView>(tab === 'camps' || tab === 'limits' ? `${VIEW}/map?${of}` : null, { strict: true })
  const [picks, setPicks] = useState<Partial<Record<Part, AdsBrainStep>>>({}), [look, setLook] = useState(false), [halt, setHalt] = useState(false), [again, setAgain] = useState<readonly PartRow[] | null>(null), wait = held ?? (t.busy ? 'One moment…' : null)
  const changed = ALL_PARTS.flatMap((x) => (picks[x] && picks[x] !== p.parts[x].step ? [{ row: rowOf(p, x), to: picks[x]! }] : [])), alone = ALL_PARTS.filter((x) => p.parts[x].does === 'AUTO').map((x) => rowOf(p, x)), stopped = ALL_PARTS.filter((x) => p.parts[x].held === 'stopped').map((x) => rowOf(p, x)), mine = stopped.filter((r) => ownStop(r.now))
  const kept = useTypedKept(onClose, changed.length > 0)
  const go = (rows: readonly PartRow[]) => { setAgain(null); void t.run('start', [...rows], () => startParts(rows)) }, start = (rows: readonly PartRow[]) => (worksAloneAgain(rows) ? setAgain(rows) : go(rows))
  const part = (x: Part) => { const n = p.parts[x], r = rowOf(p, x), act = t.acts[r.id]; return (
    <SetRow key={x} title={PART[x].name} sub={<>{PART[x].says}{PART[x].why && !PART[x].says.includes(PART[x].why) && !n.may.includes('AUTO') ? `. ${PART[x].why}` : ''}{n.held ? <>. <b>{heldWords(n)}{n.stop ? ` by ${n.stop.by}, ${whenCap(n.stop.at)}` : ''}</b>{n.stop?.everywhere ? '. It starts again for all of them, in the red line of the page' : ''}</> : ''}{act ? <>. <b>{act.kind === 'step' && act.stopAt && t.now < act.stopAt ? 'The new step is on its way' : act.words}</b></> : ''}</>}>
      {n.does === 'AUTO' && <Button size="sm" variant="danger-outline" heldReason={wait} onClick={() => void t.run('stop', [r], () => stopParts([r]))}>Stop now</Button>}
      {ownStop(n) && <Button size="sm" heldReason={wait} onClick={() => start([r])}><Play size={13} aria-hidden /> Start again</Button>}
      {p.enrolled && n.may.length > 1 ? <StepPick value={picks[x] ?? n.step} onChange={(s) => setPicks((d) => ({ ...d, [x]: s }))} name={PART[x].name} busy={t.busy} width={138} held={Object.fromEntries(STEPS_ALL.flatMap((s) => { const why = held ?? closedOf(x, n, s); return why && s !== n.step ? [[s, why]] : [] }))} /> : <StepIs step={n.step} />}
    </SetRow>) }
  return (
    <><DetailModal open fixedHeight onClose={kept.close} title={`Nexus Brain: ${p.name}`} subtitle="One Brain for all campaigns of this product in one market." nav={{ ids: [...ids], current: p.id, onGo: (id) => kept.before(() => onGo(id)), noun: 'product' }} activeTab={tab} onTabChange={(x) => kept.before(() => onTab(x), true)}
      meta={<><Thumbnail src={p.imageUrl} alt="" /><Tag tone={alone.length ? 'warning' : stopped.length ? 'danger' : 'info'}>{alone.length ? `Does ${plural(alone.length, 'thing')} alone` : stopped.length ? `${plural(stopped.length, 'part')} stopped` : 'Only watches, or asks'}</Tag><Tag>{marketName(p.market)}</Tag><Tag>{plural(p.campaigns, 'campaign')}</Tag></>}
      actions={alone.length > 0 ? <Button size="sm" variant="danger-outline" heldReason={wait} onClick={() => setHalt(true)}><CircleStop size={13} aria-hidden /> Stop the Brain…</Button> : mine.length > 0 ? <Button size="sm" heldReason={wait} onClick={() => start(mine)}><Play size={13} aria-hidden /> Start again</Button> : undefined}
      tabs={[{ id: 'parts', label: 'Parts' }, { id: 'would', label: 'It would do' }, { id: 'camps', label: 'Campaigns', count: p.campaigns }, { id: 'did', label: 'What it did' }, { id: 'clash', label: 'Clashes' }, { id: 'help', label: 'Did it help?' }, { id: 'limits', label: 'Limits and locks' }]}
      footer={tab === 'parts' ? <>{p.enrolled && <Button variant="danger-outline" heldReason={wait} onClick={onLeave}>Take away from the Brain…</Button>}<span className="ads-sub">Your own choice always wins over the Brain.</span><span className="ads-grow" />{changed.length > 0 && <Button onClick={() => setPicks({})}>Undo</Button>}<Button variant="primary" heldReason={wait ?? (changed.length ? null : 'Nothing is changed')} onClick={() => setLook(true)}>Look and save…</Button></> : tab === 'camps' ? <span className="ads-sub">Auto = the Brain is the only one that sets the bids of this campaign. Rules step back.</span> : undefined}>
      <div className="ads-col ads-gap">
        <NewsLine t={t} />
        {!p.enrolled && <Banner tone="info" title="Only some campaigns of this product are with the Brain">It sets their bids, and nothing else. Add the product to the Brain to use the other parts.</Banner>}
        {tab === 'parts' && <div>{ADS_BRAIN_PARTS.map(part)}{ADS_BRAIN_MORE.map(part)}</div>}
        {tab === 'would' && <WouldDo of={of} currency={currency} />}
        {tab === 'camps' && (map.error && !map.data ? <NotRead what="The campaigns" onRetry={() => map.again()}>{map.error}</NotRead> : !map.data ? <Skeleton height={260} /> : <Campaigns p={p} map={map.data} t={t} wait={wait} after={() => map.again()} />)}
        {tab === 'did' && <Did p={p} held={held} />}
        {tab === 'clash' && <Clashes of={of} />}
        {tab === 'help' && <Help of={of} />}
        {tab === 'limits' && (map.error && !map.data ? <NotRead what="The limits" onRetry={() => map.again()}>They hold as before. {map.error}</NotRead> : !map.data ? <Skeleton height={320} /> : <div {...kept.watch}><Limits key={p.id} p={p} map={map.data} t={t} wait={wait} after={() => map.again()} onSaved={kept.saved} /></div>)}
      </div>
      {look && <LookSteps list={changed} onClose={() => setLook(false)} onSave={() => { const list = changed; setLook(false); setPicks({}); void t.run('step', list.map((c) => c.row), () => saveBrainSteps(list.map((c) => c.row), (r) => list.find((c) => c.row.id === r.id)!.to)) }} />}
      {again && <StartAgain rows={again} onStart={() => go(again)} onClose={() => setAgain(null)} />}
      {halt && <Modal open size="sm" initialFocus="dialog" onClose={() => setHalt(false)} title="Stop the Brain here?" subtitle={`${placeOf(p)}. It stops at once: ${alone.map((r) => PART[r.part].name.toLowerCase()).join(', ')}.`} footer={<><Button onClick={() => setHalt(false)}>Keep it on</Button><span className="ads-grow" /><Button variant="danger" onClick={() => { setHalt(false); void t.run('stop', alone, () => stopParts(alone)) }}><CircleStop size={13} aria-hidden /> Stop now</Button></>}><p className="ads-sub">Bids, budgets and words stay as they are. Your rules, plans and your own changes go on. You can start it again at any time.</p></Modal>}
    </DetailModal>{kept.ask}</>
  )
}

/** Buttons of this window that are not built yet: they stand here with their reason. */
const LOCK_WHY = 'Planned: a lock cannot end by itself yet', DO_WHY = 'Planned. The Brain has no “once”: today a part asks you, or works alone', NEVER_WHY = 'Planned. The Brain cannot remember a no for one idea yet. A lock holds a word, an hour, a place or a campaign'
function WouldDo({ of, currency }: { of: string; currency: string }) {
  const o = { strict: true }, m = useRead<Parameters<typeof wouldMoney>[0]>(`${VIEW}/money?${of}`, o), n = useRead<Parameters<typeof wouldNegatives>[0]>(`${VIEW}/negatives?${of}&limit=100`, o), h = useRead<Parameters<typeof wouldHarvest>[0]>(`${VIEW}/harvest?${of}&limit=100`, o), s = useRead<Parameters<typeof wouldState>[0]>(`${VIEW}/state?${of}`, o), w = useRead<Parameters<typeof wouldHours>[0]>(`${VIEW}/hours?${of}`, o), b = useRead<Parameters<typeof wouldStructure>[0]>(`${VIEW}/structure?${of}`, o)
  const parts = [['Harvest', h], ['Budgets', m], ['Blocked words', n], ['On and off', s], ['Hourly plan', w], ['New campaigns', b]] as const, reading = parts.filter(([, r]) => !r.data && !r.error), bad = parts.filter(([, r]) => r.error && !r.data), list = joined([h.data ? wouldHarvest(h.data, currency) : null, m.data ? wouldMoney(m.data, currency) : null, n.data ? wouldNegatives(n.data) : null, s.data ? wouldState(s.data) : null, w.data ? wouldHours(w.data) : null, b.data ? wouldStructure(b.data) : null].flatMap((x) => (x ? [x] : [])))
  return <>
    {bad.length > 0 && <NotRead what={bad.map(([name]) => name).join(', ')} onRetry={() => bad.forEach(([, r]) => r.again())}>The rest of the list is right.</NotRead>}
    <p className="ads-sub">Decided now, only to look: nothing is sent and nothing is asked. Set a part to “Ask me”, and each of these becomes a question on Suggestions.</p>
    {list.lines.length > 0 && <Table narrow label="It would do" columns={['What', 'Why', 'Now', 'New']} widths={['40%', '28%', '14%', '18%']} rows={list.lines.map((l) => ({ id: l.id, cells: [<span key="w" className="ads-two-line ads-i-long"><b>{l.what}</b><em>{PART[l.part].name}{l.asked ? ', it asked you already' : ''}</em></span>, l.why, l.now, <b key="n">{l.next}</b>] }))} />}
    {reading.length > 0 ? <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><p className="ads-sub">Still looking at: {reading.map(([name]) => name.toLowerCase()).join(', ')}.</p></div> : !list.lines.length && !bad.length && <p className="ads-sub">Nothing now. It needs about 14 days of clicks for a new product.</p>}
    {list.lines.length > 0 && <div className="ads-row"><span className="ads-sub ads-grow">To let it do them today: set the part to “Ask me” and say yes on Suggestions, or lock what it must not touch.</span>
      <Planned><Button size="sm" heldReason={NEVER_WHY}>Never do these</Button> <Button size="sm" variant="primary" heldReason={DO_WHY}>Do these {list.lines.length} now</Button> </Planned></div>}
    {list.held > 0 && <p className="ads-small ads-sub">{plural(list.held, 'more idea')} it holds back itself: a limit, a lock, or too few clicks.</p>}
  </>
}

function Campaigns({ p, map, t, wait, after }: { p: AdsBrainProduct; map: MapView; t: BrainActs; wait: string | null; after: () => void }) {
  const [ask, setAsk] = useState<CampaignRow | null>(null), [sure, setSure] = useState(false), stepOf = (c: MapView['campaigns'][number]): CampaignStep => (c.excluded ? 'OUT' : c.bidBrain === 'LIVE' ? 'AUTO' : 'WATCH'), WORD = { AUTO: 'Auto', WATCH: 'Watch', OUT: 'Left out' } as const
  const send = async (r: CampaignRow) => { setAsk(null); await t.run('save', [r], () => setCampaigns(p, [r])); after() }, lock = async (c: MapView['campaigns'][number], on: boolean) => { const r: LockRow = { id: `lock:${c.campaignId}`, name: `“${c.name}”`, op: on ? 'lock' : 'unlock', kind: 'campaign', what: c.campaignId }; await t.run('save', [r], () => setLocks(p, [r])); after() }
  if (!map.campaigns.length) return <p className="ads-sub">This product has no campaign in {marketName(p.market)} yet.</p>
  return <>
    <Table narrow label="Campaigns of the Brain" columns={['Campaign', 'The Brain', 'Who else is there', 'Lock the bids']} widths={['38%', '20%', '28%', '14%']} align={[undefined, undefined, undefined, 'right']} rows={map.campaigns.map((c) => { const now = stepOf(c), shared = c.ownedBy === 'shared', others = [...new Set(c.levers.bids.writers.filter((w) => w.kind !== 'brain' && w.state !== 'off').map((w) => plainWords(w.who)))]; return { id: c.campaignId, cells: [
      <span key="a" className="ads-two-line ads-i-long"><AdsLink className="ads-link" href={`/marketing/ads/campaigns/${encodeURIComponent(c.campaignId)}`}>{c.name}</AdsLink>{c.status !== 'ENABLED' && <em>{c.status === 'PAUSED' ? 'Paused' : 'Archived'}</em>}</span>,
      shared ? <span key="s" className="ads-two-line ads-i-long"><span>Never</span><em>It has several products</em></span> : <Listbox key="l" size="sm" width={136} disabled={!!wait} ariaLabel={`The Brain in ${c.name}`} value={now} onChange={(v) => { setSure(false); if (v !== now) setAsk({ id: c.campaignId, name: `“${c.name}”`, from: now, to: v as CampaignStep }) }} options={[{ value: 'AUTO', label: 'Auto', note: 'It sets the bids, nobody else' }, { value: 'WATCH', label: 'Watch', note: 'It decides and writes it down' }, { value: 'OUT', label: 'Left out', note: 'No part of the Brain works here' }]} />,
      <span key="w" className="ads-sub" title={others.length > 3 ? others.join(', ') : undefined}>{othersWords(others) ?? (now === 'AUTO' ? 'Nobody' : 'Nobody sets the bids alone')}</span>,
      <Toggle key="t" checked={!!c.levers.bids.ownerLock} disabled={!!wait || shared} onChange={(v) => void lock(c, v)} aria-label={`Lock the bids of ${c.name}`} />] } })} />
    {ask && <Modal open size="sm" initialFocus="dialog" onClose={() => setAsk(null)} title={`${ask.name}: ${WORD[ask.from]} → ${WORD[ask.to]}?`} subtitle={`You can stop it for ${waitWords()}.`} footer={<><Button onClick={() => setAsk(null)}>Go back</Button><span className="ads-grow" /><Button variant="primary" heldReason={ask.to === 'AUTO' && !sure ? 'Tick the box first' : null} onClick={() => void send(ask)}>Save</Button></>}><div className="ads-col ads-gap"><p>{ask.to === 'AUTO' ? 'The Brain then sets the bids of this campaign alone, inside your limits. Your bid rules step back there.' : ask.to === 'OUT' ? 'No part of the Brain touches this campaign any more. Your rules and plans go on.' : ask.from === 'AUTO' ? 'The Brain sets no bids here any more. The bids stay as they are, and your rules set them again.' : 'The Brain looks at this campaign again and writes down what it would do.'}</p>{ask.to === 'AUTO' && <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label={ALONE} />}</div></Modal>}
  </>
}

function Did({ p, held }: { p: AdsBrainProduct; held: string | null }) {
  const read = useRead<AdsTodayLog>(`/advertising/today/log?maker=brain&product=${encodeURIComponent(p.productId)}&markets=${p.market}&per=25&from=${new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)}`), a = read.data, [open, setOpen] = useState<AdsTodayChange | null>(null), [said, setSaid] = useState<string | null>(null)
  if (read.error && !a) return <NotRead what="What it did" onRetry={() => read.again()}>{read.error}</NotRead>
  if (!a) return <Skeleton height={260} />
  return <>
    {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
    {!a.items.length ? <p className="ads-sub">It changed nothing here in 30 days. See “It would do”.</p> : <Table narrow label="What the Brain did" columns={['What', 'When', 'Change', 'Why', '']} widths={['28%', '15%', '17%', '27%', '13%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={a.items.map((c) => ({ id: c.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{titleOf(c)}</b><em>{underOf(c)}</em></span>, whenCap(c.at), changeWords(c), whyOf(c) ?? '–', <Button key="b" size="sm" onClick={() => setOpen(c)}>{c.back.can === 'back' ? 'Take back…' : c.back.can === 'stop' ? 'Stop it…' : 'Look…'}</Button>] }))} />}
    {a.total > a.items.length && <AdsLink className="ads-link" href={`/marketing/ads/changelog?maker=brain&product=${encodeURIComponent(p.productId)}`}>All {count(a.total)} in the Change log</AdsLink>}
    {open && <ChangeWindow c={open} ids={a.items.map((c) => c.id)} onGo={(id) => setOpen(a.items.find((c) => c.id === id) ?? null)} onClose={() => setOpen(null)} held={held} onDone={(w, words) => { setOpen(null); setSaid(w ? (w.n === 1 ? '1 change went back.' : `${w.n} changes of this look went back.`) : words); read.again() }} />}
  </>
}

function Clashes({ of }: { of: string }) {
  const read = useRead<{ days?: BrainDiffDay[] }>(`/advertising/automation/brain/bid-brain/diff?${of.replace('productId=', 'productIds=')}&days=7`, { strict: true }), days = read.data?.days ?? []
  return <>
    <p className="ads-sub">A clash = two helpers changed the same keyword within 24 hours. Where the Brain is on Auto it is alone, so this should be 0.</p>
    {read.error && !read.data ? <NotRead what="The clashes" onRetry={() => read.again()}>{read.error}</NotRead> : !read.data ? <Skeleton height={220} /> : !days.length ? <p className="ads-sub">The Brain looked at no keyword here in 7 days.</p> : <Table label="Clashes by day" columns={['Day', 'Looked at', 'Would go up', 'Would go down', 'Clashes', 'Sent to Amazon']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={days.map((d) => ({ id: d.day, cells: [<b key="b">{`${d.day.slice(8, 10)}.${d.day.slice(5, 7)}.`}</b>, count(d.decided), count(d.higher), count(d.lower), d.conflicts ? <Tag key="c" tone="warning">{count(d.conflicts)}</Tag> : '0', count(d.brainWrites)] }))} />}
  </>
}

const MEASURE = { adProfit: 'What is left after the ads', acos: 'ACoS', tacos: 'Ads cost of all sales', orders: 'Orders from ads' } as const
interface Proof { products?: Array<{ status: string; start: { day: string } | null; notEnough: string[]; comparison: { name?: string | null } | null; result?: { design: string; weeks: number; verdicts: Record<string, string>; money?: Record<string, { estimate: string; interval95: [string, string] | null }> } }> }
function Help({ of }: { of: string }) {
  const read = useRead<Proof>(`${VIEW}/proof?${of}`, { strict: true }), x = read.data?.products?.[0], r = x?.result, WORD: Readonly<Record<string, [string, 'positive' | 'danger' | 'neutral']>> = { better: ['Better', 'positive'], worse: ['Worse', 'danger'], 'no difference shown': ['No difference seen', 'neutral'] }
  if (read.error && !read.data) return <NotRead what="The comparison" onRetry={() => read.again()}>{read.error}</NotRead>
  if (!read.data) return <Skeleton height={220} />
  if (!x || x.status === 'NO_BRAIN_PRODUCT') return <p className="ads-sub">Nothing to compare yet: the Brain changes nothing of this product. It only watches, or asks.</p>
  return <>
    <Banner tone={x.status === 'MEASURED' ? 'info' : 'warning'} title={x.status === 'MEASURED' ? 'Measured' : 'Too early to say'}>{r?.design === 'pre-post' ? 'The weeks since the Brain started, against the same number of weeks before.' : x.comparison?.name ? `Compared with ${x.comparison.name}, a product without the Brain.` : 'It is compared with a product without the Brain, or with the weeks before.'}{x.start ? ` The Brain works here since ${x.start.day.slice(8, 10)}.${x.start.day.slice(5, 7)}.${x.start.day.slice(0, 4)}.` : ''} It needs 4 full weeks and 30 orders on each side.</Banner>
    {r && <Table narrow label="Did it help" columns={['', 'Answer', 'Difference', 'It lies between']} widths={['34%', '24%', '18%', '24%']} align={[undefined, undefined, 'right', 'right']} rows={(Object.keys(MEASURE) as Array<keyof typeof MEASURE>).map((m) => { const v = WORD[r.verdicts[m] ?? ''], e = r.money?.[m]; return { id: m, cells: [<b key="b">{MEASURE[m]}</b>, v ? <Tag key="t" tone={v[1]}>{v[0]}</Tag> : <span key="t" className="ads-muted">Not known yet</span>, r.money ? e?.estimate ?? '–' : 'Hidden', r.money ? (e?.interval95 ? e.interval95.join(' and ') : '–') : 'Hidden'] } })} />}
    <p className="ads-sub">Season and price also move these numbers, so read them as a sign, not as a proof. Nexus also judges each change after a week. <AdsLink className="ads-link" href="/marketing/ads/settings?tab=automation">What the judge found</AdsLink></p>
  </>
}

const DAYS = [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['0', 'Sunday']] as const
function Limits({ p, map, t, wait, after, onSaved }: { p: AdsBrainProduct; map: MapView; t: BrainActs; wait: string | null; after: () => void; /** The numbers are sent. */ onSaved: () => void }) {
  const nowOf = (key: string): unknown => map.product.settings[key]?.[key], [text, setText] = useState<Record<string, string>>({}), [adding, setAdding] = useState(false), no = wait ?? (p.enrolled ? null : 'Add the product to the Brain first')
  const fields = SETTINGS.map((s) => { const was = nowOf(s.key), v = text[s.key] ?? (was == null ? '' : String(was)), r = numberFor(s, v), changed = text[s.key] !== undefined && v !== String(was ?? ''); return { s, v, changed, error: changed && 'error' in r ? r.error : null, n: 'n' in r ? r.n : null } }), ready = fields.filter((f) => f.changed && f.n !== null), bad = fields.some((f) => f.error), order = nowOf('funnelNegatives') !== false
  const save = async () => { const list = ready.map((f) => ({ id: `set:${p.id}:${f.s.key}`, name: f.s.label, key: f.s.key, value: f.n! })); await t.run('save', list, () => setNumbers(p, list)); setText({}); onSaved(); after() }, flip = async (v: boolean) => { const r = { id: `set:${p.id}:funnelNegatives`, name: 'The order of your words', key: 'funnelNegatives', value: v }; await t.run('save', [r], () => setNumbers(p, [r])); after() }
  const locks = useMemo(() => { const seen = new Set<string>(); return Object.entries(map.product.levers).flatMap(([lever, l]) => [...(l.lock ? [{ id: `whole:${lever}`, words: `All of “${PART[lever as Part]?.name ?? lever}”`, ref: null as string | null, by: l.lock.at }] : []), ...(l.lockedThings ?? []).flatMap((x) => (seen.has(x.ref) ? [] : (seen.add(x.ref), [{ id: x.ref, words: lockWords(x.ref), ref: x.ref as string | null, by: x.at }])))]) }, [map])
  const open = async (ref: string) => { const at = ref.indexOf(':'), r: LockRow = { id: `lock:${p.id}:${ref}`, name: lockWords(ref), op: 'unlock', kind: ref.slice(0, at) as LockKind, what: ref.slice(at + 1) }; await t.run('save', [r], () => setLocks(p, [r])); after() }
  return <>
    <div className="ads-i-split">
      <div className="ads-col ads-gap"><h4 className="ads-h">Numbers of this product</h4><div className="ads-two">{fields.map(({ s, v, error }) => <Field key={s.key} label={s.label} hint={s.hint} error={error ?? undefined}><Input inputMode="numeric" suffix={s.unit} value={v} disabled={!!no} onChange={(e) => setText((x) => ({ ...x, [s.key]: e.target.value }))} /></Field>)}</div>
        <div className="ads-row ads-i-end">{Object.keys(text).length > 0 && <Button size="sm" onClick={() => setText({})}>Undo</Button>}<Button size="sm" variant="primary" heldReason={no ?? (bad ? 'One number is not right' : ready.length ? null : 'Nothing is changed')} onClick={() => void save()}>Save {ready.length > 1 ? `${ready.length} numbers` : 'the number'}</Button></div>
        <p className="ads-sub">Lowest and highest bid, target and money a month: they hold for all helpers. <AdsLink className="ads-link" href="/marketing/ads/settings?tab=limits">Ads settings › Limits</AdsLink></p></div>
      <div><h4 className="ads-h">Words and locks</h4>
        <SetRow title="Keeps the order of your words" sub="An exact keyword is blocked in the wider campaigns of the same product"><Toggle checked={order} disabled={!!no} onChange={(v) => void flip(v)} aria-label="Keep the order of the words" /></SetRow>
        {locks.map((l) => <SetRow key={l.id} icon={<Lock size={16} />} tone="neutral" title={l.words} sub={`Locked by a person${l.by ? `, ${whenCap(l.by)}` : ''}`}>{l.ref && /^(term|hourCell|lane):/.test(l.ref) ? <Button size="sm" heldReason={no} onClick={() => void open(l.ref!)}>Unlock</Button> : <Tag>{l.ref ? 'Open it in its campaign' : 'Locked with Claude'}</Tag>}</SetRow>)}
        <SetRow title="Lock something else" sub="A word, an hour, a place, the bids of a campaign"><Button size="sm" heldReason={no} onClick={() => setAdding(true)}>Choose…</Button></SetRow></div>
    </div>
    {adding && <AddLock p={p} campaigns={map.campaigns} onClose={() => setAdding(false)} onLock={async (r) => { setAdding(false); await t.run('save', [r], () => setLocks(p, [r])); after() }} />}
  </>
}
function AddLock({ p, campaigns, onLock, onClose }: { p: AdsBrainProduct; campaigns: MapView['campaigns']; onLock: (r: LockRow) => Promise<void>; onClose: () => void }) {
  const [kind, setKind] = useState<LockKind>('term'), [word, setWord] = useState(''), [day, setDay] = useState('1'), [hour, setHour] = useState('9'), [lane, setLane] = useState('TOP_OF_SEARCH'), own = campaigns.filter((c) => c.ownedBy !== 'shared' && !c.levers.bids.ownerLock), [camp, setCamp] = useState(own[0]?.campaignId ?? ''), what = kind === 'term' ? word.trim() : kind === 'hourCell' ? `d${day}h${hour}` : kind === 'lane' ? lane : camp
  const name = kind === 'campaign' ? `“${own.find((c) => c.campaignId === camp)?.name ?? ''}”` : lockWords(`${kind}:${what}`)
  return (
    <TypedModal open size="md" initialFocus="dialog" onClose={onClose} title="Lock something" subtitle="The Brain never changes it. You always can." footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={what ? null : kind === 'term' ? 'Write the word first' : 'Choose a campaign first'} onClick={() => void onLock({ id: `lock:${p.id}:${kind}:${what}`, name, op: 'lock', kind, what })}>Lock it</Button></>}>
      <div className="ads-col ads-gap">
        <SegmentedControl ariaLabel="What" value={kind} onChange={(v) => setKind(v as LockKind)} options={[{ value: 'term', label: 'Word' }, { value: 'hourCell', label: 'Hour' }, { value: 'lane', label: 'Place' }, { value: 'campaign', label: 'Campaign' }]} />
        {kind === 'term' ? <Field label="Which word" hint="It is never blocked and never made a keyword by the Brain"><Input value={word} maxLength={180} placeholder="For example: a word of your brand" onChange={(e) => setWord(e.target.value)} /></Field>
          : kind === 'hourCell' ? <div className="ads-two"><Field label="Day"><Listbox width="100%" ariaLabel="Day" value={day} onChange={setDay} options={DAYS.map(([value, label]) => ({ value, label }))} /></Field><Field label="Hour"><Listbox width="100%" ariaLabel="Hour" value={hour} onChange={setHour} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))} /></Field></div>
            : kind === 'lane' ? <Field label="Which place"><Listbox width="100%" ariaLabel="Which place" value={lane} onChange={setLane} options={['TOP_OF_SEARCH', 'PRODUCT_PAGE', 'REST_OF_SEARCH'].map((x) => ({ value: x, label: lockWords(`lane:${x}`) }))} /></Field>
              : <Field label="Which campaign" hint="The Brain leaves its bids alone"><Listbox width="100%" ariaLabel="Which campaign" value={camp} onChange={setCamp} options={own.map((c) => ({ value: c.campaignId, label: c.name }))} /></Field>}
        <Field label="Until" hint="Today a lock holds until you open it"><Listbox width="100%" value="i" onChange={() => {}} options={[{ value: 'i', label: 'I open it again' }, { value: '7', label: '7 days', heldReason: LOCK_WHY }, { value: '30', label: '30 days', heldReason: LOCK_WHY }]} /></Field>
      </div>
    </TypedModal>
  )
}
