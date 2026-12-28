'use client'

/** One Sponsored Products campaign with every field in the person's hand. */
import { useId, useMemo } from 'react'
import { ExternalLink, Plus, X } from 'lucide-react'
import { Disclosure, Field, Listbox, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Tag, ToolbarButton } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { ADS_ROOT } from '../../_frame/menu'
import { money, unitsOf } from '../../campaigns/_manager/format'
import { useRead } from '../_makers/api'
import { modeOf, MODE_WORD } from '../../rules-automation/_maker/mode'
import { goodLines, ProductsCard, warnings } from '../_makers/common'
import { MakerShell } from '../_makers/MakerShell'
import { BidGoalFields, BidType, BuildLive, Card, DaysField, MarketField, NameField, Numbers, Planned, PlacesFields, StartCard, Sub } from '../_makers/parts'
import { PortfolioField } from '../_makers/PortfolioField'
import { ProductPicker } from '../_makers/ProductPicker'
import { SINGLE_LAUNCH } from '../_makers/useLaunch'
import { useSp } from '../_makers/useSp'
import { BlocksPanel, useIdeas, WordsPanel } from '../_makers/WordsPanel'
import { amount } from '../_makers/plans'
import { joinable, noRuleSays, ruleAt, singleBody, singleNumbers, singleStart, singleStops, topClick, type OwnRule } from './single'

const RULES = `${ADS_ROOT}/rules-automation`

