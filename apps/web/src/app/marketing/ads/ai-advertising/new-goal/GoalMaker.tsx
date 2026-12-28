'use client'

/** New goal: product → what the person wants → money → words → how it runs → start. The right side says what Nexus builds and what it can cost. */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { Crosshair, Crown, Eye, FolderSearch, PackageOpen, PackagePlus, Plus, Radar, Scale, Search, Sprout, Star, Trash2, TrendingUp, Wallet, WalletCards } from 'lucide-react'
import { Banner, Disclosure, Field, Modal, SummaryTable, Tabs, Thumbnail } from '@/design-system/components'
import { Button, Input, RadioCard, Tag, Textarea, Toggle, ToolbarButton } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage } from '../../_frame'
import { ADS_ROOT } from '../../_frame/menu'
import { MakerPage } from '../../_parts/MakerPage'
import { NotRead, ReadingLines } from '../../_parts/states'
import { currencySymbol } from '../../_shell/adsMarkets'
import { count, money, percent, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { useRead } from '../../create/_makers/api'
import { goodLines, marketNote, refusals, warnings } from '../../create/_makers/common'
import { madeOf, type Made } from '../../create/_makers/launch'
import { MakerShell } from '../../create/_makers/MakerShell'
import { BuildLive, Card, MarketField, MoneyCell, monthMost, NameField, Planned, StartCard, Sub, type CheckLine } from '../../create/_makers/parts'
import { dayWhy, typedWords, type Product } from '../../create/_makers/plans'
import { PortfolioField } from '../../create/_makers/PortfolioField'
import { ProductPicker } from '../../create/_makers/ProductPicker'
import { saidOf, type WireSaid } from '../../create/_makers/products'
import { besideWords, leavesWords } from '../../_shared/leaves'
import { goalsClosed, isTicked, losingWords, tickOf } from '../../_shared/ownNumber'
import { countedFrom, limitsOne, useEarns, type Earns } from '../../create/_makers/useEarns'
import { useMaker } from '../../create/_makers/useMaker'
import { useAmazonMarkets, useFirstMarket } from '../../create/_makers/useMarkets'
import { oneEach, type WireIdea } from '../../create/_makers/words'
import { acosOf, AIMS, byRole, changesOf, dayOf, fillBudgets, saidBudgets, fromGoal, goalBody, goalStart, goalStops, limitStops, MAIN, MOST, movedSays, ownStops, sentForm, startSays, ROLE, SPECIAL, targetFor, type Aim, type GoalForm, type IdeaBudget, type Planned as Camp, type Scaffold, type WireDetail } from './goal'
import { saveGoal, useGoalRun, useScaffold } from './useGoal'
import { useSeed } from './useSeed'
import { usePermission } from '@/lib/auth/AuthProvider'
import { CHANGE_NEEDS_MONEY, NEEDS_ADS, NEEDS_LEAVES } from '../../_shared/whole'
import { NotDone } from '../../_parts/NotDone'
import { OwnNumber } from '../../_parts/OwnNumber'
import { WordsBox } from '../../_parts/WordsBox'
import '../../create/_makers/makers.css'
import '../../rules-automation/_maker/maker.css'
import { sameAs, TypedModal } from '../../_parts/TypedKept'

const HOME = `${ADS_ROOT}/ai-advertising`
type Set = (p: Partial<GoalForm> | ((f: GoalForm) => Partial<GoalForm>)) => void
const AIM_ICON: Readonly<Record<Aim, ReactNode>> = { earn: <Sprout size={16} />, balance: <Scale size={16} />, grow: <TrendingUp size={16} />, seen: <Eye size={16} />, sellout: <PackageOpen size={16} />, top: <Crown size={16} /> }
const ROLE_ICON: Readonly<Record<Camp['role'], ReactNode>> = { AUTO: <Radar size={15} aria-hidden />, RESEARCH: <Search size={15} aria-hidden />, PERF: <Star size={15} aria-hidden />, PAT: <Crosshair size={15} aria-hidden /> }
interface Suggest { keywords: Array<WireIdea & { bidBasis?: string | null }>; keywordSource: string; budgets: Parameters<typeof saidBudgets>[0] }

export function GoalPage() { const q = useSearchParams(), id = q.get('goal'); return q.get('mode') === 'edit' && id ? <ChangeGoal id={id} /> : <NewGoal /> }

function NewGoal() {
  const router = useRouter(), m = useMaker<GoalForm>('ai-goal', goalStart, (f) => ({ title: f.group || 'New goal', market: f.market || null, step: !f.products.length ? 'What to sell' : 'Words' })), { form: f, set } = m
  const markets = useAmazonMarkets(), cur = markets.currency(f.market), place = f.market ? markets.name(f.market) : 'this market'
  useFirstMarket(markets, f.market, m.ready, (market) => m.fill({ market }))
  const earns = useEarns(f.market, f.products), be = earns.goal, shut = goalsClosed(earns.limits, { least: 5 }), asins = useMemo(() => [...new Set(f.products.map((p) => p.asin).filter(Boolean))].sort().join(','), [f.products]), sug = useRead<Suggest>(f.market && asins ? `ai-goals/suggest?asins=${encodeURIComponent(asins)}&marketplace=${encodeURIComponent(f.market)}` : null)
  useEffect(() => { const b = sug.data && fillBudgets(f, saidBudgets(sug.data.budgets), cur); if (b) m.fill({ budgets: b }) }, [sug.data, f, cur, m.fill])
  // What is sent and shown: with the goals closed, no aim that was picked before.
  const g = sentForm(f, shut !== null), own = goalStops(f, cur, shut !== null), body = goalBody(g, be, cur), { plan, checks, asking } = useScaffold(own.some((s) => ['products', 'market', 'acos'].includes(s.id)) ? null : body), stops = [...own, ...refusals(own.length ? null : checks)], day = dayOf(f, cur), cost = Math.max(day, plan?.totalDailyBudgetCents ?? 0), target = shut && !f.acos.trim() ? 0 : acosOf(g, be) ?? 0
  const others = useRead<{ items: Array<{ id: string; name: string; status: string; products: Array<{ productId?: string }> }> }>(f.market ? `ai-goals?marketplace=${encodeURIComponent(f.market)}` : null), inside = (others.data?.items ?? []).filter((g) => g.id !== f.kept?.id && g.products.some((p) => f.products.some((x) => x.id === p.productId)))
  const run = useGoalRun((id, of) => set({ kept: { id, of } })), made = useMemo<Made | null>(() => (run.answer ? madeOf(run.answer, { name: f.group.trim(), startAt: f.startAt, dayCents: day, currency: cur }) : null), [run.answer]), { done } = m // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (run.phase === 'done' && made?.lines.some((l) => l.state === 'arrived' || l.state === 'part')) done() }, [run.phase, made, done])
  const first = startSays(plan, place, cur, (of) => { const p = f.products.find((x) => (x.asin || x.sku || x.name) === of); return p?.name || p?.sku || of }), [note, setNote] = useState<string | null>(null), [seen, setSeen] = useState(false), [see, setSee] = useState(false), notes: CheckLine[] = [
    ...(own.length ? [] : goodLines(checks, 'All names are free, and every budget is one that Amazon takes.')), ...(others.state === 'ready' && f.products.length ? inside.length ? [{ id: 'other', ok: false, words: `Some of these products are in ${inside.slice(0, 2).map((g) => `“${g.name}”`).join(' and ')} already. Two goals can bid against each other.` }] : [{ id: 'other', ok: true, words: 'No product is in another goal that runs.' }] : []),
    ...(sug.data?.budgets.length && sug.data.budgets.every((b) => !b.hasHistory) ? [{ id: 'fresh', ok: false, words: 'These products have no ads yet. The first two weeks are to learn.' }] : []), ...first.map((words, i): CheckLine => ({ id: `first${i}`, ok: true, words })), ...warnings(checks),
  ]
  const changeMarket = (market: string) => { setNote(marketNote(place, markets.name(market), [f.products.length > 0 && `${f.products.length} ${f.products.length === 1 ? 'product' : 'products'}`, !!f.portfolio && 'the portfolio'])); markets.remember(market); set({ market, products: [], portfolio: '', budgets: {} }) }
  useSeed(m, markets, setNote)
  const kept = f.kept && f.kept.of === JSON.stringify(body) ? f.kept.id : null
  return (
    <>
      <MakerShell amazonOnly="goal" form={m} crumb="New goal" title="New goal" subtitle="Say what to sell, what it may cost and how much you want to keep. Nexus builds the campaigns." channel="amazon" stops={stops} checking={asking} run={run} made={made} names={(plan?.campaigns ?? []).map((c) => c.name)} note={note} onNote={() => setNote(null)}
        save={kept ? 'Build its campaigns' : 'Build the campaigns'} onBuild={() => run.start({ body, startAt: f.startAt, ask: f.ask, goalId: kept })} message={<><b>{f.group.trim() || 'No name yet'}</b> · up to {money(cost, cur)} a day · {f.ask ? 'asks you before each change' : 'built, not working'}</>}
        after={run.answer && <><Sub>The goal has {run.answer.rules?.length ?? plan?.rules.length ?? 0} rules, and they ask you. <Button variant="link" inline wrap onClick={() => router.push(`${HOME}?open=${encodeURIComponent(run.answer!.goalId)}`)}>Look at the goal</Button></Sub>{!!run.answer.errors?.length && <Banner tone="warning" title="Not everything went as asked"><ul className="mk-list">{run.answer.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul></Banner>}</>}
        aside={<Live f={g} plan={plan} day={day} currency={cur} onSee={() => setSee(true)}><BuildLive title="Then it works like this" lines={worksLike(g, target)} dayCents={cost} currency={cur} kept={m.kept} stops={stops} checking={asking} checks={notes} seen={seen} onSeen={setSeen} dayWords={`In a month not over ${money(monthMost(cost), cur, true)}. On one day Amazon may spend up to 25% more.`} /></Live>}
        sections={[
          { id: 'what', label: 'What to sell', content: <WhatToSell f={f} set={set} currency={cur} place={place} earns={earns} ideas={saidBudgets(sug.data?.budgets ?? [])} market={<MarketField shop="Amazon" what="products" value={f.market} options={markets.options} state={markets.state === 'ready' ? undefined : markets.state} onChange={changeMarket} />} /> },
          { id: 'goal', label: 'Goal', content: <Wanted f={g} set={set} currency={cur} earns={earns} first={first} /> },
          { id: 'money', label: 'Money', content: <Money f={f} set={set} currency={cur} day={day} ideas={saidBudgets(sug.data?.budgets ?? [])} /> },
          { id: 'words', label: 'Words', content: <Words f={f} set={set} currency={cur} sug={sug.data} reading={sug.state === 'reading' && !!asins} onAgain={sug.state === 'notRead' ? sug.again : undefined} held={first.length > 0} /> },
          { id: 'run', label: 'How it runs', content: <Runs ask={f.ask} set={set} /> },
          { id: 'start', label: 'Start', content: <StartCard step={6} shop="Amazon" ways={['low', 'full']} way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={plan?.totalDailyBudgetCents ?? day} currency={cur} campaigns={plan?.campaigns.length ?? 1} /> },
        ]} />
      {see && plan && <PlanWindow plan={plan} f={g} place={place} currency={cur} onClose={() => setSee(false)} />}
    </>
  )
  function worksLike(x: GoalForm, t: number): ReactNode[] {
    const up = AIMS[x.aim].up
    return [x.ask ? <>Every 15 minutes it looks at clicks, orders and cost. It aims at {t ? <>an ACoS under <b>{Math.round(t * up)}%</b>{shut ? '' : ` (${AIMS[x.aim].name})`}</> : 'the number that you type'} and <b>asks you before each change of a bid or a budget</b>.</> : <>It does nothing until you turn it on.</>, <>Bidding type <b>down only</b>. Nexus never pauses these campaigns.</>, <>A goal does not read the stock and the place in the search yet.</>, <>“Winners” starts {x.words.length ? `with ${x.words.length} ${x.words.length === 1 ? 'word' : 'words'}` : 'empty'} and fills when a search sells. That is normal.</>]
  }
}

// ── what to sell ─────────────────────────────────────────────────────────────

function WhatToSell({ f, set, currency: cur, place, earns, ideas, market, held }: { f: GoalForm; set: Set; currency: string; place: string; earns: Earns; ideas: readonly IdeaBudget[]; market: ReactNode; /** The goal runs: its products and its money are at Amazon. */ held?: string }) {
  const [add, setAdd] = useState(false), [picked, setPicked] = useState<Product[]>([]), units = unitsOf(cur), by = new Map(ideas.map((b) => [b.asin, b])), asins = [...new Set(f.products.map((p) => p.asin.toUpperCase()).filter(Boolean))].sort().join(','), said = useRead<{ items?: Record<string, WireSaid> }>(f.market && asins && !held ? `eligibility?marketplace=${encodeURIComponent(f.market)}&adType=sp&asins=${encodeURIComponent(asins)}` : null)
  const put = (id: string, v: string) => set((x) => ({ budgets: { ...x.budgets, [id]: v } })), open = () => { setPicked(f.products); setAdd(true) }, own = !f.shared
  return (
    <Card step={1} done={!!f.products.length && !!f.group.trim() && !!f.market} title="What to sell" sub="One goal is for one market. Put products together that you want to earn the same way." right={f.products.length && !held ? <span className="ads-row tight"><Button size="sm" onClick={() => set({ products: [] })}><Trash2 size={13} aria-hidden /> Remove all</Button><Button size="sm" variant="tonal" onClick={open}><PackagePlus size={13} aria-hidden /> Add products</Button></span> : undefined}>
      <div className="ads-three"><NameField label="Name" value={f.group} onChange={(group) => set({ group })} hint={f.group ? undefined : 'For example: Jackets Italy, winter'} />{market}{held ? <Field label="Portfolio"><span className="ads-sub">{f.portfolio ? 'Change it in the Ad Manager' : 'No portfolio'}</span></Field> : <PortfolioField market={f.market} value={f.portfolio} onChange={(portfolio) => set({ portfolio })} idea={f.group} />}</div>
      {!f.products.length ? <div className="mk-drop"><PackagePlus size={22} aria-hidden /><b>No product yet</b><span className="ads-sub">Take one from your shop. Nexus reads price, cost and stock by itself.</span><Button variant="primary" heldReason={f.market ? null : 'Pick a market first'} onClick={open}><Plus size={14} aria-hidden /> Add products</Button></div>
        : <SummaryTable label="Products of this goal" density="roomy" stackOnPhone columns={['Product', 'A sale leaves', 'Stock', 'At Amazon', ...(own ? ['Nexus’ idea', 'Budget a day'] : []), '']} widths={['28%', '11%', '9%', '15%', ...(own ? ['19%', '13%'] : []), '5%']} align={[undefined, 'right', 'right', undefined, ...(own ? ['right' as const, 'right' as const] : []), 'right']} rows={f.products.map((p) => {
          const l = earns.of[p.id] ? limitsOne(earns.of[p.id]!) : null, b = by.get(p.asin), w = held ? null : saidOf(p, said.data?.items ?? {}, said.state === 'reading' ? 'asking' : said.state === 'notRead' ? 'failed' : null), low = b ? (b.lowCents / units).toFixed(2) : null
          return { id: p.id, cells: [<span key="p" className="mk-lv"><Thumbnail src={p.imageUrl} alt="" size="grid" /><span className="ads-two-line ads-wraps"><b>{p.name || p.sku}</b><em>{p.sku}</em></span></span>, l ? <span key="e" className="ads-two-line"><b>{percent(l.first, 0)}</b>{besideWords(l) && <em>{besideWords(l)}</em>}</span> : <span key="e" className="ads-muted" title={earns.hidden ? NEEDS_LEAVES : 'Nexus does not know the cost, or it sold nothing in 90 days'}>–</span>, p.stock == null ? '–' : count(p.stock), held ? '–' : w ? <Tag key="w" tone={w.word === 'yes' ? 'positive' : w.word === 'no' ? 'danger' : w.word === 'warn' ? 'warning' : 'neutral'}>{w.words}</Tag> : <span key="w" className="ads-small ads-muted">Asking…</span>,
            ...(own ? [b ? <span key="i" className="ads-two-line ads-wraps mk-right"><span className="ads-row tight mk-end"><span className="ads-keep">{b.highCents > b.lowCents ? `${money(b.lowCents, cur, true)} to ${money(b.highCents, cur, true)}` : money(b.lowCents, cur)}</span>{!held && f.budgets[p.id] !== low && <Button size="xs" onClick={() => put(p.id, low!)}>Use {money(b.lowCents, cur, true)}</Button>}</span><em>{b.hasHistory ? `${b.daysWithSpend} days of ads in ${b.windowDays}` : 'no ads yet: the least Amazon takes'}</em></span> : <span key="i" className="ads-muted">–</span>,
              held ? money(Math.round((readNumber(f.budgets[p.id] ?? '') ?? 0) * units), cur) : <MoneyCell key="b" aria={`Budget a day of ${p.name || p.sku}`} currency={cur} value={f.budgets[p.id] ?? ''} bad={dayWhy(f.budgets[p.id] ?? '', cur)} onChange={(v) => put(p.id, v)} />] : []),
            held ? '' : <ToolbarButton key="x" size="sm" icon={<Trash2 size={14} />} label={`Remove ${p.name || p.sku}`} onClick={() => set((x) => ({ products: x.products.filter((y) => y.id !== p.id) }))} />] }
        })} />}
      {held && <Sub>{held}</Sub>}
      {add && <TypedModal open changed={!sameAs(picked.map((p) => p.id), f.products.map((p) => p.id))} onClose={() => setAdd(false)} size="xl" title="Add products" subtitle="From your shop in Commerce. Take a whole product, or only some sizes and colours." footer={<><span className="ads-grow" /><Button onClick={() => setAdd(false)}>Cancel</Button><Button variant="primary" onClick={() => { set({ products: picked }); setAdd(false) }}>Take {picked.length} {picked.length === 1 ? 'product' : 'products'}</Button></>}><ProductPicker market={f.market} marketWords={place} value={picked} onChange={setPicked} height={300} empty="A goal needs at least one product." /></TypedModal>}
    </Card>
  )
}

// ── what the person wants ────────────────────────────────────────────────────

export function Wanted({ f, set, currency: cur, earns: known, was, first = [] }: { f: GoalForm; set: Set; currency: string; earns: Earns; /** The number that the goal holds already. */ was?: string; /** What a limit did to the first bids; a goal that runs has started. */ first?: readonly string[] }) {
  // Every goal is counted from the lower number, as in Products. Without the tax there is none: the goals stand closed, and it needs a number of the person's own.
  const be = known.goal, shut = goalsClosed(known.limits, { least: 5 }), taxed = known.limits?.second != null, losing = losingWords(known.losing, (id) => { const p = f.products.find((x) => x.id === id); return p?.name || p?.sku || 'One product' }, (c) => money(c, cur, true)), name = useId(), special = SPECIAL.includes(f.aim), target = shut && !f.acos.trim() ? 0 : acosOf(f, be) ?? 0, whole = Math.round(target * AIMS[f.aim].up), earns = be == null ? null : Math.round(be * 100), sign = currencySymbol(cur), stops = [...ownStops(f, shut !== null, was), ...limitStops(f, cur)], bad = (id: string) => stops.find((s) => s.id === id)?.words, ads = earns == null ? 0 : Math.min(earns, whole), keep = earns == null ? 0 : Math.max(0, earns - ads)
  // With the goals closed a new goal has no aim, only the own number. One that runs keeps its aim, and can go down to one that works at the number itself.
  const runs = was !== undefined, open = (a: Aim) => f.aim === a && (shut === null || runs), may = (a: Aim) => shut === null || (runs && AIMS[a].up === 1), card = (a: Aim) => <RadioCard key={a} name={name} disabled={!may(a)} checked={open(a)} selected={open(a)} onChange={() => set(shut === null ? { aim: a, acos: '' } : { aim: a })} markAt="end" leading={<span className="mk-tile">{AIM_ICON[a]}</span>} title={<span className="mk-lv">{AIMS[a].name}{a === 'balance' && <Tag tone="info">Good start</Tag>}{a === 'top' && <Planned />}</span>} description={<>{AIMS[a].says}{!shut && <span className="mk-aim"><b>{Math.round(targetFor(a, be) * AIMS[a].up)}%</b> highest ACoS</span>}</>} />
  return (
    <Card step={2} done={!stops.some((s) => s.step === 'goal')} title="What do you want?" sub={earns != null ? `Of every ${sign}100 you sell${taxed ? ' without the tax' : ''}, ${sign}${100 - earns} go to cost, fees and shipping. The rest you keep, or use for ads.` : 'How much of your sales the ads may use.'}>
      {earns != null ? <div className="mk-euro" role="img" aria-label={`Of every ${sign}100${taxed ? ' without the tax' : ''}: ${100 - earns} cost, ${ads} for ads at most, ${keep} for you`}><span className="cost" style={{ flex: 100 - earns }}>{sign}{100 - earns} cost, fees</span>{ads > 0 && <span className="ads" style={{ flex: ads }}>{sign}{ads} for ads</span>}{keep > 0 && <span className="keep" style={{ flex: Math.max(keep, 9) }}>{sign}{keep} you</span>}</div> : null}
      {f.products.length > 0 && !shut && <Sub>{[countedFrom(known, NEEDS_LEAVES, leavesWords), ...losing].join(' ')}</Sub>}
      <div className="ads-three">{MAIN.map(card)}</div>
      <Disclosure summary="For a special moment: new product, old stock, first place" open={special || undefined}><div className="ads-three">{SPECIAL.map(card)}</div></Disclosure>
      {shut && <OwnNumber why={shut} losing={losing} value={readNumber(f.acos)} min={5} max={300} onChange={(n) => set({ acos: n === null ? '' : String(n) })} sure={isTicked(f)} onSure={ownStops({ ...f, sure: '' }, true, was).length ? (on) => set({ sure: on ? tickOf(f) : '' }) : undefined} />}
      <div className="ads-three">{!shut && <Field label="Target ACoS" error={bad('acos')} hint={f.acos.trim() ? 'Your own number' : be != null ? 'Filled in from your margin. You may change it' : 'A plain number. You may change it'}><Input suffix="%" inputMode="decimal" value={f.acos} placeholder={String(targetFor(f.aim, be))} onChange={(e) => set({ acos: e.target.value })} /></Field>}<Field label="Lowest bid" error={bad('least')} hint={`Empty = ${money(Math.round(0.05 * unitsOf(cur)), cur)}`}><Input prefix={sign} inputMode="decimal" value={f.least} placeholder="0.05" onChange={(e) => set({ least: e.target.value })} /></Field><Field label="Highest bid" error={bad('most')} hint={`Empty = ${money(3 * unitsOf(cur), cur)}, or your own limit when it is lower`}><Input prefix={sign} inputMode="decimal" value={f.most} placeholder="3.00" onChange={(e) => set({ most: e.target.value })} /></Field></div>
      {first.map((words) => <Sub key={words}>{words}</Sub>)}
      {AIMS[f.aim].up > 1 && <Sub>While “{AIMS[f.aim].name}” runs, Nexus works at {AIMS[f.aim].up} times your target: up to {whole}%.</Sub>}
      {earns != null && whole > earns && <Banner tone="warning" title="This goal costs more than it earns">With {whole}% ACoS you lose about {sign}{whole - earns} on each {sign}100 sold with ads. Use it for some weeks only.</Banner>}
    </Card>
  )
}

// ── money, words, how it runs ────────────────────────────────────────────────

function Money({ f, set, currency: cur, day, ideas, held }: { f: GoalForm; set: Set; currency: string; day: number; ideas: readonly IdeaBudget[]; held?: string }) {
  const name = useId(), low = ideas.reduce((a, b) => a + b.lowCents, 0), high = ideas.reduce((a, b) => a + b.highCents, 0)
  return (
    <Card step={3} done={day > 0} title="Money" sub={held ?? 'The most Nexus may spend. It never raises this by itself.'}>
      <div className="ads-two"><RadioCard name={name} checked={!f.shared} selected={!f.shared} disabled={!!held && f.shared} onChange={() => !held && set({ shared: false })} markAt="end" leading={<span className="mk-tile"><WalletCards size={16} /></span>} title="Each product its own budget" description="You see and hold the money of each product. Nexus makes own campaigns for each one." /><RadioCard name={name} checked={f.shared} selected={f.shared} disabled={!!held && !f.shared} onChange={() => !held && set({ shared: true })} markAt="end" leading={<span className="mk-tile"><Wallet size={16} /></span>} title="One budget for all" description="Fewer campaigns. The product that sells best gets the most money." /></div>
      <div className="mk-setbox">{f.shared && !held ? <><Field label="All products together, a day" error={f.total.trim() ? dayWhy(f.total, cur) ?? undefined : undefined}><MoneyCell aria="Budget a day for all" currency={cur} value={f.total} bad={dayWhy(f.total, cur)} onChange={(total) => set({ total })} /></Field>{low > 0 && <><Button size="sm" onClick={() => set({ total: (low / unitsOf(cur)).toFixed(2) })}>Use {money(low, cur)}</Button><span className="ads-sub say">Nexus’ idea: {high > low ? `${money(low, cur, true)} to ${money(high, cur, true)}` : money(low, cur)}, {ideas.some((b) => b.hasHistory) ? 'from the ads of the last 30 days' : 'the least Amazon takes'}.</span></>}</> : <span>Together <b>{money(day, cur)}</b> a day{f.shared ? '' : ', from the table above'}.</span>}<span className="ads-grow" /><span className="mk-lv"><Toggle checked={false} disabled onChange={() => undefined} aria-label="Move money to what sells" /> Move money to what sells <Planned /></span></div>
    </Card>
  )
}

function Words({ f, set, currency: cur, sug, reading, onAgain, held }: { /** A limit of the person moves first bids. */ held?: boolean; f: GoalForm; set: Set; currency: string; sug: Suggest | null; reading: boolean; /** The ideas could not be read. */ onAgain?: () => void }) {
  const [tab, setTab] = useState('ideas'), [text, setText] = useState(''), ideas = useMemo(() => oneEach(sug?.keywords ?? []), [sug]), whole = sug?.keywordSource === 'ngrams', typed = typedWords(text), room = MOST - f.words.length, has = new Set(f.words.map((w) => w.toLowerCase())), add = (list: readonly string[]) => set((x) => ({ words: [...new Map([...x.words, ...list].map((w) => [w.toLowerCase(), w])).values()].slice(0, MOST) }))
  const list = (label: string, key: 'words' | 'not' | 'targets' | 'away', hint: string, ph = 'Add a word') => <Field label={`${label} (${f[key].length} of ${MOST})`} hint={hint}><WordsBox value={f[key]} maxTags={MOST} onChange={(v) => set({ [key]: v.slice(0, MOST) } as Partial<GoalForm>)} placeholder={ph} aria-label={label} /></Field>
  return (
    <Card step={4} done={f.words.length > 0} title="Words to start with" sub="Not needed. Nexus finds more words from what buyers type.">
      <div className="ads-two">
        <div className="ads-col ads-gap"><Tabs ariaLabel="Where the words come from" active={tab} onChange={setTab} tabs={[{ id: 'ideas', label: 'Ideas', count: ideas.length || undefined }, { id: 'lists', label: 'My lists' }, { id: 'type', label: 'Type' }]} />
          {tab === 'lists' ? <Sub>Nexus keeps no lists of words yet. Paste one in “Type”. <Planned /></Sub> : tab === 'type' ? <><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="One word or sentence on each line" aria-label="Words to add" /><span><Button size="sm" heldReason={!typed.length ? 'Type a word first' : room <= 0 ? `${MOST} words are in already` : null} onClick={() => { add(typed); setText('') }}>{typed.length > room && room > 0 ? `Add the first ${room}` : 'Add these words'}</Button></span></>
            : !f.products.length ? <Sub>First add a product. Then you see here the searches that sold it in the last 90 days.</Sub> : reading ? <Sub>Looking for the searches that sold these products…</Sub> : onAgain ? <NotRead what="The ideas" onRetry={onAgain}>Type words of your own, or start without.</NotRead> : !ideas.length ? <Sub>Nexus found no search that sold these products. Type words of your own, or start without.</Sub> : <>
              {whole && <Banner tone="warning" title="These words come from your whole account">These products have no ads yet, so nobody knows what sells them. You see the words that sold your other products in the last 90 days. Take only what fits.</Banner>}
              <SummaryTable label="Ideas" density="roomy" stackOnPhone columns={['Search', 'Orders', 'Clicks', 'Sales', 'First bid', '']} widths={['34%', '13%', '12%', '14%', '14%', '13%']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={ideas.slice(0, 12).map((k) => ({ id: k.text, cells: [<b key="b" className="ads-any">{k.text}</b>, count(k.orders), count(k.clicks), k.salesCents == null ? '–' : money(k.salesCents, cur, true), k.suggestedBidCents == null ? '–' : money(k.suggestedBidCents, cur), has.has(k.text.toLowerCase()) ? <span key="a" className="ads-small ads-muted">Added</span> : <Button key="a" size="xs" heldReason={room > 0 ? null : `${MOST} words are in already`} aria-label={`Add ${k.text}`} onClick={() => add([k.text])}>Add</Button>] }))} />
              <p className="ads-small ads-sub">{whole ? 'Parts of searches that sold any of your products, 90 days.' : 'Searches that sold these products in the last 90 days.'} The first bid comes from words like it.{held && ' Your own limits hold it: read it under “Goal”.'}</p></>}</div>
        <div className="ads-col ads-gap">{list('Start with', 'words', 'Each one runs wide and exact')}<span className="ads-row tight"><Button size="xs" heldReason={f.words.length ? null : 'Nothing to take away'} onClick={() => set({ words: [] })}>Take all away</Button><Button size="xs" onClick={() => setTab('type')}>Paste many…</Button></span>{list('Never show for', 'not', 'These searches are blocked from the start')}</div>
      </div>
      <Disclosure summary="Products of others: show your ad on their page, or stay away" open={f.targets.length + f.away.length > 0 || undefined}><div className="ads-two">{list('Show my ad on these pages', 'targets', 'Product numbers of Amazon (ASIN)', 'ASIN')}{list('Never on these pages', 'away', 'Product numbers of Amazon (ASIN)', 'ASIN')}</div></Disclosure>
    </Card>
  )
}

function Runs({ ask, set, itself }: { ask: boolean; set: Set; /** It works by itself already: that is changed in the list of goals. */ itself?: boolean }) {
  const name = useId()
  return (
    <Card step={5} done title="How it runs" sub="You can change this at any time, with one click in the list.">
      <div className="ads-modes" role="radiogroup" aria-label="How it runs">
        <RadioCard name={name} checked={!itself && !ask} selected={!itself && !ask} disabled={itself} onChange={() => set({ ask: false })} title="Off" description="Does nothing." />
        <RadioCard name={name} checked={false} disabled title={<span className="mk-lv">Watch <Planned /></span>} description="Notes what it would do. Changes nothing." />
        <RadioCard name={name} checked={!itself && ask} selected={!itself && ask} disabled={itself} onChange={() => set({ ask: true })} title={<span className="mk-lv">Ask me <Tag tone="info">Good start</Tag></span>} description="Shows you each change. You say yes or no." />
        <RadioCard name={name} checked={!!itself} selected={!!itself} disabled title="Auto" description={itself ? 'It works by itself. Change that in the list of goals.' : 'Does it by itself. A new goal asks first; open it later in the list of goals.'} />
      </div>
    </Card>
  )
}

// ── the side, and the window with every campaign ─────────────────────────────

function Live({ f, plan, day, currency: cur, onSee, children }: { f: GoalForm; plan: Scaffold | null; day: number; currency: string; onSee: () => void; children: ReactNode }) {
  const roles = byRole(plan), find = AIMS[f.aim].find
  return (
    <div className="ads-col ads-gap">
      <div className="ads-live"><section><h4>What Nexus builds</h4>{!plan ? <Sub>{f.products.length ? 'Nexus plans the campaigns…' : 'Add a product to see it.'}</Sub> : <>
        <ul className="mk-build">{roles.map((r) => <li key={r.role}>{ROLE_ICON[r.role]}<b>{r.sets > 1 ? `${r.sets} × ` : ''}{ROLE[r.role].name}</b><span className="m">{money(r.cents, cur)}</span><em>{r.role === 'RESEARCH' ? `${r.n} wide ${r.n === 1 ? 'word' : 'words'}` : r.role === 'PERF' ? r.n ? `${r.n} exact ${r.n === 1 ? 'word' : 'words'}, and all that sell later` : 'Fills when a search sells' : r.role === 'PAT' ? `${r.n} ${r.n === 1 ? 'page' : 'pages'} of others` : ROLE[r.role].says}</em></li>)}
          <li><FolderSearch size={15} aria-hidden /><b>{plan.rules.length} rules</b><span className="m" /><em>{find[0]} {find[0] === 1 ? 'order' : 'orders'} as a search: make it a keyword. {money(find[1] * unitsOf(cur), cur, true)} and no order: block it. They ask you first.</em></li></ul>
        <Button size="sm" onClick={onSee}>See every campaign…</Button>{plan.totalDailyBudgetCents > day && <Sub>Amazon takes no budget under {money(unitsOf(cur), cur)}: the campaigns together may spend {money(plan.totalDailyBudgetCents, cur)} a day.</Sub>}</>}</section></div>
      {children}
    </div>
  )
}
function PlanWindow({ plan, f, place, currency: cur, onClose }: { plan: Scaffold; f: GoalForm; place: string; currency: string; onClose: () => void }) {
  const g = plan.guardrails
  return (
    <Modal open onClose={onClose} size="xl" title="Every campaign that Nexus builds" subtitle="Exactly this goes to Amazon when you press “Build the campaigns”." footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Back to the goal</Button></>}>
      <div className="ads-col ads-gap"><div className="ads-row tight"><Tag>{AIMS[f.aim].name}</Tag><Tag>Target ACoS {g.targetAcosPct}%</Tag><Tag>Later bids {money(g.bidMinCents, cur)} to {money(g.bidMaxCents, cur)}</Tag><Tag>At most {money(plan.totalDailyBudgetCents, cur)} a day</Tag><Tag>{f.ask ? 'Ask me' : 'Off'}</Tag><Tag>{place}</Tag><Tag>Down only</Tag></div>
        <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', 'Its job', 'Budget a day', 'Aims at', 'Blocked words']} widths={['30%', '22%', '13%', '23%', '12%']} align={[undefined, undefined, 'right', 'left', 'right']} rows={plan.campaigns.map((c) => { const bids = [...c.seeds.map((s) => s.bidCents), ...c.autoGroups.map((a) => Math.round(a.bidEur * unitsOf(cur))), ...c.productTargets.map(() => c.startBidCents ?? Number.NaN)], low = Math.min(...bids), high = Math.max(...bids), from = bids.length ? `, ${money(low, cur)}${high > low ? ` to ${money(high, cur)}` : ''}` : '', blocked = new Set(c.negativeKeywords.map((n) => n.text)).size + c.negativeAsins.length
          return { id: c.name, cells: [<b key="b" className="ads-any">{c.name}</b>, ROLE[c.role].says, money(c.budgetCents, cur), <span key="a" className="ads-two-line ads-wraps"><span>{c.role === 'AUTO' ? `${c.autoGroups.length} groups${from}` : c.role === 'PAT' ? `${c.productTargets.length} ${c.productTargets.length === 1 ? 'product' : 'products'}${from}` : c.seeds.length ? `${c.seeds.length} ${c.role === 'PERF' ? 'exact' : 'wide'} ${c.seeds.length === 1 ? 'word' : 'words'}${from}` : 'Empty until a search sells'}</span>{movedSays(c, plan.crossed, cur) && <em>{movedSays(c, plan.crossed, cur)}</em>}</span>, blocked || <span key="x" className="ads-muted">None</span>] } })} />
        <Sub>And {plan.rules.length} rules: they find new keywords, and block searches that only cost money. Both ask you first.</Sub></div>
    </Modal>
  )
}

