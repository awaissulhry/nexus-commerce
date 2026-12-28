'use client'

/** Guided: step by step, with the person's own names, words and rules. */
import { Checkbox, CheckboxCard } from '@/design-system/primitives'
import { Disclosure, Field } from '@/design-system/components'
import { money, percent, readNumber } from '../../campaigns/_manager/format'
import { AdsLink } from '../../_frame'
import { goodLines, NameCard, warnings } from '../_makers/common'
import { CREATE, MakerShell } from '../_makers/MakerShell'
import { NameArea } from '../_makers/NameArea'
import { BidGoalFields, BuildLive, Card, Numbers, StartCard } from '../_makers/parts'
import { dayCents, type Plan } from '../_makers/plans'
import { ProductPicker } from '../_makers/ProductPicker'
import { ControlPicture, RulesMatrix } from '../_makers/RulesMatrix'
import { SP_LAUNCH } from '../_makers/useLaunch'
import { useSp } from '../_makers/useSp'
import { BlocksPanel, useIdeas, WordsPanel } from '../_makers/WordsPanel'
import { PlanLines } from '../quick/QuickMaker'
import { guidedBody, guidedFull, guidedNames, guidedNumbers, guidedPlans, guidedRules, guidedStart, guidedStops } from './guided'

const NEXT: ReadonlyArray<[string, string, string]> = [['sponsored-brands', 'Sponsored Brands', 'Your banner. Opens its own page after this one.'], ['sponsored-display', 'Sponsored Display', 'On product pages. Opens its own page after this one.']]

