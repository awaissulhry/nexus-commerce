'use client'

/** The SP Super Wizard: many campaigns for one product, each with its own words, and none that fights another. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Bot, ListChecks } from 'lucide-react'
import { Banner, Disclosure } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useCommandKey } from '@/lib/command-key'
import { money, percent, readNumber } from '../../campaigns/_manager/format'
import { goodLines, NameCard, warnings } from '../_makers/common'
import { sendLaunch } from '../_makers/launch'
import { MakerShell } from '../_makers/MakerShell'
import { BidGoalFields, BuildLive, Card, PlacesFields, StartCard } from '../_makers/parts'
import { dayCents, emptyPlans } from '../_makers/plans'
import { ProductPicker } from '../_makers/ProductPicker'
import { ControlPicture, RulesMatrix } from '../_makers/RulesMatrix'
import { SP_LAUNCH } from '../_makers/useLaunch'
import { useSp } from '../_makers/useSp'
import { useIdeas } from '../_makers/WordsPanel'
import { Brain } from './Brain'
import { Setup } from './Setup'
import { Structure } from './Structure'
import { brainPlan, byBrain, wizardBody, wizardNumbers, wizardPlans, wizardRules, wizardStart, wizardStops } from './wizard'

const GOAL_WORDS = { LAUNCH: 'Launch', PROFIT: 'Profit', BALANCED: 'Balanced', LIQUIDATE: 'Clear stock', DEFEND_RANK: 'Top of search' } as const
const MODE_WORDS = { OFF: 'It is off until you turn it on.', SUGGEST: 'It asks you first.', AUTO: 'It changes by itself, inside its limits.' } as const

export function SuperWizard() {
  const sp = useSp({ maker: 'super-wizard', start: wizardStart, url: SP_LAUNCH(), body: wizardBody, stops: wizardStops, numbers: wizardNumbers, dayCents: (x, c) => dayCents(wizardPlans(x), c), about: (x) => ({ title: x.group || 'SP Super Wizard', step: !x.group || !x.products.length ? 'Name and products' : emptyPlans(wizardPlans(x)).length ? 'Campaign setup' : 'Places and automation' }), leaves: (x) => { const aimed = Object.values(x.lines).reduce((a, p) => a + p.products.length + p.blockProducts.length, 0); return { gone: [aimed > 0 && `${aimed} products the campaigns aim at`], form: { lines: Object.fromEntries(Object.entries(x.lines).map(([id, p]) => [id, { ...p, products: [], blockProducts: [] }])) } } } })
  const { f, set, currency: cur, place, made, run } = sp, plans = wizardPlans(f), n = plans.length, day = dayCents(plans, cur), none = emptyPlans(plans).length, brain = byBrain(f), rules = wizardRules(f), who = useId(), { ideas, reading } = useIdeas(f.market, f.products, cur), acos = readNumber(f.goal.acos)
  const words = <><b>{f.group.trim() || 'No name yet'}</b> · {n} {n === 1 ? 'campaign' : 'campaigns'} · about {money(day, cur)} a day{f.startAt === 'low' && ' · starts at a very low bid'}</>
  const levers = [{ id: 'bids', label: 'A bid rule each', on: f.goal.ask }, { id: 'harvest', label: 'Good searches', on: f.rules.harvest.on }, { id: 'block', label: 'Bad searches', on: f.rules.block.on }]
  const lever = (id: string) => (id === 'bids' ? set((x) => ({ goal: { ...x.goal, ask: !x.goal.ask } })) : set((x) => ({ rules: { ...x.rules, [id]: { ...x.rules[id as 'harvest' | 'block'], on: !x.rules[id as 'harvest' | 'block'].on } } })))
  const plan = useBrainPlan(run.phase === 'done' && brain && !!made?.ids.length, () => brainPlan(f.brain, { group: f.group, market: f.market, currency: cur, campaignIds: made!.ids }))
  return (
    <MakerShell form={sp.m} crumb="SP Super Wizard" title="SP Super Wizard" subtitle="Many campaigns for one product, each with its own words, and none that fights another." channel="amazon" stops={sp.stops} checking={sp.checking} run={run} made={made} names={plans.map((p) => p.name)}
      save={`Build ${n} ${n === 1 ? 'campaign' : 'campaigns'}`} onBuild={sp.build} note={sp.note} onNote={sp.clearNote} message={words} after={plan} onPart={(ok) => set((x) => ({ gone: [...x.gone, ...wizardPlans(x).filter((p) => ok.has(p.name)).map((p) => p.id)] }))}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={sp.stops} checking={sp.checking} seen={sp.seen} onSeen={sp.setSeen}
        lines={[<><b>{n} campaigns</b> with {n} ad groups in {place}.</>, f.apart ? <><b>Every search has one home.</b> {f.structure === 'standard' ? 'Your words are blocked in the automatic campaign.' : 'Exact words are blocked in phrase and broad, all words are blocked in the automatic one.'}</> : <>The campaigns can fight for the same search.</>, brain ? <>Nexus looks after them with the goal <b>{GOAL_WORDS[f.brain.goal]}</b>. {MODE_WORDS[f.brain.mode]}</> : levers.some((l) => l.on) ? <>{levers.filter((l) => l.on).length === 3 ? 'A bid rule and two search rules look' : 'Your rules look'} after them. They <b>ask you</b> first.</> : <>No rule looks after them. You do it by hand.</>]}
        checks={[...goodLines(sp.checks, `Amazon takes your ${f.products.length} products in ${place}.`, `All ${n} names are free.`), ...(none ? [{ id: 'none', ok: false, words: <><b>{none} {none === 1 ? 'campaign has' : 'campaigns have'} nothing to aim at yet.</b> Built, but it shows nothing until you add some.</> }] : []), ...warnings(sp.checks)]} />}
      sections={[
        { id: 'who', label: 'Name and products', content: <div className="ads-col ads-gap"><NameCard step={1} label="Name of the group" form={f} set={set} markets={sp.markets} changeMarket={sp.changeMarket} /><Card title="Products" sub="What Amazon refuses now is left out, and you see it."><ProductPicker market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} height={200} /></Card></div> },
        { id: 'structure', label: 'Structure', content: <Structure f={f} set={set} /> },
        { id: 'setup', label: 'Campaign setup', content: <Setup f={f} set={set} currency={cur} market={place} start={sp.number} ideas={ideas} reading={reading} /> },
        { id: 'auto', label: 'Places and automation', content: (
          <div className="ads-col ads-gap">
            <Card title="Places" sub="Pay more where it sells. The same for all campaigns of this set."><PlacesFields value={f.places} onChange={(places) => set({ places })} /></Card>
            <Card step={4} title="Who looks after them?" sub="You can change it at any time.">
              <div className="ads-two"><RadioCard name={who} checked={!brain} selected={!brain} onChange={() => set({ who: 'rules' })} leading={<ListChecks size={16} aria-hidden />} title="My rules" description="A bid goal, and rules that move good searches and block bad ones." /><RadioCard name={who} checked={brain} selected={brain} disabled={f.structure === 'custom'} onChange={() => set({ who: 'brain' })} leading={<Bot size={16} aria-hidden />} title="Nexus does it" description={f.structure === 'custom' ? 'Not possible with your own structure.' : 'You give a goal and limits. Nexus plans bids, budgets and searches.'} /></div>
              {brain ? <Brain value={f.brain} currency={cur} onChange={(b) => set({ brain: b })} /> : <>
                <ControlPicture sees={['Clicks, orders', 'What buyers typed']} goal={f.goal.ask && acos ? `ACoS ${percent(acos)}` : 'No target'} levers={levers} onLever={lever} limits={['Your bid limits', 'Your budgets']} out={levers.some((l) => l.on) ? 'A question for you' : 'Nothing by itself'} />
                <h4 className="ads-h">Bids</h4><BidGoalFields value={f.goal} currency={cur} onChange={(goal) => set({ goal })} />
                <h4 className="ads-h">Good searches become keywords</h4><RulesMatrix kind="harvest" group={f.group} rule={rules.harvest} plans={plans} currency={cur} onChange={(harvest) => set((x) => ({ rules: { ...x.rules, harvest } }))} />
                <Disclosure summary="Bad searches are blocked"><RulesMatrix kind="block" group={f.group} rule={rules.block} plans={plans} currency={cur} onChange={(block) => set((x) => ({ rules: { ...x.rules, block } }))} /></Disclosure></>}
            </Card>
          </div>) },
        { id: 'start', label: 'Start', content: <StartCard step={5} shop="Amazon" way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={n} /> },
      ]} />
  )
}

/** The plan of Nexus is made after the campaigns, in a request of its own. When it fails the window says so: the campaigns run without it. */
function useBrainPlan(wanted: boolean, body: () => unknown) {
  const key = useCommandKey(), [state, setState] = useState<'none' | 'making' | 'made' | 'not'>('none'), [why, setWhy] = useState(''), make = useRef(body); make.current = body
  const go = useCallback(async () => {
    setState('making')
    const out = await sendLaunch(key, `${getBackendUrl()}/api/advertising/autopilot-plans`, make.current())
    if (out.state === 'done') { setState('made'); return }
    setWhy(out.state === 'lost' ? 'Nexus did not get an answer. Trying again never makes it twice.' : out.words); setState('not')
  }, [key])
  useEffect(() => { if (wanted && state === 'none') void go() }, [wanted, state, go])
  if (state === 'none' || state === 'made') return state === 'made' ? <p className="ads-sub">Nexus has its plan for them.</p> : null
  return state === 'making' ? <p className="ads-sub">Nexus writes its plan…</p> : <Banner tone="warning" title="The campaigns are there, but Nexus has no plan for them yet" action={<Button size="sm" onClick={() => void go()}>Try again</Button>}>{why} Until then nobody looks after them.</Banner>
}