export function SingleMaker() {
  const url = SINGLE_LAUNCH(), aim = useId()
  const sp = useSp({ maker: 'single', start: singleStart, url, body: singleBody, stops: singleStops, numbers: singleNumbers, dayCents: (x, c) => Math.round((amount(x.day) ?? 0) * unitsOf(c)), about: (x) => ({ title: x.group || 'Single campaign', step: !x.group || !x.products.length ? 'Name and products' : !x.words.length && !x.targets.length ? 'Words or products' : 'Start' }), leaves: (x) => ({ gone: [x.targets.length > 0 && `${x.targets.length} products to aim at`], form: { targets: [] } }) })
  const { f, set, currency: cur, place } = sp, units = unitsOf(cur), day = Math.round((amount(f.day) ?? 0) * units), { ideas, reading } = useIdeas(f.market, f.products, cur), top = topClick(f), name = f.group.trim() || 'No name yet'
  const helpers = f.rules.length + (f.blockRule ? 1 : 0) + (f.goal.ask ? 1 : 0)
  const things = f.aim === 'words' ? `${f.words.length} ${f.words.length === 1 ? 'word' : 'words'}` : `${f.targets.length} products to aim at`
  return (
    <MakerShell form={sp.m} crumb="Single campaign" title="Single campaign" subtitle="One Sponsored Products campaign with every field in your hand." channel="amazon" stops={sp.stops} checking={sp.checking} run={sp.run} made={sp.made} names={[f.group.trim()]}
      save="Build the campaign" onBuild={sp.build} note={sp.note} onNote={sp.clearNote} message={<><b>{name}</b> · about {money(day, cur)} a day</>}
      aside={<BuildLive dayCents={day} currency={cur} kept={sp.m.kept} stops={sp.stops} checking={sp.checking} seen={sp.seen} onSeen={sp.setSeen}
        lines={[<><b>1 campaign</b> with 1 ad group, {f.products.length} {f.products.length === 1 ? 'product' : 'products'} and {things}.</>, <>Bids: <b>down only</b>.{top && ` The best place gets +${top.pct}%: a click there can cost up to ${money(Math.round(top.bid * units), cur)}.`}</>, ...(helpers ? [<>{helpers === 1 ? '1 rule looks after it. It asks' : `${helpers} rules look after it. They ask`} <b>you</b> first.</>] : [])]}
        checks={[...goodLines(sp.checks, `Amazon takes your ${f.products.length} products in ${place}.`, 'The name is free.'), ...warnings(sp.checks)]} />}
      sections={[
        { id: 'who', label: 'Campaign', content: (
          <Card step={1} done={!!f.group.trim() && !!f.market} title="Campaign">
            <div className="ads-three"><NameField label="Campaign name" value={f.group} onChange={(group) => set({ group })} /><Field label="Ad group name" hint={f.groupName.trim() ? undefined : 'Empty: it follows the campaign'}><Input value={f.groupName} placeholder={f.group.trim() ? `${f.group.trim()} Ad Group` : undefined} onChange={(e) => set({ groupName: e.target.value })} /></Field>
              <MarketField shop="Amazon" what="products" value={f.market} options={sp.markets.options} state={sp.markets.state === 'ready' ? undefined : sp.markets.state} onChange={sp.changeMarket} /></div>
            <div className="ads-two"><PortfolioField market={f.market} value={f.portfolio} onChange={(portfolio) => set({ portfolio })} idea={f.group} /><DaysField from="" to="" min="" onFrom={() => undefined} onTo={() => undefined} planned="It starts today and never ends" /></div>
          </Card>) },
        { id: 'products', label: 'Products', content: <ProductsCard step={2} market={f.market} marketWords={place} value={f.products} onChange={(products) => set({ products })} each={() => <span title="Sponsored videos: Amazon does not get this from Nexus yet"><Checkbox checked={false} disabled readOnly label={<span className="mk-lv ads-small">Video <Planned /></span>} /></span>} /> },
        { id: 'money', label: 'Budget and bids', content: (
          <Card step={3} title="Budget and bids">
            <Numbers bid={f.bid} day={f.day} currency={cur} market={place} start={sp.number} onBid={(bid) => set({ bid })} onDay={(d) => set({ day: d })} />
            <h4 className="ads-h">Bidding type</h4><BidType />
            <h4 className="ads-h">Bids</h4><BidGoalFields value={f.goal} currency={cur} onChange={(goal) => set({ goal })} />
          </Card>) },
        { id: 'places', label: 'Places', content: (
          <Card step={4} title="Places and sites" sub="How much more you pay for a better place. Empty means nothing on top.">
            <PlacesFields value={f.places} onChange={(places) => set({ places })} />
            <NotYet label="Sites" says="Amazon does not get this from Nexus yet"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Sites" value="all" onChange={() => undefined} disabled options={[{ value: 'all', label: 'Amazon and other sites' }, { value: 'b2b', label: 'Only Amazon Business' }]} /></NotYet>
            <NotYet label="On top of the bid" says="A video, a business buyer, or a group of buyers. Nexus does not send these yet">{['Video', 'Amazon Business', 'Buyers'].map((x) => <Checkbox key={x} checked={false} disabled readOnly label={x} />)}</NotYet>
          </Card>) },
        { id: 'aim', label: 'Words', content: (
          <Card step={5} title="Words or products" sub="What this campaign aims at.">
            <div className="ads-three">
              <RadioCard name={aim} checked={f.aim === 'words'} selected={f.aim === 'words'} onChange={() => set({ aim: 'words' })} title="Words" description="You pick the searches." />
              <RadioCard name={aim} checked={f.aim === 'products'} selected={f.aim === 'products'} onChange={() => set({ aim: 'products' })} title="Products" description="You pick products of others, or of your own." />
              <RadioCard name={aim} checked={false} disabled title={<span className="mk-lv">Automatic <Planned /></span>} description="Amazon picks for you. Today: use “Quick” or the Super Wizard." />
            </div>
            {f.aim === 'words' ? <WordsPanel value={f.words} onChange={(words) => set({ words })} ideas={ideas} reading={reading} bid={f.bid} currency={cur} />
              : <ProductPicker market={f.market} marketWords={place} value={f.targets} onChange={(targets) => set({ targets })} height={200} noun="products to aim at" empty="Your ad is shown on the pages of these products." />}
            <Disclosure summary={`Blocked words (${f.blocks.length})`}><BlocksPanel value={f.blocks} onChange={(blocks) => set({ blocks })} /></Disclosure>
          </Card>) },
        { id: 'rules', label: 'Rules', content: <RulesCard step={6} rules={f.rules} block={f.blockRule} ask={f.goal.ask} name={f.group.trim()} onRules={(rules) => set({ rules })} onBlock={(blockRule) => set({ blockRule })} /> },
        { id: 'start', label: 'Start', content: <StartCard step={7} shop="Amazon" way={f.startAt} onWay={(w) => w !== 'day' && set({ startAt: w })} dayCents={day} currency={cur} campaigns={1} /> },
      ]} />
  )
}
const NotYet = ({ label, says, children }: { label: string; says: string; children: React.ReactNode }) => <div className="mk-setrow"><div className="n"><b className="mk-lv">{label} <Planned /></b></div><div className="v">{children}<span className="ads-sub">{says}</span></div></div>

