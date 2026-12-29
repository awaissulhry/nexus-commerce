'use client'

/** The simple new campaign: products → goal and budget → what will be built → start. One form for both shops, one press. */
import { useEffect, useId, useMemo, useState } from 'react'
import { Banner, Field, SummaryTable } from '@/design-system/components'
import { Button, CheckboxCard, Input, RadioCard, SegmentedControl, Tag } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { useRouter } from '@/lib/workspaces/navigation'
import { ChannelMark } from '../../_frame'
import { currencySymbol, MARKET_NAME } from '../../_shell/adsMarkets'
import { count, money, percent, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { NEEDS_LEAVES } from '../../_shared/whole'
import { keepDraft } from '../_makers/api'
import { goodLines, warnings } from '../_makers/common'
import type { Made } from '../_makers/launch'
import { CREATE, MakerShell } from '../_makers/MakerShell'
import { BuildLive, Card, MarketField, MoneyCell, NameField, StartCard, Sub, type CheckLine } from '../_makers/parts'
import { bidWhy, dayCents, dayWhy } from '../_makers/plans'
import { PortfolioField } from '../_makers/PortfolioField'
import { ProductPicker } from '../_makers/ProductPicker'
import { EBAY_LAUNCH, SP_LAUNCH, useLaunch, type LaunchRun } from '../_makers/useLaunch'
import { OwnNumber } from '../../_parts/OwnNumber'
import { Swap } from '../../_parts/Swap'
import { leavesWords } from '../../_shared/leaves'
import { goalsClosed, isTicked, losingWords, tickOf } from '../../_shared/ownNumber'
import { countedFrom, useEarns } from '../_makers/useEarns'
import { useSp } from '../_makers/useSp'
import { useIdeas } from '../_makers/WordsPanel'
import type { Idea } from '../_makers/words'
import { currencyAt, ebayMade, MARKETS, notTaken, rateText, sumOf, type EbayAnswer } from '../ebay/ebay'
import { accountWords, useAccount, useListings } from '../ebay/useEbay'
import { acosFor, ebayForm, ebayName, ebayPart, GOALS, hasEbay, listingsOf, nameOf, restOf, sentForm, simpleBody, simpleEbay, simpleNumbers, simplePlans, simpleStart, simpleStops, targetOf, together, toGuided, type Own, type SimpleForm } from './simple'

const MODE = { OFF: 'Only you change them.', ASK: 'Nexus shows you each change. You say yes or no.' } as const
const JOB: Readonly<Record<string, string>> = { 'q-auto': 'Amazon picks the searches for you', 'q-product-target': 'Your ad on pages of similar products. It fills when you say yes to a find' }
const NO_EBAY = { state: 'ready' as const, account: '', mine: [] }
/** Both presses as one: it runs while one runs, it is lost while one is lost, and it is done when both have an answer. */
function both(a: LaunchRun<unknown>, e: LaunchRun<unknown>, amazon: boolean, ebay: boolean): LaunchRun<unknown> {
  const on = [...(amazon ? [a] : []), ...(ebay ? [e] : [])], has = (p: LaunchRun<unknown>['phase']) => on.some((r) => r.phase === p), said = on.map((r) => r.words).filter(Boolean)
  // One shop refused before it began, the other one built: that is an answer too, and the window says both.
  return { phase: has('building') ? 'building' : has('lost') ? 'lost' : has('done') ? 'done' : 'idle', progress: a.progress, answer: null, words: has('done') ? null : said.join(' ') || null, sure: on.every((r) => !r.words || r.sure), press: () => undefined, again: () => on.forEach((r) => { if (r.phase === 'lost') r.again() }), close: () => on.forEach((r) => r.close()) }
}

export function SimpleMaker() {
  const router = useRouter(), goalName = useId(), [words, setWords] = useState<readonly Idea[]>([]), planned = (f: SimpleForm) => simplePlans(f, words, currencyAt(f.market))
  const [picked, setPicked] = useState<{ market: string; list: SimpleForm['products'] }>({ market: '', list: [] }), earns = useEarns(picked.market, picked.list), be = earns.goal, shut = goalsClosed(earns.limits, { least: 5 })
  const sp = useSp({
    maker: 'simple', start: simpleStart, apart: true, url: SP_LAUNCH(), numbers: simpleNumbers, begun: (f) => !f.amazon, dayCents: (f, c) => (f.amazon ? dayCents(planned(f), c) : 0),
    body: (f) => simpleBody(f, planned(f), targetOf(f, be, shut !== null) ?? 0), stops: (f, c) => (f.amazon ? simpleStops({ ...f, ebay: false }, planned(f), c, NO_EBAY, shut !== null) : []), about: (f) => ({ title: f.group || 'Simple', step: !f.products.length ? 'Products' : 'Goal and budget' }),
  })
  const { f: held, set, currency: cur } = sp, closed = held.amazon ? shut : null, f = useMemo(() => sentForm(held, closed !== null), [held, closed]), units = unitsOf(cur), place = f.market ? MARKET_NAME[f.market] ?? f.market : 'this market', { ideas, reading } = useIdeas(f.market, f.products, cur), plans = useMemo(() => simplePlans(f, words, cur), [f, words, cur]), acos = targetOf(f, be, shut !== null)
  const losing = losingWords(earns.losing, (id) => { const p = f.products.find((x) => x.id === id); return p?.name || p?.sku || 'One product' }, (c) => money(c, cur, true))
  // The form is read before it is there: what a sale earns follows it by one step.
  if (picked.market !== f.market || picked.list !== f.products) setPicked({ market: f.market, list: f.products })
  useEffect(() => setWords(ideas), [ideas])

  const site = hasEbay(f.market), eb = f.ebay && site, read = useListings('general', eb ? f.market : ''), account = useAccount(eb ? f.market : ''), mine = useMemo(() => listingsOf(f, read.list ?? []), [f, read.list]), form = ebayForm(f, mine), s = sumOf(form, mine), rates = s.mine.map((l) => readNumber(rateText(form, l)) ?? 0), from = Math.min(...rates), to = Math.max(...rates)
  const own = simpleStops({ ...f, ebay: eb }, plans, cur, { state: read.state, account: accountWords(account.data), mine }, shut !== null), blind = eb && !f.rate.trim() ? s.blind.length : 0, stops = [...own, ...sp.stops.filter((x) => x.id.startsWith('refused-') && f.amazon), ...(blind && !sp.seen ? [{ id: 'blind', words: `${blind} ${blind === 1 ? 'eBay listing has' : 'eBay listings have'} no cost: tick “I have seen this”` }] : [])]
  const idea = nameOf(f.products); useEffect(() => { if (!f.ownName && idea !== f.group && sp.m.ready) sp.m.fill({ group: idea }) }, [idea, f.ownName, f.group, sp.m.ready, sp.m.fill])

  const er = useLaunch<EbayAnswer>(() => undefined), run = both(sp.run, er, f.amazon, eb), day = f.amazon ? dayCents(plans, cur) : null, n = (f.amazon ? plans.length : 0) + (eb ? 1 : 0), name = f.group.trim(), refused = (shop: 'amazon' | 'ebay', words: string, sure: boolean): Made => ({ name, startId: null, startAt: f.startAt, dayCents: null, currency: cur, readBack: null, ids: [], lines: [{ key: shop, name: shop === 'amazon' ? `${plans.length} campaigns at Amazon` : ebayName(f), channel: shop, state: sure ? 'refused' : 'unknown', says: words }] })
  const bad = er.answer ? notTaken(er.answer, (id) => mine.find((l) => l.itemId === id)?.title ?? null) : [], aMade = f.amazon ? sp.made ?? (sp.run.words ? refused('amazon', sp.run.words, sp.run.sure) : null) : null, eMade = eb ? (er.answer ? ebayMade(er.answer, { name: ebayName(f), dayCents: null, currency: cur }, bad.length) : er.words ? refused('ebay', er.words, er.sure) : null) : null
  const made = run.phase === 'done' ? together(aMade, eMade, `${name} ${f.market}`) : null, there = (m: Made | null) => !!m?.lines.some((l) => l.state === 'arrived' || l.state === 'part'), { done } = sp.m, whole = run.phase === 'done' && (!f.amazon || there(aMade)) && (!eb || there(eMade))
  useEffect(() => { if (whole) done() }, [whole, done])
  const build = () => { if (f.amazon) sp.build(); if (eb) er.press(EBAY_LAUNCH(), simpleEbay(f, mine)) }
  // It opens with what stands here, or not at all: without its draft it would begin empty.
  const [opening, setOpening] = useState(false), [notOpen, setNotOpen] = useState(false)
  const guided = async () => { setOpening(true); setNotOpen(false); try { const d = await keepDraft({ maker: 'guided', title: name || 'Guided', market: f.market || null, step: 'What to build', body: toGuided(f, plans, acos ?? 0) }); router.push(`${CREATE}/guided?draft=${d.id}`) } catch { setNotOpen(true); setOpening(false) } }

  const put = (id: string, o: Own) => set((x) => ({ own: { ...x.own, [id]: { ...x.own[id], ...o } } })), tried = plans.find((p) => p.id === 'q-research')?.words.length ?? 0, stock = f.products.reduce((a, p) => a + (p.stock ?? 0), 0), rateWords = !rates.length ? null : from === to ? `${percent(from)}` : `${percent(from)} to ${percent(to)}`
  const checks: CheckLine[] = [...(f.amazon ? goodLines(sp.checks, `Amazon takes your ${f.products.length} ${f.products.length === 1 ? 'product' : 'products'} in ${place}.`, 'All names are free.') : []), ...(stock > 0 ? [{ id: 'stock', ok: true, words: `${count(stock)} pieces in stock.` }] : f.products.length ? [{ id: 'stock', ok: false, words: 'Nexus knows no stock of these products.' }] : []), ...(f.amazon ? warnings(sp.checks) : []),
    ...(eb && s.mine.length ? [s.over.length ? { id: 'over', ok: false, words: `At ${s.over.length} eBay ${s.over.length === 1 ? 'listing the rate is' : 'listings the rate is'} over what a sale earns: eBay does not get ${s.over.length === 1 ? 'it' : 'them'}.` } : { id: 'over', ok: true, words: 'All known eBay rates are under what a sale earns.' }] : []),
    ...(blind ? [{ id: 'blind', ok: false, words: `${blind} eBay ${blind === 1 ? 'listing has' : 'listings have'} no cost. Nexus cannot see if ${blind === 1 ? 'it loses' : 'they lose'} money.` }] : []), ...(eb && s.stays.length ? [{ id: 'stays', ok: false, words: `${s.stays.length} eBay ${s.stays.length === 1 ? 'listing runs' : 'listings run'} in another campaign and ${s.stays.length === 1 ? 'stays' : 'stay'} there.` }] : [])]
  const options = f.amazon || !f.ebay ? sp.markets.options : MARKETS.map((c) => ({ code: c, name: MARKET_NAME[c] ?? c }))
  return (
    <MakerShell amazonOnly={null} form={sp.m} crumb="Simple" title="New campaign" subtitle="You say what and how much. Nexus builds the campaigns and looks after them." channel={f.amazon && eb ? 'both' : eb ? 'ebay' : 'amazon'} stops={stops} checking={f.amazon && sp.checking} run={run} made={made} names={[...(f.amazon ? plans.map((p) => p.name) : []), ...(eb ? [ebayName(f)] : [])]}
      save={n === 1 ? 'Build 1 campaign' : `Build ${n} campaigns`} onBuild={build} note={sp.note} onNote={sp.clearNote} onPart={() => set(restOf(f, { amazon: there(aMade), ebay: there(eMade) }))}
      message={<><b>{name || 'No product yet'}</b> · {n} {n === 1 ? 'campaign' : 'campaigns'} in {place} · {f.amazon ? <>about {money(day, cur)} a day{f.startAt === 'low' && ', starts at a very low bid'}</> : 'you pay only when it sells'}</>}
      after={made && f.amazon && eb && <Sub>What you do in this window is for Amazon. The eBay campaign runs now; it is a start of its own in “Started before”.{bad.length > 0 && ` Not taken at eBay: ${bad.slice(0, 5).map((b) => `${b.name} (${b.why})`).join('; ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}.`}</Sub>}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={stops} checking={f.amazon && sp.checking} seen={sp.seen} onSeen={sp.setSeen} dayWords={f.amazon && f.startAt === 'low' ? `At the start almost nothing: every bid is ${money(Math.round(0.02 * units), cur)} until you raise it. On one day Amazon may spend up to 25% more.` : undefined} checks={checks}
        lines={[...(f.products.length ? [<><b>{name}</b>, {f.products.length} {f.products.length === 1 ? 'product' : 'products'}, in {place}.</>] : [<>Pick a product first.</>]), ...(f.amazon ? [<><b>4 campaigns on Amazon.</b> {f.ask ? 'The first finds searches, good ones move into “Best words” when you say yes.' : 'Only you move the bids and the searches.'}</>] : []), ...(eb ? [<><b>1 campaign on eBay.</b> {rateWords ? <>You pay {rateWords} of the price, only when it sells.</> : 'You pay only when it sells.'}</>] : []), <span key="a" className="ads-muted">{acos === null ? '' : `Each order may cost up to ${acos}% in ads. `}{earns.limits ? leavesWords(earns.limits) : 'What it earns without ads, Nexus does not know.'}</span>]} />}
      sections={[
        { id: 'what', label: 'Products', content: (
          <Card step={1} done={(f.amazon || eb) && f.products.length > 0} title="What do you want to sell?" sub="Pick a product. Its variations come along. What Amazon refuses now is left out, and you see it.">
            <div className="ads-three"><CheckboxCard title={<span className="mk-lv"><ChannelMark channel="amazon" /> Amazon</span>} description="You pay for each click." checked={f.amazon} selected={f.amazon} onChange={() => set((x) => ({ amazon: !x.amazon }))} /><CheckboxCard title={<span className="mk-lv"><ChannelMark channel="ebay" /> eBay</span>} description={site || !f.market ? 'You pay only when it sells.' : `eBay has no site in ${place}.`} checked={eb} selected={eb} disabled={!!f.market && !site} onChange={() => set((x) => ({ ebay: !x.ebay }))} /><MarketField shop={f.amazon && eb ? 'Both shops' : eb ? 'eBay' : 'Amazon'} what="products" value={f.market} options={options} state={sp.markets.state === 'ready' || !f.amazon ? undefined : sp.markets.state} onChange={sp.changeMarket} /></div>
            <ProductPicker market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} />
          </Card>) },
        { id: 'goal', label: 'Goal and budget', content: (
          <Card step={2} done={!own.some((x) => x.step === 'goal')} title="What do you want from it?" sub="The goal says how much of your profit the ads may use.">
            <div className="ads-three">{GOALS.map((g) => <RadioCard key={g.goal} name={goalName} disabled={closed !== null} checked={!closed && f.goal === g.goal} selected={!closed && f.goal === g.goal} onChange={() => set({ goal: g.goal })} title={g.goal === 'balance' ? <span className="mk-lv">{g.title} <Tag tone="info">Start here</Tag></span> : g.title} description={closed ? g.says : `${g.says} ACoS up to ${acosFor(g.goal, be)}%.`} />)}</div>
            {closed && <OwnNumber why={closed} losing={losing} value={readNumber(f.acos)} min={5} max={100} onChange={(n) => set({ acos: n === null ? '' : String(n) })} sure={isTicked(f)} onSure={(on) => set({ sure: on ? tickOf(f) : '' })} />}
            {f.products.length > 0 && !shut && <Sub>{[countedFrom(earns, NEEDS_LEAVES, leavesWords), ...losing].join(' ')}</Sub>}
            {eb && ebayPart(f, be) && <Sub>{ebayPart(f, be)}</Sub>}
            {f.amazon && <div className="mk-setbox"><Field label="Budget a day on Amazon" error={own.find((x) => x.id === 'day')?.words}><PercentStepper size="sm" value={readNumber(f.day) ?? ''} min={4} max={500} step={1} suffix={currencySymbol(cur)} onChange={(v) => set({ day: String(v), own: Object.fromEntries(Object.entries(f.own).map(([k, o]) => [k, { bid: o.bid }])) })} aria-label="Budget a day" /></Field><SegmentedControl size="sm" ariaLabel="Quick budgets" value={f.day} onChange={(v) => set({ day: v })} options={['6', '12', '20', '30'].map((v) => ({ value: v, label: `${currencySymbol(cur)}${v}` }))} /><span className="ads-sub say">Not over {money(Math.round((day ?? 0) * 30.4), cur, true)} a month.{eb && ' eBay needs no budget.'}</span></div>}
          </Card>) },
        { id: 'build', label: 'What will be built', content: (
          <Card step={3} done={!own.some((x) => x.step === 'build') && f.products.length > 0} title="What will be built" sub="Ready to use. Change a name, a bid or a budget if you want." right={f.amazon && <Button size="sm" disabled={opening} onClick={() => void guided()}><Swap now={opening ? 'Opening…' : 'Change more in “Guided”'} all={['Change more in “Guided”']} /></Button>}>
            {notOpen && <Banner tone="danger" title="“Guided” did not open" onDismiss={() => setNotOpen(false)}>No answer from Nexus. Nothing here is lost. Press it once more.</Banner>}
            <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['Campaign', 'Its job', 'Bid later', 'Budget a day']} widths={['34%', '34%', '16%', '16%']} rows={[...(f.amazon ? plans.map((p) => ({ id: p.id, cells: [<span key="n" className="mk-lv"><ChannelMark channel="amazon" /><span className="ads-two-line ads-wraps"><b>{p.name.replace(/^[\s|]+/, '')}</b><em>{p.job}</em></span></span>, <span key="j" className="ads-sub">{p.id === 'q-research' ? reading ? 'Looking for words…' : tried ? `${tried} ${tried === 1 ? 'word' : 'words'} from your sales and your title, in every order` : 'No words yet: pick a product' : p.id === 'q-performance' ? 'Starts with the name of your product. Winners move in here' : JOB[p.id]}</span>,
              <MoneyCell key="b" aria={`Bid of ${p.name}`} currency={cur} value={p.bid} bad={bidWhy(p.bid, cur)} onChange={(bid) => put(p.id, { bid })} />, <MoneyCell key="d" aria={`Budget of ${p.name}`} currency={cur} value={p.budget} bad={dayWhy(p.budget, cur)} onChange={(budget) => put(p.id, { budget })} />] })) : []),
              ...(eb ? [{ id: 'ebay', cells: [<span key="n" className="mk-lv"><ChannelMark channel="ebay" /><span className="ads-two-line ads-wraps"><b>{name ? ebayName(f) : 'eBay general'}</b><em>{read.state === 'reading' ? 'Reading your listings…' : `${s.mine.length} ${s.mine.length === 1 ? 'listing' : 'listings'}`}</em></span></span>, <span key="j" className="ads-sub">Shows your listings higher up on eBay</span>, <span key="b" className="mk-w120" title="Empty: each listing gets its own rate, by what it earns"><Input size="sm" suffix="%" inputMode="decimal" value={f.rate} placeholder={!rates.length ? undefined : from === to ? from.toFixed(1) : `${Math.round(from)}–${Math.round(to)}`} onChange={(e) => set({ rate: e.target.value })} aria-label="Rate at eBay" /></span>, <span key="d" className="ads-sub">Pays per sale</span>] }] : [])]} />
            <div>
              <div className="mk-setrow"><div className="n"><b>Their name</b><em>It comes first in every name</em></div><div className="v"><span className="ads-grow"><NameField label="Name" value={f.group} onChange={(group) => set({ group, ownName: true })} hint={f.ownName && idea && idea !== f.group ? <Button variant="link" inline wrap onClick={() => set({ group: idea, ownName: false })}>Use “{idea}”</Button> : undefined} /></span></div></div>
              <div className="mk-setrow"><div className="n"><b>Who looks after them?</b><em>Bids, good and bad searches</em></div><div className="v"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Who looks after them?" value={f.ask ? 'ASK' : 'OFF'} onChange={(v) => set({ ask: v === 'ASK' })} options={[{ value: 'OFF', label: 'Off' }, { value: 'WATCH', label: 'Watch', disabled: true, title: 'Planned. Today a rule is off, or it asks you' }, { value: 'ASK', label: 'Ask me' }, { value: 'AUTO', label: 'Auto', disabled: true, title: 'A new rule asks first. Let it work alone later, on the page of the rule' }]} /><span className="ads-sub">{f.ask ? MODE.ASK : MODE.OFF}</span></div></div>
              {f.amazon && <div className="mk-setrow"><div className="n"><b>One folder for them</b><em>Only at Amazon</em></div><div className="v"><span className="ads-grow"><PortfolioField market={f.market} value={f.portfolio} onChange={(portfolio) => set({ portfolio })} idea={`${name} ${f.market}`.trim()} /></span></div></div>}
            </div>
          </Card>) },
        { id: 'start', label: 'Start', content: (
          <StartCard step={4} shop={f.amazon && eb ? 'Amazon and eBay' : eb ? 'eBay' : 'Amazon'} ways={f.amazon ? undefined : ['full']} way={f.amazon ? f.startAt : 'full'} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={n}>{f.amazon && eb && <Sub>This is for Amazon. The eBay campaign starts at once in every case: it costs only when it sells.</Sub>}</StartCard>) },
      ]} />
  )
}