// ── a goal that runs ─────────────────────────────────────────────────────────

const HELD = 'The campaigns are at Amazon with these products and budgets. Change them in the Ad Manager, or make a new goal.'
function ChangeGoal({ id }: { id: string }) {
  const read = useRead<WireDetail>(`ai-goals/${encodeURIComponent(id)}`), title = read.data?.goal.name ?? 'Change a goal'
  if (read.data && hidesMoney(read.data)) return <AdsPage crumb={title} title={title} subtitle="Change what it aims at and how it runs."><Banner tone="info" title={CHANGE_NEEDS_MONEY} action={<Button size="sm" asChild><AdsLink href={`${HOME}?open=${encodeURIComponent(id)}`}>Look at the goal</AdsLink></Button>}>Ask the owner of the business. The goal goes on as it is.</Banner></AdsPage>
  if (!read.data) return <AdsPage crumb={title} title={title} subtitle="Change what you like.">{read.state === 'notRead' ? <NotRead what="This goal" onRetry={read.again}>It may be archived. Nothing was changed.</NotRead> : <ReadingLines rows={8} label="the goal" />}</AdsPage>
  return <ChangeForm key={read.data.goal.id} d={read.data} />
}
/** Its target, its bids and its budgets were taken out for this person: the form would begin with numbers of its own in their place. */
const hidesMoney = (d: WireDetail) => d.goal.targetAcosPct === undefined || d.campaigns.some((c) => c.dailyBudgetCents === undefined)
function ChangeForm({ d }: { d: WireDetail }) {
  const may = usePermission('ads.campaigns.manage'), router = useRouter(), markets = useAmazonMarkets(), cur = markets.currency(d.goal.marketplace ?? ''), was = useMemo(() => fromGoal(d, cur), [d, cur]), [f, setF] = useState(was), set: Set = (p) => setF((x) => ({ ...x, ...(typeof p === 'function' ? p(x) : p) })), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), itself = d.plan?.enabled && d.plan.autonomy === 'AUTO'
  const earns = useEarns(f.market, f.products), acos = f.acos.trim() ? f.acos : String(targetFor(f.aim, earns.goal)), change = changesOf(was, { ...f, acos }, cur), n = Object.keys(change).length, stops = [...ownStops(f, goalsClosed(earns.limits, { least: 5 }) !== null, was.acos), ...limitStops(f, cur)], day = d.campaigns.reduce((a, c) => a + c.dailyBudgetCents, 0), target = Math.round((readNumber(acos) ?? 0) * AIMS[f.aim].up), place = markets.name(f.market)
  const save = async () => { setBusy(true); setBad(null); const why = await saveGoal(d.goal.id, change); setBusy(false); if (why) setBad(why); else router.push(`${HOME}?open=${encodeURIComponent(d.goal.id)}`) }
  return (
    <MakerPage crumb={d.goal.name} title={d.goal.name} subtitle="Change what it aims at and how it runs. Its campaigns stay as they are, and Nexus steers them the new way." back={HOME} dirty={n > 0} busy={busy} save="Save changes" held={!may ? NEEDS_ADS : stops[0]?.words ?? (n ? null : 'Nothing was changed')} onSave={() => void save()} message={<><b>{f.group.trim() || 'No name'}</b> · up to {money(day, cur)} a day · {itself ? 'works by itself' : f.ask ? 'asks you before each change' : 'does nothing'}</>}
      notice={bad && <NotDone title="Not saved" words={bad} />}
      aside={<div className="ads-live"><section><h4>It can cost</h4><span><span className="big">{money(day, cur)}</span> <span className="ads-sub">a day, in a month not over {money(monthMost(day), cur, true)}</span></span></section>
        <section><h4>What it has</h4><ul className="mk-build">{d.campaigns.map((c) => { const role = c.role as Camp['role'], known = ROLE[role]; return <li key={c.id}>{ROLE_ICON[role] ?? <Star size={15} aria-hidden />}<b>{known?.name ?? 'Campaign'}</b><span className="m">{money(c.dailyBudgetCents, cur)}</span><em className="ads-any"><AdsLink className="ads-link" href={`${ADS_ROOT}/campaigns/${encodeURIComponent(c.id)}`}>{c.name}</AdsLink></em></li> })}</ul></section>
        <section><h4>When you save</h4><p className="say">{itself || f.ask ? <>It aims at an ACoS under <b>{target}%</b> ({AIMS[f.aim].name}){itself ? ', by itself.' : ' and asks you before each change.'}</> : 'It does nothing until you turn it on.'}</p><Sub>It goes on without a stop. What it learned stays. Its rules keep their numbers.</Sub></section></div>}
      sections={[
        { id: 'what', label: 'What to sell', content: <WhatToSell f={f} set={set} currency={cur} place={place} earns={earns} ideas={[]} held={HELD} market={<Field label="Market"><span>{place}</span></Field>} /> },
        { id: 'goal', label: 'Goal', content: <Wanted f={f} set={set} currency={cur} earns={earns} was={was.acos} /> },
        { id: 'money', label: 'Money', content: <Money f={f} set={set} currency={cur} day={day} ideas={[]} held="Each campaign has its budget at Amazon. Change it in the Ad Manager." /> },
        { id: 'words', label: 'Words', content: <Card step={4} title="Words it started with" sub="Its campaigns have their own words now. Add or block one in the campaign."><KeyWords label="Start with" list={f.words} /><KeyWords label="Never show for" list={f.not} />{f.targets.length > 0 && <KeyWords label="On these pages" list={f.targets} />}{f.away.length > 0 && <KeyWords label="Never on these pages" list={f.away} />}</Card> },
        { id: 'run', label: 'How it runs', content: <Runs ask={f.ask} set={set} itself={itself} /> },
      ]} />
  )
}
const KeyWords = ({ label, list }: { label: string; list: readonly string[] }) => <Field label={label}><span className="ads-row tight">{list.length ? list.map((w) => <Tag key={w}>{w}</Tag>) : <span className="ads-muted">None</span>}</span></Field>