interface WireRules { items?: Parameters<typeof joinable>[0] }
function RulesCard({ step, rules, block, ask, name, onRules, onBlock }: { step: number; rules: OwnRule[]; block: boolean; /** The rule of the bid goal comes along. */ ask: boolean; name: string; onRules: (r: OwnRule[]) => void; onBlock: (v: boolean) => void }) {
  const read = useRead<WireRules>('automation-rules'), all = useMemo(() => joinable(read.data?.items ?? [], (r) => MODE_WORD[modeOf(r as unknown as Parameters<typeof modeOf>[0])]), [read.data]), free = all.filter((r) => !rules.some((x) => x.id === r.id))
  const lines = [...rules.map((r) => ({ id: r.id, name: r.name, kind: r.kind, mode: r.mode, own: true })), ...(block ? [{ id: 'block', name: `${name || 'Campaign'} — Negative Targeting`, kind: 'Searches', mode: 'Ask me', own: false }] : [])]
  return (
    <Card step={step} title="Rules" sub="Put the campaign into rules you have, or make a new one.">
      {lines.length ? <SummaryTable label="Rules" density="roomy" stackOnPhone columns={['Rule', 'Kind', 'Mode', '']} widths={['44%', '16%', '14%', '26%']} align={[undefined, undefined, undefined, 'right']} rows={lines.map((r) => ({ id: r.id, cells: [<b key="b" className="ads-any">{r.name}</b>, r.kind, <Tag key="t" tone={r.mode === 'Off' ? 'neutral' : 'info'}>{r.mode}</Tag>,
        <span key="a" className="ads-row tight" style={{ justifyContent: 'flex-end' }}>{r.own ? <Button size="sm" asChild><AdsLink href={ruleAt(r)} target="_blank">Open <ExternalLink size={12} aria-hidden /></AdsLink></Button> : <span className="ads-small ads-muted">Made with the campaign</span>}<ToolbarButton size="sm" icon={<X size={13} />} label={`Take out ${r.name}`} onClick={() => (r.own ? onRules(rules.filter((x) => x.id !== r.id)) : onBlock(false))} /></span>] }))} />
        : <Sub>{noRuleSays(ask)}</Sub>}
      <div className="ads-row">
        <Listbox size="sm" width={260} searchable ariaLabel="Add to a rule" value="" emptyIsPlaceholder placeholder={read.state === 'reading' ? 'Reading your rules…' : read.state === 'notRead' ? 'Your rules could not be read' : 'Add to a rule you have…'} emptyLabel="No rule that a campaign can join" onChange={(id) => { const r = all.find((x) => x.id === id); if (r) onRules([...rules, r]) }} options={free.map((r) => ({ value: r.id, label: r.name, trailing: `${r.kind} · ${r.mode}` }))} />
        <Button size="sm" heldReason={block ? 'It is in the list' : null} onClick={() => onBlock(true)}><Plus size={13} aria-hidden /> New: block bad searches</Button>
        <Button size="sm" asChild><AdsLink href={`${RULES}/bid/new-bid`} target="_blank"><Plus size={13} aria-hidden /> Another new rule <ExternalLink size={12} aria-hidden /></AdsLink></Button>
      </div>
      {read.state === 'notRead' && <Sub>This does not mean that you have none. <Button variant="link" inline wrap onClick={read.again}>Read again</Button></Sub>}
    </Card>
  )
}
