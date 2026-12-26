'use client'

/** Quick: four campaigns that work together, for one product. The person types a name; Nexus finds the words. */
import { SummaryTable } from '@/design-system/components'
import { CheckboxCard } from '@/design-system/primitives'
import { money } from '../../campaigns/_manager/format'
import { goodLines, NameCard, ProductsCard, warnings } from '../_makers/common'
import { MakerShell } from '../_makers/MakerShell'
import { BidGoalFields, BuildLive, Card, MoneyCell, Numbers, StartCard } from '../_makers/parts'
import { bidWhy, dayCents, dayWhy, emptyPlans, matchWords, type Plan } from '../_makers/plans'
import { SP_LAUNCH } from '../_makers/useLaunch'
import { useSp } from '../_makers/useSp'
import { named, quickBody, quickStart, quickStops, withNumbers, type FourRules } from './quick'

const RULES: ReadonlyArray<[keyof FourRules, string, string]> = [['up', 'Good searches move up', 'What sells becomes an exact word'], ['apart', 'Keep them apart', 'No two campaigns want the same search'], ['bids', 'Bids follow the target', 'To your target ACoS'], ['block', 'Bad searches are blocked', 'Clicks, no sale']]

export function QuickMaker() {
  const sp = useSp({ maker: 'quick', start: quickStart, url: SP_LAUNCH(), body: quickBody, stops: quickStops, numbers: withNumbers, dayCents: (x, c) => dayCents(x.plans, c), about: (x) => ({ title: x.group || 'Quick', step: !x.group || !x.products.length ? 'Name and products' : 'What will be built' }) })
  const { f, set, currency: cur, place } = sp, day = dayCents(f.plans, cur), empty = emptyPlans(f.plans).length, n = f.plans.length
  const put = (id: string, p: Partial<Plan>) => set((x) => ({ plans: x.plans.map((y) => (y.id === id ? { ...y, ...p } : y)) }))
  return (
    <MakerShell form={sp.m} crumb="Quick" title="Quick" subtitle="Four campaigns for one product, without a single word from you." channel="amazon" stops={sp.stops} checking={sp.checking} run={sp.run} made={sp.made} names={f.plans.map((p) => p.name)}
      save={`Build ${n} ${n === 1 ? 'campaign' : 'campaigns'}`} onBuild={sp.build} note={sp.note} onNote={sp.clearNote} onPart={(ok) => set((x) => ({ plans: x.plans.filter((p) => !ok.has(p.name)) }))}
      message={<><b>{f.group.trim() || 'No name yet'}</b> · {n} campaigns · about {money(day, cur)} a day</>}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={sp.stops} checking={sp.checking} seen={sp.seen} onSeen={sp.setSeen}
        lines={[<><b>{n} campaigns</b> that work together: one finds searches, one tries them, one sells, one goes to the pages of others.</>, <>You type no words.{empty > 0 && ` ${empty} of them stay empty until the first finds something.`}</>]}
        checks={[...goodLines(sp.checks, `Amazon takes your ${f.products.length} products in ${place}.`, `All ${n} names are free.`), ...warnings(sp.checks), ...(empty ? [{ id: 'empty', ok: false, words: `${empty} campaigns have no words yet. They fill when you say yes to a found search.` }] : [])]} />}
      sections={[
        { id: 'who', label: 'Name and products', content: <div className="ads-col ads-gap"><NameCard step={1} form={f} set={(p) => set((x) => ({ ...p, ...(p.group !== undefined ? { plans: named(p.group, x.plans) } : {}) }))} markets={sp.markets} changeMarket={sp.changeMarket} /><ProductsCard step={2} market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} /></div> },
        { id: 'goal', label: 'Bid goal', content: <Card step={3} title="Bids" sub="Who moves the bids after the start."><BidGoalFields value={f.goal} currency={cur} onChange={(goal) => set({ goal })} /></Card> },
        { id: 'build', label: 'What will be built', content: (
          <Card step={4} title="What will be built" sub="One start bid and one budget for all four, or your own in each line.">
            <Numbers each bid={f.bid} day={f.day} currency={cur} market={place} start={sp.number} onBid={(bid) => set((x) => withNumbers(x, { bid }))} onDay={(d) => set((x) => withNumbers(x, { day: d }))} />
            <PlanLines plans={f.plans} currency={cur} onPlan={put} />
            <div className="mk-four">{RULES.map(([k, t, d]) => { const off = k === 'bids' && !f.goal.ask, on = f.rules[k] && !off; return <CheckboxCard key={k} title={t} description={off ? 'Turn the bid rule on in step 3 first.' : `${d}. Asks you first.`} checked={on} selected={on} disabled={off} onChange={(e) => set((x) => ({ rules: { ...x.rules, [k]: e.target.checked } }))} /> })}</div>
          </Card>) },
        { id: 'start', label: 'Start', content: <StartCard step={5} shop="Amazon" way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={n} /> },
      ]} />
  )
}

/** The campaigns that will be built, with a bid and a budget of their own. */
export function PlanLines({ plans, currency, onPlan, names }: { plans: readonly Plan[]; currency: string; onPlan: (id: string, p: Partial<Plan>) => void; /** The names can be changed too. */ names?: (p: Plan) => React.ReactNode }) {
  return <SummaryTable label="What will be built" density="roomy" stackOnPhone columns={['Campaign', 'Its job', 'Start bid', 'Budget a day']} widths={['34%', '34%', '16%', '16%']} rows={plans.map((p) => ({ id: p.id, cells: [
    names ? <span key="n">{names(p)}</span> : <span key="n" className="ads-two-line ads-wraps"><b>{p.name}</b><em>{matchWords(p)}</em></span>, <span key="j" className="ads-sub">{p.job}</span>,
    <MoneyCell key="b" aria={`Bid of ${p.name}`} currency={currency} value={p.bid} bad={bidWhy(p.bid, currency)} onChange={(bid) => onPlan(p.id, { bid })} />, <MoneyCell key="d" aria={`Budget of ${p.name}`} currency={currency} value={p.budget} bad={dayWhy(p.budget, currency)} onChange={(budget) => onPlan(p.id, { budget })} />] }))} />
}