export function GuidedMaker() {
  const sp = useSp({ maker: 'guided', start: guidedStart, url: SP_LAUNCH(), body: guidedBody, stops: guidedStops, numbers: guidedNumbers, dayCents: (x, c) => dayCents(guidedPlans(x), c), about: (x) => ({ title: x.group || 'Guided', step: !x.group || !x.products.length ? 'Name and products' : !x.words.length ? 'Words' : 'Start' }) })
  const { f, set, currency: cur, place } = sp, plans = guidedPlans(f), rules = guidedRules(f), full = guidedFull(f), day = dayCents(plans, cur), n = plans.length, { ideas, reading } = useIdeas(f.market, f.products, cur)
  const put = (id: string, p: Partial<Plan>) => set((x) => ({ plans: x.plans.map((y) => (y.id === id ? { ...y, ...p } : y)) })), acos = readNumber(f.goal.acos), next = NEXT.filter(([k]) => f.next.includes(k))
  const levers = [{ id: 'harvest', label: 'Good searches', on: f.rules.harvest.on }, { id: 'block', label: 'Bad searches', on: f.rules.block.on }, { id: 'bids', label: 'Bids', on: f.goal.ask }]
  const asks = levers.some((l) => l.on)
  return (
    <MakerShell form={sp.m} crumb="Guided" title="Guided" subtitle="Step by step: what to build, with your words, your names and your rules." channel="amazon" stops={sp.stops} checking={sp.checking} run={sp.run} made={sp.made} names={plans.map((p) => p.name)}
      save={`Build ${n} ${n === 1 ? 'campaign' : 'campaigns'}`} onBuild={sp.build} note={sp.note} onNote={sp.clearNote} onPart={(ok) => set((x) => ({ plans: x.plans.filter((p) => !ok.has(p.name)) }))}
      after={next.length > 0 && <p className="ads-sub">Next: {next.map(([k, t], i) => <span key={k}>{i > 0 && ' and '}<AdsLink className="ads-link" href={`${CREATE}/${k}?market=${f.market}`}>{t}</AdsLink></span>)}.</p>}
      message={<><b>{f.group.trim() || 'No name yet'}</b> · {n} campaigns · about {money(day, cur)} a day</>}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={sp.stops} checking={sp.checking} seen={sp.seen} onSeen={sp.setSeen}
        lines={[<><b>{n} campaigns</b> in {place}, with {f.words.length} {f.words.length === 1 ? 'word' : 'words'} and {f.blocks.length} blocked.</>, f.rules.harvest.on ? <>Good searches move from “Auto” and “Research” into “Performance”. It <b>asks you</b> first.</> : <>No rule moves the searches. You do it by hand.</>, ...(next.length ? [<>After this: the page for {next.map(([, t]) => t).join(' and ')}, with the same market.</>] : [])]}
        checks={[...goodLines(sp.checks, `Amazon takes your ${f.products.length} products in ${place}.`, `All ${n} names are free.`, ...(f.words.length ? [`${f.words.length} words are ready for “Research”.`] : [])), ...warnings(sp.checks), ...(f.words.length ? [] : [{ id: 'words', ok: false, words: '“Research” has no words yet. It shows nothing until it gets some.' }])]} />}
      sections={[
        { id: 'who', label: 'Name and products', content: <div className="ads-col ads-gap">
          <NameCard step={1} form={f} set={(p) => set((x) => ({ ...p, ...(p.group !== undefined ? { plans: guidedNames(p.group, x.plans) } : {}) }))} markets={sp.markets} changeMarket={sp.changeMarket} />
          <Card title="Products" sub="What Amazon refuses now is left out, and you see it."><ProductPicker market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} height={200} /></Card>
          <Card title="Bids" sub="Who moves the bids after the start."><BidGoalFields value={f.goal} currency={cur} onChange={(goal) => set({ goal })} /></Card></div> },
        { id: 'build', label: 'What to build', content: (
          <Card step={2} done title="What to build" sub="Pick one or more. The names, bids and budgets are below.">
            <div className="ads-three"><CheckboxCard title="Sponsored Products" description="In the search and on product pages." checked selected readOnly />{NEXT.map(([k, t, d]) => <CheckboxCard key={k} title={t} description={d} checked={f.next.includes(k)} selected={f.next.includes(k)} onChange={(e) => set((x) => ({ next: e.target.checked ? [...x.next, k] : x.next.filter((y) => y !== k) }))} />)}</div>
            <Checkbox checked={f.pages} onChange={(e) => set({ pages: e.target.checked })} label="Also a campaign on the pages of others (Product Target)" />
            <Numbers each bid={f.bid} day={f.day} currency={cur} market={place} start={sp.number} onBid={(bid) => set((x) => guidedNumbers(x, { bid }))} onDay={(d) => set((x) => guidedNumbers(x, { day: d }))} />
            <PlanLines plans={plans} currency={cur} onPlan={put} />
            <Disclosure summary="My own names"><div className="ads-two">{plans.map((p) => <Field key={p.id} label={p.job}><NameArea value={p.name} onChange={(name) => put(p.id, { name, ownName: true })} label={`Name of ${p.name}`} /></Field>)}</div></Disclosure>
          </Card>) },
        { id: 'words', label: 'Words', content: <Card step={3} done={f.words.length > 0} title="Words for “Research”" sub="The start of the search. Each word has its own match and bid."><WordsPanel value={f.words} onChange={(words) => set({ words })} ideas={ideas} reading={reading} bid={full.find((p) => p.id === 'q-research')?.bid} currency={cur} /><Disclosure summary={`Blocked words (${f.blocks.length})`}><BlocksPanel value={f.blocks} onChange={(blocks) => set({ blocks })} /></Disclosure></Card> },
        { id: 'rules', label: 'Rules', content: (
          <Card step={4} title="Who moves the searches?" sub="These rules come with the campaigns. They ask you first. Press a part of the picture to turn it on or off.">
            <ControlPicture sees={['Clicks, orders', 'What buyers typed']} goal={f.goal.ask && acos ? `ACoS ${percent(acos)}` : 'No target'} levers={levers} limits={['Your bid limits', 'Your budgets']} out={asks ? 'A question for you' : 'Nothing by itself'}
              onLever={(id) => (id === 'bids' ? set((x) => ({ goal: { ...x.goal, ask: !x.goal.ask } })) : set((x) => ({ rules: { ...x.rules, [id]: { ...x.rules[id as 'harvest' | 'block'], on: !x.rules[id as 'harvest' | 'block'].on } } })))} />
            <Disclosure open={f.rules.harvest.on} summary="Good searches move up"><RulesMatrix kind="harvest" group={f.group} rule={rules.harvest} plans={plans} currency={cur} onChange={(harvest) => set((x) => ({ rules: { ...x.rules, harvest } }))} /></Disclosure>
            <Disclosure summary="Bad searches are blocked"><RulesMatrix kind="block" group={f.group} rule={rules.block} plans={plans} currency={cur} onChange={(block) => set((x) => ({ rules: { ...x.rules, block } }))} /></Disclosure>
          </Card>) },
        { id: 'start', label: 'Start', content: <StartCard step={5} shop="Amazon" way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={n} /> },
      ]} />
  )
}
